/**
 * Phase 5 (docs/plan/ai-first-restructure.md): every automation recipe makes a flow that the server's own validator takes
 * without errors, with the schedule and the words the person approved.
 */
import { describe, expect, it } from 'vitest'
import type { TableDef } from '../../../src/platform/contracts.ts'
import { flowEngine } from '../flows/expr.ts'
import { validateFlow } from '../flows/validate.ts'
import { automationFlow, automationName, automationText, timeOf, weekdayOf, type AutoPlan } from './automate.ts'

const col = (name: string, type: string, extra: Record<string, unknown> = {}) => ({ name, displayName: name, type, ...extra })
const tables = [
  { id: 't1', name: 'Khata', displayName: 'Khata', primaryColumn: 'Customer', columns: [col('Customer', 'text'), col('Amount', 'currency'), col('Paid', 'currency')] },
  { id: 'sys_activities', name: 'sys_activities', displayName: 'Activities', primaryColumn: 'Subject', system: true, columns: [col('Subject', 'text'), col('Type', 'choice', { choices: ['Task', 'Note'] }), col('Status', 'choice', { choices: ['Open', 'In progress', 'Done'] }), col('DueOn', 'datetime')] },
] as unknown as TableDef[]
const engine = flowEngine({ now: () => new Date('2030-01-01T00:00:00Z') })
const check = (flow: Record<string, unknown>) => validateFlow(flow as never, { tables, flows: [], selfId: null, selfName: String(flow.name), connections: new Map(), engine })

const base = { every: 'month', weekday: 1, day: 1, time: '09:00', timeZone: 'Asia/Kolkata', userId: 'usr_me', table: { name: 'Khata', title: 'Khata' } } as const
const plans: AutoPlan[] = [
  { ...base, recipe: 'dues_reminder', nameCol: { name: 'Customer', title: 'Customer' }, amountCol: { name: 'Amount', title: 'Amount' }, minusCol: { name: 'Paid', title: 'Paid' } },
  { ...base, recipe: 'dues_reminder', every: 'week', nameCol: { name: 'Customer', title: 'Customer' }, amountCol: { name: 'Amount', title: 'Amount' } },
  { ...base, recipe: 'new_entry_alert', nameCol: { name: 'Customer', title: 'Customer' } },
  { ...base, recipe: 'daily_brief', every: 'day', time: '08:30', table: { name: 'sys_activities', title: 'Tasks' } },
  { ...base, recipe: 'totals', every: 'week', weekday: 0, amountCol: { name: 'Amount', title: 'Amount' } },
  { ...base, recipe: 'totals', every: 'day' },
]

describe('automations from a sentence: ready recipes to real flows', () => {
  it.each(plans.map((p, i) => [i, p] as const))('recipe %i passes the flow validator', async (_i, p) => {
    const problems = (await check(automationFlow(p))).filter((x) => x.severity === 'error')
    expect(problems).toEqual([])
  })
  it('the schedule and the words', () => {
    expect((automationFlow(plans[0]!).trigger as { cron: string }).cron).toBe('0 9 1 * *')
    expect((automationFlow(plans[3]!).trigger as { cron: string }).cron).toBe('30 8 * * *')
    expect((automationFlow(plans[4]!).trigger as { cron: string }).cron).toBe('0 9 * * 0')
    expect(automationFlow(plans[2]!).trigger).toEqual({ type: 'table', table: 'Khata', on: ['create'] })
    expect(automationText(plans[0]!)).toBe('Every month on day 1 at 09:00: tell you who still owes in Khata (Amount minus Paid, by Customer), and the total. Only you are told; nothing is sent to anyone.')
    expect(automationName(plans[4]!)).toBe('Weekly total of Khata')
    expect(automationText(plans[4]!)).toBe('Every Sunday at 09:00: tell you how many entries were added to Khata in the last week, and the total of Amount.')
  })
  it('only the person who asked is told; nothing goes out', () => {
    const json = JSON.stringify(plans.map(automationFlow))
    expect(json).not.toMatch(/"kind":"(email|http|action|data\.(create|update|delete))"/)
    const tos: unknown[] = []
    JSON.parse(json, (k, v) => { if (k === 'to') tos.push(v); return v })
    expect(tos.length).toBe(plans.length)
    expect(new Set(tos)).toEqual(new Set(['"usr_me"']))
  })
  it('weekdays and times in plain words', () => {
    expect([weekdayOf('Monday'), weekdayOf('sun'), weekdayOf('6')]).toEqual([1, 0, 6])
    expect(() => weekdayOf('somvar')).toThrow(/not a day of the week/)
    expect([timeOf('9:05'), timeOf('18:30')]).toEqual(['09:05', '18:30'])
    expect(() => timeOf('6 pm')).toThrow(/HH:MM/)
  })
})
