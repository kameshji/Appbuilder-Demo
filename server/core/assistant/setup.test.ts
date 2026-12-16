/**
 * Phase 3 (docs/plan/ai-first-restructure.md): the parts of "set up my business from a sentence" and of questions
 * that need no database: the plan check, the plan in words, finding a list or column by a loose name, periods, filters.
 */
import { describe, expect, it } from 'vitest'
import type { TableDef } from '../../../src/platform/contracts.ts'
import { checkPlan, planText } from './setup.ts'
import { filtersOf, looseWord, nowText, periodRange, pickByName, repeatRule } from './tools.ts'

const table = (name: string, displayName: string, cols: [string, string, string][] = []): TableDef => ({
  id: `tbl_${name}`, name, displayName, primaryColumn: cols[0]?.[0], createdOn: '', modifiedOn: '',
  columns: cols.map(([n, d, type]) => ({ name: n, displayName: d, type })),
} as unknown as TableDef)

describe('the plan of new lists', () => {
  it('is checked and tidied: names trimmed, unknown types become text, choices kept once', () => {
    const plan = checkPlan([{ name: '  Udhaar ', columns: [{ name: 'Customer', type: 'text' }, { name: 'Amount', type: 'currency' }, { name: 'Odd', type: 'formula' }, { name: 'Status', type: 'choice', choices: ['Paid', 'Due', 'Paid', ' '] }] }], [])
    expect(plan).toEqual([{ name: 'Udhaar', columns: [{ name: 'Customer', type: 'text' }, { name: 'Amount', type: 'currency' }, { name: 'Odd', type: 'text' }, { name: 'Status', type: 'choice', choices: ['Paid', 'Due'] }] }])
    expect(planText(plan)).toBe('Make a new list: Udhaar (Customer: text, Amount: amount, Odd: text, Status: choice Paid/Due).')
  })
  it('refuses what cannot be made, in a sentence the model can act on', () => {
    const existing = [table('Customers', 'Customers')]
    expect(() => checkPlan([], [])).toThrow(/at least one list/)
    expect(() => checkPlan([{ name: 'customers', columns: [{ name: 'Name', type: 'text' }] }], existing)).toThrow(/already a list called "customers"/)
    expect(() => checkPlan([{ name: 'Stock', columns: [] }], [])).toThrow(/has no columns/)
    expect(() => checkPlan([{ name: 'Stock', columns: [{ name: 'Item', type: 'text' }, { name: 'item', type: 'number' }] }], [])).toThrow(/twice/)
    expect(() => checkPlan([{ name: 'Stock', columns: [{ name: 'Unit', type: 'choice' }] }], [])).toThrow(/needs its choices/)
    expect(() => checkPlan(Array.from({ length: 7 }, (_, i) => ({ name: `L${i}`, columns: [{ name: 'A', type: 'text' }] })), [])).toThrow(/At most 6 lists/)
  })
})

describe('a list or column by a loose name, never a guess', () => {
  const items = [table('Customers', 'Customers'), table('Stock_items', 'Stock items'), table('Bills', 'Bills'), table('Bill_payments', 'Bill payments')]
  it('exact, then without plural or spaces, then the only one that contains it', () => {
    expect(looseWord('Stock Items')).toBe('stockitem')
    expect(pickByName(items, 'customer')?.name).toBe('Customers')
    expect(pickByName(items, 'stockitems')?.name).toBe('Stock_items')
    expect(pickByName(items, 'stock')?.name).toBe('Stock_items')
    expect(pickByName(items, 'bills')?.name).toBe('Bills')
    // "bill" is Bills (same word) but "pay" is only in one; "b" is too short to look inside names
    expect(pickByName(items, 'bill')?.name).toBe('Bills')
    expect(pickByName(items, 'payment')?.name).toBe('Bill_payments')
    expect(pickByName(items, 'b')).toBeUndefined()
    expect(pickByName([table('Bills', 'Bills'), table('Bills2', 'Bills 2')], 'bil')).toBeUndefined()
  })
})

describe('periods and filters for questions', () => {
  const now = new Date(2026, 11, 7, 15, 0) // Monday 7 December 2026, this computer's time
  it('periods on this computer\'s calendar', () => {
    expect(periodRange('today', now)).toEqual(['2026-12-07', '2026-12-08'])
    expect(periodRange('this_week', now)).toEqual(['2026-12-07', '2026-12-14'])
    expect(periodRange('this_month', now)).toEqual(['2026-12-01', '2027-01-01'])
    expect(periodRange('last_month', now)).toEqual(['2026-11-01', '2026-12-01'])
    expect(periodRange('this_year', now)).toEqual(['2026-01-01', '2027-01-01'])
  })
  it('filters in each column\'s type; a period on the first date column unless one is named', () => {
    const t = table('Sales', 'Sales', [['Customer', 'Customer', 'text'], ['Amount', 'Amount', 'currency'], ['Paid', 'Paid', 'boolean'], ['SoldOn', 'Sold on', 'date']])
    expect(filtersOf(t, { where: [{ column: 'amount', op: 'more_than', value: '1,500' }, { column: 'paid', op: 'is', value: 'no' }, { column: 'customer', op: 'contains', value: 'ram' }], period: 'this_month' }, now)).toEqual([
      { col: 'Amount', op: 'gt', value: 1500 },
      { col: 'Paid', op: 'eq', value: false },
      { col: 'Customer', op: 'contains', value: 'ram' },
      { col: 'SoldOn', op: 'ge', value: '2026-12-01' },
      { col: 'SoldOn', op: 'lt', value: '2027-01-01' },
    ])
    expect(filtersOf(t, { where: [{ column: 'Customer', op: 'empty' }] }, now)).toEqual([{ col: 'Customer', op: 'isBlank' }])
    expect(() => filtersOf(t, { where: [{ column: 'Amount', op: 'is', value: 'lots' }] }, now)).toThrow(/give a number/)
    expect(() => filtersOf(t, { where: [{ column: 'Amount', op: 'contains', value: '5' }] }, now)).toThrow(/text columns/)
    expect(() => filtersOf(t, { where: [{ column: 'Colour', op: 'is', value: 'red' }] }, now)).toThrow(/no column "Colour"\. Its columns: Customer, Amount, Paid, Sold on/)
    expect(() => filtersOf(table('X', 'X', [['Name', 'Name', 'text']]), { period: 'today' }, now)).toThrow(/date_column/)
  })
})

describe('phase 4: "repeat" in plain words becomes the stored rule', () => {
  // Tuesday 8 December 2026, 09:30 in Kolkata
  const at = '2026-12-08T04:00:00.000Z'
  const rule = (r: string) => JSON.parse(repeatRule(r, at, 'Asia/Kolkata').rule)
  it('the time, the weekday and the day come from the reminder', () => {
    expect(rule('daily')).toEqual({ frequency: 'daily', interval: 1, time: '09:30', timeZone: 'Asia/Kolkata' })
    expect(rule('weekly')).toEqual({ frequency: 'weekly', interval: 1, weekdays: [2], time: '09:30', timeZone: 'Asia/Kolkata' })
    expect(rule('weekdays')).toMatchObject({ frequency: 'weekly', weekdays: [1, 2, 3, 4, 5] })
    expect(rule('monthly')).toMatchObject({ frequency: 'monthly', day: 8, time: '09:30' })
    expect(repeatRule('daily', at, 'Asia/Kolkata').due).toBe(at)
  })
  it('anything else is refused in a sentence', () => {
    expect(() => repeatRule('yearly', at)).toThrow(/repeat is one of: daily, weekdays, weekly, monthly/)
  })
})

describe('the time the assistant is told', () => {
  it('is the date, the time and the zone of the person, so it never asks them', () => {
    // 04:12 UTC on 16 December is 9:42 in the morning in India
    const t = nowText(new Date('2026-12-16T04:12:00Z'), 'Asia/Kolkata')
    expect(t).toMatch(/^It is now Wednesday, 16 December 2026, 9:42 am \(Asia\/Kolkata, GMT\+5:30\)\./i)
    expect(t).toContain('never ask the person the time')
    // just after midnight in India is still the day before in UTC: the person's date wins
    expect(nowText(new Date('2026-12-16T18:40:00Z'), 'Asia/Kolkata')).toContain('Thursday, 17 December 2026, 12:10 am')
    // a zone this computer does not know falls back to UTC rather than failing
    expect(nowText(new Date('2026-12-16T04:12:00Z'), 'Nowhere/Here')).toContain('16 December 2026, 4:12 am')
  })
})
