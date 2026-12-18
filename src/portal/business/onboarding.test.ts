import { describe, expect, it } from 'vitest'
import { shareText, upiLink, waPhone } from './BillView'
import { guideSteps } from '../personal/GettingStarted'
import type { BillPrint } from './api'

const bill: BillPrint = {
  kind: 'bill', id: 'b1', title: 'Bill', number: 'BILL/26-27/00003', date: '2026-12-18', direction: 'sale', opening: false, cancelled: false,
  business: { name: 'Sharma Kirana', address: 'Rajwada, Indore', phone: '', email: '', gstin: '', stateCode: '23', footer: '', upiId: 'sharma@okaxis', logo: '' },
  party: { name: 'Ravi Kumar', address: '', phone: '98260 11111', gstin: '' },
  lines: [{ description: 'Sugar', hsn: '', quantity: '3', unitPrice: '45.00', amount: 13500, gstRate: '' }],
  totals: { taxable: 13500, cgst: 0, sgst: 0, igst: 0, cess: 0, roundOff: 0, total: 13500 }, paid: 3500, due: 10000, notice: null,
}

describe('a bill shared', () => {
  it('asks UPI apps for the amount still due', () => {
    expect(upiLink(bill)).toBe('upi://pay?pa=sharma%40okaxis&pn=Sharma%20Kirana&am=100.00&cu=INR&tn=BILL%2F26-27%2F00003')
  })
  it('writes a phone number the way WhatsApp wants it', () => {
    expect(waPhone('98260 11111')).toBe('919826011111')
    expect(waPhone('+91 98260-11111')).toBe('919826011111')
    expect(waPhone('09826011111')).toBe('919826011111')
  })
  it('says the bill in the person\'s language', () => {
    expect(shareText(bill, 'en')).toBe('Hello Ravi Kumar, your bill BILL/26-27/00003 (Sharma Kirana): ₹135. Received: ₹35. Due: ₹100. UPI: sharma@okaxis')
    expect(shareText({ ...bill, paid: 13500, due: 0 }, 'hinglish')).toBe('Namaste Ravi Kumar, aapka bill BILL/26-27/00003 (Sharma Kirana): ₹135. Mila: ₹135. Poora paisa mil gaya, dhanyavaad!')
  })
})

describe('Getting started', () => {
  const counts = { bills: 0, payments: 0, customers: 0, suppliers: 0, staff: 0, pay: 0 }
  it('is the first bill, money, customers, a supplier, the assistant, the phone and a backup', () => {
    const s = guideSteps({ counts, model: false, phone: false, backup: false })
    expect(s.map((x) => x.id)).toEqual(['bill', 'payment', 'customers', 'suppliers', 'assistant', 'phone', 'backup'])
    expect(s.every((x) => !x.done)).toBe(true)
    expect(s[0].href).toBe('#u-business?tab=bills&new=1')
  })
  it('asks to pay staff only when there is someone; ticks what is really done', () => {
    const s = guideSteps({ counts: { ...counts, bills: 2, customers: 1, staff: 1 }, model: true, phone: null, backup: true })
    expect(s.filter((x) => x.done).map((x) => x.id)).toEqual(['bill', 'customers', 'assistant', 'backup'])
    expect(s.find((x) => x.id === 'pay')).toMatchObject({ done: false, href: '#u-business?tab=staff' })
  })
  it('counts nothing as done when the business could not be read', () => {
    expect(guideSteps({ counts: null, model: null, phone: null, backup: null }).some((x) => x.done)).toBe(false)
  })
})

describe('moving in (phase B)', () => {
  it('matches sheet columns to fields by their headings', async () => {
    const { matchColumns } = await import('./ImportDialog')
    expect(matchColumns('customers', ['Customer Name', 'Mobile No.', 'Baaki', 'City'])).toEqual({ name: 'Customer Name', phone: 'Mobile No.', owes: 'Baaki', address: 'City' })
    expect(matchColumns('products', ['Item', 'MRP', 'GST %'])).toEqual({ name: 'Item', price: 'MRP', gstRate: 'GST %' })
    expect(matchColumns('suppliers', ['Party', 'Contact'])).toEqual({ name: 'Party', phone: 'Contact' })
    expect(matchColumns('customers', ['A', 'B'])).toEqual({ name: 'A' })
  })
  it('a kind of business has its own words and starter items', async () => {
    const { wordsFor, starterFor } = await import('@/platform/business-starter')
    expect(wordsFor('clinic')).toEqual({ customer: 'Patient', customers: 'Patients' })
    expect(wordsFor('rentals').customers).toBe('Tenants')
    expect(wordsFor('shop').customer).toBe('Customer')
    expect(starterFor('workshop').map((i) => i.name)).toContain('Fitting at site')
    expect(starterFor('food').map((i) => i.name)).toContain('Thali')
  })
})

describe('staying with the owner (phase C)', () => {
  it('writes a reminder in the person\'s language', async () => {
    const { reminderText } = await import('./Upkeep')
    const o = { name: 'Ravi', due: 150000, oldest: '2026-11-02', business: 'Asha Repairs', upiId: 'asha@okaxis' }
    expect(reminderText({ ...o, language: 'en' })).toMatch(/^Hello Ravi, a gentle reminder from Asha Repairs: ₹1,500(\.00)? is due since .*\. You can pay by UPI to asha@okaxis\. Thank you\.$/)
    expect(reminderText({ ...o, language: 'hinglish' })).toMatch(/^Namaste Ravi, Asha Repairs ki taraf se yaad dilana tha: .* baaki hai/)
    expect(reminderText({ ...o, language: 'hi', upiId: '' })).not.toMatch(/UPI/)
  })
  it('picks one note for Today at the right moment', async () => {
    const { businessNote } = await import('../personal/BusinessNote')
    const base = { startedOn: '2026-12-01', bills: 3, staff: 0, owedCount: 2, toCome: 50000, dueMonthly: 0, low: [] as string[], weekSales: 120000 }
    expect(businessNote({ ...base, today: '2026-12-02' })?.key).toBe('day-2')
    expect(businessNote({ ...base, today: '2026-12-09' })).toMatchObject({ key: 'week-1', text: expect.stringMatching(/in sales this week/) })
    expect(businessNote({ ...base, today: '2026-12-20' })).toBeNull()
    expect(businessNote({ ...base, today: '2026-12-29', staff: 1 })).toMatchObject({ key: 'month-2026-12', text: expect.stringMatching(/^Pay your staff, count your stock, remind 2 customers who owe ₹500/) })
    expect(businessNote({ ...base, today: '2027-01-02', dueMonthly: 3 })).toMatchObject({ key: 'monthly-2026-12', href: '#u-business?tab=bills&monthly=1' })
    expect(businessNote({ ...base, today: '2026-12-20', low: ['Sugar'] })?.title).toBe('Running low')
    expect(businessNote({ ...base, startedOn: null, today: '2026-12-02' })).toBeNull()
  })
})
