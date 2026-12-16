/**
 * Build with AI (src/portal/personal/AiSplit.tsx): what is open beside the chat, as the model is told it, and the
 * new columns asked for the list open there (add_columns).
 */
import { describe, expect, it } from 'vitest'
import type { TableDef } from '../../../src/platform/contracts.ts'
import type { CoreServices } from '../services.ts'
import { focusContext, focusOf } from './focus.ts'
import { checkNewColumns, columnsText } from './setup.ts'

const udhaar = {
  id: 'tbl_udhaar', name: 'udhaar', displayName: 'Udhaar', createdOn: '', modifiedOn: '',
  columns: [{ name: 'id', displayName: 'Id', type: 'text' }, { name: 'customer', displayName: 'Customer', type: 'text' }, { name: 'amount', displayName: 'Amount', type: 'currency' }],
} as unknown as TableDef
const services = {
  meta: {
    tables: { list: async () => [udhaar] },
    apps: { get: async (id: string) => (id === 'app_1' ? { meta: { name: 'Shop' } } : null) },
  },
} as unknown as CoreServices

describe('what is open beside the chat', () => {
  it('is read from the message: a focus, or an app alone (the older form); anything else is nothing', () => {
    expect(focusOf({ focus: { kind: 'table', id: 'tbl_udhaar' } })).toEqual({ kind: 'table', id: 'tbl_udhaar' })
    expect(focusOf({ focus: { kind: 'dashboard', id: 'dsh_1', name: ' Sales\n', summary: 'Today, Week' } })).toEqual({ kind: 'dashboard', id: 'dsh_1', name: 'Sales', summary: 'Today, Week' })
    expect(focusOf({ app: 'app_1' })).toEqual({ kind: 'app', id: 'app_1' })
    expect(focusOf({ focus: { kind: 'printer', id: 'x' } })).toBeNull()
    expect(focusOf({ focus: { kind: 'table' } })).toBeNull()
    expect(focusOf({})).toBeNull()
    expect(focusOf({ focus: { kind: 'flow', id: 'f', summary: 'x'.repeat(900) } })?.summary).toHaveLength(600)
  })
  it('tells the model what "this list" means, with its columns (not the system ones) and how to change it', async () => {
    const t = await focusContext(services, { kind: 'table', id: 'tbl_udhaar' })
    expect(t).toContain('the list "Udhaar" open beside this chat')
    expect(t).toContain('Its columns: Customer (text), Amount (currency).')
    expect(t).toContain('add_columns')
    expect(await focusContext(services, { kind: 'table', id: 'udhaar' })).toBe(t)
    expect(await focusContext(services, { kind: 'table', id: 'gone' })).toBeUndefined()
  })
  it('an app by its name; a dashboard or an automation by what the page said, with its id and the tools that change it', async () => {
    expect(await focusContext(services, { kind: 'app', id: 'app_1' })).toContain('the app "Shop" open beside this chat')
    expect(await focusContext(services, { kind: 'app', id: 'gone' })).toBeUndefined()
    const d = await focusContext(services, { kind: 'dashboard', id: 'dsh_1', name: 'Sales', summary: 'Today, Week' })
    expect(d).toContain('the dashboard "Sales"')
    expect(d).toContain('What it shows: Today, Week.')
    expect(d).toContain('(id dsh_1)')
    expect(d).toContain('change_dashboard')
    const f = await focusContext(services, { kind: 'flow', id: 'f_1', name: 'Dues' })
    expect(f).toContain('the automation "Dues" (id f_1)')
    expect(f).toContain('change_automation')
  })
})

describe('new columns for a list that exists', () => {
  it('are checked against the columns it has, and said in words', () => {
    const cols = checkNewColumns(udhaar, [{ name: ' Due date ', type: 'date' }, { name: 'Status', type: 'choice', choices: ['Paid', 'Due'] }])
    expect(cols).toEqual([{ name: 'Due date', type: 'date' }, { name: 'Status', type: 'choice', choices: ['Paid', 'Due'] }])
    expect(columnsText(udhaar, cols)).toBe('Add to Udhaar: Due date (date), Status (choice Paid/Due).')
  })
  it('refuses a column the list has, twice the same, or none', () => {
    expect(() => checkNewColumns(udhaar, [{ name: 'amount', type: 'number' }])).toThrow(/has a column "amount" already/)
    expect(() => checkNewColumns(udhaar, [{ name: 'Note', type: 'text' }, { name: 'note', type: 'text' }])).toThrow(/twice/)
    expect(() => checkNewColumns(udhaar, [])).toThrow(/at least one new column/)
    expect(() => checkNewColumns(udhaar, [{ name: 'Kind', type: 'choice' }])).toThrow(/needs its choices/)
  })
})
