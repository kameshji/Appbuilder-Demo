/**
 * Staying with the owner after the first week (docs/plan/pa-onboarding-smb.md, phase C):
 *  - stock: what is on hand for each product, from the last count plus purchases and minus sales since; a count
 *    corrects it; a reorder level flags it as low;
 *  - monthly bills: a customer's bill made again every month (rent, a delivery round, a fee), checked and made in
 *    one step for the month, never twice;
 *  - reminders: when someone was last reminded of what they owe (the message itself is written on the page);
 *  - Tally: customers, suppliers and stock items from a Tally "masters" XML export.
 */
import type { SqlDb } from '../contracts.ts'
import { uid } from '../util.ts'
import { T, dateOf, getSetting, invalid, notFound, putSetting, text } from '../ledger/core.ts'
import type { Paise } from '../gst/money.ts'
import { listItems2, listParties, recordBill, today, type LineIn } from './service.ts'

export function upkeepDdl(schema: string): string[] {
  const E = (t: string) => `"${schema}"."${t}"`
  return [
    // a stock count: how many were there at the end of that day
    `CREATE TABLE IF NOT EXISTS ${E('ab_biz_stock_counts')} (
      id text PRIMARY KEY,
      item_id text NOT NULL,
      date date NOT NULL,
      counted numeric(18,3) NOT NULL,
      expected numeric(18,3) NULL,
      added_by text NULL,
      created_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE INDEX IF NOT EXISTS "ab_biz_stock_counts_item" ON ${E('ab_biz_stock_counts')} (item_id, date)`,
    // when to order more of a product
    `ALTER TABLE ${E('ab_gst_items')} ADD COLUMN IF NOT EXISTS reorder_at numeric(18,3) NULL`,
    // a bill made again every month; last_month: the month it was last made for (YYYY-MM)
    `CREATE TABLE IF NOT EXISTS ${E('ab_biz_repeats')} (
      id text PRIMARY KEY,
      party_id text NOT NULL,
      lines jsonb NOT NULL DEFAULT '[]',
      day integer NOT NULL DEFAULT 1 CHECK (day BETWEEN 1 AND 28),
      note text NOT NULL DEFAULT '',
      active boolean NOT NULL DEFAULT true,
      last_month text NULL,
      added_by text NULL,
      created_on timestamptz NOT NULL DEFAULT now()
    )`,
  ]
}
export const UPKEEP_TABLES = ['ab_biz_stock_counts', 'ab_biz_repeats']

const num = (v: unknown) => Number(v ?? 0)
const qty = (n: number) => String(Math.round(n * 1000) / 1000)

/* ------------------------------------------------------------------ stock */

export interface StockRow {
  itemId: string; name: string; onHand: string; counted: { date: string; qty: string } | null
  bought: string; sold: string; reorderAt: string | null; low: boolean
}

/** stock on hand for each product (goods only): the last count, plus purchases and minus sales after its date */
export async function stockList(db: SqlDb): Promise<StockRow[]> {
  const items = (await listItems2(db)).filter((i) => i.active && i.kind === 'goods')
  if (!items.length) return []
  const reorder = new Map((await db.query<{ id: string; reorder_at: string | null }>(`SELECT id, reorder_at::text FROM ${T('ab_gst_items')}`)).map((r) => [r.id, r.reorder_at]))
  const counts = new Map((await db.query<{ item_id: string; date: string; counted: string }>(
    `SELECT DISTINCT ON (item_id) item_id, date::text, counted::text FROM ${T('ab_biz_stock_counts')} ORDER BY item_id, date DESC, created_on DESC`)).map((r) => [r.item_id, r]))
  const moves = await db.query<{ item_id: string; dir: string; date: string; q: string }>(`
    SELECT l.item_id, b.direction AS dir, b.date::text AS date, l.quantity::text AS q
      FROM ${T('ab_biz_bill_lines')} l JOIN ${T('ab_biz_bills')} b ON b.id = l.bill_id WHERE b.state = 'open' AND l.item_id IS NOT NULL
    UNION ALL
    SELECT l.item_id, CASE WHEN d.doc_type = 'purchase_invoice' THEN 'purchase' ELSE 'sale' END, d.date::text, l.quantity::text
      FROM ${T('ab_gst_document_lines')} l JOIN ${T('ab_gst_documents')} d ON d.id = l.document_id
      WHERE d.state = 'issued' AND d.doc_type IN ('tax_invoice', 'bill_of_supply', 'purchase_invoice') AND l.item_id IS NOT NULL`)
  return items.map((i): StockRow => {
    const c = counts.get(i.id)
    let bought = 0, sold = 0
    for (const m of moves) {
      if (m.item_id !== i.id || (c && m.date <= c.date)) continue
      if (m.dir === 'purchase') bought += num(m.q); else sold += num(m.q)
    }
    const onHand = (c ? num(c.counted) : 0) + bought - sold
    const at = reorder.get(i.id) ?? null
    return { itemId: i.id, name: i.name, onHand: qty(onHand), counted: c ? { date: c.date, qty: qty(num(c.counted)) } : null, bought: qty(bought), sold: qty(sold), reorderAt: at === null ? null : qty(num(at)), low: at !== null && onHand <= num(at) }
  }).sort((a, b) => Number(b.low) - Number(a.low) || a.name.localeCompare(b.name))
}

/** records a count for some products; returns what changed from what the books expected */
export async function recordCount(db: SqlDb, input: { date?: unknown; counts?: unknown }, by: string | null): Promise<{ item: string; expected: string; counted: string }[]> {
  const date = input.date ? dateOf(input.date, 'Date', 'date') : today()
  if (date > today()) throw invalid('A count is for today or a day before.', 'date')
  const list = Array.isArray(input.counts) ? input.counts : []
  if (!list.length) throw invalid('Count at least one product.', 'counts')
  if (list.length > 2000) throw invalid('At most 2,000 products in one count.', 'counts')
  const stock = new Map((await stockList(db)).map((s) => [s.itemId, s]))
  const out: { item: string; expected: string; counted: string }[] = []
  await db.tx(async (tx) => {
    for (const raw of list) {
      const o = (raw ?? {}) as Record<string, unknown>
      const s = stock.get(text(o.itemId, 64))
      if (!s) throw invalid('That product is not there, or is a service.', 'counts')
      const n = Number(String(o.counted ?? '').replace(/,/g, ''))
      if (!Number.isFinite(n) || n < 0 || n > 1e12) throw invalid(`The count for ${s.name} is not a number.`, 'counts')
      await tx.exec(`INSERT INTO ${T('ab_biz_stock_counts')} (id, item_id, date, counted, expected, added_by) VALUES ($1, $2, $3, $4, $5, $6)`, [uid(), s.itemId, date, qty(n), s.onHand, by])
      out.push({ item: s.name, expected: s.onHand, counted: qty(n) })
    }
  })
  return out
}

export async function setReorder(db: SqlDb, itemId: string, at: unknown): Promise<void> {
  const v = at === null || at === undefined || at === '' ? null : Number(at)
  if (v !== null && (!Number.isFinite(v) || v < 0)) throw invalid('The reorder level is a number of 0 or more.', 'at')
  const n = await db.exec(`UPDATE ${T('ab_gst_items')} SET reorder_at = $2 WHERE id = $1 AND kind = 'goods'`, [itemId, v === null ? null : qty(v)])
  if (!n.affectedRows) throw notFound('Product')
}

/* ------------------------------------------------------------------ monthly bills */

export interface Repeat { id: string; partyId: string; partyName: string; lines: { item: string; quantity: string; price: string }[]; day: number; note: string; active: boolean; lastMonth: string | null; total: Paise }

const monthOk = (m: unknown) => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)

function readLines(v: unknown): Repeat['lines'] {
  const raw = Array.isArray(v) ? v : []
  if (!raw.length) throw invalid('A monthly bill needs at least one line.', 'lines')
  if (raw.length > 50) throw invalid('A monthly bill has at most 50 lines.', 'lines')
  return raw.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const item = text(o.item, 200)
    if (!item) throw invalid('Each line needs what it is for.', 'lines')
    const q = text(o.quantity, 20) || '1', p = text(o.price, 20)
    if (!(Number(q) > 0)) throw invalid(`The quantity of ${item} is not a number above 0.`, 'lines')
    if (p && !(Number(p) >= 0)) throw invalid(`The price of ${item} is not a number.`, 'lines')
    return { item, quantity: q, price: p }
  })
}

export async function listRepeats(db: SqlDb): Promise<Repeat[]> {
  const names = new Map((await listParties(db)).map((p) => [p.id, p.name]))
  const rows = await db.query<Record<string, unknown>>(`SELECT * FROM ${T('ab_biz_repeats')} ORDER BY created_on`)
  return rows.map((r) => {
    const lines = r.lines as Repeat['lines']
    return {
      id: String(r.id), partyId: String(r.party_id), partyName: names.get(String(r.party_id)) ?? '(removed)', lines, day: num(r.day), note: String(r.note), active: !!r.active,
      lastMonth: r.last_month ? String(r.last_month) : null,
      total: lines.reduce((a, l) => a + (l.price ? Math.round(Number(l.price) * Number(l.quantity) * 100) : 0), 0),
    }
  })
}

export async function saveRepeat(db: SqlDb, id: string | null, b: Record<string, unknown>, by: string | null): Promise<Repeat> {
  const partyId = text(b.partyId, 64)
  const party = (await listParties(db)).find((p) => p.id === partyId && p.role !== 'supplier')
  if (!party) throw invalid('Choose the customer this bill is for.', 'partyId')
  const lines = readLines(b.lines)
  const day = Math.floor(Number(b.day ?? 1))
  if (!(day >= 1 && day <= 28)) throw invalid('The day of the month is 1 to 28.', 'day')
  const active = b.active !== false
  if (id) {
    const n = await db.exec(`UPDATE ${T('ab_biz_repeats')} SET party_id = $2, lines = $3, day = $4, note = $5, active = $6 WHERE id = $1`, [id, partyId, JSON.stringify(lines), day, text(b.note, 300), active])
    if (!n.affectedRows) throw notFound('Monthly bill')
  } else {
    id = uid()
    await db.exec(`INSERT INTO ${T('ab_biz_repeats')} (id, party_id, lines, day, note, active, added_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, partyId, JSON.stringify(lines), day, text(b.note, 300), active, by])
  }
  return (await listRepeats(db)).find((r) => r.id === id)!
}

export async function deleteRepeat(db: SqlDb, id: string): Promise<void> {
  if (!(await db.exec(`DELETE FROM ${T('ab_biz_repeats')} WHERE id = $1`, [id])).affectedRows) throw notFound('Monthly bill')
}

/** the active monthly bills not yet made for a month */
export async function dueRepeats(db: SqlDb, month: string): Promise<Repeat[]> {
  if (!monthOk(month)) throw invalid('The month is YYYY-MM.', 'month')
  return (await listRepeats(db)).filter((r) => r.active && (!r.lastMonth || r.lastMonth < month))
}

/**
 * makes the month's bills. Each may come with its own lines for this month (a delivery round's quantities); each is
 * claimed first (last_month set), so two clicks never make two bills; a bill that fails is released again.
 */
export async function makeRepeats(db: SqlDb, month: string, picks: { id: string; lines?: unknown }[], by: string | null): Promise<{ made: { id: string; number: string; party: string; total: Paise }[]; problems: { party: string; message: string }[] }> {
  if (!monthOk(month)) throw invalid('The month is YYYY-MM.', 'month')
  if (month > today().slice(0, 7)) throw invalid('Bills are made for this month or one before.', 'month')
  const due = new Map((await dueRepeats(db, month)).map((r) => [r.id, r]))
  const out = { made: [] as { id: string; number: string; party: string; total: Paise }[], problems: [] as { party: string; message: string }[] }
  for (const p of picks.slice(0, 500)) {
    const r = due.get(p.id)
    if (!r) continue
    const lines = p.lines === undefined ? r.lines : readLines(p.lines)
    const claimed = await db.exec(`UPDATE ${T('ab_biz_repeats')} SET last_month = $2 WHERE id = $1 AND (last_month IS NULL OR last_month < $2)`, [r.id, month])
    if (!claimed.affectedRows) continue
    let date = `${month}-${String(r.day).padStart(2, '0')}`
    if (date > today()) date = today()
    try {
      const bill = await recordBill(db, { direction: 'sale', date, partyId: r.partyId, lines: lines.map((l): LineIn => ({ item: l.item, quantity: l.quantity, ...(l.price ? { price: l.price } : {}) })), ref: '', notes: r.note || `Monthly bill for ${month}`, paidNow: 0, moneyAccount: 'cash' }, by)
      out.made.push({ id: bill.id, number: bill.number, party: r.partyName, total: bill.total })
    } catch (e) {
      await db.exec(`UPDATE ${T('ab_biz_repeats')} SET last_month = $2 WHERE id = $1`, [r.id, r.lastMonth])
      out.problems.push({ party: r.partyName, message: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}

/* ------------------------------------------------------------------ reminders */

const REMINDED = 'biz.reminded'
export const reminded = (db: SqlDb) => getSetting<Record<string, string>>(db, REMINDED, {})
export async function markReminded(db: SqlDb, partyId: string): Promise<Record<string, string>> {
  if (!(await listParties(db)).some((p) => p.id === partyId)) throw notFound('Customer')
  const m = { ...(await reminded(db)), [partyId]: today() }
  await putSetting(db, REMINDED, m)
  return m
}

/** the day the business started in PA Studio: its first entry in the books (null before any) */
export async function startedOn(db: SqlDb): Promise<string | null> {
  const r = await db.query<{ d: string | null }>(`SELECT min(posted_on)::date::text AS d FROM ${T('ab_led_journals')}`)
  return r[0]?.d ?? null
}

/* ------------------------------------------------------------------ Tally */

const unxml = (s: string) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => {
  const k = e.toLowerCase()
  if (k === 'amp') return '&'; if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'quot') return '"'; if (k === 'apos') return "'"
  const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)
  return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
})
const tag = (block: string, name: string) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block)
  return m ? unxml(m[1]!.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : ''
}
/** a Tally amount: "-1500.00", "1,500.00 Dr", "₹ 1500" → a signed number (debit negative, as Tally writes it) */
export function tallyAmount(s: string): number {
  const t = s.replace(/[₹,\s]/g, '')
  const m = /^(-?\d+(?:\.\d+)?)(Dr|Cr)?$/i.exec(t)
  if (!m) return 0
  const n = Number(m[1])
  return m[2] ? (m[2].toLowerCase() === 'dr' ? -Math.abs(n) : Math.abs(n)) : n
}

/** the text of an XML file Tally wrote: UTF-16 with a byte-order mark, or UTF-8 */
export function xmlText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le')
  if (bytes[0] === 0xfe && bytes[1] === 0xff) { const b = Buffer.from(bytes.subarray(2)); b.swap16(); return b.toString('utf16le') }
  if (bytes.length > 1 && bytes[1] === 0 && bytes[0] !== 0) return bytes.toString('utf16le')
  return bytes.toString('utf8').replace(/^﻿/, '')
}

/**
 * customers (Sundry Debtors), suppliers (Sundry Creditors) or stock items from a Tally masters export, as sheet rows
 * the import already knows. An opening balance owed to the business (debit) becomes what a customer owes; owed by it
 * (credit), what a supplier is owed. Entities in the file are never expanded: tags are read as text.
 */
export function tallyRows(xml: string, what: 'customers' | 'suppliers' | 'products'): { headers: string[]; records: Record<string, string>[] } {
  if (xml.length > 20 * 1024 * 1024) throw invalid('The Tally file is too large.', 'data')
  if (!/<ENVELOPE[\s>]/i.test(xml) && !/<TALLYMESSAGE[\s>]/i.test(xml)) throw invalid('That is not a Tally export (XML).', 'data')
  const records: Record<string, string>[] = []
  if (what === 'products') {
    for (const m of xml.matchAll(/<STOCKITEM\s+NAME="([^"]*)"[^>]*>([\s\S]*?)<\/STOCKITEM>/gi)) {
      const b = m[2]!
      const rate = tag(b, 'OPENINGRATE').replace(/\/.*$/, '')
      records.push({ Name: unxml(m[1]!).trim(), Price: rate ? String(Math.abs(tallyAmount(rate))) : '', 'HSN/SAC': tag(b, 'HSNCODE'), 'GST %': tag(b, 'GSTRATE') || tag(b, 'RATE') })
    }
    return { headers: ['Name', 'Price', 'HSN/SAC', 'GST %'], records: records.filter((r) => r.Name).slice(0, 2000) }
  }
  const group = what === 'customers' ? /sundry\s+debtors/i : /sundry\s+creditors/i
  for (const m of xml.matchAll(/<LEDGER\s+NAME="([^"]*)"[^>]*>([\s\S]*?)<\/LEDGER>/gi)) {
    const b = m[2]!
    if (!group.test(tag(b, 'PARENT'))) continue
    const bal = tallyAmount(tag(b, 'OPENINGBALANCE') || tag(b, 'CLOSINGBALANCE'))
    const owes = what === 'customers' ? (bal < 0 ? -bal : 0) : (bal > 0 ? bal : 0)
    const address = [...b.matchAll(/<ADDRESS(?:\s[^>]*)?>([\s\S]*?)<\/ADDRESS>/gi)].map((a) => unxml(a[1]!).trim()).filter(Boolean).join(', ')
    records.push({
      Name: unxml(m[1]!).trim(), Phone: tag(b, 'LEDGERMOBILE') || tag(b, 'LEDGERPHONE'), Email: tag(b, 'EMAIL'), Address: address,
      GSTIN: tag(b, 'PARTYGSTIN') || tag(b, 'GSTREGISTRATIONNUMBER'), [what === 'customers' ? 'They owe you' : 'You owe them']: owes ? owes.toFixed(2) : '',
    })
  }
  return { headers: ['Name', 'Phone', 'Email', 'Address', 'GSTIN', what === 'customers' ? 'They owe you' : 'You owe them'], records: records.filter((r) => r.Name).slice(0, 2000) }
}

