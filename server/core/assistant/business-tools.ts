/**
 * The assistant's business tools (PA Studio; server/core/business, docs/plan/pa-business-core.md): read the summary
 * and the people, products and bills; add a customer, supplier, product or person on staff; record a sale or purchase,
 * money in or out, and pay. Every write is shown first and can be undone from the chat.
 */
import type { ToolContext, ToolEntry, UndoPlan } from './tools.ts'
import { personalFor } from '../personal/edition.ts'
import {
  findParty, findStaff, listItems2, listParties, listStaff, money, monthOf, paySheet, readBill, readPay, recordBill, recordPay, recordPayment, register, registration,
  saveItem2, saveParty2, saveStaff, summary, today, workOutPay, type MoneyAccount,
} from '../business/service.ts'
import { setUp, type SetUpIn } from '../business/onboarding.ts'
import { listRepeats, stockList } from '../business/upkeep.ts'
import { INDIA_STATES } from '../../../src/platform/system-tables.ts'
import { BUSINESS_TYPES } from './settings.ts'

/** days from one YYYY-MM-DD to another */
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

type Party = { id: string; name: string; phone: string; email: string }
type Sale = { direction: 'sale' | 'purchase'; partyId: string | null; date: string; total: number; paid: number; due: number; opening: boolean }

/**
 * Customers to chase: those with sales not paid, oldest first (then by amount), with how they usually pay (the share
 * of all they were billed that is paid). Cash sales without a customer cannot be chased; they are only counted.
 */
export function overdueCustomers(sales: Sale[], parties: Party[], on: string) {
  const byId = new Map(parties.map((p) => [p.id, p]))
  const m = new Map<string, { party: Party; due: number; bills: number; oldest: string; billed: number; paid: number }>()
  let cash = 0
  for (const r of sales.filter((x) => x.direction === 'sale')) {
    if (!r.partyId || !byId.has(r.partyId)) { if (r.due > 0) cash++; continue }
    const g = m.get(r.partyId) ?? { party: byId.get(r.partyId)!, due: 0, bills: 0, oldest: r.date, billed: 0, paid: 0 }
    g.billed += r.total; g.paid += r.paid
    if (r.due > 0) { g.due += r.due; g.bills++; if (r.date < g.oldest || g.bills === 1) g.oldest = r.date }
    m.set(r.partyId, g)
  }
  const list = [...m.values()].filter((g) => g.due > 0).map((g) => ({ ...g, days: Math.max(0, daysBetween(g.oldest, on)), paidShare: g.billed > 0 ? Math.round((g.paid / g.billed) * 100) : 0 }))
  return { list: list.sort((a, b) => b.days - a.days || b.due - a.due), cashBillsUnpaid: cash }
}

/** customers who bought before but nothing for `days` days: the biggest buyers first */
export function lapsedCustomers(sales: Sale[], parties: Party[], on: string, days: number) {
  const byId = new Map(parties.map((p) => [p.id, p]))
  const m = new Map<string, { party: Party; last: string; bought: number; bills: number }>()
  for (const r of sales.filter((x) => x.direction === 'sale' && !x.opening && x.partyId && byId.has(x.partyId))) {
    const g = m.get(r.partyId!) ?? { party: byId.get(r.partyId!)!, last: r.date, bought: 0, bills: 0 }
    g.bought += r.total; g.bills++; if (r.date > g.last) g.last = r.date
    m.set(r.partyId!, g)
  }
  return [...m.values()].map((g) => ({ ...g, quiet: daysBetween(g.last, on) })).filter((g) => g.quiet >= days).sort((a, b) => b.bought - a.bought)
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
const PAID_BY = { type: 'string', enum: ['cash', 'bank'] }
const LINE = { type: 'object', properties: { item: { type: 'string', maxLength: 200 }, quantity: { type: 'number' }, price: { type: 'number' } }, required: ['item'], additionalProperties: false }

function db(c: ToolContext) {
  if (!personalFor(c.services).personal) throw new Error('The business pages are part of PA Studio.')
  return c.db
}
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

async function billArgs(c: ToolContext, a: Record<string, unknown>) {
  const direction = a.direction === 'purchase' ? 'purchase' : 'sale'
  const party = str(a.party).trim() ? await findParty(db(c), str(a.party), direction === 'sale' ? 'customer' : 'supplier') : null
  const lines = (Array.isArray(a.lines) ? a.lines : []).map((l) => {
    const o = l as Record<string, unknown>
    return { item: str(o.item), ...(o.quantity !== undefined ? { quantity: String(o.quantity) } : {}), ...(o.price !== undefined ? { price: String(o.price) } : {}) }
  })
  return { party, inp: readBill({ direction, partyId: party?.id ?? null, lines, date: a.date || undefined, ref: a.their_bill_no, paidNow: a.paid_now, moneyAccount: a.paid_by ?? 'cash' }) }
}

export const BUSINESS_TOOLS: ToolEntry[] = [
  {
    name: 'business_summary', title: 'Read the business summary', class: 'read',
    description: 'How the business is doing for a date range (default: this month): sales, purchases, money in and out, pay, profit from the books, who owes money (to_come) and whom the person owes (to_go, with pay due this month), the best customers, the main suppliers, which supplier sells an item cheaper, and the best-selling items. For "kitna aaya kitna gaya", "who owes me", "best customer", "which supplier is cheaper". from/to: YYYY-MM-DD.',
    parameters: obj({ from: { type: 'string', maxLength: 10 }, to: { type: 'string', maxLength: 10 } }),
    run: async (c, a) => {
      const to = /^\d{4}-\d{2}-\d{2}$/.test(str(a.to)) ? str(a.to) : today()
      const from = /^\d{4}-\d{2}-\d{2}$/.test(str(a.from)) ? str(a.from) : `${to.slice(0, 7)}-01`
      const s = await summary(db(c), from, to)
      const m = (p: number | null) => (p === null ? 'not known' : money(p))
      return {
        period: `${day(s.from)} to ${day(s.to)}`, sales: m(s.sales), purchases: m(s.purchases), money_in: m(s.moneyIn), money_out: m(s.moneyOut), pay: m(s.pay), profit: m(s.profit),
        to_come: m(s.toCome), to_go: m(s.toGo),
        owed_by: s.owedBy.map((x) => `${x.name}: ${money(x.due)} (${x.bills} bill${x.bills === 1 ? '' : 's'}, oldest ${day(x.oldest)})`),
        owed_to: s.owedTo.map((x) => `${x.name}: ${money(x.due)}`),
        pay_due_this_month: s.payDue.map((x) => `${x.name}${x.expected ? `: ${money(x.expected)}` : ''}`),
        best_customers: s.heroes.map((x) => `${x.name}: ${money(x.total)} in ${x.bills} bill${x.bills === 1 ? '' : 's'}, ${x.paidShare}% paid`),
        main_suppliers: s.suppliers.map((x) => `${x.name}: ${money(x.total)}`),
        cheaper_supplier: s.bestRates.map((r) => `${r.item}: ${r.offers.map((o) => `${o.supplier} ₹${o.avgPrice}`).join(', ')} (cheapest: ${r.cheapest})`),
        best_selling: s.topItems.map((x) => `${x.item}: ${money(x.amount)}`),
      }
    },
  },
  {
    name: 'find_in_business', title: 'Look up customers, suppliers, staff, products or bills', class: 'read',
    description: 'Looks up the business records: what: customers, suppliers, staff, products (products and services with price and GST rate), bills (sales), purchases, pay (this month\'s pay sheet), stock (products on hand, low ones first), monthly_bills (bills made again every month, and whether this month\'s is made), overdue (customers who still owe, oldest first, with phone, how many days and how they usually pay: for chasing payments) or lapsed (customers who bought before but nothing for `days` days, default 60, biggest buyers first: for winning them back). find: a name, phone or word to narrow it. Customers show what they still owe and their last bill; suppliers what is still owed to them.',
    parameters: obj({ what: { type: 'string', enum: ['customers', 'suppliers', 'staff', 'products', 'bills', 'purchases', 'pay', 'stock', 'monthly_bills', 'overdue', 'lapsed'] }, find: { type: 'string', maxLength: 100 }, days: { type: 'integer', minimum: 7, maximum: 730 } }, ['what']),
    run: async (c, a) => {
      const d = db(c)
      const find = str(a.find)
      switch (a.what) {
        case 'customers': case 'suppliers': {
          const role = a.what === 'customers' ? 'customer' : 'supplier'
          return { items: (await listParties(d, { role, find })).slice(0, 50).map((p) => ({ name: p.name, phone: p.phone, email: p.email, gstin: p.gstin, last_bill: p.lastDate ? day(p.lastDate) : null, ...(role === 'customer' ? { owes_you: money(p.owesYou), bought: money(p.sold) } : { you_owe: money(p.youOwe), bought_from: money(p.bought) }) })) }
        }
        case 'overdue': case 'lapsed': {
          const parties = (await listParties(d, { role: 'customer', find })).filter((p) => p.active !== false)
          const sales = await register(d, { direction: 'sale' })
          const on = today()
          const contact = (p: Party) => ({ name: p.name, phone: p.phone || null, email: p.email || null })
          if (a.what === 'overdue') {
            const o = overdueCustomers(sales, parties, on)
            return {
              on: day(on), total_due: money(o.list.reduce((x, g) => x + g.due, 0)),
              items: o.list.slice(0, 30).map((g) => ({ ...contact(g.party), owes: money(g.due), bills: g.bills, oldest_bill: day(g.oldest), days_waiting: g.days, usually_pays: `${g.paidShare}% of what was billed` })),
              ...(o.cashBillsUnpaid ? { note: `${o.cashBillsUnpaid} unpaid bill(s) have no customer, so they cannot be chased.` } : {}),
            }
          }
          const days = Math.min(730, Math.max(7, Number(a.days) || 60))
          return { on: day(on), quiet_for_at_least_days: days, items: lapsedCustomers(sales, parties, on, days).slice(0, 30).map((g) => ({ ...contact(g.party), last_bill: day(g.last), days_quiet: g.quiet, bought_in_all: money(g.bought), bills: g.bills })) }
        }
        case 'staff': return { items: (await listStaff(d, find)).slice(0, 50).map((s) => ({ name: s.name, role: s.role, phone: s.phone, pay: `${money(s.payRate)} a ${s.payType === 'daily' ? 'day' : 'month'}`, still_working: s.active })) }
        case 'products': return { items: (await listItems2(d, find)).slice(0, 50).map((i) => ({ name: i.name, kind: i.kind, price: i.unitPrice, hsn_sac: i.hsn, gst_rate: i.gstRate === null ? null : `${i.gstRate}%` })) }
        case 'stock': return { items: (await stockList(d)).filter((x) => !find || x.name.toLowerCase().includes(find.toLowerCase())).slice(0, 50).map((x) => ({ name: x.name, on_hand: x.onHand, low: x.low, reorder_at: x.reorderAt, last_counted: x.counted ? day(x.counted.date) : 'never' })) }
        case 'monthly_bills': {
          const m = monthOf(today())
          return { month: m, items: (await listRepeats(d)).filter((r) => r.active).map((r) => ({ customer: r.partyName, amount: money(r.total), day: r.day, made_this_month: !!r.lastMonth && r.lastMonth >= m })) }
        }
        case 'pay': return { month: monthOf(today()), items: (await paySheet(d, monthOf(today()))).map((l) => ({ name: l.staff.name, paid: l.pay ? `${money(l.pay.net)} on ${day(l.pay.paidOn)}` : 'not yet', expected: l.expected === null ? null : money(l.expected) })) }
        default: {
          const rows = (await register(d, { direction: a.what === 'purchases' ? 'purchase' : 'sale' })).filter((r) => !find || r.partyName.toLowerCase().includes(find.toLowerCase()) || r.number.toLowerCase().includes(find.toLowerCase()))
          return { items: rows.slice(0, 50).map((r) => ({ number: r.number, kind: r.title, date: day(r.date), party: r.partyName, total: money(r.total), still_due: money(r.due) })) }
        }
      }
    },
  },
  {
    name: 'add_customer_or_supplier', title: 'Add a customer or supplier', class: 'write',
    description: 'Adds a customer or a supplier to the business records (not to a list). role: customer or supplier. gstin only when the person gives it.',
    parameters: obj({ name: { type: 'string', maxLength: 200 }, role: { type: 'string', enum: ['customer', 'supplier'] }, phone: { type: 'string', maxLength: 40 }, email: { type: 'string', maxLength: 200 }, gstin: { type: 'string', maxLength: 15 }, address: { type: 'string', maxLength: 500 } }, ['name', 'role']),
    preview: async (c, a) => {
      db(c)
      return `Add ${a.role === 'supplier' ? 'the supplier' : 'the customer'} "${str(a.name)}"${a.phone ? `, phone ${str(a.phone)}` : ''}${a.email ? `, ${str(a.email)}` : ''}${a.gstin ? `, GSTIN ${str(a.gstin)}` : ''}.`
    },
    run: async (c, a) => {
      const p = await saveParty2(db(c), null, { name: a.name, role: a.role, phone: a.phone, email: a.email, gstin: a.gstin, address: a.address })
      return { created: 'party', id: p.id, title: p.name, record: [['Name', p.name], ['Is a', p.role], ...(p.phone ? [['Phone', p.phone]] : [])], _undo: { op: 'business', table: 'party', id: p.id } satisfies UndoPlan }
    },
  },
  {
    name: 'add_product', title: 'Add a product or service', class: 'write',
    description: 'Adds a product (goods) or a service the business sells or buys, with its price. hsn (goods) or sac (services) code and gst_rate (the whole rate, e.g. 18) only as the person gives them; never guess a code or a rate.',
    parameters: obj({ name: { type: 'string', maxLength: 200 }, kind: { type: 'string', enum: ['goods', 'service'] }, price: { type: 'number' }, hsn_sac: { type: 'string', maxLength: 8 }, gst_rate: { type: 'number' } }, ['name']),
    preview: async (c, a) => {
      db(c)
      return `Add the ${a.kind === 'service' ? 'service' : 'product'} "${str(a.name)}"${a.price !== undefined ? ` at ₹${str(a.price)}` : ''}${a.hsn_sac ? `, HSN/SAC ${str(a.hsn_sac)}` : ''}${a.gst_rate !== undefined ? `, GST ${str(a.gst_rate)}%` : ''}.`
    },
    run: async (c, a) => {
      const i = await saveItem2(db(c), null, { name: a.name, kind: a.kind === 'service' ? 'service' : 'goods', unitPrice: a.price, hsn: a.hsn_sac, gstRate: a.gst_rate }, c.user.user.id)
      return { created: 'item', id: i.id, title: i.name, ...(i.rateNote ? { note: i.rateNote } : {}), _undo: { op: 'business', table: 'item', id: i.id } satisfies UndoPlan }
    },
  },
  {
    name: 'record_sale', title: 'Record a sale or a purchase', class: 'write',
    description: 'Records a sale (a bill to a customer) or a purchase (a bill from a supplier) in the business records and the books, for "Ravi ko 10 kilo cheeni 45 ke bhaav se di" or "Gupta se 50 kg cheeni li 40 ke rate se". party: the customer or supplier by name (a sale may have none: a cash sale; a purchase needs its supplier). lines: item (a product name, or words), quantity, price (leave out to use the product\'s price). paid_now: money taken or paid at once. A business registered for GST gets a tax invoice with GST worked out; otherwise a plain bill. Not for a quick bill to print or share only: that is make_bill.',
    parameters: obj({
      direction: { type: 'string', enum: ['sale', 'purchase'] }, party: { type: 'string', maxLength: 200 }, lines: { type: 'array', minItems: 1, maxItems: 30, items: LINE },
      paid_now: { type: 'number' }, paid_by: PAID_BY, date: { type: 'string', maxLength: 10 }, their_bill_no: { type: 'string', maxLength: 40 },
    }, ['lines']),
    preview: async (c, a) => {
      const { party, inp } = await billArgs(c, a)
      const reg = await registration(db(c))
      const kind = inp.direction === 'purchase' ? 'a purchase from' : reg === 'regular' ? 'a GST tax invoice to' : reg === 'composition' ? 'a bill of supply to' : 'a bill to'
      const lines = inp.lines.map((l) => `${str(l.item)}${l.quantity ? ` × ${str(l.quantity)}` : ''}${l.price ? ` at ₹${str(l.price)}` : ''}`).join('; ')
      return `Record ${kind} ${party?.name ?? 'a cash customer'}, ${day(inp.date)}: ${lines}.${inp.paidNow ? ` ${inp.direction === 'sale' ? 'Received' : 'Paid'} now: ${money(inp.paidNow)} (${inp.moneyAccount}).` : ''}${reg === 'regular' && inp.direction === 'sale' ? ' GST is worked out from the rates in your books.' : ''} It goes into your books.`
    },
    run: async (c, a) => {
      const { inp } = await billArgs(c, a)
      const b = await recordBill(db(c), inp, c.user.user.id)
      return {
        created: 'bill', id: b.id, title: `${b.title} ${b.number}`, number: b.number, party: b.partyName, total: money(b.total), paid: money(b.paid), still_due: money(b.total - b.paid),
        record: [[b.title, b.number], [b.direction === 'sale' ? 'Customer' : 'Supplier', b.partyName], ['Total', money(b.total)], ['Paid', money(b.paid)]],
        _undo: { op: 'business', table: b.kind, id: b.id, ...(b.payment ? { payment: b.payment.id } : {}) } satisfies UndoPlan,
      }
    },
  },
  {
    name: 'record_payment', title: 'Record money received or paid', class: 'write',
    description: 'Records money received from a customer (direction in) or paid to a supplier (direction out), for "Meera ne 500 diye" or "Gupta ko 2000 de diye". bill: the bill number it is for; without one it goes against their oldest unpaid bills, and any rest is kept on their account.',
    parameters: obj({ direction: { type: 'string', enum: ['in', 'out'] }, party: { type: 'string', maxLength: 200 }, amount: { type: 'number' }, bill: { type: 'string', maxLength: 40 }, paid_by: PAID_BY, date: { type: 'string', maxLength: 10 } }, ['direction', 'party', 'amount']),
    preview: async (c, a) => {
      const plan = await paymentPlan(c, a)
      return `${a.direction === 'out' ? 'Paid to' : 'Received from'} ${plan.party.name}: ${money(plan.total)} by ${plan.paidBy}.${plan.parts.map((p) => `\n- ${money(p.amount)} ${p.number ? `for ${p.number}` : 'on their account'}`).join('')}\nIt goes into your books.`
    },
    run: async (c, a) => {
      const plan = await paymentPlan(c, a)
      const ids: string[] = []
      for (const p of plan.parts) {
        ids.push((await recordPayment(db(c), { direction: plan.direction, date: plan.date, partyId: plan.party.id, amount: p.amount, moneyAccount: plan.paidBy, againstKind: p.kind, againstId: p.id, note: '' }, c.user.user.id)).id)
      }
      return { created: 'payment', title: `${money(plan.total)} ${plan.direction === 'in' ? 'from' : 'to'} ${plan.party.name}`, parts: plan.parts.map((p) => `${money(p.amount)} ${p.number ? `for ${p.number}` : 'on account'}`), _undo: { op: 'business', table: 'payment', id: ids.join(',') } satisfies UndoPlan }
    },
  },
  {
    name: 'add_staff', title: 'Add a person to the staff', class: 'write',
    description: 'Adds a person who works for the business, with their pay: pay_type monthly (salary) or daily (wage per day), pay: the amount. role: their work.',
    parameters: obj({ name: { type: 'string', maxLength: 200 }, role: { type: 'string', maxLength: 100 }, phone: { type: 'string', maxLength: 40 }, pay_type: { type: 'string', enum: ['monthly', 'daily'] }, pay: { type: 'number' }, joined_on: { type: 'string', maxLength: 10 } }, ['name']),
    preview: async (c, a) => {
      db(c)
      return `Add ${str(a.name)} to your staff${a.role ? ` as ${str(a.role)}` : ''}${a.pay !== undefined ? `, paid ₹${str(a.pay)} a ${a.pay_type === 'daily' ? 'day' : 'month'}` : ''}.`
    },
    run: async (c, a) => {
      const s = await saveStaff(db(c), null, { name: a.name, role: a.role, phone: a.phone, payType: a.pay_type ?? 'monthly', payRate: a.pay, joinedOn: a.joined_on || null }, c.user.user.id)
      return { created: 'staff', id: s.id, title: s.name, _undo: { op: 'business', table: 'staff', id: s.id } satisfies UndoPlan }
    },
  },
  {
    name: 'set_up_business', title: 'Set up the business', class: 'write',
    description: 'Sets up the business in one go from what the person told you about it: its name, kind, address, State (name or two-digit code), phone and UPI ID (printed on bills), the products and services it sells with prices (service: true for a service), the people on staff with their pay, cash in hand and in the bank today, and who owes money (owed_by) or is owed money (owed_to) today. Use it when the person describes their business to get started ("meri kirana dukaan hai Indore mein..."). Give only what the person said; ask for the address and State if they want bills to show them. Products left out: the usual ones for its kind are added. Amounts in rupees.',
    parameters: obj({
      name: { type: 'string', maxLength: 200 }, kind: { type: 'string', enum: [...BUSINESS_TYPES] }, address: { type: 'string', maxLength: 500 }, state: { type: 'string', maxLength: 60 },
      phone: { type: 'string', maxLength: 40 }, upi_id: { type: 'string', maxLength: 300 },
      products: { type: 'array', maxItems: 100, items: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, price: { type: 'number' }, service: { type: 'boolean' } }, required: ['name'], additionalProperties: false } },
      staff: { type: 'array', maxItems: 50, items: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, pay_type: { type: 'string', enum: ['monthly', 'daily'] }, pay: { type: 'number' } }, required: ['name'], additionalProperties: false } },
      cash: { type: 'number' }, bank: { type: 'number' },
      owed_by: { type: 'array', maxItems: 100, items: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, amount: { type: 'number' } }, required: ['name', 'amount'], additionalProperties: false } },
      owed_to: { type: 'array', maxItems: 100, items: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, amount: { type: 'number' } }, required: ['name', 'amount'], additionalProperties: false } },
    }),
    preview: async (c, a) => {
      db(c)
      const s = setUpArgs(a)
      const lines = [
        s.name || s.address ? `Business: ${[s.name, s.address, INDIA_STATES.find((x) => x[0] === s.stateCode)?.[1], s.phone].filter(Boolean).join(', ')}` : '',
        s.upiId ? `UPI ID on bills: ${s.upiId}` : '',
        s.products.length ? `Products and services: ${s.products.map((p) => `${p.name}${p.price ? ` ₹${p.price}` : ''}`).join(', ')}` : s.type ? 'The usual products and services for this kind of business' : '',
        s.staff.length ? `Staff: ${s.staff.map((p) => `${p.name}${p.pay ? ` ₹${p.pay} a ${p.payType === 'daily' ? 'day' : 'month'}` : ''}`).join(', ')}` : '',
        s.cash || s.bank ? `Today: cash ₹${s.cash || 0}, bank ₹${s.bank || 0}` : '',
        s.owedBy.length ? `Owe you: ${s.owedBy.map((d) => `${d.name} ₹${d.amount}`).join(', ')}` : '',
        s.owedTo.length ? `You owe: ${s.owedTo.map((d) => `${d.name} ₹${d.amount}`).join(', ')}` : '',
      ].filter(Boolean)
      if (!lines.length) throw new Error('Nothing to set up: tell me the business name, what it sells, staff or who owes money.')
      return `Set up your business:\n${lines.map((l) => `- ${l}`).join('\n')}\nOpening amounts go into your books.`
    },
    run: async (c, a) => {
      const done = await setUp(db(c), setUpArgs(a), c.user.user.id)
      return { done, note: 'Change any of it on the Business page.' }
    },
  },
  {
    name: 'pay_staff', title: 'Pay a person on the staff', class: 'write',
    description: 'Records the pay of one person for one month and puts it in the books (salaries and wages). month: YYYY-MM (default this month). days: days worked (needed for someone paid by the day). bonus and deductions (an advance taken back, leave) in rupees. Find who is still to be paid with find_in_business what=pay.',
    parameters: obj({ name: { type: 'string', maxLength: 200 }, month: { type: 'string', maxLength: 7 }, days: { type: 'number' }, bonus: { type: 'number' }, deductions: { type: 'number' }, paid_by: PAID_BY }, ['name']),
    preview: async (c, a) => {
      const { p, w } = await payArgs(c, a)
      return `Pay ${w.staff.name} for ${p.month}: ${money(w.base)}${p.days ? ` (${p.days} days)` : ''}${p.bonus ? ` + bonus ${money(p.bonus)}` : ''}${p.deductions ? ` − ${money(p.deductions)}` : ''} = ${money(w.net)}, by ${p.moneyAccount}. It goes into your books.`
    },
    run: async (c, a) => {
      const { p } = await payArgs(c, a)
      const r = await recordPay(db(c), p, c.user.user.id)
      return { created: 'pay', id: r.id, title: `Pay of ${r.name} for ${r.month}`, net: money(r.net), _undo: { op: 'business', table: 'pay', id: r.id } satisfies UndoPlan }
    },
  },
]

/** the set_up_business arguments as the service wants them; a State by name or by its two-digit code */
function setUpArgs(a: Record<string, unknown>): SetUpIn {
  const list = <T,>(v: unknown, f: (o: Record<string, unknown>) => T | null): T[] => (Array.isArray(v) ? v : []).slice(0, 100).map((x) => f((x ?? {}) as Record<string, unknown>)).filter((x): x is T => x !== null)
  const st = str(a.state).trim().toLowerCase()
  const state = INDIA_STATES.find(([code, name, , live]) => live && (code === st.padStart(2, '0') || name.toLowerCase() === st))
  const amount = (v: unknown) => (v === undefined || v === null || v === '' ? '' : String(v))
  return {
    name: str(a.name).trim().slice(0, 200), address: str(a.address).trim().slice(0, 500), stateCode: state?.[0] ?? '', phone: str(a.phone).trim().slice(0, 40), upiId: str(a.upi_id).replace(/\s+/g, '').slice(0, 300),
    type: (BUSINESS_TYPES as readonly string[]).includes(str(a.kind)) ? str(a.kind) : '',
    products: list(a.products, (o) => (str(o.name).trim() ? { name: str(o.name).trim().slice(0, 200), kind: o.service === true ? 'service' as const : 'goods' as const, ...(amount(o.price) ? { price: amount(o.price) } : {}) } : null)),
    staff: list(a.staff, (o) => (str(o.name).trim() ? { name: str(o.name).trim().slice(0, 200), payType: o.pay_type === 'daily' ? 'daily' as const : 'monthly' as const, pay: amount(o.pay) } : null)),
    cash: amount(a.cash), bank: amount(a.bank),
    owedBy: list(a.owed_by, (o) => (str(o.name).trim() && amount(o.amount) ? { name: str(o.name).trim().slice(0, 200), amount: amount(o.amount) } : null)),
    owedTo: list(a.owed_to, (o) => (str(o.name).trim() && amount(o.amount) ? { name: str(o.name).trim().slice(0, 200), amount: amount(o.amount) } : null)),
  }
}

async function payArgs(c: ToolContext, a: Record<string, unknown>) {
  const s = await findStaff(db(c), str(a.name))
  const p = readPay({ employeeId: s.id, month: a.month || undefined, days: a.days, bonus: a.bonus, deductions: a.deductions, moneyAccount: a.paid_by ?? 'cash' })
  return { p, w: await workOutPay(db(c), p) }
}

/** a payment split over the party's unpaid bills, oldest first (or the bill named); what is left goes on account */
async function paymentPlan(c: ToolContext, a: Record<string, unknown>) {
  const direction = a.direction === 'out' ? 'out' as const : 'in' as const
  const party = await findParty(db(c), str(a.party), direction === 'in' ? 'customer' : 'supplier')
  const total = Math.round(Number(a.amount) * 100)
  if (!Number.isFinite(total) || total <= 0) throw new Error('The amount is more than zero.')
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(a.date)) ? str(a.date) : today()
  let open = (await register(db(c), { direction: direction === 'in' ? 'sale' : 'purchase', partyId: party.id })).filter((r) => r.due > 0).sort((x, y) => x.date.localeCompare(y.date) || x.number.localeCompare(y.number))
  if (str(a.bill)) {
    open = open.filter((r) => r.number.toLowerCase() === str(a.bill).toLowerCase())
    if (!open.length) throw new Error(`${party.name} has no unpaid bill ${str(a.bill)}.`)
  }
  const parts: { amount: number; kind: 'bill' | 'gst' | null; id: string | null; number: string | null }[] = []
  let left = total
  for (const r of open) {
    if (left <= 0) break
    const take = Math.min(left, r.due)
    parts.push({ amount: take, kind: r.kind, id: r.id, number: r.number })
    left -= take
  }
  if (left > 0) {
    if (str(a.bill)) throw new Error(`Only ${money(open[0].due)} is still due on ${open[0].number}.`)
    parts.push({ amount: left, kind: null, id: null, number: null })
  }
  return { direction, party, total, parts, date, paidBy: (a.paid_by === 'bank' ? 'bank' : 'cash') as MoneyAccount }
}
