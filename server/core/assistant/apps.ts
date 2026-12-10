/**
 * PA Studio, AI first: the assistant makes apps and changes them, so the person can build by chatting. Four tools
 * (tools.ts): list_apps, read_app (an outline the model can change from), make_app (the same generator as the "Make
 * an app" button: src/autoapp) and change_app (small edits: a property, a new UI component, a removed one, a new
 * screen). Everything goes through the app routes, called in-process with the person's own rights, so the checks,
 * the unique names and the audit are the same as the Studio's. Only someone who may build can make or change an app.
 *
 * A change is checked before the person approves it: every formula must parse (fx.check), names stay unique across
 * the app and never shadow a table, and a UI component other formulas still name is not removed. The page opens the
 * app beside the chat, and an app that is open takes the new definition at once (its data and variables stay).
 * Undo puts the previous definition back (or deletes an app it made), unless the app was changed again since.
 *
 * Shared-code style for the pure parts (outline, applyChanges): no services, so the tests call them directly.
 */
import type { Ctx, Handler, Router, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { AppDef, ControlNode } from '../../../src/contracts.ts'
import type { AppMeta, TableDef } from '../../../src/platform/contracts.ts'
import { fx } from '../../../src/fx/index.ts'
import { generateApp } from '../../../src/autoapp/generate.ts'
import { registerAppRoutes } from '../../routes/meta/apps.ts'

/** the UI components the assistant may add, with their size when none is given (src/controls defaultSize) */
export const ADDABLE: Record<string, { w: number; h: number }> = {
  Label: { w: 200, h: 32 }, Button: { w: 120, h: 40 }, TextInput: { w: 240, h: 40 }, Checkbox: { w: 160, h: 24 },
  Toggle: { w: 160, h: 28 }, Dropdown: { w: 240, h: 40 }, Image: { w: 160, h: 120 }, Rectangle: { w: 160, h: 96 },
  Container: { w: 320, h: 240 }, Gallery: { w: 320, h: 320 },
}
export const CHANGE_KINDS = ['set', 'add', 'remove', 'add_screen'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]
export interface AppChange { do: ChangeKind; target?: string; property?: string; formula?: string; type?: string; screen?: string; inside?: string; name?: string; props?: Record<string, string> }
export const APP_LIMITS = { changes: 20, outline: 14_000, formula: 4_000, name: 60, apps: 50 } as const

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/
const GEO = ['X', 'Y', 'Width', 'Height']
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/* ------------------------------------------------------------------ reading an app */

function walk(nodes: ControlNode[], fn: (n: ControlNode, parent: ControlNode | null, depth: number) => void, parent: ControlNode | null = null, depth = 0): void {
  for (const n of nodes) {
    fn(n, parent, depth)
    walk(n.children ?? [], fn, n, depth + 1)
  }
}
const allNodes = (def: AppDef): ControlNode[] => {
  const out: ControlNode[] = []
  walk(def.screens, (n) => out.push(n))
  return out
}
/** a formula as the model reads it: without the leading "=" */
const bare = (f: string): string => (f.startsWith('=') ? f.slice(1) : f)

/**
 * The app as lines the model can change from: each screen, then its UI components with their type, place and size,
 * and every property that is set. Long formulas are cut; a big app is cut at a screen, with a line saying how to see
 * the rest (screen: the name of one screen).
 */
export function appOutline(def: AppDef, screen?: string): string {
  const lines: string[] = [`App "${def.name}", design size ${def.width} x ${def.height}.`]
  const app = Object.entries(def.appProps ?? {}).filter(([, f]) => bare(f).trim() && bare(f).trim() !== 'false')
  if (app.length) lines.push(`App: ${app.map(([k, f]) => `${k}=${cut(bare(f), 200)}`).join(' | ')}`)
  const screens = screen ? def.screens.filter((s) => s.name.toLowerCase() === screen.toLowerCase()) : def.screens
  if (screen && !screens.length) throw new Error(`The app has no screen "${screen}". Its screens: ${def.screens.map((s) => s.name).join(', ')}.`)
  let size = lines.join('\n').length
  for (const [i, s] of screens.entries()) {
    const part: string[] = []
    walk([s], (n, _p, depth) => {
      const geo = GEO.map((g) => n.props[g]).every((f) => f !== undefined) ? ` at ${GEO.map((g) => bare(n.props[g]!)).join(',')}` : ''
      const props = Object.entries(n.props).filter(([k]) => !GEO.includes(k)).map(([k, f]) => `${k}=${cut(bare(f), 160)}`)
      part.push(`${'  '.repeat(depth)}${depth ? '- ' : 'Screen '}${n.name}${depth ? ` (${n.type})` : ''}${geo}${props.length ? `: ${props.join(' | ')}` : ''}`)
    })
    const t = part.join('\n')
    if (size + t.length > APP_LIMITS.outline && i > 0) {
      lines.push(`(Not shown: the screens ${screens.slice(i).map((x) => x.name).join(', ')}. Read one with screen: its name.)`)
      break
    }
    lines.push(size + t.length > APP_LIMITS.outline ? cut(t, APP_LIMITS.outline - size) : t)
    size += t.length
  }
  return lines.join('\n')
}

/* ------------------------------------------------------------------ changing an app */

/** a formula as stored ("=..."); a problem is said in a sentence the model can act on */
function formulaOf(raw: unknown, where: string): string {
  const s = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : ''
  if (!s) throw new Error(`Give the formula for ${where}.`)
  if (s.length > APP_LIMITS.formula) throw new Error(`The formula for ${where} is too long.`)
  const f = s.startsWith('=') ? s : `=${s}`
  const errors = fx.check(f)
  if (errors.length) throw new Error(`The formula for ${where} does not work: ${errors[0]!.message}. A text needs double quotes ("Hello"), a colour RGBA(79, 70, 229, 1) or Color.Red, a number 12.`)
  return f
}

/** another formula of the app that names `name` (removing it would break that one) */
function usedBy(def: AppDef, name: string, skip: Set<ControlNode>): string | null {
  const re = new RegExp(`(^|[^A-Za-z0-9_.'])${name}([^A-Za-z0-9_]|$)`)
  for (const [k, f] of Object.entries(def.appProps ?? {})) if (re.test(f)) return `App.${k}`
  for (const n of allNodes(def)) {
    if (skip.has(n)) continue
    for (const [k, f] of Object.entries(n.props)) if (re.test(f)) return `${n.name}.${k}`
  }
  return null
}

/** properties are case-sensitive: the usual ones in their own case, any other with a capital first letter */
const KNOWN_PROPS = ['Text', 'Fill', 'Color', 'Size', 'FontWeight', 'Font', 'Align', 'Visible', 'DisplayMode', 'OnSelect', 'OnChange', 'OnVisible', 'OnStart', 'Default', 'HintText', 'Items', 'Image', 'Tooltip', 'BorderColor', 'BorderThickness', 'BorderRadius', 'HoverFill', 'PressedFill', 'X', 'Y', 'Width', 'Height', 'Value', 'Label', 'Placeholder', 'Mode', 'Icon']
function propName(n: ControlNode | null, wanted: string): string {
  const k = wanted.toLowerCase()
  return Object.keys(n?.props ?? {}).find((x) => x.toLowerCase() === k) ?? KNOWN_PROPS.find((x) => x.toLowerCase() === k) ?? wanted[0]!.toUpperCase() + wanted.slice(1)
}

const numberOf = (f: string | undefined): number | null => {
  const m = f ? /^=\s*(-?\d+(?:\.\d+)?)\s*$/.exec(f) : null
  return m ? Number(m[1]) : null
}

/**
 * Applies the changes to a copy of the app; returns it with each change in plain words. `tables`: names of the
 * environment's tables (a UI component is never named like one). Throws on the first change that does not fit,
 * so nothing half-done is ever saved.
 */
export function applyChanges(defIn: AppDef, changes: unknown, tables: string[], newId: () => string): { def: AppDef; said: string[] } {
  if (!Array.isArray(changes) || !changes.length) throw new Error('Give changes: at least one change.')
  if (changes.length > APP_LIMITS.changes) throw new Error(`At most ${APP_LIMITS.changes} changes at a time.`)
  const def = structuredClone(defIn)
  const said: string[] = []
  const taken = (): Set<string> => new Set([...allNodes(def).map((n) => n.name.toLowerCase()), ...tables.map((t) => t.toLowerCase())])
  const find = (name: string): ControlNode => {
    const n = allNodes(def).find((x) => x.name.toLowerCase() === name.toLowerCase())
    if (!n) throw new Error(`The app has no UI component or screen "${name}". Read the app (read_app) for the names.`)
    return n
  }
  const freeName = (wanted: string, base: string): string => {
    const t = taken()
    if (wanted) {
      if (!NAME.test(wanted) || wanted.length > APP_LIMITS.name) throw new Error(`"${wanted}" cannot be a name: letters and digits only, starting with a letter.`)
      if (t.has(wanted.toLowerCase())) throw new Error(`The name "${wanted}" is taken in this app (or is a table). Pick another.`)
      return wanted
    }
    for (let i = 1; ; i++) if (!t.has(`${base}${i}`.toLowerCase())) return `${base}${i}`
  }
  for (const [i, raw] of changes.entries()) {
    const c = (isObj(raw) ? raw : {}) as Record<string, unknown>
    const kind = c.do as ChangeKind
    if (!CHANGE_KINDS.includes(kind)) throw new Error(`Change ${i + 1}: "do" is one of ${CHANGE_KINDS.join(', ')}.`)
    if (kind === 'set') {
      const target = text(c.target)
      const prop = text(c.property)
      if (!NAME.test(prop)) throw new Error(`Change ${i + 1}: give the property to set (Text, Fill, Color, Visible, OnSelect...).`)
      if (target.toLowerCase() === 'app') {
        const key = Object.keys(def.appProps ?? {}).find((x) => x.toLowerCase() === prop.toLowerCase()) ?? propName(null, prop)
        def.appProps = { ...(def.appProps ?? {}), [key]: formulaOf(c.formula, `App.${key}`) }
        said.push(`set App.${key} to ${cut(bare(def.appProps[key]!), 80)}`)
        continue
      }
      const n = find(target)
      const key = propName(n, prop)
      n.props[key] = formulaOf(c.formula, `${n.name}.${key}`)
      said.push(`set ${n.name}.${key} to ${cut(bare(n.props[key]!), 80)}`)
    } else if (kind === 'add') {
      const type = Object.keys(ADDABLE).find((k) => k.toLowerCase() === text(c.type).toLowerCase())
      if (!type) throw new Error(`Change ${i + 1}: the type is one of ${Object.keys(ADDABLE).join(', ')}.`)
      const screenName = text(c.screen) || def.screens[0]?.name || ''
      const scr = def.screens.find((s) => s.name.toLowerCase() === screenName.toLowerCase())
      if (!scr) throw new Error(`Change ${i + 1}: the app has no screen "${screenName}". Its screens: ${def.screens.map((s) => s.name).join(', ')}.`)
      let parent: ControlNode = scr
      if (text(c.inside)) {
        let found: ControlNode | null = null
        walk(scr.children, (n) => { if (n.name.toLowerCase() === text(c.inside).toLowerCase()) found = n })
        if (!found) throw new Error(`Change ${i + 1}: the screen ${scr.name} has no "${text(c.inside)}" to put it in.`)
        parent = found
      }
      const props: Record<string, string> = {}
      for (const [k, v] of Object.entries(isObj(c.props) ? c.props : {})) {
        if (!NAME.test(k)) throw new Error(`Change ${i + 1}: "${k}" is not a property name.`)
        props[propName(null, k)] = formulaOf(v, `${type}.${propName(null, k)}`)
      }
      const size = ADDABLE[type]!
      // below what is there when no place is given (a new label lands under the last UI component, not on top of it)
      const below = Math.max(0, ...parent.children.map((x) => (numberOf(x.props.Y) ?? 0) + (numberOf(x.props.Height) ?? 0)))
      props.X ??= '=20'
      props.Y ??= `=${Math.round(below + 12)}`
      props.Width ??= `=${size.w}`
      props.Height ??= `=${size.h}`
      const node: ControlNode = { id: newId(), name: freeName(text(c.name), type), type, props, children: [] }
      parent.children.push(node)
      said.push(`add ${type} ${node.name} on ${scr.name}${parent !== scr ? ` in ${parent.name}` : ''}`)
    } else if (kind === 'remove') {
      const n = find(text(c.target))
      const isScreen = def.screens.includes(n)
      if (isScreen && def.screens.length === 1) throw new Error('The only screen of an app cannot be removed.')
      const gone = new Set<ControlNode>()
      walk([n], (x) => gone.add(x))
      for (const x of gone) {
        const user = usedBy(def, x.name, gone)
        if (user) throw new Error(`${x.name} is still used by ${user}. Change that formula first (in the same changes, before this one).`)
      }
      if (isScreen) def.screens = def.screens.filter((s) => s !== n)
      else walk(def.screens, (x) => { x.children = x.children.filter((y) => y !== n) })
      said.push(`remove ${isScreen ? 'the screen ' : ''}${n.name}`)
    } else {
      const name = freeName(text(c.name), 'Screen')
      const fill = c.formula !== undefined ? formulaOf(c.formula, `${name}.Fill`) : '=Color.White'
      def.screens.push({ id: newId(), name, type: 'Screen', props: { Fill: fill }, children: [] })
      said.push(`add the screen ${name}`)
    }
  }
  return { def, said }
}

/* ------------------------------------------------------------------ the app routes, called in-process */

function appRoutes(services: CoreServices): Map<string, Handler> {
  const h = new Map<string, Handler>()
  const router: Router = { add: (method, pattern, handler) => { h.set(`${method} ${pattern.replace(/^\/api\/v1/, '')}`, handler) } }
  registerAppRoutes(router, services)
  return h
}
async function callRoute<T>(services: CoreServices, user: UserContext, key: string, params: Record<string, string>, body: unknown): Promise<T> {
  const handler = appRoutes(services).get(key)
  if (!handler) throw new Error('Apps cannot be changed here.')
  const ctx = { user, params, body, query: new URLSearchParams(), services } as unknown as Ctx
  return (await handler(ctx)) as T
}
const mayBuild = (user: UserContext) => {
  if (!user.privileges.isMaker) throw new Error('Only someone who may build can make or change apps. Ask the owner of PA Studio.')
}

/** the person's apps, by name (as pickByName in tools.ts: exact, then loose, never a guess between two) */
export async function appByName(services: CoreServices, pick: (items: { name: string; displayName: string; id: string }[], wanted: string) => { id: string } | undefined, wanted: string): Promise<{ meta: AppMeta; definition: AppDef }> {
  const apps = await services.meta.apps.list()
  const byId = apps.find((a) => a.id === wanted.trim())
  const hit = byId ?? pick(apps.map((a) => ({ name: a.name, displayName: a.name, id: a.id })), wanted)
  const got = hit ? await services.meta.apps.get(hit.id) : null
  if (!got) throw new Error(`There is no app called "${wanted}". The apps: ${apps.slice(0, 30).map((a) => a.name).join(', ') || 'none yet'}.`)
  return got
}

export interface MadeApp { meta: AppMeta; def: AppDef; screens: string[]; issues: string[] }
/** the generated app for these tables, not saved yet (what the person reads before Approve) */
export function planApp(all: TableDef[], name: string, tables: TableDef[], device: 'desktop' | 'phone'): { def: AppDef; screens: string[]; issues: string[] } {
  const { def, plan } = generateApp(all, { name, device, ...(device === 'desktop' ? { width: 1280, height: 800 } : {}), tables: tables.map((t) => t.name) })
  if (!plan.tables.length) throw new Error(plan.issues[0]?.message ?? 'Choose at least one list for the app.')
  return { def, screens: def.screens.map((s) => s.name), issues: plan.issues.filter((x) => x.level === 'blocked' || x.level === 'skipped').map((x) => x.message) }
}

export async function makeApp(services: CoreServices, user: UserContext, all: TableDef[], name: string, tables: TableDef[], device: 'desktop' | 'phone'): Promise<MadeApp> {
  mayBuild(user)
  const p = planApp(all, name, tables, device)
  const meta = await callRoute<AppMeta>(services, user, 'POST /apps', {}, { name, width: p.def.width, height: p.def.height, template: 'blank' })
  // the route may have made the name unique ("Stock app (2)")
  const saved = await callRoute<AppMeta>(services, user, 'PUT /apps/:id', { id: meta.id }, { definition: { ...p.def, name: meta.name } })
  return { meta: saved, def: p.def, screens: p.screens, issues: p.issues }
}

export async function saveApp(services: CoreServices, user: UserContext, id: string, def: AppDef): Promise<AppMeta> {
  mayBuild(user)
  return callRoute<AppMeta>(services, user, 'PUT /apps/:id', { id }, { definition: def })
}

/** Undo of make_app (before: null, the app is deleted) or change_app (the previous definition is put back) */
export async function undoApp(services: CoreServices, user: UserContext, id: string, before: AppDef | null, modifiedOn: string): Promise<void> {
  const cur = await services.meta.apps.get(id)
  if (!cur) throw new Error('The app is not there any more, so there is nothing to undo.')
  if (cur.meta.modifiedOn !== modifiedOn) throw new Error('The app was changed again since, so it was not undone. Change it in the Studio, or ask for the change.')
  mayBuild(user)
  if (before) await callRoute(services, user, 'PUT /apps/:id', { id }, { definition: { ...before, name: cur.meta.name } })
  else await callRoute(services, user, 'DELETE /apps/:id', { id }, {})
}

/** an undo plan is kept only when it is not too big for the chat's saved state */
export const UNDO_MAX = 400_000
