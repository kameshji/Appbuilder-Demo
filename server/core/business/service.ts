/**
 * The business core of PA Studio (docs/plan/pa-business-core.md): customers and suppliers, products and services,
 * sales and purchases, money in and out, staff and their pay, and a summary of it all. Used by the routes (index.ts)
 * and by the assistant's tools.
 *
 * Built on the books (ledger/, gst/): every bill, payment and salary is posted there as a journal, so Profit and loss
 * and the balance sheet always agree with what this page shows. A sale by a GST-registered business is the ledger's
 * tax invoice (a bill of supply for a composition dealer); a business that is not registered issues a plain bill.
 * The GST rules are the ledger's DRAFT that no accountant has reviewed (ledger/core.ts DRAFT_NOTICE).
 */
import type { SqlDb } from '../contracts.ts'
import { rowUid, uid } from '../util.ts'
import { T, conflict, dateOf, getSetting, invalid, isObj, notFound, oneOf, optionalDate, putSetting, requiredText, text, type Level } from '../ledger/core.ts'
import { accountsByKey, createYear, listYears, postJournal, profitAndLoss, reverseJournal, seedChart } from '../ledger/service.ts'
import { divRound, lineGross, paise, parseDecimal, decimalText, rupeesIN, PRICE_SCALE, QTY_SCALE, RATE_SCALE, type Paise } from '../gst/money.ts'
import { financialYearOf } from '../gst/engine.ts'
import { getBusiness, listItems, listReference, loadExamples, saveItem, saveParty, saveReference, seedSeries, type Item } from '../gst/reference.ts'
import { cancelDocument, createDraft, deleteDraft, getDocument, issueDocument, readDocInput, recordOnIssued } from '../gst/documents.ts'
import type { StarterItem } from '../../../src/platform/business-starter.ts'

const FY_START_MONTH = 4
export const today = (): string => new Date().toISOString().slice(0, 10)
const who = (userId: string | null) => ({ userId, level: 'admin' as Level })
const n = (v: unknown): number => Number(v ?? 0)
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
export const money = (p: number): string => `₹${rupeesIN(p).replace(/\.00$/, '')}`
const MONEY_ACCOUNTS = ['cash', 'bank'] as const
export type MoneyAccount = (typeof MONEY_ACCOUNTS)[number]

function amountOf(v: unknown, what: string, field: string, allowZero = false): Paise {
  let p: Paise
  try { p = paise(typeof v === 'number' ? String(v) : v, what) } catch (e) { throw invalid((e as Error).message, field) }
  if (p < 0 || (!allowZero && p === 0)) throw invalid(`${what} is ${allowZero ? 'not negative' : 'more than zero'}.`, field)
  return p
}

/* ------------------------------------------------------------------ the books: set up on first use */

/** the chart of accounts, the number series, the States list and the financial year of `date`: adds what is missing */
export async function ensureBooks(db: SqlDb, date: string, by: string | null): Promise<void> {
  await seedChart(db)
  await seedSeries(db)
  if (!(await db.query(`SELECT 1 FROM ${T('ab_gst_states')} LIMIT 1`)).length) await loadExamples(db, by ?? 'PA Studio')
  const years = await listYears(db)
  if (!years.some((y) => y.start <= date && y.end >= date)) {
    try { await createYear(db, date, FY_START_MONTH) } catch (e) { if (!(e instanceof Error && /exists already/.test(e.message))) throw e }
  }
}

export type Registration = 'regular' | 'composition' | 'unregistered' | 'other'
/** how this business issues its sales: a tax invoice, a bill of supply, or a plain bill */
export async function registration(db: SqlDb): Promise<Registration> {
  const b = await getBusiness(db)
  if (!b || b.regType === 'unregistered') return 'unregistered'
  if (b.regType === 'regular') return 'regular'
  if (b.regType === 'composition' || b.regType === 'composition-services') return 'composition'
  return 'other'
}

/* ------------------------------------------------------------------ customers and suppliers */

export interface PartyRow {
  id: string; role: 'customer' | 'supplier' | 'both'; name: string; phone: string; email: string; gstin: string; stateCode: string; address: string; notes: string; active: boolean
  /** what they still owe you (sales not paid) and what you still owe them (purchases not paid) */
  owesYou: Paise; youOwe: Paise; sold: Paise; bought: Paise; lastDate: string | null
}

export async function listParties(db: SqlDb, f: { role?: string; find?: string } = {}): Promise<PartyRow[]> {
  const reg = await register(db, {})
  const rows = await db.query<Record<string, unknown>>(`SELECT * FROM ${T('ab_gst_parties')} ORDER BY lower(name), id`)
  const find = (f.find ?? '').trim().toLowerCase()
  return rows.map((r): PartyRow => {
    const mine = reg.filter((x) => x.partyId === r.id)
    const sales = mine.filter((x) => x.direction === 'sale')
    const buys = mine.filter((x) => x.direction === 'purchase')
    return {
      id: str(r.id), role: r.role as PartyRow['role'], name: str(r.name), phone: str(r.phone), email: str(r.email), gstin: str(r.gstin), stateCode: str(r.state_code), address: str(r.address),
      notes: str(r.notes), active: r.active === true,
      owesYou: sales.reduce((a, x) => a + x.due, 0), youOwe: buys.reduce((a, x) => a + x.due, 0),
      sold: sales.filter((x) => !x.opening).reduce((a, x) => a + x.total, 0), bought: buys.filter((x) => !x.opening).reduce((a, x) => a + x.total, 0),
      lastDate: mine.map((x) => x.date).sort().at(-1) ?? null,
    }
  }).filter((p) => (!f.role || p.role === f.role || p.role === 'both' || f.role === 'both')
    && (!find || p.name.toLowerCase().includes(find) || p.phone.includes(find) || p.email.toLowerCase().includes(find)))
}

/** adds or changes a customer or supplier: the ledger's fields (GSTIN, State) plus phone, e-mail and a note */
export async function saveParty2(db: SqlDb, id: string | null, b: Record<string, unknown>): Promise<PartyRow> {
  return db.tx(async (tx) => {
    const body: Record<string, unknown> = { ...b }
    if (!id && body.gstin && !body.regType) body.regType = 'regular'
    if (body.gstin && !body.stateCode) body.stateCode = String(body.gstin).slice(0, 2)
    const p = await saveParty(tx, id, body)
    const set: [string, string][] = []
    if (b.phone !== undefined) set.push(['phone', text(b.phone, 40)])
    if (b.email !== undefined) {
      const e = text(b.email, 200).toLowerCase()
      if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw invalid(`"${e}" is not an e-mail address.`, 'email')
      set.push(['email', e])
    }
    if (b.notes !== undefined) set.push(['notes', text(b.notes, 2000)])
    if (set.length) await tx.exec(`UPDATE ${T('ab_gst_parties')} SET ${set.map(([c], i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [p.id, ...set.map(([, v]) => v)])
    return (await listParties(tx)).find((x) => x.id === p.id)!
  })
}

/** a customer or supplier by id, or by a name or phone that matches exactly one */
export async function findParty(db: SqlDb, ref: string, role?: 'customer' | 'supplier'): Promise<PartyRow> {
  const all = await listParties(db)
  const byId = all.find((p) => p.id === ref)
  if (byId) return byId
  const q = ref.trim().toLowerCase()
  const fit = (p: PartyRow) => !role || p.role === role || p.role === 'both'
  const exact = all.filter((p) => fit(p) && (p.name.toLowerCase() === q || (p.phone && p.phone === ref.trim())))
  if (exact.length === 1) return exact[0]
  const near = all.filter((p) => fit(p) && p.name.toLowerCase().includes(q))
  if (near.length === 1) return near[0]
  const kind = role ?? 'customer or supplier'
  if (!near.length) throw notFoundAs(`There is no ${kind} called "${ref.slice(0, 80)}". Add them first.`)
  throw invalid(`More than one ${kind} fits "${ref.slice(0, 80)}": ${near.slice(0, 6).map((p) => p.name).join(', ')}. Say which.`, 'party')
}
const notFoundAs = (message: string) => Object.assign(notFound('Party'), { message })

/* ------------------------------------------------------------------ products and services */

export interface ItemRow extends Item { gstRate: string | null }

/** the GST rate the person entered for an item's HSN/SAC code (IGST, the whole rate), or null */
async function ratesByCode(db: SqlDb): Promise<Map<string, string>> {
  const m = new Map<string, string>()
  const t = today()
  for (const r of await listReference(db, 'rates')) {
    if (r.effectiveFrom <= t && (!r.effectiveTo || r.effectiveTo >= t) && !r.condition) m.set(`${r.kind}:${r.code}`, str(r.igst))
  }
  return m
}
export async function listItems2(db: SqlDb, find = ''): Promise<ItemRow[]> {
  const rates = await ratesByCode(db)
  const q = find.trim().toLowerCase()
  return (await listItems(db)).filter((i) => !q || i.name.toLowerCase().includes(q)).map((i) => {
    let rate: string | null = null
    for (let k = i.rateCode.length; k >= 2 && rate === null; k--) rate = rates.get(`${i.kind}:${i.rateCode.slice(0, k)}`) ?? null
    return { ...i, gstRate: rate === null ? null : decimalText(parseDecimal(rate, RATE_SCALE), RATE_SCALE, 0) }
  })
}

/**
 * adds or changes a product or service. gstRate (the whole rate, e.g. 18) with an HSN/SAC code adds that rate to the
 * books' rate list, marked as entered by the person, from the start of this financial year; a code that has a rate
 * already keeps it (it is changed in Accounts, reference data, where its dates are kept).
 */
export async function saveItem2(db: SqlDb, id: string | null, b: Record<string, unknown>, by: string | null): Promise<ItemRow & { rateNote?: string }> {
  return db.tx(async (tx) => {
    const it = await saveItem(tx, id, { kind: 'goods', ...b })
    let rateNote: string | undefined
    if (b.gstRate !== undefined && b.gstRate !== null && b.gstRate !== '') {
      if (!it.hsn) throw invalid('Give the HSN code (goods) or SAC code (services) with the GST rate.', 'hsn')
      let whole: bigint
      try { whole = parseDecimal(String(b.gstRate), RATE_SCALE, 'GST rate') } catch (e) { throw invalid((e as Error).message, 'gstRate') }
      if (whole < 0n || whole > parseDecimal('100', RATE_SCALE)) throw invalid('The GST rate is a percent from 0 to 100.', 'gstRate')
      if (whole % 2n !== 0n) throw invalid('This GST rate cannot be split into equal CGST and SGST halves. Enter it in Accounts, reference data.', 'gstRate')
      const have = (await listItems2(tx)).find((x) => x.id === it.id)?.gstRate
      const want = decimalText(whole, RATE_SCALE, 0)
      if (have === null || have === undefined) {
        const half = decimalText(whole / 2n, RATE_SCALE)
        await saveReference(tx, 'rates', null, {
          code: it.rateCode || it.hsn, kind: it.kind, description: it.name, igst: decimalText(whole, RATE_SCALE), cgst: half, sgst: half,
          effectiveFrom: financialYearOf(today(), FY_START_MONTH).start, source: 'Entered by the business owner in PA Studio (check with your accountant)',
        }, by ?? 'PA Studio')
      } else if (have !== want) {
        rateNote = `HSN/SAC ${it.rateCode || it.hsn} already has the rate ${have}% in your books; it was kept. Change it in Accounts, reference data.`
      }
    }
    const row = (await listItems2(tx)).find((x) => x.id === it.id)!
    return rateNote ? { ...row, rateNote } : row
  })
}

/** adds the starter items that are not there yet (by name, ignoring case); returns how many were added */
export async function addStarter(db: SqlDb, items: StarterItem[]): Promise<number> {
  return db.tx(async (tx) => {
    const have = new Set((await listItems(tx)).map((i) => i.name.toLowerCase()))
    let added = 0
    for (const it of items.slice(0, 60)) {
      const name = text(it.name, 200)
      if (!name || have.has(name.toLowerCase())) continue
      await saveItem(tx, null, { name, kind: it.kind === 'service' ? 'service' : 'goods', ...(it.price ? { unitPrice: it.price } : {}) })
      have.add(name.toLowerCase())
      added++
    }
    return added
  })
}

/** an item by id or by a name that fits exactly one; null for none */
async function itemFor(db: SqlDb, ref: string): Promise<Item | null> {
  if (!ref) return null
  const all = await listItems(db)
  const byId = all.find((i) => i.id === ref)
  if (byId) return byId
  const q = ref.trim().toLowerCase()
  const exact = all.filter((i) => i.name.toLowerCase() === q)
  if (exact.length === 1) return exact[0]
  const near = all.filter((i) => i.name.toLowerCase().includes(q))
  return near.length === 1 ? near[0] : null
}

/* ------------------------------------------------------------------ sales and purchases */

export interface LineIn { item?: string; description?: string; quantity?: unknown; price?: unknown }
export interface BillIn {
  direction: 'sale' | 'purchase'
  date: string
  partyId: string | null
  lines: LineIn[]
  /** the supplier's own bill number (purchases) */
  ref: string
  notes: string
  /** money taken or paid at once */
  paidNow: Paise
  moneyAccount: MoneyAccount
}
export function readBill(b: Record<string, unknown>): BillIn {
  const raw = Array.isArray(b.lines) ? b.lines : []
  if (!raw.length) throw invalid('A bill needs at least one line.', 'lines')
  if (raw.length > 100) throw invalid('A bill has at most 100 lines.', 'lines')
  return {
    direction: oneOf(b.direction ?? 'sale', ['sale', 'purchase'], 'Direction', 'direction'),
    date: b.date ? dateOf(b.date, 'Date', 'date') : today(),
    partyId: text(b.partyId, 80) || null,
    lines: raw.map((x) => (isObj(x) ? { item: text(x.item ?? x.itemId, 200), description: text(x.description, 300), quantity: x.quantity, price: x.price ?? x.unitPrice } : {})),
    ref: text(b.ref, 40), notes: text(b.notes, 2000),
    paidNow: b.paidNow === undefined || b.paidNow === null || b.paidNow === '' ? 0 : amountOf(b.paidNow, 'The amount paid now', 'paidNow', true),
    moneyAccount: oneOf(b.moneyAccount ?? 'cash', MONEY_ACCOUNTS, 'Paid by', 'moneyAccount'),
  }
}

interface PlainLine { itemId: string | null; description: string; quantity: string; unitPrice: string; amount: Paise }
async function plainLines(db: SqlDb, lines: LineIn[]): Promise<PlainLine[]> {
  const out: PlainLine[] = []
  for (const [i, l] of lines.entries()) {
    const it = await itemFor(db, str(l.item))
    const description = text(l.description, 300) || it?.name || str(l.item)
    if (!description) throw invalid(`Line ${i + 1}: say what was sold or bought.`, 'lines')
    let q: bigint, p: bigint
    try {
      q = parseDecimal(l.quantity === undefined || l.quantity === null || l.quantity === '' ? '1' : String(l.quantity), QTY_SCALE, `Line ${i + 1}: quantity`)
      const price = l.price === undefined || l.price === null || l.price === '' ? it?.unitPrice ?? null : String(l.price)
      if (price === null) throw new Error(`Line ${i + 1}: give the price of ${description}.`)
      p = parseDecimal(price, PRICE_SCALE, `Line ${i + 1}: price`)
    } catch (e) { throw invalid((e as Error).message, 'lines') }
    if (q <= 0n) throw invalid(`Line ${i + 1}: the quantity is more than zero.`, 'lines')
    if (p < 0n) throw invalid(`Line ${i + 1}: the price is not negative.`, 'lines')
    // quantity (x10^3) times price (x10^4) is x10^7; paise are x10^2
    out.push({ itemId: it?.id ?? null, description, quantity: decimalText(q, QTY_SCALE), unitPrice: decimalText(p, PRICE_SCALE), amount: lineGross(q, p) })
  }
  return out
}

async function nextBillNumber(db: SqlDb, direction: 'sale' | 'purchase', date: string): Promise<string> {
  const fy = financialYearOf(date, FY_START_MONTH)
  const r = await db.query<{ v: number }>(`INSERT INTO ${T('ab_counters')} (k, v) VALUES ($1, 1) ON CONFLICT (k) DO UPDATE SET v = ${T('ab_counters')}.v + 1 RETURNING v`, [`biz.bill.${direction}.${fy.short}`])
  return `${direction === 'sale' ? 'BILL' : 'PB'}/${fy.short}/${String(Number(r[0].v)).padStart(5, '0')}`
}

export interface SaleResult { kind: 'bill' | 'gst'; id: string; number: string; date: string; direction: 'sale' | 'purchase'; partyName: string; total: Paise; paid: Paise; title: string; payment: PaymentRow | null }

/**
 * records a sale or a purchase and posts it. A sale of a GST-registered business is issued as the ledger's tax invoice
 * (bill of supply for composition); every other bill is a plain bill. paidNow records the money at once.
 */
export async function recordBill(db: SqlDb, inp: BillIn, by: string | null): Promise<SaleResult> {
  await ensureBooks(db, inp.date, by)
  const reg = await registration(db)
  const party = inp.partyId ? (await listParties(db)).find((p) => p.id === inp.partyId) : null
  if (inp.partyId && !party) throw invalid('That customer or supplier is not there.', 'partyId')
  if (inp.direction === 'purchase' && !party) throw invalid('A purchase needs its supplier.', 'partyId')
  if (inp.direction === 'sale' && (reg === 'regular' || reg === 'composition')) return gstSale(db, inp, reg, party ?? null, by)
  if (inp.direction === 'sale' && reg === 'other') throw invalid('Your GST registration type is one this version does not issue documents for. Use Accounts.', 'direction')
  const lines = await plainLines(db, inp.lines)
  const total = lines.reduce((a, l) => a + l.amount, 0)
  if (inp.paidNow > total) throw invalid(`The amount paid now (${money(inp.paidNow)}) is more than the bill (${money(total)}).`, 'paidNow')
  const res = await db.tx(async (tx) => {
    const id = rowUid()
    const number = await nextBillNumber(tx, inp.direction, inp.date)
    const acc = await accountsByKey(tx)
    const narration = `${inp.direction === 'sale' ? 'Sale' : 'Purchase'} ${number}${party ? `, ${party.name}` : ''}${inp.ref ? ` (their bill ${inp.ref})` : ''}`
    let journalId: string | null = null
    if (total > 0) {
      const j = await postJournal(tx, {
        date: inp.date, narration, sourceKind: 'business.bill', sourceId: id,
        lines: inp.direction === 'sale'
          ? [{ accountId: acc('receivables'), partyId: party?.id ?? null, debit: total }, { accountId: acc('sales_non_gst'), credit: total, memo: number }]
          : [{ accountId: acc('purchases'), debit: total, memo: number }, { accountId: acc('payables'), partyId: party!.id, credit: total }],
      }, who(by))
      journalId = j.id
    }
    await tx.exec(`INSERT INTO ${T('ab_biz_bills')} (id, direction, number, date, party_id, total, ref, notes, state, journal_id, added_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9, $10)`,
      [id, inp.direction, number, inp.date, party?.id ?? null, total, inp.ref, inp.notes, journalId, by])
    for (const [i, l] of lines.entries()) {
      await tx.exec(`INSERT INTO ${T('ab_biz_bill_lines')} (bill_id, line_no, item_id, description, quantity, unit_price, amount) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, i + 1, l.itemId, l.description, l.quantity, l.unitPrice, l.amount])
    }
    const payment = inp.paidNow > 0
      ? await postPayment(tx, { direction: inp.direction === 'sale' ? 'in' : 'out', date: inp.date, partyId: party?.id ?? null, amount: inp.paidNow, moneyAccount: inp.moneyAccount, againstKind: 'bill', againstId: id, note: '' }, by)
      : null
    return { kind: 'bill' as const, id, number, date: inp.date, direction: inp.direction, partyName: party?.name ?? 'Cash sale', total, paid: inp.paidNow, title: inp.direction === 'sale' ? 'Bill' : 'Purchase bill', payment }
  })
  return res
}

async function gstSale(db: SqlDb, inp: BillIn, reg: 'regular' | 'composition', party: PartyRow | null, by: string | null): Promise<SaleResult> {
  const lines: { itemId: string; description: string; quantity: string; unitPrice: string }[] = []
  for (const [i, l] of inp.lines.entries()) {
    const it = await itemFor(db, str(l.item) || str(l.description))
    if (!it) throw invalid(`Line ${i + 1}: "${(str(l.item) || str(l.description)).slice(0, 80)}" is not in your products and services. A GST bill needs each item there, with its HSN/SAC code and GST rate.`, 'lines')
    const price = l.price === undefined || l.price === null || l.price === '' ? it.unitPrice : String(l.price)
    if (price === null) throw invalid(`Line ${i + 1}: give the price of ${it.name}.`, 'lines')
    lines.push({ itemId: it.id, description: text(l.description, 300) || it.name, quantity: l.quantity === undefined || l.quantity === null || l.quantity === '' ? '1' : String(l.quantity), unitPrice: price })
  }
  const docType = reg === 'composition' ? 'bill_of_supply' : 'tax_invoice'
  return db.tx(async (tx) => {
    const draft = await createDraft(tx, readDocInput({ docType, date: inp.date, partyId: party?.id ?? null, lines, notes: inp.notes }), who(by))
    let doc
    try {
      doc = await issueDocument(tx, draft.id, who(by))
    } catch (e) {
      await deleteDraft(tx, draft.id).catch(() => undefined)
      throw e
    }
    if (inp.paidNow > doc.totals.total) throw invalid(`The amount paid now (${money(inp.paidNow)}) is more than the bill (${money(doc.totals.total)}).`, 'paidNow')
    const payment = inp.paidNow > 0
      ? await postPayment(tx, { direction: 'in', date: inp.date, partyId: party?.id ?? null, amount: inp.paidNow, moneyAccount: inp.moneyAccount, againstKind: 'gst', againstId: doc.id, note: '' }, by)
      : null
    return { kind: 'gst' as const, id: doc.id, number: doc.number ?? '', date: doc.date, direction: 'sale' as const, partyName: party?.name ?? 'Walk-in customer', total: doc.totals.total, paid: inp.paidNow, title: doc.title, payment }
  })
}

/** cancels a plain bill (its journal reversed) or a GST document (the ledger's cancellation). Not with money against it. */
export async function cancelBill(db: SqlDb, kind: 'bill' | 'gst', id: string, reason: string, by: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const paid = await tx.query(`SELECT 1 FROM ${T('ab_biz_payments')} WHERE against_id = $1 AND NOT reversed LIMIT 1`, [id])
    if (paid.length) throw conflict('Money has been recorded against this bill. Take that payment back first.')
    if (kind === 'gst') {
      await cancelDocument(tx, id, { date: today(), reason: reason || 'Cancelled in PA Studio' }, who(by))
      return
    }
    const r = await tx.query<Record<string, unknown>>(`SELECT * FROM ${T('ab_biz_bills')} WHERE id = $1 FOR UPDATE`, [id])
    if (!r.length) throw notFound('Bill')
    if (r[0].state === 'cancelled') throw conflict('This bill is cancelled already.')
    let cj: string | null = null
    if (r[0].journal_id) cj = (await reverseJournal(tx, str(r[0].journal_id), { date: today(), reason: reason || 'Bill cancelled', force: true, sourceKind: 'business.bill.cancel', sourceId: id }, who(by))).id
    await tx.exec(`UPDATE ${T('ab_biz_bills')} SET state = 'cancelled', cancel_journal_id = $2 WHERE id = $1`, [id, cj])
  })
}

/* ------------------------------------------------------------------ the register: every open sale and purchase */

export interface RegRow {
  kind: 'bill' | 'gst'; id: string; direction: 'sale' | 'purchase'; number: string; date: string; partyId: string | null; partyName: string; total: Paise; paid: Paise; due: Paise; title: string
  /** an opening balance (recordOpening): owed from before, not a sale or a purchase */
  opening: boolean
}

export async function register(db: SqlDb, f: { direction?: 'sale' | 'purchase'; from?: string | null; to?: string | null; partyId?: string | null }): Promise<RegRow[]> {
  const rows = await db.query<Record<string, unknown>>(`
    WITH paid AS (SELECT against_id, sum(amount)::bigint AS paid FROM ${T('ab_biz_payments')} WHERE NOT reversed AND against_id IS NOT NULL GROUP BY against_id)
    SELECT 'bill' AS kind, b.id, b.direction, b.number, b.date::text AS date, b.party_id, COALESCE(p.name, '') AS party_name, b.total, COALESCE(pd.paid, 0) AS paid,
      CASE WHEN b.opening THEN 'Opening balance' WHEN b.direction = 'sale' THEN 'Bill' ELSE 'Purchase bill' END AS title, b.opening
    FROM ${T('ab_biz_bills')} b LEFT JOIN ${T('ab_gst_parties')} p ON p.id = b.party_id LEFT JOIN paid pd ON pd.against_id = b.id WHERE b.state = 'open'
    UNION ALL
    SELECT 'gst', d.id, CASE WHEN d.doc_type = 'purchase_invoice' THEN 'purchase' ELSE 'sale' END, COALESCE(d.number, ''), d.date::text, d.party_id, COALESCE(p.name, ''), d.total, COALESCE(pd.paid, 0),
      CASE d.doc_type WHEN 'tax_invoice' THEN 'Tax invoice' WHEN 'bill_of_supply' THEN 'Bill of supply' ELSE 'Purchase invoice' END, false
    FROM ${T('ab_gst_documents')} d LEFT JOIN ${T('ab_gst_parties')} p ON p.id = d.party_id LEFT JOIN paid pd ON pd.against_id = d.id
    WHERE d.state = 'issued' AND d.doc_type IN ('tax_invoice', 'bill_of_supply', 'purchase_invoice')
    ORDER BY 5 DESC, 4 DESC`)
  return rows.map((r): RegRow => {
    const total = n(r.total), paid = n(r.paid)
    return { kind: r.kind as RegRow['kind'], id: str(r.id), direction: r.direction as RegRow['direction'], number: str(r.number), date: str(r.date).slice(0, 10), partyId: r.party_id ? str(r.party_id) : null,
      partyName: str(r.party_name) || (r.direction === 'sale' ? 'Cash sale' : ''), total, paid, due: Math.max(0, total - paid), title: str(r.title), opening: r.opening === true }
  }).filter((r) => (!f.direction || r.direction === f.direction) && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to) && (!f.partyId || r.partyId === f.partyId))
}

export async function billLines(db: SqlDb, kind: 'bill' | 'gst', id: string): Promise<{ description: string; quantity: string; unitPrice: string; amount: Paise }[]> {
  if (kind === 'gst') {
    const d = await getDocument(db, id, false)
    if (!d) throw notFound('Bill')
    return d.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.taxable }))
  }
  return (await db.query<Record<string, unknown>>(`SELECT * FROM ${T('ab_biz_bill_lines')} WHERE bill_id = $1 ORDER BY line_no`, [id]))
    .map((l) => ({ description: str(l.description), quantity: decimalText(parseDecimal(str(l.quantity), QTY_SCALE), QTY_SCALE, 0), unitPrice: decimalText(parseDecimal(str(l.unit_price), PRICE_SCALE), PRICE_SCALE, 2), amount: n(l.amount) }))
}

/** everything a printed bill shows: the business, the other side, the lines, the taxes and what is still due */
export interface BillPrint {
  kind: 'bill' | 'gst'; id: string; title: string; number: string; date: string; direction: 'sale' | 'purchase'; opening: boolean; cancelled: boolean
  business: { name: string; address: string; phone: string; email: string; gstin: string; stateCode: string; footer: string; upiId: string; logo: string }
  party: { name: string; address: string; phone: string; gstin: string } | null
  lines: { description: string; hsn: string; quantity: string; unitPrice: string; amount: Paise; gstRate: string }[]
  totals: { taxable: Paise; cgst: Paise; sgst: Paise; igst: Paise; cess: Paise; roundOff: Paise; total: Paise }
  paid: Paise; due: Paise
  /** for a GST document: the ledger's DRAFT notice (check with your accountant) */
  notice: string | null
}
export async function billPrint(db: SqlDb, kind: 'bill' | 'gst', id: string, notice: string): Promise<BillPrint> {
  const [b, extra] = await Promise.all([getBusiness(db), getExtra(db)])
  const paidRows = await db.query<{ p: number }>(`SELECT COALESCE(sum(amount), 0)::bigint AS p FROM ${T('ab_biz_payments')} WHERE against_id = $1 AND NOT reversed`, [id])
  const paid = n(paidRows[0]?.p)
  const business = { name: b?.tradeName || b?.legalName || '', address: b?.address ?? '', phone: b?.phone ?? '', email: b?.email ?? '', gstin: b?.gstin ?? '', stateCode: b?.stateCode ?? '', footer: b?.footer ?? '', upiId: extra.upiId, logo: extra.logo }
  const partyOf = async (pid: string | null) => {
    if (!pid) return null
    const r = await db.query<Record<string, unknown>>(`SELECT name, address, phone, gstin FROM ${T('ab_gst_parties')} WHERE id = $1`, [pid])
    return r.length ? { name: str(r[0].name), address: str(r[0].address), phone: str(r[0].phone), gstin: str(r[0].gstin) } : null
  }
  if (kind === 'gst') {
    const d = await getDocument(db, id, false)
    if (!d || d.state === 'draft') throw notFound('Bill')
    const rate = (l: { igstRate: string; cgstRate: string; sgstRate: string; taxed: boolean }) => (!l.taxed ? '' : Number(l.igstRate) ? l.igstRate : String(Number(l.cgstRate) + Number(l.sgstRate)))
    return {
      kind, id, title: d.title, number: d.number ?? '', date: d.date.slice(0, 10), direction: d.docType === 'purchase_invoice' ? 'purchase' : 'sale', opening: false, cancelled: d.state === 'cancelled',
      business, party: await partyOf(d.partyId),
      lines: d.lines.map((l) => ({ description: l.description, hsn: l.hsn, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.taxable, gstRate: rate(l) })),
      totals: d.totals, paid, due: Math.max(0, d.totals.total - paid), notice,
    }
  }
  const r = await db.query<Record<string, unknown>>(`SELECT * FROM ${T('ab_biz_bills')} WHERE id = $1`, [id])
  if (!r.length) throw notFound('Bill')
  const row = r[0], total = n(row.total), opening = row.opening === true
  return {
    kind, id, title: opening ? 'Opening balance' : row.direction === 'sale' ? 'Bill' : 'Purchase bill', number: str(row.number), date: str(row.date instanceof Date ? row.date.toISOString() : row.date).slice(0, 10),
    direction: row.direction as 'sale' | 'purchase', opening, cancelled: row.state === 'cancelled',
    business, party: await partyOf(row.party_id ? str(row.party_id) : null),
    lines: (await billLines(db, 'bill', id)).map((l) => ({ ...l, hsn: '', gstRate: '' })),
    totals: { taxable: total, cgst: 0, sgst: 0, igst: 0, cess: 0, roundOff: 0, total }, paid, due: Math.max(0, total - paid), notice: null,
  }
}

/* ------------------------------------------------------------------ money in and out */

export interface PaymentIn { direction: 'in' | 'out'; date: string; partyId: string | null; amount: Paise; moneyAccount: MoneyAccount; againstKind: 'bill' | 'gst' | null; againstId: string | null; note: string }
export interface PaymentRow extends PaymentIn { id: string; journalId: string | null }

export function readPayment(b: Record<string, unknown>): PaymentIn {
  const againstId = text(b.againstId, 80) || null
  return {
    direction: oneOf(b.direction ?? 'in', ['in', 'out'], 'Direction', 'direction'), date: b.date ? dateOf(b.date, 'Date', 'date') : today(), partyId: text(b.partyId, 80) || null,
    amount: amountOf(b.amount, 'The amount', 'amount'), moneyAccount: oneOf(b.moneyAccount ?? 'cash', MONEY_ACCOUNTS, 'Paid by', 'moneyAccount'),
    againstKind: againstId ? oneOf(b.againstKind ?? 'bill', ['bill', 'gst'], 'Bill kind', 'againstKind') : null, againstId, note: text(b.note, 300),
  }
}

/** records money received or paid; against a bill it may not be more than what is still due */
export async function recordPayment(db: SqlDb, p: PaymentIn, by: string | null): Promise<PaymentRow> {
  await ensureBooks(db, p.date, by)
  return db.tx((tx) => postPayment(tx, p, by))
}

async function postPayment(tx: SqlDb, p: PaymentIn, by: string | null): Promise<PaymentRow> {
  let partyId = p.partyId
  if (p.againstId) {
    const bill = (await register(tx, {})).find((r) => r.id === p.againstId)
    if (!bill) throw invalid('That bill is not open (it may be cancelled).', 'againstId')
    if ((bill.direction === 'sale') !== (p.direction === 'in')) throw invalid(bill.direction === 'sale' ? 'Money for a sale comes in.' : 'Money for a purchase goes out.', 'direction')
    if (p.amount > bill.due) throw invalid(`Only ${money(bill.due)} is still due on ${bill.number}.`, 'amount')
    partyId = bill.partyId
  }
  if (!partyId && !p.againstId) throw invalid('Say who paid or who was paid.', 'partyId')
  const acc = await accountsByKey(tx)
  const id = uid('pay')
  const party = partyId ? (await tx.query<{ name: string }>(`SELECT name FROM ${T('ab_gst_parties')} WHERE id = $1`, [partyId]))[0]?.name ?? '' : ''
  const j = await postJournal(tx, {
    date: p.date, narration: `${p.direction === 'in' ? 'Received from' : 'Paid to'} ${party || 'customer'}${p.note ? `: ${p.note}` : ''}`, sourceKind: 'business.payment', sourceId: id,
    lines: p.direction === 'in'
      ? [{ accountId: acc(p.moneyAccount), debit: p.amount }, { accountId: acc('receivables'), partyId, credit: p.amount }]
      : [{ accountId: acc('payables'), partyId, debit: p.amount }, { accountId: acc(p.moneyAccount), credit: p.amount }],
  }, who(by))
  await tx.exec(`INSERT INTO ${T('ab_biz_payments')} (id, direction, date, party_id, amount, money_account, against_kind, against_id, journal_id, note, added_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [id, p.direction, p.date, partyId, p.amount, p.moneyAccount, p.againstKind, p.againstId, j.id, p.note, by])
  if (p.againstKind === 'gst' && p.againstId) await syncGstStatus(tx, p.againstId)
  return { ...p, partyId, id, journalId: j.id }
}

async function syncGstStatus(tx: SqlDb, docId: string): Promise<void> {
  const bill = (await register(tx, {})).find((r) => r.id === docId)
  if (!bill) return
  await recordOnIssued(tx, docId, { paymentStatus: bill.paid <= 0 ? 'unpaid' : bill.due > 0 ? 'part-paid' : 'paid' })
}

/** takes a payment back: its journal is reversed */
export async function undoPayment(db: SqlDb, id: string, by: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const r = await tx.query<Record<string, unknown>>(`SELECT * FROM ${T('ab_biz_payments')} WHERE id = $1 FOR UPDATE`, [id])
    if (!r.length) throw notFound('Payment')
    if (r[0].reversed) throw conflict('This payment was taken back already.')
    if (r[0].journal_id) await reverseJournal(tx, str(r[0].journal_id), { date: today(), reason: 'Payment taken back', force: true, sourceKind: 'business.payment.undo', sourceId: id }, who(by))
    await tx.exec(`UPDATE ${T('ab_biz_payments')} SET reversed = true WHERE id = $1`, [id])
    if (r[0].against_kind === 'gst' && r[0].against_id) await syncGstStatus(tx, str(r[0].against_id))
  })
}

export async function listPayments(db: SqlDb, f: { from?: string | null; to?: string | null } = {}): Promise<(PaymentRow & { partyName: string })[]> {
  const rows = await db.query<Record<string, unknown>>(`SELECT y.*, y.date::text AS d, COALESCE(p.name, '') AS party_name FROM ${T('ab_biz_payments')} y LEFT JOIN ${T('ab_gst_parties')} p ON p.id = y.party_id
    WHERE NOT y.reversed AND ($1::date IS NULL OR y.date >= $1::date) AND ($2::date IS NULL OR y.date <= $2::date) ORDER BY y.date DESC, y.created_on DESC LIMIT 500`, [f.from ?? null, f.to ?? null])
  return rows.map((r) => ({
    id: str(r.id), direction: r.direction as 'in' | 'out', date: str(r.d).slice(0, 10), partyId: r.party_id ? str(r.party_id) : null, partyName: str(r.party_name), amount: n(r.amount),
    moneyAccount: r.money_account as MoneyAccount, againstKind: (r.against_kind as 'bill' | 'gst' | null) ?? null, againstId: r.against_id ? str(r.against_id) : null, note: str(r.note), journalId: r.journal_id ? str(r.journal_id) : null,
  }))
}

/* ------------------------------------------------------------------ staff */

export interface Staff { id: string; name: string; phone: string; email: string; role: string; payType: 'monthly' | 'daily'; payRate: Paise; joinedOn: string | null; leftOn: string | null; userId: string | null; notes: string; active: boolean }
const toStaff = (r: Record<string, unknown>): Staff => ({
  id: str(r.id), name: str(r.name), phone: str(r.phone), email: str(r.email), role: str(r.role), payType: r.pay_type as Staff['payType'], payRate: n(r.pay_rate),
  joinedOn: r.joined_on ? str(r.joined_on).slice(0, 10) : null, leftOn: r.left_on ? str(r.left_on).slice(0, 10) : null, userId: r.user_id ? str(r.user_id) : null, notes: str(r.notes), active: r.active === true,
})
export async function listStaff(db: SqlDb, find = ''): Promise<Staff[]> {
  const q = find.trim().toLowerCase()
  return (await db.query<Record<string, unknown>>(`SELECT *, joined_on::text AS joined_on, left_on::text AS left_on FROM ${T('ab_biz_employees')} ORDER BY active DESC, lower(name), id`)).map(toStaff)
    .filter((s) => !q || s.name.toLowerCase().includes(q) || s.role.toLowerCase().includes(q) || s.phone.includes(q))
}
export async function findStaff(db: SqlDb, ref: string): Promise<Staff> {
  const all = await listStaff(db)
  const byId = all.find((s) => s.id === ref)
  if (byId) return byId
  const q = ref.trim().toLowerCase()
  const exact = all.filter((s) => s.name.toLowerCase() === q)
  const near = exact.length ? exact : all.filter((s) => s.name.toLowerCase().includes(q))
  if (near.length === 1) return near[0]
  if (!near.length) throw Object.assign(notFound('Staff'), { message: `There is no one on your staff called "${ref.slice(0, 80)}".` })
  throw invalid(`More than one person on your staff fits "${ref.slice(0, 80)}": ${near.slice(0, 6).map((s) => s.name).join(', ')}. Say which.`, 'staff')
}

export async function saveStaff(db: SqlDb, id: string | null, b: Record<string, unknown>, by: string | null): Promise<Staff> {
  const cur = id ? (await listStaff(db)).find((s) => s.id === id) : undefined
  if (id && !cur) throw notFound('Staff')
  const pick = <K extends keyof Staff>(k: K): unknown => (b[k] !== undefined ? b[k] : cur?.[k])
  const email = text(pick('email'), 200).toLowerCase()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid(`"${email}" is not an e-mail address.`, 'email')
  const rateIn = b.payRate !== undefined ? b.payRate : null
  const payRate = rateIn === null ? cur?.payRate ?? 0 : amountOf(rateIn, 'The pay', 'payRate', true)
  const userId = text(pick('userId'), 80) || null
  if (userId && !(await db.query(`SELECT 1 FROM ab.users WHERE id = $1`, [userId]).catch(() => [{}])).length) throw invalid('That user is not there.', 'userId')
  const v = [requiredText(pick('name'), 200, 'Name', 'name'), text(pick('phone'), 40), email, text(pick('role'), 100), oneOf(pick('payType') ?? 'monthly', ['monthly', 'daily'], 'Pay type', 'payType'), payRate,
    optionalDate(pick('joinedOn'), 'Joined on', 'joinedOn'), optionalDate(pick('leftOn'), 'Left on', 'leftOn'), userId, text(pick('notes'), 2000)]
  const active = !v[7] && (b.active !== undefined ? b.active !== false : cur?.active ?? true)
  const sid = id ?? uid('emp')
  if (id) await db.exec(`UPDATE ${T('ab_biz_employees')} SET name = $2, phone = $3, email = $4, role = $5, pay_type = $6, pay_rate = $7, joined_on = $8, left_on = $9, user_id = $10, notes = $11, active = $12, modified_on = now() WHERE id = $1`, [sid, ...v, active])
  else await db.exec(`INSERT INTO ${T('ab_biz_employees')} (id, name, phone, email, role, pay_type, pay_rate, joined_on, left_on, user_id, notes, active, added_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`, [sid, ...v, active, by])
  return (await listStaff(db)).find((s) => s.id === sid)!
}

/** removes a person who was never paid (a mistake); someone who was paid is marked as left instead */
export async function removeStaff(db: SqlDb, id: string): Promise<'removed' | 'left'> {
  if ((await db.query(`SELECT 1 FROM ${T('ab_biz_pay')} WHERE employee_id = $1 LIMIT 1`, [id])).length) {
    await db.exec(`UPDATE ${T('ab_biz_employees')} SET active = false, left_on = COALESCE(left_on, $2::date), modified_on = now() WHERE id = $1`, [id, today()])
    return 'left'
  }
  const r = await db.query(`DELETE FROM ${T('ab_biz_employees')} WHERE id = $1 RETURNING id`, [id])
  if (!r.length) throw notFound('Staff')
  return 'removed'
}

/* ------------------------------------------------------------------ pay */

export interface PayRow { id: string; employeeId: string; name: string; month: string; days: string | null; base: Paise; bonus: Paise; deductions: Paise; net: Paise; paidOn: string; moneyAccount: MoneyAccount; notes: string }
export interface PayLine { staff: Staff; pay: PayRow | null; expected: Paise | null }
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
export const monthOf = (date: string): string => date.slice(0, 7)

/** the month's pay sheet: every person on staff that month, with what was paid or what is expected */
export async function paySheet(db: SqlDb, month: string): Promise<PayLine[]> {
  if (!MONTH.test(month)) throw invalid('A month is written YYYY-MM.', 'month')
  const staff = await listStaff(db)
  const pays = (await db.query<Record<string, unknown>>(`SELECT p.*, p.paid_on::text AS paid, e.name FROM ${T('ab_biz_pay')} p JOIN ${T('ab_biz_employees')} e ON e.id = p.employee_id WHERE p.month = $1`, [month])).map(toPay)
  const first = `${month}-01`
  return staff.filter((s) => pays.some((p) => p.employeeId === s.id) || ((!s.joinedOn || s.joinedOn.slice(0, 7) <= month) && (!s.leftOn || s.leftOn >= first) && s.active))
    .map((s) => ({ staff: s, pay: pays.find((p) => p.employeeId === s.id) ?? null, expected: s.payType === 'monthly' && s.payRate > 0 ? s.payRate : null }))
}
const toPay = (r: Record<string, unknown>): PayRow => ({
  id: str(r.id), employeeId: str(r.employee_id), name: str(r.name), month: str(r.month), days: r.days === null || r.days === undefined ? null : decimalText(parseDecimal(str(r.days), 2), 2, 0),
  base: n(r.base), bonus: n(r.bonus), deductions: n(r.deductions), net: n(r.net), paidOn: str(r.paid ?? r.paid_on).slice(0, 10), moneyAccount: r.money_account as MoneyAccount, notes: str(r.notes),
})

export interface PayIn { employeeId: string; month: string; days: string | null; base: Paise | null; bonus: Paise; deductions: Paise; paidOn: string; moneyAccount: MoneyAccount; notes: string }
export function readPay(b: Record<string, unknown>): PayIn {
  const month = text(b.month, 7) || monthOf(today())
  if (!MONTH.test(month)) throw invalid('A month is written YYYY-MM.', 'month')
  let days: string | null = null
  if (b.days !== undefined && b.days !== null && b.days !== '') {
    try { days = decimalText(parseDecimal(String(b.days), 2, 'Days worked'), 2) } catch (e) { throw invalid((e as Error).message, 'days') }
    if (Number(days) < 0 || Number(days) > 31) throw invalid('Days worked is 0 to 31.', 'days')
  }
  const opt = (k: string, what: string) => (b[k] === undefined || b[k] === null || b[k] === '' ? 0 : amountOf(b[k], what, k, true))
  return {
    employeeId: requiredText(b.employeeId, 80, 'Who is paid', 'employeeId'), month, days, base: b.base === undefined || b.base === null || b.base === '' ? null : amountOf(b.base, 'The pay', 'base', true),
    bonus: opt('bonus', 'The bonus'), deductions: opt('deductions', 'The deductions'), paidOn: b.paidOn ? dateOf(b.paidOn, 'Paid on', 'paidOn') : today(),
    moneyAccount: oneOf(b.moneyAccount ?? 'cash', MONEY_ACCOUNTS, 'Paid by', 'moneyAccount'), notes: text(b.notes, 500),
  }
}

/** the pay of one person for one month, worked out (not saved): base from their rate unless given */
export async function workOutPay(db: SqlDb, p: PayIn): Promise<{ staff: Staff; base: Paise; net: Paise }> {
  const staff = (await listStaff(db)).find((s) => s.id === p.employeeId)
  if (!staff) throw invalid('That person is not on your staff.', 'employeeId')
  let base = p.base
  if (base === null) {
    if (staff.payType === 'daily') {
      if (p.days === null) throw invalid(`${staff.name} is paid by the day: say how many days they worked.`, 'days')
      base = Number(divRound(BigInt(staff.payRate) * parseDecimal(p.days, 2), 100n))
    } else base = staff.payRate
  }
  const net = base + p.bonus - p.deductions
  if (net < 0) throw invalid(`The deductions (${money(p.deductions)}) are more than the pay (${money(base + p.bonus)}).`, 'deductions')
  return { staff, base, net }
}

/** pays one person for one month and posts it (salaries and wages, from cash or bank) */
export async function recordPay(db: SqlDb, p: PayIn, by: string | null): Promise<PayRow> {
  await ensureBooks(db, p.paidOn, by)
  const { staff, base, net } = await workOutPay(db, p)
  return db.tx(async (tx) => {
    if ((await tx.query(`SELECT 1 FROM ${T('ab_biz_pay')} WHERE employee_id = $1 AND month = $2`, [staff.id, p.month])).length) throw conflict(`${staff.name} has been paid for ${p.month} already.`)
    const id = uid('sal')
    let journalId: string | null = null
    if (net > 0) {
      const acc = await accountsByKey(tx)
      journalId = (await postJournal(tx, { date: p.paidOn, narration: `Pay of ${staff.name} for ${p.month}`, sourceKind: 'business.pay', sourceId: id,
        lines: [{ accountId: acc('salaries'), debit: net, memo: staff.name }, { accountId: acc(p.moneyAccount), credit: net }] }, who(by))).id
    }
    await tx.exec(`INSERT INTO ${T('ab_biz_pay')} (id, employee_id, month, days, base, bonus, deductions, net, paid_on, money_account, journal_id, notes, added_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [id, staff.id, p.month, p.days, base, p.bonus, p.deductions, net, p.paidOn, p.moneyAccount, journalId, p.notes, by])
    return { id, employeeId: staff.id, name: staff.name, month: p.month, days: p.days, base, bonus: p.bonus, deductions: p.deductions, net, paidOn: p.paidOn, moneyAccount: p.moneyAccount, notes: p.notes }
  })
}

/** takes a pay back (a mistake): its journal is reversed and the month is open for that person again */
export async function undoPay(db: SqlDb, id: string, by: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const r = await tx.query<Record<string, unknown>>(`DELETE FROM ${T('ab_biz_pay')} WHERE id = $1 RETURNING journal_id`, [id])
    if (!r.length) throw notFound('Pay')
    if (r[0].journal_id) await reverseJournal(tx, str(r[0].journal_id), { date: today(), reason: 'Pay taken back', force: true, sourceKind: 'business.pay.undo', sourceId: id }, who(by))
  })
}

/* ------------------------------------------------------------------ the summary */

export interface Summary {
  from: string; to: string
  moneyIn: Paise; moneyOut: Paise; sales: Paise; purchases: Paise; pay: Paise
  /** from the books: income less expenses (null before the books are set up) */
  profit: Paise | null
  /** still to come in (sales not paid) and still to go out (purchases not paid, pay due this month) */
  toCome: Paise; toGo: Paise
  owedBy: { partyId: string | null; name: string; due: Paise; oldest: string; bills: number }[]
  owedTo: { partyId: string | null; name: string; due: Paise; oldest: string; bills: number }[]
  payDue: { staffId: string; name: string; expected: Paise | null }[]
  heroes: { partyId: string; name: string; total: Paise; bills: number; paidShare: number }[]
  suppliers: { partyId: string; name: string; total: Paise; bills: number }[]
  /** for items bought from two or more suppliers in the last year: what each charged on average */
  bestRates: { item: string; offers: { supplier: string; avgPrice: string; times: number }[]; cheapest: string }[]
  topItems: { item: string; amount: Paise; quantity: string }[]
}

export async function summary(db: SqlDb, from: string, to: string): Promise<Summary> {
  const reg = await register(db, {})
  // opening balances count in what is still owed, never as a sale or a purchase
  const inRange = reg.filter((r) => !r.opening && r.date >= from && r.date <= to)
  const pays = await listPayments(db, { from, to })
  const payRows = await db.query<{ net: number }>(`SELECT COALESCE(sum(net), 0)::bigint AS net FROM ${T('ab_biz_pay')} WHERE paid_on >= $1::date AND paid_on <= $2::date`, [from, to])
  const payTotal = n(payRows[0]?.net)
  const sum = (xs: { total?: number; amount?: number }[], k: 'total' | 'amount') => xs.reduce((a, x) => a + n(x[k]), 0)
  const group = (dir: 'sale' | 'purchase') => {
    const m = new Map<string, { partyId: string | null; name: string; due: Paise; oldest: string; bills: number }>()
    for (const r of reg.filter((x) => x.direction === dir && x.due > 0)) {
      const k = r.partyId ?? `cash:${r.id}`
      const g = m.get(k) ?? { partyId: r.partyId, name: r.partyName || 'Cash sale', due: 0, oldest: r.date, bills: 0 }
      g.due += r.due; g.bills++; if (r.date < g.oldest) g.oldest = r.date
      m.set(k, g)
    }
    return [...m.values()].sort((a, b) => b.due - a.due)
  }
  const owedBy = group('sale'), owedTo = group('purchase')
  const month = monthOf(today())
  const payDue = (await paySheet(db, month)).filter((l) => !l.pay && l.staff.active).map((l) => ({ staffId: l.staff.id, name: l.staff.name, expected: l.expected }))
  const top = (dir: 'sale' | 'purchase') => {
    const m = new Map<string, { partyId: string; name: string; total: Paise; bills: number; paid: Paise }>()
    for (const r of inRange.filter((x) => x.direction === dir && x.partyId)) {
      const g = m.get(r.partyId!) ?? { partyId: r.partyId!, name: r.partyName, total: 0, bills: 0, paid: 0 }
      g.total += r.total; g.bills++; g.paid += r.paid
      m.set(r.partyId!, g)
    }
    return [...m.values()].sort((a, b) => b.total - a.total).slice(0, 5)
  }
  // every line of every open sale and purchase, plain or GST
  const lines = await db.query<Record<string, unknown>>(`
    SELECT b.direction, b.date::text AS date, b.party_id, COALESCE(i.name, l.description) AS item, l.quantity, l.unit_price, l.amount
      FROM ${T('ab_biz_bill_lines')} l JOIN ${T('ab_biz_bills')} b ON b.id = l.bill_id LEFT JOIN ${T('ab_gst_items')} i ON i.id = l.item_id WHERE b.state = 'open'
    UNION ALL
    SELECT CASE WHEN d.doc_type = 'purchase_invoice' THEN 'purchase' ELSE 'sale' END, d.date::text, d.party_id, COALESCE(i.name, l.description), l.quantity, l.unit_price, l.taxable
      FROM ${T('ab_gst_document_lines')} l JOIN ${T('ab_gst_documents')} d ON d.id = l.document_id LEFT JOIN ${T('ab_gst_items')} i ON i.id = l.item_id
      WHERE d.state = 'issued' AND d.doc_type IN ('tax_invoice', 'bill_of_supply', 'purchase_invoice')`)
  const names = new Map((await db.query<{ id: string; name: string }>(`SELECT id, name FROM ${T('ab_gst_parties')}`)).map((p) => [p.id, p.name]))
  const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10)
  const offers = new Map<string, Map<string, { sum: number; qty: number; times: number }>>()
  for (const l of lines.filter((x) => x.direction === 'purchase' && str(x.date).slice(0, 10) >= yearAgo && x.party_id)) {
    const item = str(l.item).trim()
    const by = offers.get(item) ?? new Map()
    const o = by.get(str(l.party_id)) ?? { sum: 0, qty: 0, times: 0 }
    o.sum += Number(l.unit_price) * Number(l.quantity); o.qty += Number(l.quantity); o.times++
    by.set(str(l.party_id), o)
    offers.set(item, by)
  }
  const bestRates = [...offers.entries()].filter(([, by]) => by.size >= 2).map(([item, by]) => {
    const list = [...by.entries()].map(([pid, o]) => ({ supplier: names.get(pid) ?? 'Supplier', avg: o.qty ? o.sum / o.qty : 0, times: o.times })).sort((a, b) => a.avg - b.avg)
    return { item, offers: list.map((o) => ({ supplier: o.supplier, avgPrice: o.avg.toFixed(2), times: o.times })), cheapest: list[0].supplier }
  }).slice(0, 10)
  const sold = new Map<string, { amount: number; qty: number }>()
  for (const l of lines.filter((x) => x.direction === 'sale' && str(x.date).slice(0, 10) >= from && str(x.date).slice(0, 10) <= to)) {
    const k = str(l.item).trim()
    const s = sold.get(k) ?? { amount: 0, qty: 0 }
    s.amount += n(l.amount); s.qty += Number(l.quantity)
    sold.set(k, s)
  }
  let profit: Paise | null = null
  if ((await listYears(db)).length) {
    try { profit = (await profitAndLoss(db, from, to)).profit } catch { profit = null }
  }
  return {
    from, to,
    moneyIn: sum(pays.filter((p) => p.direction === 'in'), 'amount'), moneyOut: sum(pays.filter((p) => p.direction === 'out'), 'amount') + payTotal,
    sales: sum(inRange.filter((r) => r.direction === 'sale'), 'total'), purchases: sum(inRange.filter((r) => r.direction === 'purchase'), 'total'), pay: payTotal, profit,
    toCome: owedBy.reduce((a, x) => a + x.due, 0), toGo: owedTo.reduce((a, x) => a + x.due, 0) + payDue.reduce((a, x) => a + (x.expected ?? 0), 0),
    owedBy: owedBy.slice(0, 10), owedTo: owedTo.slice(0, 10), payDue,
    heroes: top('sale').map((h) => ({ partyId: h.partyId, name: h.name, total: h.total, bills: h.bills, paidShare: h.total ? Math.round((h.paid / h.total) * 100) : 0 })),
    suppliers: top('purchase').map((h) => ({ partyId: h.partyId, name: h.name, total: h.total, bills: h.bills })),
    bestRates,
    topItems: [...sold.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 5).map(([item, s]) => ({ item, amount: s.amount, quantity: String(Math.round(s.qty * 1000) / 1000) })),
  }
}

/* ------------------------------------------------------------------ details printed on a bill, beyond the registration */

/** the UPI ID (a QR to pay on every bill) and the logo; name, address and phone are the registration's (gst/reference.ts) */
export interface BizExtra { upiId: string; logo: string }
const UPI_ID = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/
const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/
const LOGO_MAX = 300_000
export async function getExtra(db: SqlDb): Promise<BizExtra> {
  return { upiId: '', logo: '', ...(await getSetting<Partial<BizExtra>>(db, 'biz.extra', {})) }
}
export async function putExtra(db: SqlDb, b: Record<string, unknown>): Promise<BizExtra> {
  const cur = await getExtra(db)
  const upiId = b.upiId === undefined ? cur.upiId : text(b.upiId, 300).replace(/\s+/g, '')
  if (upiId && !UPI_ID.test(upiId)) throw invalid(`"${upiId.slice(0, 60)}" is not a UPI ID (it looks like name@bank).`, 'upiId')
  const logo = b.logo === undefined ? cur.logo : String(b.logo ?? '')
  if (logo && (!LOGO.test(logo) || logo.length > LOGO_MAX)) throw invalid('The logo is a PNG, JPEG or WebP picture of at most about 200 KB.', 'logo')
  const out = { upiId, logo }
  await putSetting(db, 'biz.extra', out)
  return out
}

/* ------------------------------------------------------------------ opening balances: where the business stands on day one */

export interface OpeningDue { name: string; phone: string; amount: Paise }
export interface OpeningIn { date: string; cash: Paise; bank: Paise; owedBy: OpeningDue[]; owedTo: OpeningDue[] }
export function readOpening(b: Record<string, unknown>): OpeningIn {
  const dues = (v: unknown, field: string): OpeningDue[] => (Array.isArray(v) ? v : []).slice(0, 200).filter(isObj)
    .filter((x) => text(x.name, 200) || x.amount)
    .map((x) => ({ name: requiredText(x.name, 200, 'The name', field), phone: text(x.phone, 40), amount: amountOf(x.amount, 'The amount', field) }))
  return {
    date: optionalDate(b.date, 'The date', 'date') ?? today(),
    cash: b.cash === undefined || b.cash === '' ? 0 : amountOf(b.cash, 'Cash in hand', 'cash', true),
    bank: b.bank === undefined || b.bank === '' ? 0 : amountOf(b.bank, 'Bank balance', 'bank', true),
    owedBy: dues(b.owedBy, 'owedBy'), owedTo: dues(b.owedTo, 'owedTo'),
  }
}

/**
 * posts where the business stands when it starts: cash and bank against Capital (once), and each amount owed by a
 * customer or to a supplier as an opening balance in the register, so the Summary, the payment dialog and the
 * customer list see it from day one. A name that matches a customer or supplier is that one; any other is added.
 */
export async function recordOpening(db: SqlDb, o: OpeningIn, by: string | null): Promise<{ cash: Paise; bank: Paise; owedBy: number; owedTo: number }> {
  await ensureBooks(db, o.date, by)
  return db.tx(async (tx) => {
    const acc = await accountsByKey(tx)
    if (o.cash || o.bank) {
      const done = await getSetting<string | null>(tx, 'biz.opening.money', null)
      if (done) throw conflict(`Cash and bank on day one were set on ${done}. To change them, correct that entry in Accounts.`)
      await postJournal(tx, {
        date: o.date, narration: 'Opening balance: cash and bank', sourceKind: 'business.opening', sourceId: `money-${o.date}`,
        lines: [
          ...(o.cash ? [{ accountId: acc('cash'), debit: o.cash }] : []),
          ...(o.bank ? [{ accountId: acc('bank'), debit: o.bank }] : []),
          { accountId: acc('capital'), credit: o.cash + o.bank },
        ],
      }, who(by))
      await putSetting(tx, 'biz.opening.money', o.date)
    }
    const parties = await listParties(tx)
    const fy = financialYearOf(o.date, FY_START_MONTH)
    for (const [dir, list] of [['sale', o.owedBy], ['purchase', o.owedTo]] as const) {
      for (const d of list) {
        const role = dir === 'sale' ? 'customer' : 'supplier'
        let party = parties.find((p) => p.name.trim().toLowerCase() === d.name.trim().toLowerCase())
        if (!party) {
          party = await saveParty2(tx, null, { name: d.name, role, phone: d.phone })
          parties.push(party)
        }
        const id = rowUid()
        const c = await tx.query<{ v: number }>(`INSERT INTO ${T('ab_counters')} (k, v) VALUES ($1, 1) ON CONFLICT (k) DO UPDATE SET v = ${T('ab_counters')}.v + 1 RETURNING v`, [`biz.bill.opening.${fy.short}`])
        const number = `OB/${fy.short}/${String(Number(c[0].v)).padStart(5, '0')}`
        const j = await postJournal(tx, {
          date: o.date, narration: `Opening balance ${number}, ${party.name}`, sourceKind: 'business.bill', sourceId: id,
          lines: dir === 'sale'
            ? [{ accountId: acc('receivables'), partyId: party.id, debit: d.amount }, { accountId: acc('capital'), credit: d.amount, memo: number }]
            : [{ accountId: acc('capital'), debit: d.amount, memo: number }, { accountId: acc('payables'), partyId: party.id, credit: d.amount }],
        }, who(by))
        await tx.exec(`INSERT INTO ${T('ab_biz_bills')} (id, direction, number, date, party_id, total, notes, state, journal_id, added_by, opening) VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $8, $9, true)`,
          [id, dir, number, o.date, party.id, d.amount, 'Owed from before PA Studio', j.id, by])
      }
    }
    return { cash: o.cash, bank: o.bank, owedBy: o.owedBy.length, owedTo: o.owedTo.length }
  })
}

/* ------------------------------------------------------------------ undo from the chat (assistant/undo.ts) */

export type BusinessUndo = { kind: 'party' | 'item' | 'staff' | 'pay' | 'payment' | 'bill' | 'gst'; id: string; payment?: string }

/** takes back what an assistant tool added: a bill is cancelled (its payment taken back first), a pay or a payment
 *  reversed, a person removed; a customer, supplier or product is deleted when nothing uses it, else switched off */
export async function undoBusiness(db: SqlDb, u: BusinessUndo, by: string | null): Promise<void> {
  switch (u.kind) {
    case 'payment': for (const id of u.id.split(',').filter(Boolean)) await undoPayment(db, id, by); return
    case 'pay': await undoPay(db, u.id, by); return
    case 'staff': await removeStaff(db, u.id); return
    case 'bill': case 'gst':
      if (u.payment) await undoPayment(db, u.payment, by)
      await cancelBill(db, u.kind, u.id, 'Undone from the chat', by)
      return
    case 'party': {
      const used = await db.query(`SELECT 1 FROM ${T('ab_gst_documents')} WHERE party_id = $1 UNION ALL SELECT 1 FROM ${T('ab_biz_bills')} WHERE party_id = $1 UNION ALL SELECT 1 FROM ${T('ab_biz_payments')} WHERE party_id = $1 UNION ALL SELECT 1 FROM ${T('ab_led_lines')} WHERE party_id = $1 LIMIT 1`, [u.id])
      if (used.length) await db.exec(`UPDATE ${T('ab_gst_parties')} SET active = false, modified_on = now() WHERE id = $1`, [u.id])
      else if (!(await db.query(`DELETE FROM ${T('ab_gst_parties')} WHERE id = $1 RETURNING id`, [u.id])).length) throw notFound('Customer or supplier')
      return
    }
    case 'item': {
      const used = await db.query(`SELECT 1 FROM ${T('ab_gst_document_lines')} WHERE item_id = $1 UNION ALL SELECT 1 FROM ${T('ab_biz_bill_lines')} WHERE item_id = $1 LIMIT 1`, [u.id])
      if (used.length) await db.exec(`UPDATE ${T('ab_gst_items')} SET active = false, modified_on = now() WHERE id = $1`, [u.id])
      else if (!(await db.query(`DELETE FROM ${T('ab_gst_items')} WHERE id = $1 RETURNING id`, [u.id])).length) throw notFound('Product')
      return
    }
  }
}
