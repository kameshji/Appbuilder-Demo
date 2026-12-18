/** The Business page's calls (server/core/business/index.ts). Amounts come as whole paise and go as rupees. */
import { idCall } from '../identityApi'
import type { StarterItem } from '@/platform/business-starter'

export type Registration = 'regular' | 'composition' | 'unregistered' | 'other'
export interface BizState {
  business: { legalName: string; tradeName: string; gstin: string; stateCode: string; regType: string; address: string; phone: string; email: string } | null
  extra: BizExtra
  /** the sample business (Sharma Kirana Store) is in: shown as such, removed in one step */
  sample: boolean
  /** the first day in the books; when each customer was last reminded of what they owe (partyId -> date) */
  startedOn: string | null; reminded: Record<string, string>
  registration: Registration; booksReady: boolean; notice: string
  /** bills: sales and purchases made (opening balances not counted); payments: money in or out; pay: salaries paid */
  counts: { staff: number; customers: number; suppliers: number; items: number; bills: number; payments: number; pay: number }
}
export interface BizExtra { upiId: string; logo: string }
/** what a printed bill shows (GET /business/bills/:kind/:id/print) */
export interface BillPrint {
  kind: 'bill' | 'gst'; id: string; title: string; number: string; date: string; direction: 'sale' | 'purchase'; opening: boolean; cancelled: boolean
  business: { name: string; address: string; phone: string; email: string; gstin: string; stateCode: string; footer: string; upiId: string; logo: string }
  party: { name: string; address: string; phone: string; gstin: string } | null
  lines: { description: string; hsn: string; quantity: string; unitPrice: string; amount: number; gstRate: string }[]
  totals: { taxable: number; cgst: number; sgst: number; igst: number; cess: number; roundOff: number; total: number }
  paid: number; due: number; notice: string | null
}
export interface StockRow { itemId: string; name: string; onHand: string; counted: { date: string; qty: string } | null; bought: string; sold: string; reorderAt: string | null; low: boolean }
export interface RepeatLine { item: string; quantity: string; price: string }
export interface Repeat { id: string; partyId: string; partyName: string; lines: RepeatLine[]; day: number; note: string; active: boolean; lastMonth: string | null; total: number }
export type ImportWhat = 'customers' | 'suppliers' | 'products'
export interface ImportResult { added: number; skipped: string[]; problems: { row: number; message: string }[]; owed: number }
export interface OpeningDue { name: string; phone?: string; amount: string }
export interface Party { id: string; role: 'customer' | 'supplier' | 'both'; name: string; phone: string; email: string; gstin: string; stateCode: string; address: string; notes: string; active: boolean; owesYou: number; youOwe: number; sold: number; bought: number; lastDate: string | null }
export interface Item { id: string; name: string; kind: 'goods' | 'service'; hsn: string; unitPrice: string | null; gstRate: string | null; active: boolean; rateNote?: string }
export interface Bill { kind: 'bill' | 'gst'; id: string; direction: 'sale' | 'purchase'; number: string; date: string; partyId: string | null; partyName: string; total: number; paid: number; due: number; title: string; opening: boolean }
export interface BillLine { description: string; quantity: string; unitPrice: string; amount: number }
export interface Staff { id: string; name: string; phone: string; email: string; role: string; payType: 'monthly' | 'daily'; payRate: number; joinedOn: string | null; leftOn: string | null; active: boolean }
export interface Pay { id: string; employeeId: string; name: string; month: string; days: string | null; base: number; bonus: number; deductions: number; net: number; paidOn: string; moneyAccount: 'cash' | 'bank' }
export interface PayLine { staff: Staff; pay: Pay | null; expected: number | null }
export interface Summary {
  from: string; to: string; moneyIn: number; moneyOut: number; sales: number; purchases: number; pay: number; profit: number | null; toCome: number; toGo: number
  owedBy: { partyId: string | null; name: string; due: number; oldest: string; bills: number }[]
  owedTo: { partyId: string | null; name: string; due: number; oldest: string; bills: number }[]
  payDue: { staffId: string; name: string; expected: number | null }[]
  heroes: { partyId: string; name: string; total: number; bills: number; paidShare: number }[]
  suppliers: { partyId: string; name: string; total: number; bills: number }[]
  bestRates: { item: string; offers: { supplier: string; avgPrice: string; times: number }[]; cheapest: string }[]
  topItems: { item: string; amount: number; quantity: string }[]
}

const q = (o: Record<string, string | undefined | null>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}
export const biz = {
  state: () => idCall<BizState>('GET', '/business/state'),
  start: (b: Record<string, unknown>) => idCall<{ registration: Registration }>('POST', '/business/start', b),
  parties: (role?: string, find?: string) => idCall<{ items: Party[] }>('GET', `/business/parties${q({ role, find })}`).then((r) => r.items),
  saveParty: (id: string | null, b: Record<string, unknown>) => idCall<{ party: Party }>(id ? 'PATCH' : 'POST', id ? `/business/parties/${id}` : '/business/parties', b).then((r) => r.party),
  items: (find?: string) => idCall<{ items: Item[] }>('GET', `/business/items${q({ find })}`).then((r) => r.items),
  saveItem: (id: string | null, b: Record<string, unknown>) => idCall<{ item: Item }>(id ? 'PATCH' : 'POST', id ? `/business/items/${id}` : '/business/items', b).then((r) => r.item),
  starter: (type: string) => idCall<{ items: StarterItem[] }>('GET', `/business/starter${q({ type })}`).then((r) => r.items),
  addStarter: (items: StarterItem[]) => idCall<{ added: number }>('POST', '/business/starter', { items }).then((r) => r.added),
  bills: (direction: 'sale' | 'purchase') => idCall<{ items: Bill[] }>('GET', `/business/bills${q({ direction })}`).then((r) => r.items),
  addBill: (b: Record<string, unknown>) => idCall<{ bill: Bill & { paid: number } }>('POST', '/business/bills', b).then((r) => r.bill),
  lines: (b: Bill) => idCall<{ lines: BillLine[] }>('GET', `/business/bills/${b.kind}/${b.id}/lines`).then((r) => r.lines),
  cancelBill: (b: Bill, reason: string) => idCall<{ ok: true }>('POST', `/business/bills/${b.kind}/${b.id}/cancel`, { reason }),
  pay: (b: Record<string, unknown>) => idCall<{ payment: { id: string } }>('POST', '/business/payments', b),
  staff: () => idCall<{ items: Staff[] }>('GET', '/business/staff').then((r) => r.items),
  saveStaff: (id: string | null, b: Record<string, unknown>) => idCall<{ staff: Staff }>(id ? 'PATCH' : 'POST', id ? `/business/staff/${id}` : '/business/staff', b).then((r) => r.staff),
  removeStaff: (id: string) => idCall<{ result: 'removed' | 'left' }>('DELETE', `/business/staff/${id}`).then((r) => r.result),
  paySheet: (month: string) => idCall<{ month: string; items: PayLine[] }>('GET', `/business/pay${q({ month })}`).then((r) => r.items),
  paySalary: (b: Record<string, unknown>) => idCall<{ pay: Pay }>('POST', '/business/pay', b).then((r) => r.pay),
  undoPay: (id: string) => idCall<{ ok: true }>('POST', `/business/pay/${id}/undo`, {}),
  extra: (b: Partial<BizExtra>) => idCall<{ extra: BizExtra }>('POST', '/business/extra', b).then((r) => r.extra),
  opening: (b: { cash?: string; bank?: string; owedBy?: OpeningDue[]; owedTo?: OpeningDue[] }) =>
    idCall<{ opening: { cash: number; bank: number; owedBy: number; owedTo: number } }>('POST', '/business/opening', b).then((r) => r.opening),
  print: (kind: 'bill' | 'gst', id: string) => idCall<{ bill: BillPrint }>('GET', `/business/bills/${kind}/${id}/print`).then((r) => r.bill),
  readSheet: (fileName: string, data: string, what: ImportWhat = 'customers') => idCall<{ headers: string[]; records: Record<string, string>[]; more: boolean }>('POST', '/business/import/read', { fileName, data, what }),
  stock: () => idCall<{ items: StockRow[] }>('GET', '/business/stock').then((r) => r.items),
  count: (counts: { itemId: string; counted: string }[], date?: string) => idCall<{ changes: { item: string; expected: string; counted: string }[] }>('POST', '/business/stock/count', { counts, ...(date ? { date } : {}) }).then((r) => r.changes),
  reorder: (itemId: string, at: string) => idCall<{ ok: true }>('POST', '/business/stock/reorder', { itemId, at: at === '' ? null : at }),
  repeats: (due?: string) => idCall<{ items: Repeat[] }>('GET', `/business/repeats${due ? `?due=${due}` : ''}`).then((r) => r.items),
  saveRepeat: (r: { id?: string; partyId: string; day: number; lines: RepeatLine[]; note?: string; active?: boolean }) => idCall<{ item: Repeat }>('POST', '/business/repeats', r).then((x) => x.item),
  deleteRepeat: (id: string) => idCall<{ ok: true }>('POST', `/business/repeats/${id}/delete`, {}),
  makeRepeats: (month: string, bills: { id: string; lines?: RepeatLine[] }[]) =>
    idCall<{ result: { made: { id: string; number: string; party: string; total: number }[]; problems: { party: string; message: string }[] } }>('POST', '/business/repeats/make', { month, bills }).then((r) => r.result),
  reminded: (partyId: string) => idCall<{ reminded: Record<string, string> }>('POST', '/business/reminded', { partyId }).then((r) => r.reminded),
  importRows: (what: ImportWhat, rows: Record<string, string>[]) => idCall<{ result: ImportResult }>('POST', '/business/import', { what, rows }).then((r) => r.result),
  addSample: () => idCall<{ ok: true }>('POST', '/business/sample', {}),
  removeSample: () => idCall<{ ok: true }>('POST', '/business/sample/remove', {}),
  summary: (from?: string, to?: string) => idCall<{ summary: Summary }>('GET', `/business/summary${q({ from, to })}`).then((r) => r.summary),
}

/** ₹1,23,456 (Indian grouping; paise shown only when there are some) */
export function inr(paise: number): string {
  const neg = paise < 0
  const a = Math.abs(paise)
  const r = Math.floor(a / 100)
  const p = a % 100
  return `${neg ? '−' : ''}₹${r.toLocaleString('en-IN')}${p ? `.${String(p).padStart(2, '0')}` : ''}`
}
export const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
export const thisMonth = () => new Date().toISOString().slice(0, 7)
