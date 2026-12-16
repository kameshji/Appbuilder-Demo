/**
 * Build with AI for dashboards and automations (builders.ts): the changes the model asks for, turned into the real
 * definitions the designers make, checked, and said in words. The saving goes through the designers' own routes.
 */
import { describe, expect, it } from 'vitest'
import type { TableDef } from '../../../src/platform/contracts.ts'
import type { DashboardDef, DashboardInfo } from '../../../src/dashboards/types.ts'
import type { FlowDef } from '../../../src/platform/flows.ts'
import { applyDashboardChanges, automationChanges, automationOutline, dashboardOutline, place } from './builders.ts'

const jobs = {
  id: 'tbl_jobs', name: 'jobs', displayName: 'Jobs', createdOn: '', modifiedOn: '',
  columns: [{ name: 'customer', displayName: 'Customer', type: 'text' }, { name: 'status', displayName: 'Status', type: 'choice' }, { name: 'charge', displayName: 'Charge', type: 'currency' }, { name: 'visit', displayName: 'Visit date', type: 'date' }],
} as unknown as TableDef
const deps = {
  table: async (n: string) => { if (n.toLowerCase() !== 'jobs') throw new Error(`There is no list called "${n}".`); return jobs },
  column: (t: TableDef, n: string) => { const c = t.columns.find((x) => x.name === n.toLowerCase() || x.displayName.toLowerCase() === n.toLowerCase()); if (!c) throw new Error(`no column "${n}"`); return c },
}
const empty: DashboardDef = { version: 1, title: 'Shop', range: 'thisMonth', tiles: [] }

describe('dashboard changes', () => {
  it('a number, a bar chart and a line over time, placed side by side and then on a new row', async () => {
    const { def, said } = await applyDashboardChanges(empty, [
      { op: 'add_tile', kind: 'kpi', list: 'Jobs', measure: 'sum', column: 'Charge', date_column: 'Visit date' },
      { op: 'add_tile', kind: 'bar', list: 'jobs', by: 'Status', title: 'Jobs by status' },
      { op: 'add_tile', kind: 'line', list: 'Jobs', measure: 'sum', column: 'charge', by: 'visit', unit: 'week' },
    ], deps)
    const [kpi, bar, line] = def.tiles
    expect(kpi).toMatchObject({ kind: 'kpi', title: 'Total Charge', layout: { x: 0, y: 0, w: 3, h: 3 }, query: { table: 'jobs', measures: [{ id: 'Value', fn: 'sum', col: 'charge' }], dateColumn: { col: 'visit', kind: 'date' }, compare: 'previousPeriod' }, visual: { kpi: { measure: 'Value', base: 'compare' } } })
    expect(bar).toMatchObject({ kind: 'bar', title: 'Jobs by status', layout: { x: 3, y: 0, w: 6, h: 4 }, query: { groupBy: ['status'], measures: [{ fn: 'count' }] }, visual: { category: 'status' } })
    expect(line).toMatchObject({ kind: 'line', layout: { x: 0, y: 4 }, query: { bucket: { col: 'visit', unit: 'week' } }, visual: { category: '__bucket' } })
    expect(new Set(def.tiles.map((t) => t.id)).size).toBe(3)
    expect(said[0]).toBe('Add a number "Total Charge" (Total Charge from Jobs)')
    expect(said[1]).toBe('Add a bar chart "Jobs by status" (Count from Jobs by Status)')
  })
  it('renames, takes out, a text tile, the title and the range; the original is left as it was', async () => {
    const start = (await applyDashboardChanges(empty, [{ op: 'add_tile', kind: 'pie', list: 'Jobs', by: 'Status' }], deps)).def
    const { def, said } = await applyDashboardChanges(start, [
      { op: 'rename_tile', tile: 'count by status', title: 'Status' },
      { op: 'add_tile', kind: 'text', text: 'Call back the Due ones', width: 'full' },
      { op: 'set_title', title: 'Service desk' },
      { op: 'set_range', range: 'Last 30 days' },
      { op: 'remove_tile', tile: 'Status' },
    ], deps)
    expect(def.tiles.map((t) => [t.kind, t.layout.w])).toEqual([['text', 12]])
    expect(def).toMatchObject({ title: 'Service desk', range: 'last30' })
    expect(said).toEqual(['Rename the tile "Count by Status" to "Status"', 'Add a text "Note"', 'Call the dashboard "Service desk"', 'Show last 30 days', 'Take out the tile "Status"'])
    expect(start.tiles[0]!.title).toBe('Count by Status')
  })
  it('refuses, in a sentence the model can act on', async () => {
    await expect(applyDashboardChanges(empty, [], deps)).rejects.toThrow(/at least one/)
    await expect(applyDashboardChanges(empty, [{ op: 'add_tile', kind: 'kpi', list: 'Jobs', measure: 'sum', column: 'Customer' }], deps)).rejects.toThrow(/not a number or an amount/)
    await expect(applyDashboardChanges(empty, [{ op: 'add_tile', kind: 'bar', list: 'Jobs' }], deps)).rejects.toThrow(/groups by/)
    await expect(applyDashboardChanges(empty, [{ op: 'add_tile', kind: 'line', list: 'Jobs', by: 'Status' }], deps)).rejects.toThrow(/date column/)
    await expect(applyDashboardChanges(empty, [{ op: 'add_tile', kind: 'kpi', list: 'Stock' }], deps)).rejects.toThrow(/no list called "Stock"/)
    await expect(applyDashboardChanges(empty, [{ op: 'remove_tile', tile: 'Sales' }], deps)).rejects.toThrow(/no tile "Sales"/)
    await expect(applyDashboardChanges(empty, [{ op: 'set_range', range: 'forever' }], deps)).rejects.toThrow(/range is one of/)
    await expect(applyDashboardChanges(empty, [{ op: 'paint' }], deps)).rejects.toThrow(/op is one of/)
  })
  it('a new tile never covers one there is (a tall tile beside the last row)', () => {
    const def = { ...empty, tiles: [{ id: 'a', title: 'A', kind: 'text', layout: { x: 6, y: 0, w: 6, h: 8 } }, { id: 'b', title: 'B', kind: 'text', layout: { x: 0, y: 4, w: 3, h: 2 } }] } as DashboardDef
    expect(place(def, 6, 4)).toEqual({ x: 0, y: 8, w: 6, h: 4 })
    expect(place(def, 3, 2)).toEqual({ x: 3, y: 4, w: 3, h: 2 })
  })
  it('is read in plain terms', () => {
    const info = { id: 'dsh_1', name: 'Shop', canEdit: true, def: { ...empty, tiles: [{ id: 't', title: 'Due', kind: 'bar', layout: { x: 0, y: 0, w: 6, h: 4 }, query: { table: 'jobs', groupBy: ['status'], measures: [{ id: 'Value', fn: 'sum', col: 'charge' }] } }] } } as unknown as DashboardInfo
    expect(dashboardOutline(info)).toEqual({ id: 'dsh_1', name: 'Shop', range: 'thisMonth', canEdit: true, tiles: [{ title: 'Due', kind: 'bar', list: 'jobs', measure: 'sum of charge', by: 'status' }] })
  })
})

const flow = {
  id: 'flow_1', name: 'Still due in Jobs', enabled: true, version: 3, ownerId: 'u1', runAs: 'owner', connections: [],
  trigger: { type: 'schedule', cron: '0 9 1 * *', timeZone: 'Asia/Kolkata' },
  steps: [{ id: 's1', name: 'Rows', kind: 'data.list' }, { id: 's2', name: 'Check', kind: 'condition', then: [{ id: 's3', name: 'Tell', kind: 'notify' }], else: [] }],
} as unknown as FlowDef

describe('automation changes', () => {
  it('is read in plain terms: on, when, its steps (inner ones too)', () => {
    expect(automationOutline(flow, true)).toMatchObject({ id: 'flow_1', name: 'Still due in Jobs', on: true, canEdit: true, steps: [{ name: 'Rows', kind: 'data.list' }, { name: 'Check', kind: 'condition' }, { name: 'Tell', kind: 'notify' }] })
    expect(automationOutline(flow, true).when).toBe('every month on day 1 at 09:00')
  })
  it('a name, off, a new time and a step taken out (an inner one); only what changes is saved', () => {
    const { body, said } = automationChanges(flow, [{ op: 'rename', name: 'Dues' }, { op: 'turn_off' }, { op: 'set_time', every: 'week', on: 'friday', time: '18:30' }, { op: 'remove_step', step: 'tell' }])
    expect(body.name).toBe('Dues')
    expect(body.enabled).toBe(false)
    expect(body.trigger).toMatchObject({ type: 'schedule', cron: '30 18 * * 5', timeZone: 'Asia/Kolkata' })
    expect((body.steps as { name: string; then?: unknown[] }[])[1]!.then).toEqual([])
    expect(said[0]).toBe('Call it "Dues"')
    expect(said[2]).toBe('Run every Friday at 18:30')
    expect(said[3]).toBe('Take out the step "tell"')
    expect((flow.steps[1] as unknown as { then: unknown[] }).then).toHaveLength(1)
  })
  it('refuses what it cannot do', () => {
    expect(() => automationChanges(flow, [{ op: 'remove_step', step: 'Send' }])).toThrow(/no step "Send". Its steps: Rows, Check, Tell/)
    expect(() => automationChanges(flow, [{ op: 'set_time', every: 'month', on: '31', time: '09:00' }])).toThrow(/1 to 28/)
    expect(() => automationChanges(flow, [{ op: 'set_time', every: 'day', time: '9 am' }])).toThrow(/HH:MM/)
    const onEntry = { ...flow, trigger: { type: 'table', table: 'jobs', on: ['create'] } } as unknown as FlowDef
    expect(() => automationChanges(onEntry, [{ op: 'set_time', every: 'day', time: '09:00' }])).toThrow(/does not run on a schedule \(it runs when an entry of jobs is added\)/)
    expect(() => automationChanges(flow, [])).toThrow(/at least one/)
  })
})
