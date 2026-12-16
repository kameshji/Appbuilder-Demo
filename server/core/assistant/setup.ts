/**
 * PA Studio, AI first (docs/plan/ai-first-restructure.md, phase 3): "set up my business from a sentence". The model
 * proposes lists (tables) with their columns; the person sees the plan as a card, may change it, and only after Approve
 * are the lists made, through the same route as the New table button (POST /tables, called in-process so its checks,
 * names and audit are the same). The app on top of them is made on the page with one more click (src/autoapp).
 */
import type { Ctx, Handler, Router, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { TableDef } from '../../../src/platform/contracts.ts'
import { registerTableRoutes } from '../../routes/meta/tables.ts'

export const LIST_TYPES = ['text', 'multiline', 'phone', 'email', 'number', 'currency', 'date', 'boolean', 'choice'] as const
export type ListType = (typeof LIST_TYPES)[number]
export interface ListColumn { name: string; type: ListType; choices?: string[] }
export interface ListPlan { name: string; columns: ListColumn[] }

export const PLAN_LIMITS = { lists: 6, columns: 12, name: 60, choices: 20 } as const
const TYPE_WORD: Record<ListType, string> = { text: 'text', multiline: 'long text', phone: 'phone', email: 'e-mail', number: 'number', currency: 'amount', date: 'date', boolean: 'yes/no', choice: 'choice' }

const text = (v: unknown): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '')

/** the plan the model (or the person's edit) gave, checked; a problem is said in a sentence the model can act on */
export function checkPlan(lists: unknown, existing: TableDef[]): ListPlan[] {
  if (!Array.isArray(lists) || !lists.length) throw new Error('Give lists: at least one list with its columns.')
  if (lists.length > PLAN_LIMITS.lists) throw new Error(`At most ${PLAN_LIMITS.lists} lists at a time. Start with the ones the person needs first.`)
  const taken = new Set(existing.flatMap((t) => [t.name.toLowerCase(), t.displayName.toLowerCase()]))
  const seen = new Set<string>()
  return lists.map((l, i) => {
    const o = (l && typeof l === 'object' && !Array.isArray(l) ? l : {}) as Record<string, unknown>
    const name = text(o.name)
    if (!name) throw new Error(`List ${i + 1} has no name.`)
    if (name.length > PLAN_LIMITS.name) throw new Error(`The list name "${name.slice(0, 20)}…" is too long (at most ${PLAN_LIMITS.name} characters).`)
    if (taken.has(name.toLowerCase())) throw new Error(`There is already a list called "${name}". Use it (read_rows, create_row) or pick another name.`)
    if (seen.has(name.toLowerCase())) throw new Error(`The list "${name}" is in the plan twice.`)
    seen.add(name.toLowerCase())
    if (!Array.isArray(o.columns) || !o.columns.length) throw new Error(`The list "${name}" has no columns.`)
    return { name, columns: checkColumns(name, o.columns, new Set()) }
  })
}

/** the columns of one list, checked; taken: names (lower case) the list has already */
function checkColumns(name: string, given: unknown[], taken: Set<string>): ListColumn[] {
  if (given.length > PLAN_LIMITS.columns) throw new Error(`The list "${name}" has more than ${PLAN_LIMITS.columns} columns. Keep the ones the person needs.`)
  const cols = new Set<string>()
  return given.map((c, j): ListColumn => {
    const x = (c && typeof c === 'object' && !Array.isArray(c) ? c : {}) as Record<string, unknown>
    const cn = text(x.name)
    if (!cn) throw new Error(`Column ${j + 1} of "${name}" has no name.`)
    if (cn.length > PLAN_LIMITS.name) throw new Error(`The column name "${cn.slice(0, 20)}…" is too long.`)
    if (cols.has(cn.toLowerCase())) throw new Error(`"${name}" has the column "${cn}" twice.`)
    if (taken.has(cn.toLowerCase())) throw new Error(`"${name}" has a column "${cn}" already.`)
    cols.add(cn.toLowerCase())
    const type = (LIST_TYPES as readonly string[]).includes(x.type as string) ? (x.type as ListType) : 'text'
    if (type !== 'choice') return { name: cn, type }
    const choices = [...new Set((Array.isArray(x.choices) ? x.choices : []).map(text).filter(Boolean))]
    if (!choices.length) throw new Error(`The choice column "${cn}" of "${name}" needs its choices.`)
    if (choices.length > PLAN_LIMITS.choices) throw new Error(`The column "${cn}" has more than ${PLAN_LIMITS.choices} choices.`)
    return { name: cn, type, choices }
  })
}

/** new columns for a list that exists (the list open beside the chat, say), checked against the columns it has */
export function checkNewColumns(table: TableDef, columns: unknown): ListColumn[] {
  if (!Array.isArray(columns) || !columns.length) throw new Error('Give columns: at least one new column.')
  const taken = new Set(table.columns.flatMap((c) => [c.name.toLowerCase(), (c.displayName || c.name).toLowerCase()]))
  return checkColumns(table.displayName, columns, taken)
}

/** the new columns in plain words, as the person reads them before Approve */
export function columnsText(table: TableDef, cols: ListColumn[]): string {
  return `Add to ${table.displayName}: ${cols.map((c) => `${c.name} (${TYPE_WORD[c.type]}${c.choices ? ` ${c.choices.join('/')}` : ''})`).join(', ')}.`
}

/** adds checked columns to a list, through the same route as the table designer (only makers may change lists) */
export async function addColumns(services: CoreServices, user: UserContext, table: TableDef, cols: ListColumn[]): Promise<string[]> {
  if (!user.privileges.isMaker) throw new Error('Only someone who may build can change lists. Ask the owner of PA Studio.')
  const post = tableRoutes(services).get('POST /tables/:id/columns')
  if (!post) throw new Error('Lists cannot be changed here.')
  const added: string[] = []
  for (const c of cols) {
    const body = { displayName: c.name, type: c.type, ...(c.choices ? { choices: c.choices } : {}) }
    const ctx = { user, params: { id: table.id }, body, query: new URLSearchParams(), services } as unknown as Ctx
    await post(ctx)
    added.push(c.name)
  }
  return added
}

/** the plan in plain words, as the person reads it before Approve */
export function planText(plan: ListPlan[]): string {
  const one = (l: ListPlan) => `${l.name} (${l.columns.map((c) => `${c.name}: ${TYPE_WORD[c.type]}${c.choices ? ` ${c.choices.join('/')}` : ''}`).join(', ')})`
  return `Make ${plan.length === 1 ? 'a new list' : `${plan.length} new lists`}: ${plan.map(one).join('; ')}.`
}

/** the table routes, to call one in-process with the person's own rights (only makers may make tables) */
function tableRoutes(services: CoreServices): Map<string, Handler> {
  const h = new Map<string, Handler>()
  const router: Router = { add: (method, pattern, handler) => { h.set(`${method} ${pattern.replace(/^\/api\/v1/, '')}`, handler) } }
  registerTableRoutes(router, services)
  return h
}

/** makes the lists of a checked plan; on a problem the lists made before it stay (each is its own table) */
export async function makeLists(services: CoreServices, user: UserContext, plan: ListPlan[]): Promise<TableDef[]> {
  if (!user.privileges.isMaker) throw new Error('Only someone who may build can make new lists. Ask the owner of PA Studio.')
  const post = tableRoutes(services).get('POST /tables')
  if (!post) throw new Error('Lists cannot be made here.')
  const made: TableDef[] = []
  for (const l of plan) {
    const body = { displayName: l.name, columns: l.columns.map((c) => ({ displayName: c.name, type: c.type, ...(c.choices ? { choices: c.choices } : {}) })) }
    const ctx = { user, params: {}, body, query: new URLSearchParams(), services } as unknown as Ctx
    made.push((await post(ctx)) as TableDef)
  }
  return made
}
