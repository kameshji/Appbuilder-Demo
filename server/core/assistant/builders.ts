/**
 * Build with AI (src/portal/personal/AiSplit.tsx) for dashboards and automations: the model reads one and asks for small
 * changes in plain terms (a tile of a kind over a list's column, a new name, on or off, a new time, a step taken out);
 * this file turns them into the real definition the designers make and saves it through the designers' own routes, called
 * in-process with the person's rights (their checks, validation and audit). Nothing here writes a definition by itself.
 */
import type { Ctx, Handler, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { ApiRouter } from '../router.ts'
import type { TableDef } from '../../../src/platform/contracts.ts'
import type { DashboardDef, DashboardInfo, TileDef } from '../../../src/dashboards/types.ts'
import { checkDashboardDef } from '../../../src/dashboards/types.ts'
import { RANGE_PRESETS, type RangePreset } from '../../../src/dashboards/dates.ts'
import type { MeasureSpec, QuerySpec } from '../../../src/dashboards/measures.ts'
import { childLists, type FlowDef, type Step } from '../../../src/platform/flows.ts'
import { dashboardRoutes } from '../dashboards/routes.ts'
import { describeCron } from '../cron.ts'
import { currentEnvironment } from '../env-context.ts'
import { EVERY, ctxOf, flowHandlers, timeOf, weekdayOf } from './automate.ts'

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/* ------------------------------------------------------------------ dashboards */

export const TILE_CHOICES = ['kpi', 'bar', 'line', 'pie', 'table', 'text'] as const
export type TileChoice = (typeof TILE_CHOICES)[number]
export const MEASURES = ['count', 'sum', 'avg', 'min', 'max'] as const
export const UNITS = ['day', 'week', 'month'] as const
export const DASH_CHANGES = ['add_tile', 'remove_tile', 'rename_tile', 'set_title', 'set_range'] as const
export const RANGE_KEYS = RANGE_PRESETS.map((r) => r.key)
const SIZE: Record<TileChoice, { w: number; h: number }> = { kpi: { w: 3, h: 3 }, bar: { w: 6, h: 4 }, line: { w: 6, h: 4 }, pie: { w: 4, h: 4 }, table: { w: 6, h: 4 }, text: { w: 4, h: 2 } }
const WIDTH: Record<string, number> = { small: 3, half: 6, full: 12 }
const FN_WORD: Record<string, string> = { count: 'Count', sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest' }
const NUMERIC = new Set(['number', 'decimal', 'currency', 'integer'])
const DATES = new Set(['date', 'datetime'])
const MAX_TILES = 40

let dashMap: WeakMap<CoreServices, Map<string, Handler>> = new WeakMap()
function dashHandlers(services: CoreServices): Map<string, Handler> {
  let h = dashMap.get(services)
  if (!h) {
    const map = new Map<string, Handler>()
    const router = { add: (method: string, pattern: string, handler: Handler) => { map.set(`${method} ${pattern.replace(/^\/api\/v1/, '')}`, handler) }, onMutation: () => {} } as unknown as ApiRouter
    dashboardRoutes(router, services)
    dashMap.set(services, map)
    h = map
  }
  return h
}
/** tests: forget the routes made for a services object */
export function resetBuilderRoutes(): void { dashMap = new WeakMap() }
const dashCtx = (services: CoreServices, user: UserContext, body: unknown, params: Record<string, string>) =>
  ({ user, params, body, query: new URLSearchParams(), services, environmentId: currentEnvironment().id }) as unknown as Ctx

export async function readDashboard(services: CoreServices, user: UserContext, id: string): Promise<DashboardInfo> {
  const get = dashHandlers(services).get('GET /dashboards/:id')
  if (!get) throw new Error('Dashboards are not available here.')
  const want = id.trim()
  if (!want) throw new Error('Give the dashboard: its id, or its name.')
  if (/^dsh_[A-Za-z0-9]+$/.test(want)) return (await get(dashCtx(services, user, {}, { id: want }))) as DashboardInfo
  const list = dashHandlers(services).get('GET /dashboards')!
  const items = ((await list(dashCtx(services, user, {}, {}))) as { items: DashboardInfo[] }).items
  const hit = items.find((d) => d.name.toLowerCase() === want.toLowerCase()) ?? items.find((d) => d.name.toLowerCase().includes(want.toLowerCase()))
  if (!hit) throw new Error(`There is no dashboard "${want.slice(0, 60)}". The dashboards: ${items.map((d) => d.name).join(', ') || 'none yet'}.`)
  return hit
}

/** a dashboard as the model reads it: its tiles in plain terms */
export function dashboardOutline(d: DashboardInfo): Record<string, unknown> {
  return {
    id: d.id, name: d.name, range: d.def.range, canEdit: d.canEdit,
    tiles: d.def.tiles.map((t) => {
      const q = t.query
      const m = q?.measures?.[0]
      return {
        title: t.title, kind: t.kind,
        ...(q ? { list: q.table, measure: m ? `${m.fn}${m.col ? ` of ${m.col}` : ''}` : undefined, ...(q.groupBy?.length ? { by: q.groupBy.join(', ') } : {}), ...(q.bucket ? { over: `${q.bucket.col} by ${q.bucket.unit}` } : {}) } : {}),
        ...(t.text ? { text: t.text.slice(0, 200) } : {}),
      }
    }),
  }
}

export interface DashChangeDeps {
  /** a list by a loose name (tools.ts userTable) */
  table(name: string): Promise<TableDef>
  /** a column of a list by a loose name (tools.ts colOf) */
  column(t: TableDef, name: string): { name: string; displayName?: string; type: string }
}

const tileKey = (title: string): string => title.trim().toLowerCase()
function findTile(def: DashboardDef, name: string): TileDef {
  const k = tileKey(name)
  const t = def.tiles.find((x) => tileKey(x.title) === k) ?? def.tiles.filter((x) => tileKey(x.title).includes(k)).at(0)
  if (!k || !t) throw new Error(`The dashboard has no tile "${name.slice(0, 60)}". Its tiles: ${def.tiles.map((x) => x.title).join(', ') || 'none yet'}.`)
  return t
}
/** the next free place: beside the last row's tiles when it fits and covers nothing, else a new row under everything */
export function place(def: DashboardDef, w: number, h: number): TileDef['layout'] {
  if (!def.tiles.length) return { x: 0, y: 0, w, h }
  const bottom = Math.max(...def.tiles.map((t) => t.layout.y + t.layout.h))
  const lastY = Math.max(...def.tiles.map((t) => t.layout.y))
  const right = Math.max(...def.tiles.filter((t) => t.layout.y === lastY).map((t) => t.layout.x + t.layout.w))
  const at = { x: right, y: lastY, w, h }
  const hits = (l: TileDef['layout']) => l.x < at.x + at.w && at.x < l.x + l.w && l.y < at.y + at.h && at.y < l.y + l.h
  return right + w <= 12 && !def.tiles.some((t) => hits(t.layout)) ? at : { x: 0, y: bottom, w, h }
}

/** the changes asked, applied to a copy of the definition, checked as the dashboard designer checks it; and in words */
export async function applyDashboardChanges(def: DashboardDef, changes: unknown, deps: DashChangeDeps): Promise<{ def: DashboardDef; said: string[] }> {
  if (!Array.isArray(changes) || !changes.length) throw new Error('Give changes: at least one.')
  if (changes.length > 10) throw new Error('At most 10 changes at a time.')
  const next: DashboardDef = JSON.parse(JSON.stringify(def)) as DashboardDef
  const said: string[] = []
  let n = 0
  for (const raw of changes) {
    const c = obj(raw)
    const op = str(c.op)
    if (op === 'set_title') {
      const title = str(c.title).slice(0, 200)
      if (!title) throw new Error('set_title needs the new title.')
      said.push(`Call the dashboard "${title}"`)
      next.title = title
    } else if (op === 'set_range') {
      const r = RANGE_PRESETS.find((p) => p.key === str(c.range) || p.label.toLowerCase() === str(c.range).toLowerCase())
      if (!r) throw new Error(`range is one of: ${RANGE_KEYS.join(', ')}.`)
      next.range = r.key as RangePreset
      said.push(`Show ${r.label.toLowerCase()}`)
    } else if (op === 'remove_tile') {
      const t = findTile(next, str(c.tile))
      next.tiles = next.tiles.filter((x) => x !== t)
      said.push(`Take out the tile "${t.title}"`)
    } else if (op === 'rename_tile') {
      const t = findTile(next, str(c.tile))
      const title = str(c.title).slice(0, 120)
      if (!title) throw new Error('rename_tile needs the new title.')
      said.push(`Rename the tile "${t.title}" to "${title}"`)
      t.title = title
    } else if (op === 'add_tile') {
      if (next.tiles.length >= MAX_TILES) throw new Error(`A dashboard has at most ${MAX_TILES} tiles.`)
      const tile = await newTile(c, deps, `ai${Date.now().toString(36)}${n++}`)
      const size = SIZE[tile.kind as TileChoice]
      const w = WIDTH[str(c.width)] ?? size.w
      tile.layout = place(next, w, size.h)
      next.tiles.push(tile)
      said.push(`Add ${tile.kind === 'kpi' ? 'a number' : tile.kind === 'text' ? 'a text' : `a ${tile.kind === 'table' ? 'table' : `${tile.kind} chart`}`} "${tile.title}"${tile.query ? ` (${tileWords(tile.query)})` : ''}`)
    } else {
      throw new Error(`op is one of: ${DASH_CHANGES.join(', ')}.`)
    }
  }
  try {
    return { def: checkDashboardDef(next), said }
  } catch (e) {
    throw new Error(`The dashboard would not be valid: ${(e as Error).message}`)
  }
}

/** a new tile's query in words, with the list's and columns' own names as the person sees them */
const words = new WeakMap<QuerySpec, { list: string; by?: string }>()
function tileWords(q: QuerySpec): string {
  const m = q.measures[0]!
  const w = words.get(q)
  return `${m.label ?? m.fn} from ${w?.list ?? q.table}${q.groupBy?.length ? ` by ${w?.by ?? q.groupBy[0]}` : ''}${q.bucket ? ` by ${q.bucket.unit}` : ''}`
}

async function newTile(c: Record<string, unknown>, deps: DashChangeDeps, id: string): Promise<TileDef> {
  const kind = str(c.kind) as TileChoice
  if (!(TILE_CHOICES as readonly string[]).includes(kind)) throw new Error(`kind is one of: ${TILE_CHOICES.join(', ')}.`)
  if (kind === 'text') {
    const text = str(c.text).slice(0, 2000)
    if (!text) throw new Error('A text tile needs its text.')
    return { id, title: str(c.title).slice(0, 120) || 'Note', kind: 'text', text, layout: { x: 0, y: 0, w: 4, h: 2 } }
  }
  if (!str(c.list)) throw new Error('A tile needs the list it counts or adds up (list).')
  const t = await deps.table(str(c.list))
  const fn = (str(c.measure) || 'count') as (typeof MEASURES)[number]
  if (!(MEASURES as readonly string[]).includes(fn)) throw new Error(`measure is one of: ${MEASURES.join(', ')}.`)
  let col: { name: string; displayName?: string; type: string } | null = null
  if (fn !== 'count') {
    if (!str(c.column)) throw new Error(`${fn} needs the column to add up (column).`)
    col = deps.column(t, str(c.column))
    if (!NUMERIC.has(col.type)) throw new Error(`"${col.displayName || col.name}" is not a number or an amount; ${fn} needs one. Use count, or another column.`)
  }
  const mid = 'Value'
  const label = `${FN_WORD[fn]}${col ? ` ${col.displayName || col.name}` : ''}`
  const measure: MeasureSpec = { id: mid, label, fn, ...(col ? { col: col.name } : {}) }
  const query: QuerySpec = { table: t.name, measures: [measure] }
  words.set(query, { list: t.displayName })
  if (str(c.date_column)) {
    const d = deps.column(t, str(c.date_column))
    if (!DATES.has(d.type)) throw new Error(`"${d.displayName || d.name}" is not a date.`)
    query.dateColumn = { col: d.name, kind: d.type === 'datetime' ? 'datetime' : 'date' }
  }
  const title = str(c.title).slice(0, 120)
  if (kind === 'kpi') {
    if (query.dateColumn) query.compare = 'previousPeriod'
    return { id, title: title || label, kind, query, visual: { kpi: { measure: mid, ...(query.dateColumn ? { base: 'compare' as const } : {}), higherIsBetter: true } }, layout: { x: 0, y: 0, w: 3, h: 3 } }
  }
  if (kind === 'line') {
    const over = deps.column(t, str(c.by) || str(c.date_column))
    if (!DATES.has(over.type)) throw new Error('A line chart needs a date column in by (it is drawn over time).')
    const unit = (UNITS as readonly string[]).includes(str(c.unit)) ? (str(c.unit) as (typeof UNITS)[number]) : 'day'
    query.bucket = { col: over.name, unit }
    query.dateColumn ??= { col: over.name, kind: over.type === 'datetime' ? 'datetime' : 'date' }
    return { id, title: title || `${label} by ${unit}`, kind, query, visual: { category: '__bucket', series: [{ key: mid, label }] }, layout: { x: 0, y: 0, w: 6, h: 4 } }
  }
  if (!str(c.by)) throw new Error(`A ${kind} needs the column it groups by (by), such as Status or Customer.`)
  const by = deps.column(t, str(c.by))
  query.groupBy = [by.name]
  words.set(query, { list: t.displayName, by: by.displayName || by.name })
  query.sort = { by: mid, dir: 'desc' }
  query.top = { n: 12, others: 'Others' }
  return { id, title: title || `${label} by ${by.displayName || by.name}`, kind, query, visual: { category: by.name, series: [{ key: mid, label }] }, crossFilter: kind !== 'table', layout: { x: 0, y: 0, w: 6, h: 4 } }
}

/** saves through the dashboard designer's own route (owner or administrator only) */
export async function saveDashboard(services: CoreServices, user: UserContext, d: DashboardInfo, def: DashboardDef): Promise<DashboardInfo> {
  if (!d.canEdit) throw new Error('Only the owner of this dashboard can change it.')
  const patch = dashHandlers(services).get('PATCH /dashboards/:id')!
  return (await patch(dashCtx(services, user, { def, ...(def.title !== d.def.title ? { name: def.title } : {}) }, { id: d.id }))) as DashboardInfo
}

/* ------------------------------------------------------------------ automations */

export const FLOW_CHANGES = ['rename', 'turn_on', 'turn_off', 'set_time', 'remove_step'] as const

export async function readAutomation(services: CoreServices, user: UserContext, id: string): Promise<{ flow: FlowDef; canEdit: boolean }> {
  if (!services.flows) throw new Error('Automations are not available here.')
  const h = flowHandlers(services)
  const want = id.trim()
  if (!want) throw new Error('Give the automation: its id, or its name.')
  const list = ((await h.get('GET /flows')!(ctxOf(services, user, {}))) as { items: { id: string; name: string }[] }).items
  const hit = list.find((f) => f.id === want) ?? list.find((f) => f.name.toLowerCase() === want.toLowerCase()) ?? list.find((f) => f.name.toLowerCase().includes(want.toLowerCase()))
  if (!hit) throw new Error(`There is no automation "${want.slice(0, 60)}". The automations: ${list.slice(0, 30).map((f) => f.name).join(', ') || 'none yet'}.`)
  return (await h.get('GET /flows/:id')!(ctxOf(services, user, {}, { id: hit.id }))) as { flow: FlowDef; canEdit: boolean }
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** the schedules automations use in plain words (every day / a weekday / a day of the month at a time); others as cron.ts says them */
export function cronWords(cron: string): string {
  const m = /^(\d{1,2}) (\d{1,2}) (\*|\d{1,2}) \* (\*|[0-6])$/.exec(cron.trim())
  if (!m) return describeCron(cron)
  const at = `${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')}`
  if (m[3] === '*' && m[4] === '*') return `every day at ${at}`
  if (m[3] === '*') return `every ${DAY_NAMES[Number(m[4])]} at ${at}`
  if (m[4] === '*') return `every month on day ${m[3]} at ${at}`
  return describeCron(cron)
}

function whenOf(f: FlowDef): string {
  const t = f.trigger
  if (!t) return 'not set'
  if (t.type === 'schedule') return t.cron ? cronWords(t.cron) : `every ${t.everyMinutes} minutes`
  if (t.type === 'table') return `when an entry of ${t.table} is ${t.on.map((o) => (o === 'create' ? 'added' : o === 'update' ? 'changed' : o === 'delete' ? 'deleted' : o)).join(' or ')}`
  if (t.type === 'manual') return 'when started by hand'
  if (t.type === 'formSubmitted') return `when the form ${t.form} of an app is sent`
  return t.type
}
function stepList(steps: Step[], out: { name: string; kind: string }[] = []): { name: string; kind: string }[] {
  for (const s of steps) {
    out.push({ name: s.name, kind: s.kind })
    for (const l of childLists(s)) stepList(l.steps, out)
  }
  return out
}

/** an automation as the model reads it */
export function automationOutline(f: FlowDef, canEdit: boolean): Record<string, unknown> {
  return { id: f.id, name: f.name, on: f.enabled, canEdit, when: whenOf(f), ...(f.description ? { description: f.description } : {}), steps: stepList(f.steps ?? []).slice(0, 60) }
}

/** the changes asked: the body to save (only what changes) and the changes in words */
export function automationChanges(f: FlowDef, changes: unknown): { body: Record<string, unknown>; said: string[] } {
  if (!Array.isArray(changes) || !changes.length) throw new Error('Give changes: at least one.')
  if (changes.length > 6) throw new Error('At most 6 changes at a time.')
  const body: Record<string, unknown> = {}
  const said: string[] = []
  let steps: Step[] | null = null
  for (const raw of changes) {
    const c = obj(raw)
    const op = str(c.op)
    if (op === 'rename') {
      const name = str(c.name).slice(0, 200)
      if (!name) throw new Error('rename needs the new name.')
      body.name = name
      said.push(`Call it "${name}"`)
    } else if (op === 'turn_on' || op === 'turn_off') {
      body.enabled = op === 'turn_on'
      said.push(op === 'turn_on' ? 'Turn it on' : 'Turn it off (it stops running until turned on again)')
    } else if (op === 'set_time') {
      if (f.trigger?.type !== 'schedule') throw new Error(`This automation does not run on a schedule (it runs ${whenOf(f)}), so it has no time to change.`)
      const every = str(c.every) || 'day'
      if (!(EVERY as readonly string[]).includes(every)) throw new Error(`every is one of: ${EVERY.join(', ')}.`)
      const time = timeOf(str(c.time) || '09:00')
      const [hh, mm] = time.split(':').map(Number)
      let cron: string
      if (every === 'day') cron = `${mm} ${hh} * * *`
      else if (every === 'week') cron = `${mm} ${hh} * * ${weekdayOf(str(c.on) || 'monday')}`
      else {
        const day = Number(str(c.on) || '1')
        if (!Number.isInteger(day) || day < 1 || day > 28) throw new Error('For every month, on is the day of the month, 1 to 28.')
        cron = `${mm} ${hh} ${day} * *`
      }
      body.trigger = { ...f.trigger, cron, everyMinutes: undefined }
      said.push(`Run ${cronWords(cron)}`)
    } else if (op === 'remove_step') {
      const name = str(c.step).toLowerCase()
      steps ??= JSON.parse(JSON.stringify(f.steps ?? [])) as Step[]
      const take = (list: Step[]): boolean => {
        const i = list.findIndex((s) => s.name.toLowerCase() === name)
        if (i >= 0) { list.splice(i, 1); return true }
        return list.some((s) => childLists(s).some((l) => take(l.steps)))
      }
      if (!name || !take(steps)) throw new Error(`The automation has no step "${str(c.step).slice(0, 60)}". Its steps: ${stepList(f.steps ?? []).map((s) => s.name).join(', ') || 'none'}.`)
      body.steps = steps
      said.push(`Take out the step "${str(c.step)}"`)
    } else {
      throw new Error(`op is one of: ${FLOW_CHANGES.join(', ')}.`)
    }
  }
  return { body, said }
}

/**
 * saves through the flow designer's own route (its validation: a step another one uses cannot go, say). Refused while
 * the designer holds changes not published yet, so they are not lost.
 */
export async function saveAutomation(services: CoreServices, user: UserContext, f: FlowDef, body: Record<string, unknown>): Promise<FlowDef> {
  const h = flowHandlers(services)
  const draft = ((await h.get('GET /flows/:id/draft')!(ctxOf(services, user, {}, { id: f.id }))) as { draft: unknown }).draft
  if (draft) throw new Error('This automation has changes in its designer that are not published yet. Ask the person to publish or discard them first (on the right), then change it.')
  const { enabled, ...doc } = body
  let saved = f
  if (Object.keys(doc).length) saved = ((await h.get('PUT /flows/:id')!(ctxOf(services, user, doc, { id: f.id }))) as { flow: FlowDef }).flow
  if (enabled !== undefined && enabled !== saved.enabled) {
    await h.get(enabled ? 'POST /flows/:id/enable' : 'POST /flows/:id/disable')!(ctxOf(services, user, {}, { id: f.id }))
    saved = { ...saved, enabled: enabled === true }
  }
  return saved
}

/** the dashboards and automations the person can open, by name (the "@" list of the chat: mentions.ts) */
export async function dashboardNames(services: CoreServices, user: UserContext): Promise<{ id: string; name: string }[]> {
  const list = dashHandlers(services).get('GET /dashboards')
  if (!list) return []
  return ((await list(dashCtx(services, user, {}, {}))) as { items: DashboardInfo[] }).items.map((d) => ({ id: d.id, name: d.name }))
}
export async function automationNames(services: CoreServices, user: UserContext): Promise<{ id: string; name: string }[]> {
  if (!services.flows) return []
  return ((await flowHandlers(services).get('GET /flows')!(ctxOf(services, user, {}))) as { items: { id: string; name: string }[] }).items.map((f) => ({ id: f.id, name: f.name }))
}
