/**
 * What is open beside the chat (src/portal/personal/AiSplit.tsx): the chat on the left, the thing being built on the
 * right. Each message names it ({ kind, id }), and the model is told what "this app", "this list", "this dashboard" or
 * "this automation" means, with what it can change there. Apps and lists are read here; a dashboard or an automation
 * comes with its name and a short summary from the page (the person's own, only ever used as context).
 */
import type { CoreServices } from '../services.ts'

export const FOCUS_KINDS = ['app', 'table', 'dashboard', 'flow'] as const
export type FocusKind = (typeof FOCUS_KINDS)[number]
export interface Focus { kind: FocusKind; id: string; name?: string; summary?: string }

const SYSTEM_COLS = new Set(['id', 'createdOn', 'modifiedOn', 'createdBy', 'modifiedBy', 'owner'])
const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** the focus a message names; `app` alone is the older form (the "Change with AI" pane beside an open app) */
export function focusOf(b: Record<string, unknown>): Focus | null {
  const f = b.focus
  if (f && typeof f === 'object' && !Array.isArray(f)) {
    const o = f as Record<string, unknown>
    const kind = (FOCUS_KINDS as readonly string[]).includes(o.kind as string) ? (o.kind as FocusKind) : null
    const id = line(o.id, 120)
    if (!kind || !id) return null
    const name = line(o.name, 120)
    const summary = line(o.summary, 600)
    return { kind, id, ...(name ? { name } : {}), ...(summary ? { summary } : {}) }
  }
  if (typeof b.app === 'string' && b.app) return { kind: 'app', id: b.app.slice(0, 120) }
  return null
}

/** the line the model reads about what is open beside the chat; undefined when it is not there (any more) */
export async function focusContext(services: CoreServices, f: Focus): Promise<string | undefined> {
  if (f.kind === 'app') {
    const open = await services.meta.apps.get(f.id)
    if (!open) return undefined
    return `The person has the app "${open.meta.name}" open beside this chat; "this app" or "the app" means it. To change it, read it (read_app) and change it (change_app); the open app shows a change at once.`
  }
  if (f.kind === 'table') {
    const t = (await services.meta.tables.list()).find((x) => !x.system && (x.id === f.id || x.name === f.id))
    if (!t) return undefined
    const cols = t.columns.filter((c) => !SYSTEM_COLS.has(c.name)).slice(0, 40).map((c) => `${c.displayName || c.name} (${c.type})`).join(', ')
    return `The person has the list "${t.displayName}" open beside this chat, to shape it; "this list" or "this table" means it. Its columns: ${cols || 'none yet'}. To add columns use add_columns; to read or add entries use read_rows and create_row; for an app over it use make_app. The open list shows a change at once.`
  }
  const name = f.name ? `"${f.name}"` : 'one'
  const about = f.summary ? ` What it shows: ${f.summary}.` : ''
  if (f.kind === 'dashboard') return `The person has the dashboard ${name} (id ${f.id}) open beside this chat; "this dashboard" means it.${about} To change it, read it (read_dashboard) and change it (change_dashboard: add, take out or rename tiles, its title, its date range); for the numbers themselves use summarize_table or read_rows. The open dashboard shows a change at once.`
  return `The person has the automation ${name} (id ${f.id}) open beside this chat; "this automation" or "this flow" means it.${about} To change it, read it (read_automation) and change it (change_automation: its name, on or off, when it runs, a step taken out). New steps or what a step does are changed in the designer on the right: say which in one line. For a new automation use set_up_automation.`
}
