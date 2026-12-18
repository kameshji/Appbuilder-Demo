/**
 * Moving a business into PA Studio (docs/plan/pa-onboarding-smb.md, phase B):
 *  - import: customers, suppliers or products from an Excel or CSV sheet the person already keeps, with what each
 *    customer still owes (opening balances);
 *  - set up in one go from what the person told the assistant (the set_up_business tool);
 *  - a sample business to look around in, removed in one step before the person starts their own.
 */
import type { SqlDb } from '../contracts.ts'
import { HttpError } from '../contracts.ts'
import { T, conflict, getSetting, invalid, putSetting, text } from '../ledger/core.ts'
import { getBusiness, putBusiness } from '../gst/reference.ts'
import { paise } from '../gst/money.ts'
import { kindOf, parseCsv, parseXlsx, type RawSheet } from '../../connectors/files/formats.ts'
import { tallyRows, xmlText } from './upkeep.ts'
import { starterFor, type StarterItem } from '../../../src/platform/business-starter.ts'
import {
  addStarter, ensureBooks, listItems2, listParties, putExtra, recordBill, recordOpening, recordPay, recordPayment, saveItem2, saveParty2, saveStaff, today,
  type OpeningDue,
} from './service.ts'

/* ------------------------------------------------------------------ import from a sheet */

export const IMPORT_MAX_ROWS = 2000
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024

/** the first sheet of an .xlsx or .csv file: its headers and every row as text by header */
export async function readSheet(fileName: string, base64: string, what: 'customers' | 'suppliers' | 'products' = 'customers'): Promise<{ headers: string[]; records: Record<string, string>[]; more: boolean }> {
  const bytes = Buffer.from(base64, 'base64')
  if (!bytes.length) throw invalid('The file is empty.', 'data')
  if (bytes.length > IMPORT_MAX_BYTES) throw invalid('The file is larger than 5 MB. Keep only the sheet with the names.', 'data')
  // a Tally masters export: the ledgers of the group asked for, or the stock items
  if (/\.xml$/i.test(fileName)) return { ...tallyRows(xmlText(bytes), what), more: false }
  let kind: string
  try { kind = kindOf(fileName) } catch { kind = '' }
  let sheets: RawSheet[]
  try {
    if (kind === 'xlsx') sheets = await parseXlsx(bytes)
    else if (kind === 'csv') sheets = parseCsv(bytes, 'Sheet')
    else throw invalid('Choose an Excel (.xlsx), CSV or Tally (.xml) file.', 'fileName')
  } catch (e) {
    if (e instanceof HttpError) throw invalid(e.message, 'data')
    throw e
  }
  const s = sheets.find((x) => x.rows.length) ?? sheets[0]
  if (!s) return { headers: [], records: [], more: false }
  const cell = (v: unknown) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim())
  const records = s.rows.slice(0, IMPORT_MAX_ROWS).map((r) => Object.fromEntries(s.headers.map((h, i) => [h, cell(r[i])])))
    .filter((r) => Object.values(r).some(Boolean))
  return { headers: s.headers, records, more: s.rows.length > IMPORT_MAX_ROWS }
}

export interface ImportResult { added: number; skipped: string[]; problems: { row: number; message: string }[]; owed: number }
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * adds customers or suppliers from rows already matched to fields (name, phone, email, gstin, address, owes). A name
 * that is there already is left as it is (skipped, its amount too). An amount owed becomes an opening balance.
 */
export async function importParties(db: SqlDb, role: 'customer' | 'supplier', rows: Record<string, unknown>[], by: string | null): Promise<ImportResult> {
  const have = new Set((await listParties(db)).map((p) => p.name.trim().toLowerCase()))
  const out: ImportResult = { added: 0, skipped: [], problems: [], owed: 0 }
  const dues: OpeningDue[] = []
  for (const [i, r] of rows.slice(0, IMPORT_MAX_ROWS).entries()) {
    const name = text(r.name, 200).trim()
    if (!name) { out.problems.push({ row: i + 1, message: 'No name.' }); continue }
    if (have.has(name.toLowerCase())) { out.skipped.push(name); continue }
    let owes = 0
    const o = text(r.owes, 30).replace(/[₹,\s]/g, '')
    if (o) {
      try { owes = paise(o, 'The amount') } catch (e) { out.problems.push({ row: i + 1, message: `${name}: ${msg(e)}` }); continue }
      if (owes < 0) { out.problems.push({ row: i + 1, message: `${name}: the amount owed is not negative.` }); continue }
    }
    try {
      await saveParty2(db, null, { name, role, phone: text(r.phone, 40), email: text(r.email, 200), address: text(r.address, 500), ...(text(r.gstin, 15) ? { gstin: text(r.gstin, 15).toUpperCase() } : {}) })
      have.add(name.toLowerCase())
      out.added++
      if (owes > 0) dues.push({ name, phone: '', amount: owes })
    } catch (e) {
      out.problems.push({ row: i + 1, message: `${name}: ${msg(e)}` })
    }
  }
  if (dues.length) {
    await recordOpening(db, { date: today(), cash: 0, bank: 0, owedBy: role === 'customer' ? dues : [], owedTo: role === 'supplier' ? dues : [] }, by)
    out.owed = dues.reduce((a, d) => a + d.amount, 0)
  }
  return out
}

/** adds products and services from rows matched to fields (name, kind, price, hsn, gstRate); a name there already is skipped */
export async function importItems(db: SqlDb, rows: Record<string, unknown>[], by: string | null): Promise<ImportResult> {
  const have = new Set((await listItems2(db)).map((x) => x.name.trim().toLowerCase()))
  const out: ImportResult = { added: 0, skipped: [], problems: [], owed: 0 }
  for (const [i, r] of rows.slice(0, IMPORT_MAX_ROWS).entries()) {
    const name = text(r.name, 200).trim()
    if (!name) { out.problems.push({ row: i + 1, message: 'No name.' }); continue }
    if (have.has(name.toLowerCase())) { out.skipped.push(name); continue }
    const kind = /^(s|service|services|seva)$/i.test(text(r.kind, 20).trim()) ? 'service' : 'goods'
    const price = text(r.price, 30).replace(/[₹,\s]/g, '')
    const rate = text(r.gstRate, 10).replace(/[%\s]/g, '')
    try {
      await saveItem2(db, null, { name, kind, ...(price ? { unitPrice: price } : {}), ...(text(r.hsn, 12) ? { hsn: text(r.hsn, 12) } : {}), ...(rate ? { gstRate: rate } : {}) }, by)
      have.add(name.toLowerCase())
      out.added++
    } catch (e) {
      out.problems.push({ row: i + 1, message: `${name}: ${msg(e)}` })
    }
  }
  return out
}

/* ------------------------------------------------------------------ set up from what the person said */

export interface SetUpIn {
  name: string; address: string; stateCode: string; phone: string; upiId: string; type: string
  products: StarterItem[]
  staff: { name: string; payType: 'monthly' | 'daily'; pay: string }[]
  cash: string; bank: string
  owedBy: { name: string; amount: string }[]; owedTo: { name: string; amount: string }[]
}

/**
 * the business details, products, staff and opening balances in one go (the assistant's set_up_business, after the
 * person approved it). A business already registered for GST keeps its registration; only empty details are filled.
 */
export async function setUp(db: SqlDb, s: SetUpIn, by: string | null): Promise<string[]> {
  const done: string[] = []
  const cur = await getBusiness(db)
  if (s.name || s.address || s.phone) {
    const name = s.name || cur?.legalName || ''
    const address = s.address || cur?.address || ''
    const stateCode = cur?.stateCode || s.stateCode
    if (!name || !address || !stateCode) throw invalid('To set up the business details, give its name, address and State.', 'name')
    await ensureBooks(db, today(), by)
    await putBusiness(db, { ...(cur ?? { regType: 'unregistered' }), legalName: name, address, stateCode, phone: s.phone || cur?.phone || '' })
    done.push(`Business: ${name}, ${address}`)
  }
  if (s.upiId) { await putExtra(db, { upiId: s.upiId }); done.push(`UPI ID: ${s.upiId}`) }
  const items = s.products.length ? s.products : starterFor(s.type)
  if (items.length) {
    const n = await addStarter(db, items)
    if (n) done.push(`${n} product${n === 1 ? '' : 's'} and service${n === 1 ? '' : 's'}`)
  }
  for (const p of s.staff) {
    await saveStaff(db, null, { name: p.name, payType: p.payType, payRate: p.pay || '0' }, by)
    done.push(`Staff: ${p.name}`)
  }
  const dues = (xs: { name: string; amount: string }[]): OpeningDue[] => xs.map((d) => ({ name: d.name, phone: '', amount: paise(d.amount, `What ${d.name} owes`) }))
  const o = { cash: s.cash ? paise(s.cash, 'Cash in hand') : 0, bank: s.bank ? paise(s.bank, 'Bank balance') : 0, owedBy: dues(s.owedBy), owedTo: dues(s.owedTo) }
  if (o.cash || o.bank || o.owedBy.length || o.owedTo.length) {
    await recordOpening(db, { date: today(), ...o }, by)
    done.push('Opening balances')
  }
  return done
}

/* ------------------------------------------------------------------ a sample business */

const SAMPLE_KEY = 'biz.sample'
export const isSample = async (db: SqlDb): Promise<boolean> => (await getSetting<boolean>(db, SAMPLE_KEY, false)) === true

/** nothing has been written in the business or the books yet: the only time a sample may be added */
async function empty(db: SqlDb): Promise<boolean> {
  const r = await db.query<{ n: number }>(`SELECT
    (SELECT count(*) FROM ${T('ab_gst_parties')}) + (SELECT count(*) FROM ${T('ab_gst_items')}) + (SELECT count(*) FROM ${T('ab_biz_employees')})
    + (SELECT count(*) FROM ${T('ab_led_journals')}) + (SELECT count(*) FROM ${T('ab_gst_documents')}) AS n`)
  return Number(r[0]?.n ?? 0) === 0 && !(await getBusiness(db))
}

const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)

/**
 * Sharma Kirana Store, Indore: customers, suppliers, products with prices, two months of bills and payments, two
 * people on staff with last month paid, and opening cash. Only into an empty business; marked as a sample.
 */
export async function addSample(db: SqlDb, by: string | null): Promise<void> {
  if (!(await empty(db))) throw conflict('Your business has entries already. The sample is only for a new, empty PA Studio.')
  await putSetting(db, SAMPLE_KEY, true)
  const start = ago(62)
  await ensureBooks(db, start, by)
  await ensureBooks(db, today(), by)
  await putBusiness(db, { regType: 'unregistered', legalName: 'Sharma Kirana Store (sample)', address: 'Shop 4, Rajwada, Indore', stateCode: '23', phone: '98260 00000' })
  await putExtra(db, { upiId: 'sharma.kirana@okaxis' })
  const prices: Record<string, string> = { Rice: '60', 'Wheat flour (atta)': '42', Sugar: '45', 'Cooking oil': '150', Tea: '480', Soap: '35', Biscuits: '20', 'Pulses (dal)': '120', 'Home delivery': '30' }
  await addStarter(db, starterFor('shop').map((i) => ({ ...i, price: prices[i.name] })))
  const party = async (name: string, role: 'customer' | 'supplier', phone: string) => (await saveParty2(db, null, { name, role, phone })).id
  const c = {
    ravi: await party('Ravi Kumar', 'customer', '98260 11111'), meera: await party('Meera Stores', 'customer', '98260 22222'),
    anil: await party('Anil Joshi', 'customer', '98260 33333'), sunita: await party('Sunita Devi', 'customer', '98260 44444'),
  }
  const s = { gupta: await party('Gupta Wholesale', 'supplier', '98270 11111'), jain: await party('Jain Traders', 'supplier', '98270 22222') }
  await recordOpening(db, { date: start, cash: 800000, bank: 4500000, owedBy: [{ name: 'Anil Joshi', phone: '', amount: 120000 }], owedTo: [] }, by)
  const bill = (direction: 'sale' | 'purchase', days: number, partyId: string | null, lines: [string, number, string?][], paidNow = '', moneyAccount: 'cash' | 'bank' = 'cash', ref = '') =>
    recordBill(db, { direction, date: ago(days), partyId, lines: lines.map(([item, q, price]) => ({ item, quantity: String(q), ...(price ? { price } : {}) })), paidNow: paidNow ? paise(paidNow, 'paid') : 0, moneyAccount, ref, notes: '' }, by)
  await bill('purchase', 58, s.gupta, [['Rice', 100, '48'], ['Sugar', 50, '40'], ['Cooking oil', 20, '130']], '9400', 'bank', 'GW-118')
  await bill('purchase', 40, s.jain, [['Sugar', 50, '38.5'], ['Tea', 10, '410'], ['Soap', 48, '28']], '', 'cash', 'JT-77')
  await bill('purchase', 12, s.gupta, [['Wheat flour (atta)', 80, '35'], ['Pulses (dal)', 40, '100']], '3000', 'bank', 'GW-131')
  const r1 = await bill('sale', 55, c.ravi, [['Rice', 10], ['Sugar', 5], ['Cooking oil', 2]], '')
  await bill('sale', 50, c.meera, [['Rice', 25], ['Sugar', 20], ['Tea', 2]], '1500', 'bank')
  await bill('sale', 33, null, [['Biscuits', 12], ['Soap', 4]], '380')
  await bill('sale', 21, c.sunita, [['Pulses (dal)', 3], ['Wheat flour (atta)', 10], ['Home delivery', 1]], '810')
  await bill('sale', 9, c.ravi, [['Tea', 1], ['Sugar', 4], ['Rice', 5]], '')
  await bill('sale', 4, c.meera, [['Cooking oil', 6], ['Rice', 20]], '1000', 'bank')
  await bill('sale', 1, null, [['Biscuits', 10], ['Tea', 1]], '680')
  await recordPayment(db, { direction: 'in', date: ago(30), partyId: c.ravi, amount: 50000, moneyAccount: 'cash', againstKind: 'bill', againstId: r1.id, note: '' }, by)
  const sunil = await saveStaff(db, null, { name: 'Sunil', role: 'Shop helper', payType: 'monthly', payRate: '12000' }, by)
  await saveStaff(db, null, { name: 'Kavita', role: 'Delivery', payType: 'daily', payRate: '500' }, by)
  const last = ago(35).slice(0, 7)
  await recordPay(db, { employeeId: sunil.id, month: last, days: null, base: null, bonus: 0, deductions: 0, paidOn: `${last}-28` > today() ? today() : `${last}-28`, moneyAccount: 'cash', notes: '' }, by)
}

/** removes everything in the business and its books (the sample and anything added to it); only while it is a sample */
export async function removeSample(db: SqlDb): Promise<void> {
  if (!(await isSample(db))) throw conflict('This is not the sample business. Nothing was removed.')
  await db.tx(async (tx) => {
    for (const t of ['ab_biz_stock_counts', 'ab_biz_repeats', 'ab_biz_payments', 'ab_biz_pay', 'ab_biz_bill_lines', 'ab_biz_bills', 'ab_biz_employees', 'ab_gst_document_lines', 'ab_gst_documents', 'ab_gst_rcm', 'ab_gst_series_counters', 'ab_led_lines', 'ab_led_journals', 'ab_gst_items', 'ab_gst_parties']) {
      await tx.exec(`DELETE FROM ${T(t)}`)
    }
    await tx.exec(`DELETE FROM ${T('ab_counters')} WHERE k LIKE 'biz.%'`)
    await tx.exec(`DELETE FROM ${T('ab_led_settings')} WHERE k IN ('business', 'biz.extra', 'biz.opening.money', 'biz.reminded', '${SAMPLE_KEY}')`)
  })
}
