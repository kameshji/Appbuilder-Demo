/**
 * The assistant's tools (Appbuilder Personal P6; docs/plan/personal-spec.md section 7.3). Each tool is one entry of
 * TOOL_LIST: a name, what it is for, the shape of its arguments, whether it only reads or changes something, and what
 * it does. A later version adds a tool by adding an entry; the settings switch tools on and off by name, so the
 * person's choices carry over (settings.ts).
 *
 * Every tool works as the signed-in person through the server's own data service, so the rights that hold for the
 * person hold for the assistant. System tables are not offered. There is no tool that deletes, sends a message, reads a
 * web page, runs a program or touches files. Private clips are never returned.
 */
import type { SqlDb, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { TableDef } from '../../../src/platform/contracts.ts'
import { ACTIVITY_PRIORITIES, SYS } from '../../../src/platform/system-tables.ts'
import { currentEnvironment } from '../env-context.ts'
import { addTextClip, keptClipsSql } from '../clipboard/index.ts'
import type { AssistantSettings } from './settings.ts'
import type { Provider } from './provider.ts'
import type { Knowledge } from './rag.ts'
import { findSkill, skillText, type Skill } from './skills.ts'
import type { ToolClass, ToolDef } from './run.ts'

export interface ToolContext { services: CoreServices; db: SqlDb; user: UserContext; settings: AssistantSettings; knowledge: Knowledge; provider: Provider | null; skills: Skill[] }
interface ToolEntry {
  name: string; title: string; class: ToolClass; trusted?: boolean; description: string; parameters: Record<string, unknown>
  run(c: ToolContext, args: Record<string, unknown>): Promise<unknown>
}

export const ROWS_MAX = 50
const str = (v: unknown): string => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v))
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })
const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** the person's own tables (never the system's), by name or display name */
async function userTable(c: ToolContext, name: unknown): Promise<TableDef> {
  const k = str(name).trim().toLowerCase()
  const t = (await c.services.meta.tables.list()).find((x) => !x.system && (x.name.toLowerCase() === k || x.displayName.toLowerCase() === k))
  if (!t) throw new Error(`There is no table called "${str(name)}". Use list_tables to see the tables.`)
  return t
}
const activities = async (c: ToolContext): Promise<TableDef> => {
  const t = (await c.services.meta.tables.list()).find((x) => x.id === SYS.activities)
  if (!t) throw new Error('Tasks and notes are not available in this workspace.')
  return t
}
/** values for a row of a table: only its own columns, by name or display name */
function rowValues(t: TableDef, values: unknown): Record<string, string | number | boolean | null> {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('values must be an object of column names and values.')
  const out: Record<string, string | number | boolean | null> = {}
  for (const [k, v] of Object.entries(values as Record<string, unknown>)) {
    const col = t.columns.find((x) => x.name.toLowerCase() === k.toLowerCase() || x.displayName.toLowerCase() === k.toLowerCase())
    if (!col) throw new Error(`The table ${t.displayName} has no column "${k}". Its columns: ${t.columns.map((x) => x.name).join(', ')}.`)
    if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) throw new Error(`The value of "${k}" must be text, a number, true, false or null.`)
    out[col.name] = v as string | number | boolean | null
  }
  if (!Object.keys(out).length) throw new Error('Give at least one value.')
  return out
}
const CLIPS = (): string => `"${currentEnvironment().schema}"."ab_clips"`

export const TOOL_LIST: ToolEntry[] = [
  {
    name: 'use_skill', title: 'Load a skill', class: 'read', trusted: true,
    description: 'Loads the instructions of one of the person\'s skills by its name. Use it before acting when a request fits a skill.',
    parameters: obj({ name: { type: 'string', maxLength: 100 } }, ['name']),
    run: async (c, a) => {
      const s = findSkill(c.skills, str(a.name))
      if (!s) throw new Error(`There is no skill called "${str(a.name)}". Skills: ${c.skills.filter((x) => x.enabled).map((x) => x.name).join(', ') || 'none'}.`)
      return skillText(s)
    },
  },
  {
    name: 'search_knowledge', title: 'Search notes, tasks, clips and chosen tables', class: 'read',
    description: 'Finds pieces of the person\'s own notes, tasks, text clips and chosen tables that fit a question. Use it for anything the person wrote down or saved.',
    parameters: obj({ query: { type: 'string', maxLength: 500 }, top: { type: 'integer', minimum: 1, maximum: 12 } }, ['query']),
    run: async (c, a) => {
      const r = await c.knowledge.search(c.db, c.settings, c.provider, str(a.query), typeof a.top === 'number' ? a.top : undefined)
      return { results: r.hits.map((h) => ({ source: h.kind, title: h.title, text: h.text })), ...(r.problem ? { note: r.problem } : {}), ...(r.hits.length ? {} : { found: 'nothing' }) }
    },
  },
  {
    name: 'list_tables', title: 'List tables', class: 'read',
    description: 'Lists the person\'s tables with their columns.',
    parameters: obj({}),
    run: async (c) => (await c.services.meta.tables.list()).filter((t) => !t.system).slice(0, 100).map((t) => ({ table: t.name, title: t.displayName, columns: t.columns.slice(0, 60).map((x) => ({ name: x.name, type: x.type, ...(x.required ? { required: true } : {}) })) })),
  },
  {
    name: 'read_rows', title: 'Read rows of a table', class: 'read',
    description: `Reads rows of one table, a page at a time (at most ${ROWS_MAX} rows). Use skip for the next page.`,
    parameters: obj({ table: { type: 'string', maxLength: 100 }, top: { type: 'integer', minimum: 1, maximum: ROWS_MAX }, skip: { type: 'integer', minimum: 0, maximum: 1_000_000 } }, ['table']),
    run: async (c, a) => {
      const t = await userTable(c, a.table)
      const top = typeof a.top === 'number' ? a.top : 20
      const res = await c.services.data.query(c.user, t, { top: top + 1, skip: typeof a.skip === 'number' ? a.skip : 0 })
      return { table: t.name, rows: res.rows.slice(0, top), more: res.rows.length > top }
    },
  },
  {
    name: 'list_tasks', title: 'List tasks', class: 'read',
    description: 'Lists the person\'s tasks. status: open (default), done or all.',
    parameters: obj({ status: { type: 'string', enum: ['open', 'done', 'all'] }, top: { type: 'integer', minimum: 1, maximum: ROWS_MAX } }),
    run: async (c, a) => {
      const acts = await activities(c)
      const status = str(a.status) || 'open'
      const where = { and: [{ col: 'Type', op: 'eq' as const, value: 'Task' }, ...(status === 'open' ? [{ col: 'Status', op: 'in' as const, value: ['Open', 'In progress'] }] : status === 'done' ? [{ col: 'Status', op: 'eq' as const, value: 'Done' }] : [])] }
      const res = await c.services.data.query(c.user, acts, { where, select: ['id', 'Subject', 'Status', 'Priority', 'DueOn', 'Description'], orderBy: [{ col: 'DueOn', dir: 'asc' }], top: typeof a.top === 'number' ? a.top : 30 })
      return res.rows.map((r) => ({ id: str(r.id), subject: str(r.Subject), status: str(r.Status), priority: str(r.Priority), due: str(r.DueOn).slice(0, 10) || null, ...(str(r.Description) ? { description: str(r.Description).slice(0, 300) } : {}) }))
    },
  },
  {
    name: 'list_clips', title: 'List text clips', class: 'read',
    description: 'Lists text the person kept on the clipboard page (never clips marked private). query filters by words.',
    parameters: obj({ query: { type: 'string', maxLength: 200 }, top: { type: 'integer', minimum: 1, maximum: 20 } }),
    run: async (c, a) => {
      const q = str(a.query).trim()
      const rows = await c.db.query<{ id: string; text: string }>(
        `SELECT id, left(text, 1500) AS text FROM ${CLIPS()} WHERE kind = 'text' AND NOT private AND ${keptClipsSql()} AND ($1 = '' OR text ILIKE $2) ORDER BY pinned DESC, used_on DESC LIMIT ${typeof a.top === 'number' ? Math.floor(a.top) : 10}`,
        [q, '%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%'],
      )
      return rows.map((r) => ({ id: r.id, text: r.text }))
    },
  },
  {
    name: 'create_task', title: 'Create a task', class: 'write',
    description: 'Creates a task for the person. due is a date (YYYY-MM-DD) or a date and time (ISO 8601).',
    parameters: obj({ subject: { type: 'string', maxLength: 200 }, description: { type: 'string', maxLength: 4000 }, due: { type: 'string', maxLength: 40 }, priority: { type: 'string', enum: ACTIVITY_PRIORITIES } }, ['subject']),
    run: async (c, a) => {
      const acts = await activities(c)
      let due: string | null = null
      if (str(a.due)) {
        const d = new Date(str(a.due))
        if (Number.isNaN(d.getTime())) throw new Error('due is not a date. Use YYYY-MM-DD.')
        due = d.toISOString()
      }
      const row = await c.services.data.insert(c.user, acts, { Type: 'Task', Subject: str(a.subject).trim(), ...(str(a.description) ? { Description: str(a.description) } : {}), ...(due ? { DueOn: due } : {}), Priority: str(a.priority) || 'Normal', Status: 'Open', AssignedTo: c.user.user.id })
      return { created: 'task', id: str(row.id), subject: str(row.Subject) }
    },
  },
  {
    name: 'write_note', title: 'Write a note', class: 'write',
    description: 'Saves a new note with a title and plain text (blank lines separate paragraphs).',
    parameters: obj({ title: { type: 'string', maxLength: 200 }, text: { type: 'string', maxLength: 50_000 } }, ['title', 'text']),
    run: async (c, a) => {
      const acts = await activities(c)
      // plain text becomes paragraphs; nothing the model wrote is treated as markup
      const body = str(a.text).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')
      const row = await c.services.data.insert(c.user, acts, { Type: 'Note', Subject: str(a.title).trim(), Body: body, Status: 'Open' })
      return { created: 'note', id: str(row.id), title: str(row.Subject) }
    },
  },
  {
    name: 'add_clip', title: 'Keep text on the clipboard page', class: 'write',
    description: 'Keeps a text on the person\'s clipboard page, so they can copy it later.',
    parameters: obj({ text: { type: 'string', maxLength: 100_000 } }, ['text']),
    run: async (c, a) => {
      const clip = await addTextClip(c.services, c.db, c.user.user.id, str(a.text))
      return { kept: 'clip', id: str(clip.id), already: clip.again === true }
    },
  },
  {
    name: 'create_row', title: 'Add a row to a table', class: 'write',
    description: 'Adds one row to one of the person\'s tables. values: column names and values.',
    parameters: obj({ table: { type: 'string', maxLength: 100 }, values: { type: 'object' } }, ['table', 'values']),
    run: async (c, a) => {
      const t = await userTable(c, a.table)
      const row = await c.services.data.insert(c.user, t, rowValues(t, a.values))
      return { created: 'row', table: t.name, id: str(row.id) }
    },
  },
  {
    name: 'update_row', title: 'Change a row of a table', class: 'write',
    description: 'Changes values of one row of one of the person\'s tables. id is the row\'s id from read_rows.',
    parameters: obj({ table: { type: 'string', maxLength: 100 }, id: { type: 'string', maxLength: 100 }, values: { type: 'object' } }, ['table', 'id', 'values']),
    run: async (c, a) => {
      const t = await userTable(c, a.table)
      const row = await c.services.data.update(c.user, t, str(a.id), rowValues(t, a.values))
      return { changed: 'row', table: t.name, id: str(row.id) }
    },
  },
]

/** what the settings and the page need to know about the tools of this version */
export const KNOWN_TOOLS = TOOL_LIST.map((t) => ({ name: t.name, write: t.class === 'write' }))
export const toolInfo = (s: AssistantSettings) => TOOL_LIST.map((t) => ({ name: t.name, title: t.title, class: t.class, description: t.description, enabled: s.tools[t.name]?.enabled !== false, alwaysAllow: s.tools[t.name]?.alwaysAllow === true }))

/** the tools of one request: those switched on, bound to the person and the workspace */
export function toolsFor(c: ToolContext): ToolDef[] {
  return TOOL_LIST.filter((t) => c.settings.tools[t.name]?.enabled !== false).map((t) => ({
    name: t.name, title: t.title, class: t.class, trusted: t.trusted, description: t.description, parameters: t.parameters, run: (args) => t.run(c, args),
  }))
}
