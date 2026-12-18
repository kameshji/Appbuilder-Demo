/**
 * The business core of PA Studio against the sandbox PostgreSQL:
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/business
 * Not there in the suite. In Personal: customers, suppliers and starter items; a plain bill with part paid now, the rest
 * later; purchases from two suppliers (who is cheaper); staff paid by the month and by the day; the summary; what is
 * refused; then a GST-registered business whose sale is the ledger's tax invoice.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { runInEnvironment } from '../env-context.ts'
import { toolByName, type ToolContext } from '../assistant/tools.ts'
import { undoBusiness } from './service.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/business integration] ${SKIP_PG}\n`)

type Res = { status: number; data: any }
const ok = (r: Res) => { expect([r.status, r.data?.error?.message], JSON.stringify(r.data).slice(0, 400)).toEqual([200, undefined]); return r.data }
const fails = (r: Res, status: number, msg?: RegExp) => { expect(r.status, JSON.stringify(r.data).slice(0, 300)).toBe(status); if (msg) expect(r.data?.error?.message).toMatch(msg) }
const today = new Date().toISOString().slice(0, 10)
const month = today.slice(0, 7)

describe.skipIf(!PG_URL)('the suite has no business pages', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('biz0') }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)
  it('every business route answers 404', async () => {
    const routes = h.app.router.routes().filter((r) => r.pattern.startsWith('/business'))
    expect(routes.length).toBeGreaterThan(20)
    for (const r of routes) {
      const res = await h.admin.req(r.method, r.pattern.replace(/:kind/, 'bill').replace(/:id/, 'x'), r.method === 'GET' ? undefined : { name: 'x' })
      expect([res.status, res.data?.error?.code], r.key).toEqual([404, 'not-found'])
    }
  })
})

describe.skipIf(!PG_URL)('a business not registered for GST (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  const ids: Record<string, string> = {}
  beforeAll(async () => { p = await startPersonalHarness('biz1', 'free'); h = p.h }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  it('starts with nothing; adds customers, suppliers and the starter items of a shop', async () => {
    const s = ok(await h.admin.get('/business/state'))
    expect(s).toMatchObject({ registration: 'unregistered', booksReady: false, counts: { staff: 0, customers: 0, suppliers: 0, items: 0 } })
    expect(s.notice).toMatch(/accountant/)
    ids.ravi = ok(await h.admin.post('/business/parties', { name: 'Ravi Kumar', phone: '98260 11111', email: 'Ravi@Example.test' })).party.id
    ids.meera = ok(await h.admin.post('/business/parties', { name: 'Meera Stores', phone: '98260 22222' })).party.id
    ids.gupta = ok(await h.admin.post('/business/parties', { name: 'Gupta Wholesale', role: 'supplier' })).party.id
    ids.jain = ok(await h.admin.post('/business/parties', { name: 'Jain Traders', role: 'supplier' })).party.id
    fails(await h.admin.post('/business/parties', { name: 'X', email: 'not-mail' }), 422, /not an e-mail/)
    expect(ok(await h.admin.get('/business/parties?role=customer')).items.map((x: any) => x.name)).toEqual(['Meera Stores', 'Ravi Kumar'])
    expect(ok(await h.admin.get('/business/parties?find=ravi')).items[0]).toMatchObject({ email: 'ravi@example.test', phone: '98260 11111' })

    const starter = ok(await h.admin.get('/business/starter?type=shop')).items
    expect(starter.length).toBeGreaterThan(5)
    expect(ok(await h.admin.post('/business/starter', { items: starter })).added).toBe(starter.length)
    expect(ok(await h.admin.post('/business/starter', { items: starter })).added).toBe(0)
    const sugar = ok(await h.admin.get('/business/items?find=sugar')).items[0]
    ids.sugar = ok(await h.admin.patch(`/business/items/${sugar.id}`, { unitPrice: '45' })).item.id
    fails(await h.admin.post('/business/items', { name: 'Ghee', gstRate: '12' }), 422, /HSN/)
  })

  it('a plain bill, part paid now and the rest later; the books agree', async () => {
    const bill = ok(await h.admin.post('/business/bills', { partyId: ids.ravi, lines: [{ item: 'Sugar', quantity: '10' }, { description: 'Bag', quantity: 2, price: '5.50' }], paidNow: '200', moneyAccount: 'cash' })).bill
    expect(bill).toMatchObject({ kind: 'bill', direction: 'sale', partyName: 'Ravi Kumar', total: 46100, paid: 20000, title: 'Bill' })
    expect(bill.number).toMatch(/^BILL\/\d\d-\d\d\/00001$/)
    ids.bill1 = bill.id
    expect(ok(await h.admin.get('/business/state'))).toMatchObject({ booksReady: true })
    const lines = ok(await h.admin.get(`/business/bills/bill/${bill.id}/lines`)).lines
    expect(lines).toEqual([{ description: 'Sugar', quantity: '10', unitPrice: '45.00', amount: 45000 }, { description: 'Bag', quantity: '2', unitPrice: '5.50', amount: 1100 }])
    let row = ok(await h.admin.get('/business/bills?direction=sale')).items[0]
    expect(row).toMatchObject({ total: 46100, paid: 20000, due: 26100 })
    fails(await h.admin.post('/business/payments', { againstId: bill.id, amount: '300' }), 422, /Only ₹261 is still due/)
    fails(await h.admin.post(`/business/bills/bill/${bill.id}/cancel`, {}), 409, /Take that payment back/)
    ids.pay2 = ok(await h.admin.post('/business/payments', { againstId: bill.id, amount: '261', moneyAccount: 'bank' })).payment.id
    row = ok(await h.admin.get('/business/bills?direction=sale')).items[0]
    expect(row.due).toBe(0)
    expect(ok(await h.admin.get('/business/parties?find=ravi')).items[0]).toMatchObject({ owesYou: 0, sold: 46100 })
    // a second sale to Meera, not paid: she owes it
    ok(await h.admin.post('/business/bills', { partyId: ids.meera, lines: [{ item: 'Sugar', quantity: 2 }] }))
    expect(ok(await h.admin.get('/business/parties?find=meera')).items[0].owesYou).toBe(9000)
    // a sale without a price for an item without one is refused
    fails(await h.admin.post('/business/bills', { lines: [{ item: 'Rice' }] }), 422, /give the price of Rice/)
    // the books: sales 461 + 90 = 551 of income
    const pl = ok(await h.admin.get(`/accounts/reports/profit-loss?from=${today.slice(0, 8)}01&to=${today}`))
    expect(pl.totalIncome ?? pl.report?.totalIncome).toBe(55100)
  })

  it('purchases from two suppliers: who sells cheaper', async () => {
    fails(await h.admin.post('/business/bills', { direction: 'purchase', lines: [{ item: 'Sugar', quantity: 1, price: 40 }] }), 422, /supplier/)
    const b1 = ok(await h.admin.post('/business/bills', { direction: 'purchase', partyId: ids.gupta, ref: 'G-77', lines: [{ item: 'Sugar', quantity: 50, price: '40' }] })).bill
    expect(b1).toMatchObject({ number: expect.stringMatching(/^PB\//), total: 200000 })
    ok(await h.admin.post('/business/bills', { direction: 'purchase', partyId: ids.jain, lines: [{ item: 'Sugar', quantity: 50, price: '38.50' }], paidNow: '1925', moneyAccount: 'bank' }))
    expect(ok(await h.admin.get('/business/parties?find=gupta')).items[0].youOwe).toBe(200000)
  })

  it('staff paid by the month and by the day; one pay per month; a pay taken back', async () => {
    ids.sunil = ok(await h.admin.post('/business/staff', { name: 'Sunil', role: 'Helper', payType: 'monthly', payRate: '12000', joinedOn: '2026-01-10' })).staff.id
    ids.kavita = ok(await h.admin.post('/business/staff', { name: 'Kavita', role: 'Packing', payType: 'daily', payRate: '500' })).staff.id
    let sheet = ok(await h.admin.get(`/business/pay?month=${month}`)).items
    expect(sheet.map((l: any) => [l.staff.name, l.pay, l.expected])).toEqual([['Kavita', null, null], ['Sunil', null, 1200000]])
    fails(await h.admin.post('/business/pay', { employeeId: ids.kavita, month }), 422, /how many days/)
    const k = ok(await h.admin.post('/business/pay', { employeeId: ids.kavita, month, days: '12.5', bonus: '100' })).pay
    expect(k).toMatchObject({ base: 625000, bonus: 10000, net: 635000 })
    const s1 = ok(await h.admin.post('/business/pay', { employeeId: ids.sunil, month, deductions: '2000', moneyAccount: 'bank', notes: 'advance taken back' })).pay
    expect(s1.net).toBe(1000000)
    fails(await h.admin.post('/business/pay', { employeeId: ids.sunil, month }), 409, /paid for .* already/)
    fails(await h.admin.post('/business/pay', { employeeId: ids.sunil, month: '2026-13' }), 422)
    ok(await h.admin.post(`/business/pay/${s1.id}/undo`, {}))
    sheet = ok(await h.admin.get(`/business/pay?month=${month}`)).items
    expect(sheet.find((l: any) => l.staff.name === 'Sunil').pay).toBeNull()
    // someone who was paid is marked as left, never deleted
    expect(ok(await h.admin.req('DELETE', `/business/staff/${ids.kavita}`)).result).toBe('left')
    const extra = ok(await h.admin.post('/business/staff', { name: 'Typo person' })).staff.id
    expect(ok(await h.admin.req('DELETE', `/business/staff/${extra}`)).result).toBe('removed')
  })

  it('the summary: money in and out, who owes, pay due, hero customers, the cheaper supplier', async () => {
    const s = ok(await h.admin.get('/business/summary')).summary
    expect(s).toMatchObject({ sales: 55100, purchases: 392500, moneyIn: 46100, moneyOut: 192500 + 635000, pay: 635000, toCome: 9000 })
    expect(s.toGo).toBe(200000 + 1200000) // Gupta's bill and Sunil's pay this month
    expect(s.owedBy).toEqual([expect.objectContaining({ name: 'Meera Stores', due: 9000, bills: 1 })])
    expect(s.payDue).toEqual([{ staffId: ids.sunil, name: 'Sunil', expected: 1200000 }])
    expect(s.heroes.map((x: any) => [x.name, x.total, x.paidShare])).toEqual([['Ravi Kumar', 46100, 100], ['Meera Stores', 9000, 0]])
    expect(s.bestRates).toEqual([{ item: 'Sugar', cheapest: 'Jain Traders', offers: [{ supplier: 'Jain Traders', avgPrice: '38.50', times: 1 }, { supplier: 'Gupta Wholesale', avgPrice: '40.00', times: 1 }] }])
    expect(s.topItems[0]).toMatchObject({ item: 'Sugar', amount: 54000 })
    expect(typeof s.profit).toBe('number')
  })

  it('the assistant: reads the summary, records a sale and a payment, pays staff; each shown first and undone', async () => {
    const c = { services: h.app.services, db: h.app.services.state.db!, user: { user: { id: 'u_owner' } } } as unknown as ToolContext
    const inEnv = <T>(f: () => Promise<T>) => runInEnvironment('default', f)
    const text = (p: unknown) => String(typeof p === 'string' ? p : (p as { text: string }).text)
    const run = async (name: string, args: Record<string, unknown>) => inEnv(() => toolByName(name)!.run(c, args)) as Promise<any>
    const preview = async (name: string, args: Record<string, unknown>) => text(await inEnv(() => toolByName(name)!.preview!(c, args)))
    const sum = await run('business_summary', {})
    expect(sum.owed_by).toEqual([expect.stringMatching(/^Meera Stores: ₹90 \(1 bill, oldest /)])
    expect(sum.cheaper_supplier).toEqual(['Sugar: Jain Traders ₹38.50, Gupta Wholesale ₹40.00 (cheapest: Jain Traders)'])
    expect(sum.best_customers[0]).toMatch(/^Ravi Kumar: ₹461 in 1 bill, 100% paid$/)
    expect((await run('find_in_business', { what: 'customers', find: 'meera' })).items[0]).toMatchObject({ name: 'Meera Stores', owes_you: '₹90' })
    // a sale: shown first, then recorded; a name that fits no customer is refused
    const args = { party: 'meera', lines: [{ item: 'sugar', quantity: 3 }], paid_now: 35 }
    expect(await preview('record_sale', args)).toMatch(/^Record a bill to Meera Stores, .*: sugar × 3\. Received now: ₹35 \(cash\)\. It goes into your books\.$/)
    await expect(inEnv(() => toolByName('record_sale')!.preview!(c, { party: 'Zubin', lines: [{ item: 'sugar' }] }))).rejects.toThrow(/no customer called "Zubin"/)
    const sale = await run('record_sale', args)
    expect(sale).toMatchObject({ party: 'Meera Stores', total: '₹135', paid: '₹35', still_due: '₹100' })
    // money from Meera goes against her oldest bill first, the rest against the next
    expect(await preview('record_payment', { direction: 'in', party: 'Meera', amount: 150 })).toBe(`Received from Meera Stores: ₹150 by cash.\n- ₹90 for ${(await run('find_in_business', { what: 'bills', find: 'meera' })).items.at(-1).number}\n- ₹60 for ${sale.number}\nIt goes into your books.`)
    const got = await run('record_payment', { direction: 'in', party: 'Meera', amount: 150 })
    expect(ok(await h.admin.get('/business/parties?find=meera')).items[0].owesYou).toBe(4000)
    // Undo takes the money back, then the sale
    await inEnv(() => undoBusiness(c.db, { kind: 'payment', id: got._undo.id }, 'u_owner'))
    expect(ok(await h.admin.get('/business/parties?find=meera')).items[0].owesYou).toBe(9000 + 10000)
    await inEnv(() => undoBusiness(c.db, { kind: 'bill', id: sale._undo.id, payment: sale._undo.payment }, 'u_owner'))
    expect(ok(await h.admin.get('/business/parties?find=meera')).items[0].owesYou).toBe(9000)
    // staff and pay
    const asha = await run('add_staff', { name: 'Asha', role: 'Cashier', pay_type: 'monthly', pay: 9000 })
    expect(await preview('pay_staff', { name: 'asha', bonus: 500, deductions: 1000, paid_by: 'bank' })).toBe(`Pay Asha for ${month}: ₹9,000 + bonus ₹500 − ₹1,000 = ₹8,500, by bank. It goes into your books.`)
    const paid = await run('pay_staff', { name: 'asha', bonus: 500, deductions: 1000, paid_by: 'bank' })
    expect(paid.net).toBe('₹8,500')
    await inEnv(() => undoBusiness(c.db, { kind: 'pay', id: paid._undo.id }, 'u_owner'))
    await inEnv(() => undoBusiness(c.db, { kind: 'staff', id: asha._undo.id }, 'u_owner'))
    expect(ok(await h.admin.get('/business/staff?find=asha')).items).toEqual([])
    // a product added by the assistant and undone is gone; a customer already billed is only switched off
    const ghee = await run('add_product', { name: 'Ghee', price: 550 })
    await inEnv(() => undoBusiness(c.db, { kind: 'item', id: ghee._undo.id }, 'u_owner'))
    expect(ok(await h.admin.get('/business/items?find=ghee')).items).toEqual([])
    await inEnv(() => undoBusiness(c.db, { kind: 'party', id: ids.meera }, 'u_owner'))
    expect(ok(await h.admin.get('/business/parties?find=meera')).items[0].active).toBe(false)
  })

  it('a bill with its money taken back can be cancelled; it leaves the register', async () => {
    ok(await h.admin.post(`/business/payments/${ids.pay2}/undo`, {}))
    fails(await h.admin.post(`/business/payments/${ids.pay2}/undo`, {}), 409)
    const pays = ok(await h.admin.get('/business/payments')).items.filter((x: any) => x.againstId === ids.bill1)
    for (const x of pays) ok(await h.admin.post(`/business/payments/${x.id}/undo`, {}))
    ok(await h.admin.post(`/business/bills/bill/${ids.bill1}/cancel`, { reason: 'wrong customer' }))
    expect(ok(await h.admin.get('/business/bills?direction=sale')).items.some((x: any) => x.id === ids.bill1)).toBe(false)
    fails(await h.admin.post(`/business/bills/bill/${ids.bill1}/cancel`, {}), 409, /already/)
  })
})

describe.skipIf(!PG_URL)('a GST-registered business (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  beforeAll(async () => { p = await startPersonalHarness('biz2', 'free'); h = p.h }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  it('its sale is the ledger\'s tax invoice, with the rate the owner entered; payment marks it paid', async () => {
    fails(await h.admin.post('/business/start', { legalName: 'Asha Pumps', address: 'Indore', stateCode: '23', regType: 'regular', gstin: '27ABCDE1234F1Z5' }), 422, /starts with 27/)
    const st = ok(await h.admin.post('/business/start', { legalName: 'Asha Pumps', address: '12 Industrial Area, Indore', stateCode: '23', regType: 'regular', gstin: '23ABCDE1234F1Z5' }))
    expect(st.registration).toBe('regular')
    const pump = ok(await h.admin.post('/business/items', { name: 'Monoblock pump', kind: 'goods', hsn: '84137010', unitPrice: '1000', gstRate: '18' })).item
    expect(pump.gstRate).toBe('18')
    // a second item under the same code keeps the rate there; a different rate is said, not saved
    const again = ok(await h.admin.post('/business/items', { name: 'Pump 2 HP', kind: 'goods', hsn: '84137010', gstRate: '12' })).item
    expect([again.gstRate, again.rateNote]).toEqual(['18', expect.stringMatching(/already has the rate 18%/)])
    fails(await h.admin.post('/business/items', { name: 'Odd', hsn: '1234', gstRate: '0.001' }), 422, /equal CGST and SGST/)
    const cust = ok(await h.admin.post('/business/parties', { name: 'Bhopal Traders', gstin: '23AAAAA0000A1Z5', address: 'MP Nagar, Bhopal' })).party
    fails(await h.admin.post('/business/bills', { partyId: cust.id, lines: [{ description: 'Something not listed', price: 10 }] }), 422, /not in your products/)
    const bill = ok(await h.admin.post('/business/bills', { partyId: cust.id, lines: [{ item: 'Monoblock pump', quantity: 2 }], paidNow: '1000' })).bill
    expect(bill).toMatchObject({ kind: 'gst', title: 'Tax invoice', total: 236000, paid: 100000 })
    const doc = ok(await h.admin.get(`/accounts/documents/${bill.id}`)).item ?? ok(await h.admin.get(`/accounts/documents/${bill.id}`)).document
    expect(doc).toMatchObject({ state: 'issued', paymentStatus: 'part-paid' })
    expect(doc.totals).toMatchObject({ taxable: 200000, cgst: 18000, sgst: 18000, igst: 0 })
    ok(await h.admin.post('/business/payments', { againstKind: 'gst', againstId: bill.id, amount: '1360' }))
    const after = ok(await h.admin.get(`/accounts/documents/${bill.id}`))
    expect((after.item ?? after.document).paymentStatus).toBe('paid')
    expect(ok(await h.admin.get('/business/summary')).summary).toMatchObject({ sales: 236000, moneyIn: 236000, toCome: 0 })

    // printed: the business and the customer, the rate on each line, the taxes, the accountant notice
    const pr = ok(await h.admin.get(`/business/bills/gst/${bill.id}/print`)).bill
    expect(pr).toMatchObject({ title: 'Tax invoice', business: { name: 'Asha Pumps', gstin: '23ABCDE1234F1Z5' }, party: { name: 'Bhopal Traders', gstin: '23AAAAA0000A1Z5' }, totals: { cgst: 18000, sgst: 18000, total: 236000 }, paid: 236000, due: 0 })
    expect(pr.lines[0]).toMatchObject({ description: 'Monoblock pump', hsn: '84137010', gstRate: '18', amount: 200000 })
    expect(pr.notice).toMatch(/accountant/)
  })
})

describe.skipIf(!PG_URL)('day one: details on the bill, opening balances, a printed bill (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  beforeAll(async () => { p = await startPersonalHarness('biz3', 'free'); h = p.h }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  it('the name, UPI ID and logo; what is refused', async () => {
    ok(await h.admin.post('/business/start', { legalName: 'Sharma Kirana', address: 'Rajwada, Indore', stateCode: '23', regType: 'unregistered', phone: '98260 00000' }))
    fails(await h.admin.post('/business/extra', { upiId: 'not a upi' }), 422, /not a UPI ID/)
    fails(await h.admin.post('/business/extra', { logo: 'data:text/html;base64,PGI+' }), 422, /PNG, JPEG or WebP/)
    const logo = 'data:image/png;base64,iVBORw0KGgo='
    expect(ok(await h.admin.post('/business/extra', { upiId: 'sharma.kirana@okaxis', logo })).extra).toEqual({ upiId: 'sharma.kirana@okaxis', logo })
    expect(ok(await h.admin.post('/business/extra', { upiId: '' })).extra).toEqual({ upiId: '', logo })
    ok(await h.admin.post('/business/extra', { upiId: 'sharma.kirana@okaxis' }))
    expect(ok(await h.admin.get('/business/state'))).toMatchObject({ extra: { upiId: 'sharma.kirana@okaxis' }, counts: { bills: 0, payments: 0, pay: 0 } })
  })

  it('opening balances: cash and bank once, who owes and whom you owe; they are owed, not sold', async () => {
    ok(await h.admin.post('/business/parties', { name: 'Ravi Kumar', phone: '98260 11111' }))
    fails(await h.admin.post('/business/opening', { owedBy: [{ name: '', amount: '10' }] }), 422, /name/)
    fails(await h.admin.post('/business/opening', { owedBy: [{ name: 'X', amount: '0' }] }), 422, /more than zero/)
    const o = ok(await h.admin.post('/business/opening', {
      cash: '5000', bank: '20000',
      owedBy: [{ name: 'ravi kumar', amount: '1200' }, { name: 'Meena Devi', phone: '98260 33333', amount: '800' }],
      owedTo: [{ name: 'Gupta Wholesale', amount: '3000' }, { name: '', amount: '' }],
    })).opening
    expect(o).toEqual({ cash: 500000, bank: 2000000, owedBy: 2, owedTo: 1 })
    fails(await h.admin.post('/business/opening', { cash: '1' }), 409, /set on/)

    const parties = ok(await h.admin.get('/business/parties')).items
    expect(parties.map((x: any) => [x.name, x.role, x.owesYou, x.youOwe, x.sold])).toEqual([
      ['Gupta Wholesale', 'supplier', 0, 300000, 0], ['Meena Devi', 'customer', 80000, 0, 0], ['Ravi Kumar', 'customer', 120000, 0, 0],
    ])
    const s = ok(await h.admin.get('/business/summary')).summary
    expect(s).toMatchObject({ sales: 0, purchases: 0, toCome: 200000, toGo: 300000, heroes: [] })
    expect(s.owedBy.map((x: any) => x.name)).toEqual(['Ravi Kumar', 'Meena Devi'])
    const reg = ok(await h.admin.get('/business/bills')).items
    expect(reg.every((r: any) => r.opening && r.title === 'Opening balance' && /^OB\//.test(r.number))).toBe(true)

    // money against an opening balance clears it
    const ravi = reg.find((r: any) => r.partyName === 'Ravi Kumar')
    ok(await h.admin.post('/business/payments', { againstKind: 'bill', againstId: ravi.id, amount: '1200' }))
    expect(ok(await h.admin.get('/business/summary')).summary).toMatchObject({ toCome: 80000, moneyIn: 120000 })
    expect(ok(await h.admin.get('/business/state')).counts).toMatchObject({ bills: 0, payments: 1 })
  })

  it('a printed bill: the business with its UPI ID, the customer, the lines, what is due', async () => {
    const bill = ok(await h.admin.post('/business/bills', { partyName: 'Ravi Kumar', partyId: ok(await h.admin.get('/business/parties?find=Ravi')).items[0].id, lines: [{ description: 'Sugar', quantity: 3, price: 45 }], paidNow: '35' })).bill
    const pr = ok(await h.admin.get(`/business/bills/bill/${bill.id}/print`)).bill
    expect(pr).toMatchObject({
      title: 'Bill', direction: 'sale', opening: false, cancelled: false,
      business: { name: 'Sharma Kirana', address: 'Rajwada, Indore', phone: '98260 00000', upiId: 'sharma.kirana@okaxis', gstin: '' },
      party: { name: 'Ravi Kumar', phone: '98260 11111' }, totals: { total: 13500, cgst: 0 }, paid: 3500, due: 10000, notice: null,
    })
    expect(pr.lines).toEqual([{ description: 'Sugar', hsn: '', quantity: '3', unitPrice: '45.00', amount: 13500, gstRate: '' }])
    fails(await h.admin.get('/business/bills/bill/nope/print'), 404)
    expect(ok(await h.admin.get('/business/state')).counts).toMatchObject({ bills: 1 })
  })
})

describe.skipIf(!PG_URL)('moving in: a sample, set up by the assistant, import from a sheet (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  beforeAll(async () => { p = await startPersonalHarness('biz4', 'free'); h = p.h }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  it('a sample business to look around in, then removed in one step', async () => {
    ok(await h.admin.post('/business/sample', {}))
    const s = ok(await h.admin.get('/business/state'))
    expect(s).toMatchObject({ sample: true, business: { legalName: 'Sharma Kirana Store (sample)' }, extra: { upiId: 'sharma.kirana@okaxis' }, counts: { customers: 4, suppliers: 2, staff: 2, pay: 1 } })
    expect(s.counts.bills).toBe(10)
    const sum = ok(await h.admin.get(`/business/summary?from=${new Date(Date.now() - 70 * 864e5).toISOString().slice(0, 10)}`)).summary
    expect(sum.owedBy.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Ravi Kumar', 'Anil Joshi']))
    expect(sum.bestRates[0]).toMatchObject({ item: 'Sugar', cheapest: 'Jain Traders' })
    fails(await h.admin.post('/business/sample', {}), 409, /entries already/)

    ok(await h.admin.post('/business/sample/remove', {}))
    const after = ok(await h.admin.get('/business/state'))
    expect(after).toMatchObject({ sample: false, business: null, extra: { upiId: '' }, counts: { customers: 0, suppliers: 0, staff: 0, items: 0, bills: 0, payments: 0, pay: 0 } })
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_led_journals`))[0]!.n).toBe(0)
    fails(await h.admin.post('/business/sample/remove', {}), 409, /not the sample/)
  })

  it('the assistant sets up the business from what the person said; shown first', async () => {
    const c = { services: h.app.services, db: h.app.services.state.db!, user: { user: { id: 'u_owner' } } } as unknown as ToolContext
    const inEnv = <T>(f: () => Promise<T>) => runInEnvironment('default', f)
    const tool = toolByName('set_up_business')!
    const args = {
      name: 'Verma Furniture', kind: 'workshop', address: 'Sector 5, Bhilai', state: 'Chhattisgarh', upi_id: 'verma@oksbi',
      products: [{ name: 'Dining table', price: 18000 }, { name: 'Polish work', price: 2500, service: true }],
      staff: [{ name: 'Raju', pay_type: 'daily', pay: 700 }], cash: 15000, owed_by: [{ name: 'Mrs Kapoor', amount: 9000 }],
    }
    const pv = String(await inEnv(() => tool.preview!(c, args)))
    expect(pv).toMatch(/Business: Verma Furniture, Sector 5, Bhilai, Chhattisgarh/)
    expect(pv).toMatch(/Dining table ₹18000, Polish work ₹2500/)
    expect(pv).toMatch(/Staff: Raju ₹700 a day/)
    expect(pv).toMatch(/Owe you: Mrs Kapoor ₹9000/)
    await expect(inEnv(() => tool.preview!(c, {}))).rejects.toThrow(/Nothing to set up/)
    const r = await inEnv(() => tool.run(c, args)) as any
    expect(r.done).toEqual(['Business: Verma Furniture, Sector 5, Bhilai', 'UPI ID: verma@oksbi', '2 products and services', 'Staff: Raju', 'Opening balances'])
    const s = ok(await h.admin.get('/business/state'))
    expect(s).toMatchObject({ business: { legalName: 'Verma Furniture', stateCode: '22' }, counts: { customers: 1, staff: 1, items: 2 } })
    expect(ok(await h.admin.get('/business/items')).items.find((i: any) => i.name === 'Polish work')).toMatchObject({ kind: 'service', unitPrice: '2500.00' })
    // the sample cannot go over a business that has entries
    fails(await h.admin.post('/business/sample', {}), 409)
  })

  it('reads a CSV and imports customers with what they owe; names there already are skipped', async () => {
    const csv = 'Customer name,Mobile,Baaki\r\nMrs Kapoor,98000 00001,500\r\nAmit Shah,98000 00002,1200\r\n,98000 00003,\r\nNeha Gupta,,abc\r\nRohan,98000 00004,\r\n'
    const read = ok(await h.admin.post('/business/import/read', { fileName: 'khata.csv', data: Buffer.from(csv).toString('base64') }))
    expect(read.headers).toEqual(['Customer name', 'Mobile', 'Baaki'])
    expect(read.records).toHaveLength(5)
    fails(await h.admin.post('/business/import/read', { fileName: 'x.pdf', data: Buffer.from('x').toString('base64') }), 422, /Excel/)
    const rows = read.records.map((r: any) => ({ name: r['Customer name'], phone: r.Mobile, owes: r.Baaki }))
    const res = ok(await h.admin.post('/business/import', { what: 'customers', rows })).result
    expect(res).toMatchObject({ added: 2, skipped: ['Mrs Kapoor'], owed: 120000 })
    expect(res.problems.map((x: any) => x.row)).toEqual([3, 4])
    const ps = ok(await h.admin.get('/business/parties?role=customer')).items
    expect(ps.find((x: any) => x.name === 'Amit Shah')).toMatchObject({ phone: '98000 00002', owesYou: 120000 })

    const items = ok(await h.admin.post('/business/import', { what: 'products', rows: [{ name: 'Sofa set', price: '₹32,000' }, { name: 'Carving', kind: 'Service' }, { name: 'Dining table' }] })).result
    expect(items).toMatchObject({ added: 2, skipped: ['Dining table'], problems: [] })
    expect(ok(await h.admin.get('/business/items?find=sofa')).items[0]).toMatchObject({ unitPrice: '32000.00', kind: 'goods' })
  })
})

describe.skipIf(!PG_URL)('staying with the owner: stock, monthly bills, reminders, Tally (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  beforeAll(async () => { p = await startPersonalHarness('biz5', 'free'); h = p.h }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  it('stock: purchases add, sales take away, a count corrects it, a reorder level flags it', async () => {
    ok(await h.admin.post('/business/start', { legalName: 'Gupta Store', address: 'Indore', stateCode: '23' }))
    const sup = ok(await h.admin.post('/business/parties', { name: 'Jain Traders', role: 'supplier' })).party
    const sugar = ok(await h.admin.post('/business/items', { name: 'Sugar', kind: 'goods', unitPrice: '45' })).item
    ok(await h.admin.post('/business/items', { name: 'Delivery', kind: 'service', unitPrice: '30' }))
    ok(await h.admin.post('/business/bills', { direction: 'purchase', partyId: sup.id, date: '2026-12-01', lines: [{ item: 'Sugar', quantity: '50', price: '40' }] }))
    ok(await h.admin.post('/business/bills', { direction: 'sale', date: '2026-12-02', lines: [{ item: 'Sugar', quantity: '8' }] }))
    let st = ok(await h.admin.get('/business/stock')).items
    expect(st).toEqual([expect.objectContaining({ name: 'Sugar', onHand: '42', bought: '50', sold: '8', counted: null, low: false })])
    const ch = ok(await h.admin.post('/business/stock/count', { date: '2026-12-02', counts: [{ itemId: sugar.id, counted: '40' }] })).changes
    expect(ch).toEqual([{ item: 'Sugar', expected: '42', counted: '40' }])
    ok(await h.admin.post('/business/bills', { direction: 'sale', date: '2026-12-03', lines: [{ item: 'Sugar', quantity: '35' }] }))
    ok(await h.admin.post('/business/stock/reorder', { itemId: sugar.id, at: 10 }))
    st = ok(await h.admin.get('/business/stock')).items
    expect(st[0]).toMatchObject({ onHand: '5', counted: { date: '2026-12-02', qty: '40' }, reorderAt: '10', low: true })
    fails(await h.admin.post('/business/stock/count', { counts: [{ itemId: sugar.id, counted: 'lots' }] }), 422, /not a number/)
  })

  it('monthly bills: made once a month for each customer, with this month\'s quantities', async () => {
    const tenant = ok(await h.admin.post('/business/parties', { name: 'Mr Sinha', role: 'customer', phone: '98000 11111' })).party
    const milk = ok(await h.admin.post('/business/parties', { name: 'Mrs Rao', role: 'customer' })).party
    const r1 = ok(await h.admin.post('/business/repeats', { partyId: tenant.id, day: 5, lines: [{ item: 'Monthly rent', quantity: '1', price: '8000' }] })).item
    const r2 = ok(await h.admin.post('/business/repeats', { partyId: milk.id, day: 28, lines: [{ item: 'Milk (litre)', quantity: '30', price: '60' }] })).item
    expect(r1).toMatchObject({ partyName: 'Mr Sinha', total: 800000, lastMonth: null })
    fails(await h.admin.post('/business/repeats', { partyId: tenant.id, day: 31, lines: [{ item: 'x' }] }), 422, /1 to 28/)
    expect(ok(await h.admin.get('/business/repeats?due=2026-11')).items).toHaveLength(2)
    const res = ok(await h.admin.post('/business/repeats/make', { month: '2026-11', bills: [{ id: r1.id }, { id: r2.id, lines: [{ item: 'Milk (litre)', quantity: '27', price: '60' }] }] })).result
    expect(res.problems).toEqual([])
    expect(res.made.map((m: any) => [m.party, m.total])).toEqual([['Mr Sinha', 800000], ['Mrs Rao', 162000]])
    // twice for the same month makes nothing
    expect(ok(await h.admin.post('/business/repeats/make', { month: '2026-11', bills: [{ id: r1.id }, { id: r2.id }] })).result.made).toEqual([])
    expect(ok(await h.admin.get('/business/repeats?due=2026-11')).items).toEqual([])
    expect(ok(await h.admin.get('/business/parties?role=customer')).items.find((x: any) => x.name === 'Mr Sinha').owesYou).toBe(800000)
    fails(await h.admin.post('/business/repeats/make', { month: '2099-01', bills: [] }), 422, /this month or one before/)
    // reminded today
    const rem = ok(await h.admin.post('/business/reminded', { partyId: tenant.id })).reminded
    expect(Object.keys(rem)).toEqual([tenant.id])
    const s = ok(await h.admin.get('/business/state'))
    expect(s.reminded[tenant.id]).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(s.startedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('reads customers and stock items from a Tally export (UTF-16)', async () => {
    const xml = `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA>
      <TALLYMESSAGE><LEDGER NAME="Sharma &amp; Sons" RESERVEDNAME=""><PARENT>Sundry Debtors</PARENT><ADDRESS.LIST><ADDRESS>12 MG Road</ADDRESS><ADDRESS>Indore</ADDRESS></ADDRESS.LIST>
        <LEDGERMOBILE>9826012345</LEDGERMOBILE><PARTYGSTIN>23ABCDE1234F1Z5</PARTYGSTIN><OPENINGBALANCE>-2500.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
      <TALLYMESSAGE><LEDGER NAME="Advance Party"><PARENT>Sundry Debtors</PARENT><OPENINGBALANCE>300.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
      <TALLYMESSAGE><LEDGER NAME="Jain Traders"><PARENT>Sundry Creditors</PARENT><OPENINGBALANCE>4000.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>
      <TALLYMESSAGE><STOCKITEM NAME="Basmati Rice"><OPENINGRATE>95.00/kg</OPENINGRATE><HSNCODE>1006</HSNCODE></STOCKITEM></TALLYMESSAGE>
    </REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]).toString('base64')
    const cust = ok(await h.admin.post('/business/import/read', { fileName: 'Master.xml', what: 'customers', data: utf16 }))
    expect(cust.records).toEqual([
      { Name: 'Sharma & Sons', Phone: '9826012345', Email: '', Address: '12 MG Road, Indore', GSTIN: '23ABCDE1234F1Z5', 'They owe you': '2500.00' },
      { Name: 'Advance Party', Phone: '', Email: '', Address: '', GSTIN: '', 'They owe you': '' },
    ])
    expect(ok(await h.admin.post('/business/import/read', { fileName: 'Master.xml', what: 'suppliers', data: utf16 })).records).toEqual([expect.objectContaining({ Name: 'Jain Traders', 'You owe them': '4000.00' })])
    expect(ok(await h.admin.post('/business/import/read', { fileName: 'Master.xml', what: 'products', data: utf16 })).records).toEqual([{ Name: 'Basmati Rice', Price: '95', 'HSN/SAC': '1006', 'GST %': '' }])
    fails(await h.admin.post('/business/import/read', { fileName: 'x.xml', data: Buffer.from('<html></html>').toString('base64') }), 422, /not a Tally export/)
  })
})
