/**
 * The built-in Timesheet (builtin.pa-timesheet, written by scripts/personal/samples/timesheet.mjs): the package as it
 * ships, without a database. Every formula of its app parses and checks, the table formulas translate for the server
 * (delegable), and the page's own formulas give the right answers over a week of rows: the list grouped by day with
 * day totals, totals per project, the week's total and billable part, the CSV, the running clock, Start and Stop.
 * The install itself (tables, app, SAMPLE rows) is in personal-builtin.integration.test.ts.
 */
import { describe, expect, it } from 'vitest'
import type { AppDef, ControlNode, FxHost, FxRecord, FxValue } from '../../../src/contracts.ts'
import type { TemplatePackage } from '../../../src/templates/format.ts'
import { fx } from '../../../src/fx/index.ts'
import { analyze } from '../../../src/fx/query/translate.ts'
import { parse } from '../../../src/fx/parser.ts'
import { controls } from '../../../src/controls/index.ts'
import { fakeHost, val } from '../../../src/fx/testutil.ts'
import pkgJson from './builtin/pa-timesheet.json' with { type: 'json' }
// @ts-expect-error -- the generator is a developer script without type declarations
import { pack } from '../../../scripts/personal/samples/timesheet.mjs'

const pkg = pkgJson as unknown as TemplatePackage
const def = pkg.payload.apps![0]!.app as AppDef

function nodes(d: AppDef): ControlNode[] {
  const out: ControlNode[] = []
  const visit = (list: ControlNode[]) => { for (const n of list) { out.push(n); visit(n.children) } }
  visit(d.screens)
  return out
}
const byName = new Map(nodes(def).map((n) => [n.name, n]))
/** a UI component's formula with the slot tokens as the install writes them (table TimeEntries, its columns) */
const formula = (name: string, prop: string): string => {
  const f = byName.get(name)?.props[prop]
  if (!f) throw new Error(`${name}.${prop} is missing`)
  return resolve(f)
}
const resolve = (f: string) => f.replace(/Slot_Entries_(\w+)/g, '$1').replace(/Slot_Entries/g, 'TimeEntries')

/** the sample week, Monday 14 December 2026; Date values in local time as the run time keeps them */
const D = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m)
const row = (id: string, d: number, from: [number, number] | null, to: [number, number] | null, hours: number | null, Project: string, Note: string, Billable: boolean): FxRecord => ({
  __id: id, id, Project, Note, WorkDate: D(d), Started: from ? D(d, ...from) : null, Ended: to ? D(d, ...to) : null, Hours: hours, Billable,
})
const ROWS: FxRecord[] = [
  row('a', 14, [9, 30], [12, 45], 3.25, 'Sharma Sweets', 'Catalogue', true),
  row('b', 14, [14, 0], [16, 0], 2, 'Mehta "Electricals"', 'Price list, v2', true),
  row('c', 16, null, null, 1.5, 'Admin', '', false),
  row('d', 16, [8, 0], [9, 0], 1, 'Sharma Sweets', 'Labels', true),
  row('w', 7, [9, 0], [10, 0], 1, 'Last week', '', true), // the week before: never counted
]
const vars = (extra: Record<string, FxValue> = {}): Record<string, FxValue> => ({ TimeEntries: ROWS, varWeek: D(14), varDay: null, varNow: D(16, 12), ...extra })

describe('the Timesheet package', () => {
  it('is the one-page phone app with its table, listed for the Marketplace', () => {
    expect(pkg).toMatchObject({ id: 'builtin.pa-timesheet', kind: 'solution', name: 'Timesheet', publisher: 'PA Studio' })
    expect(pkg.payload.apps).toHaveLength(1)
    expect(pkg.payload.apps![0]).toMatchObject({ key: 'Timesheet', name: 'Timesheet', phone: true })
    expect(def).toMatchObject({ width: 390, height: 844, scaleMode: 'responsive' })
    expect(def.screens).toHaveLength(1)
    expect(pkg.slots.map((s) => s.create?.name)).toEqual(['TimeEntries'])
    expect(pkg.slots[0]!.columns.map((c) => `${c.id}:${c.create?.type}`)).toEqual(['Project:text', 'Note:text', 'WorkDate:date', 'Started:datetime', 'Ended:datetime', 'Hours:decimal', 'Billable:boolean'])
    // SAMPLE rows: the convention of the built-in samples (the primary text starts with SAMPLE)
    const rows = pkg.payload.sample!.Entries!
    expect(rows).toHaveLength(11)
    expect(rows.every((r) => String(r.Project).startsWith('SAMPLE '))).toBe(true)
  })

  it('the generator writes the shipped file (run node scripts/personal/samples/timesheet.mjs after a change)', () => {
    const fresh = JSON.parse(JSON.stringify(pack())) as TemplatePackage
    delete (fresh as Partial<TemplatePackage>).signature
    const shipped = JSON.parse(JSON.stringify(pkg)) as TemplatePackage
    delete (shipped as Partial<TemplatePackage>).signature
    expect(fresh).toEqual(shipped)
  })

  it('every formula checks; every formula over the table translates for the server', () => {
    const schema = { tables: { TimeEntries: { columns: { id: 'text', Project: 'text', Note: 'text', WorkDate: 'date', Started: 'datetime', Ended: 'datetime', Hours: 'number', Billable: 'boolean' }, lookups: {}, fullyLoaded: false, rowCount: 100_000 } } } as never
    const steps = (f: string): string[] => {
      const p = parse(f)
      return p.ast && p.ast.t === 'chain' ? p.ast.items.map((it) => '=' + f.slice(it.start, it.end)) : [f]
    }
    // what the formulas read from outside the table: variables (a date will do) and UI components (their outputs)
    const ui: FxRecord = { id: 'x', Value: 'x', SelectedDate: D(14), SelectedText: 'Hours', Selected: { id: 'x', K: 'e' } }
    const scope = { resolve: (name: string): FxValue | undefined => (name === 'TimeEntries' ? undefined : ['varWeek', 'varDay', 'varNow'].includes(name) ? D(14) : ui) }
    let checked = 0
    for (const n of nodes(def)) {
      const kinds = new Map((n.type === 'Screen' ? [] : controls.propsOf(n.type)).map((p: { name: string; kind: string }) => [p.name, p.kind]))
      for (const [prop, raw] of Object.entries(n.props)) {
        if (n.type !== 'Screen' && !['Tooltip', 'AnchorH', 'AnchorV', 'X', 'Y', 'Width', 'Height', 'Visible'].includes(prop)) expect(kinds.has(prop), `${n.name}.${prop}`).toBe(true)
        const f = resolve(raw)
        expect(fx.check(f), `${n.name}.${prop}: ${f}`).toEqual([])
        if (!/TimeEntries/.test(f)) continue
        for (const step of kinds.get(prop) === 'action' ? steps(f) : [f]) {
          const errors = analyze(step, schema, { scope }).diagnostics.filter((d) => d.severity === 'error')
          expect(errors, `${n.name}.${prop}: ${step}`).toEqual([])
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(20)
    expect(fx.check(resolve(def.appProps!.OnStart!))).toEqual([])
  })
})

describe('the page over a week of rows', () => {
  it('the list: days newest first, each with its total, then its entries oldest first; the week before is left out', () => {
    const lines = val(formula('TsList', 'Items'), vars()) as FxRecord[]
    expect(lines.map((l) => (l.K === 'day' ? `day ${(l.D as Date).getDate()} ${l.Total}` : `  ${l.id}`))).toEqual(['day 16 2.5', '  c', '  d', 'day 14 5.25', '  a', '  b'])
    // a day picked in the strip: that day only
    expect((val(formula('TsList', 'Items'), vars({ varDay: D(14) })) as FxRecord[]).map((l) => l.id ?? 'day')).toEqual(['day', 'a', 'b'])
    expect(val(formula('TsList', 'Items'), vars({ varDay: D(15) }))).toEqual([])
  })

  it('totals: the week, its billable part, per day in the strip, per project', () => {
    expect(val(formula('TsSumValue', 'Text'), vars())).toBe('7h 45m')
    expect(val(formula('TsBillValue', 'Text'), vars())).toBe('6h 15m')
    expect(val(formula('TsDay0Hours', 'Text'), vars())).toBe('5.3') // Monday: 5.25 h, one decimal in the strip
    expect(val(formula('TsDay1Hours', 'Text'), vars())).toBe('–')
    expect(val(formula('TsDay2Hours', 'Text'), vars())).toBe('2.5')
    const projects = val(formula('TsProjects', 'Items'), vars()) as FxRecord[]
    expect(projects.map((p) => [p.Project, p.Total, p.Bill, p.Count])).toEqual([['Sharma Sweets', 4.25, 4.25, 2], ['Mehta "Electricals"', 2, 2, 1], ['Admin', 1.5, 0, 1]])
    expect(val(formula('TsWeek', 'Text'), vars())).toBe('14 Dec – 20 Dec 2026')
  })

  it('the CSV of the week: a row per entry, oldest first, quotes doubled, the totals at the end', () => {
    const { host, calls } = fakeHost()
    const files: [string, string][] = []
    const h: FxHost = { ...host, download: (url, name) => { files.push([url, name]) } }
    val(formula('TsShare', 'OnSelect'), vars(), h)
    expect(calls.filter((c) => c.fn === 'notify')).toEqual([])
    expect(files).toHaveLength(1)
    const [url, name] = files[0]!
    expect(name).toBe('Timesheet 2026-12-14.csv')
    expect(url.startsWith('data:text/csv;charset=utf-8,')).toBe(true)
    const text = decodeURIComponent(url.slice(url.indexOf(',') + 1))
    expect(text.split('\n')).toEqual([
      '﻿Date,Day,From,To,Hours,Project or client,Note,Billable',
      '2026-12-14,Mon,09:30,12:45,3.25,"Sharma Sweets","Catalogue",Yes',
      '2026-12-14,Mon,14:00,16:00,2.00,"Mehta ""Electricals""","Price list, v2",Yes',
      '2026-12-16,Wed,,,1.50,"Admin","",No',
      '2026-12-16,Wed,08:00,09:00,1.00,"Sharma Sweets","Labels",Yes',
      ',,,,"7.75","Total","Billable 6.25",',
      '',
    ])
    // an empty week says so and makes no file
    const empty = fakeHost()
    const none: string[] = []
    val(formula('TsShare', 'OnSelect'), vars({ varWeek: D(21) }), { ...empty.host, download: (u) => { none.push(u) } })
    expect(none).toEqual([])
    expect(empty.calls.find((c) => c.fn === 'notify')?.args[0]).toBe('No time this week to share yet')
  })

  it('the running timer: the clock, Start refused while one runs, Stop writes the end and the hours', () => {
    const run = row('r', 16, [10, 15], null, null, 'SAMPLE Noor Boutique', 'Lookbook', true)
    const v = vars({ TimeEntries: [...ROWS, run], varNow: D(16, 11, 47) })
    expect(val(formula('TsRunClock', 'Text'), { ...v, varNow: new Date(2026, 11, 16, 11, 47, 5) })).toBe('1:32:05')
    expect(val(formula('TsRunProject', 'Text'), v)).toBe('SAMPLE Noor Boutique')
    // the list shows it as running
    expect((val(formula('TsList', 'Items'), v) as FxRecord[]).filter((l) => l.K === 'e').map((l) => l.id)).toEqual(['c', 'd', 'r', 'a', 'b'])
    expect(val(formula('TsHours', 'Text'), { ...v, ThisItem: run })).toBe('running')

    const start = fakeHost()
    val(formula('TsStart', 'OnSelect'), { ...v, TsProject: { Value: 'Iyer Caterers' }, TsNote: { Value: '' } }, start.host)
    expect(start.calls.filter((c) => c.fn === 'patch')).toEqual([])
    expect(start.calls.find((c) => c.fn === 'notify')?.args[0]).toBe('A timer is already running: stop it first')

    const stop = fakeHost()
    val(formula('TsStop', 'OnSelect'), v, stop.host)
    const patch = stop.calls.find((c) => c.fn === 'patch')!
    expect(patch.args[0]).toBe('TimeEntries')
    expect((patch.args[1] as FxRecord).id).toBe('r')
    const changes = patch.args[2] as FxRecord
    expect(changes.Ended).toBeInstanceOf(Date)
    expect(typeof changes.Hours).toBe('number')
  })

  it('Start: a project is needed; a new entry today that is running', () => {
    const blank = fakeHost()
    val(formula('TsStart', 'OnSelect'), vars({ TsProject: { Value: '  ' }, TsNote: { Value: '' } }), blank.host)
    expect(blank.calls.find((c) => c.fn === 'notify')?.args[0]).toBe('Type a project or client first')
    const ok = fakeHost()
    val(formula('TsStart', 'OnSelect'), vars({ TsProject: { Value: ' Iyer Caterers ' }, TsNote: { Value: 'Menu' } }), ok.host)
    const patch = ok.calls.find((c) => c.fn === 'patch')!
    expect(patch.args[2]).toMatchObject({ Project: 'Iyer Caterers', Note: 'Menu', Billable: true })
    expect((patch.args[2] as FxRecord).Started).toBeInstanceOf(Date)
    expect((patch.args[2] as FxRecord).Ended).toBeUndefined()
  })

  it('▶ on an entry starts the timer again on its project (a SAMPLE entry starts real work)', () => {
    const again = fakeHost()
    const sample = row('s', 14, [9, 0], [10, 0], 1, 'SAMPLE Iyer Caterers', 'Menu card', false)
    val(formula('TsAgain', 'OnSelect'), vars({ ThisItem: sample }), again.host)
    expect(again.calls.find((c) => c.fn === 'setVar')?.args).toEqual(['varSkipRow', true])
    expect(again.calls.find((c) => c.fn === 'patch')?.args[2]).toMatchObject({ Project: 'Iyer Caterers', Note: 'Menu card', Billable: false })
  })

  it('time by hand: from–to (past midnight too) or hours; checked before it is saved', () => {
    const save = (inputs: Record<string, FxValue>) => {
      const h = fakeHost()
      val(formula('SdSave', 'OnSelect'), vars({ varEntry: null, SdDate: { SelectedDate: D(17) }, SdMode: { SelectedText: 'From – to' }, SdFrom: { Value: '09:00' }, SdTo: { Value: '10:30' }, SdHours: { Value: 1 }, SdProject: { Value: 'Noor Boutique' }, SdNote: { Value: '' }, SdBill: { Value: true }, ...inputs }), h.host)
      return { patch: h.calls.find((c) => c.fn === 'patch')?.args[2] as FxRecord | undefined, note: h.calls.find((c) => c.fn === 'notify')?.args[0] }
    }
    expect(save({})).toMatchObject({ patch: { Hours: 1.5, Project: 'Noor Boutique', Billable: true }, note: 'Time added: 1h 30m' })
    expect((save({}).patch!.Started as Date).getHours()).toBe(9)
    expect(save({ SdFrom: { Value: '22:00' }, SdTo: { Value: '01:00' } }).patch).toMatchObject({ Hours: 3 })
    expect(save({ SdMode: { SelectedText: 'Hours' }, SdHours: { Value: 2.5 }, SdBill: { Value: false } }).patch).toMatchObject({ Hours: 2.5, Started: null, Ended: null, Billable: false })
    expect(save({ SdProject: { Value: '' } })).toEqual({ patch: undefined, note: 'Type a project or client' })
    expect(save({ SdMode: { SelectedText: 'Hours' }, SdHours: { Value: 30 } })).toEqual({ patch: undefined, note: 'The hours must be more than 0 and at most 24' })
  })
})
