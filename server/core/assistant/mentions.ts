/**
 * "@" in the chat (src/platform/assistant-commands.ts): what can be named, and what the model is told about a named one.
 *
 *   GET /assistant/mentions   the apps, lists, dashboards, automations, whiteboards, notes and saved links, by name
 *
 * The pages of the app are the page's own list. A message that names some with a question carries them as
 * `mentions: [{ kind, id, name }]`; each becomes one line of context, so "@Sales how much this month?" is answered from
 * the list Sales. Names come from the person's own workspace and only ever go to the model as context.
 */
import type { SqlDb, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { SYS } from '../../../src/platform/system-tables.ts'
import { MENTION_KINDS, type Mention, type MentionKind } from '../../../src/platform/assistant-commands.ts'
import { automationNames, dashboardNames } from './builders.ts'
import { focusContext } from './focus.ts'
import { listLinks } from './links.ts'

/** of each kind at most */
export const MENTIONS_PER_KIND = 300
/** named in one message at most */
export const MENTIONS_MAX = 5

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v))
const line = (v: unknown, max: number): string => str(v).replace(/\s+/g, ' ').trim().slice(0, max)
/** one source that fails (not set up here, not allowed) leaves the others */
const safe = async <T>(fn: () => Promise<T[]>): Promise<T[]> => { try { return await fn() } catch { return [] } }

export async function listMentions(services: CoreServices, d: SqlDb, user: UserContext): Promise<Mention[]> {
  const E = (t: string) => `"${currentEnvironment().schema}"."${t}"`
  const n = MENTIONS_PER_KIND
  const [apps, tables, dashboards, flows, boards, notes, links] = await Promise.all([
    safe(async () => (await services.meta.apps.list()).slice(0, n).map((a): Mention => ({ kind: 'app', id: a.id, name: a.name }))),
    safe(async () => (await services.meta.tables.list()).filter((t) => !t.system).slice(0, n).map((t): Mention => ({ kind: 'table', id: t.id, name: t.displayName || t.name }))),
    safe(async () => (await dashboardNames(services, user)).slice(0, n).map((x): Mention => ({ kind: 'dashboard', id: x.id, name: x.name }))),
    safe(async () => (await automationNames(services, user)).slice(0, n).map((x): Mention => ({ kind: 'automation', id: x.id, name: x.name }))),
    safe(async () => (await d.query<{ id: string; name: string }>(`SELECT id, name FROM ${E('ab_whiteboards')} ORDER BY modified_on DESC LIMIT ${n}`)).map((r): Mention => ({ kind: 'whiteboard', id: r.id, name: r.name }))),
    safe(async () => {
      const acts = (await services.meta.tables.list()).find((t) => t.id === SYS.activities)
      if (!acts) return []
      const res = await services.data.query(user, acts, { where: { col: 'Type', op: 'eq', value: 'Note' }, select: ['id', 'Subject', 'modifiedOn'], orderBy: [{ col: 'modifiedOn', dir: 'desc' }], top: n })
      return res.rows.map((r): Mention => ({ kind: 'note', id: str(r.id), name: line(r.Subject, 120) || 'Untitled' }))
    }),
    safe(async () => (await listLinks(d, '', n)).map((l): Mention => ({ kind: 'link', id: l.id, name: l.title || l.host, detail: l.url }))),
  ])
  return [...apps, ...tables, ...dashboards, ...flows, ...boards, ...notes, ...links].filter((m) => m.name)
}

/** the mentions a message carries: checked, at most MENTIONS_MAX */
export function mentionsOf(b: Record<string, unknown>): Mention[] {
  if (!Array.isArray(b.mentions)) return []
  const out: Mention[] = []
  for (const x of b.mentions) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const kind = (MENTION_KINDS as readonly string[]).includes(str(o.kind)) ? (str(o.kind) as MentionKind) : null
    const id = line(o.id, 200)
    const name = line(o.name, 120)
    if (!kind || !id || !name || out.some((m) => m.kind === kind && m.id === id)) continue
    out.push({ kind, id, name, ...(o.detail ? { detail: line(o.detail, 2000) } : {}) })
    if (out.length >= MENTIONS_MAX) break
  }
  return out
}

/** what the model is told about one named thing; undefined when it is not there any more */
export async function mentionContext(services: CoreServices, d: SqlDb, m: Mention): Promise<string | undefined> {
  const q = `"${m.name}"`
  switch (m.kind) {
    case 'app': {
      const open = await services.meta.apps.get(m.id).catch(() => null)
      return open ? `The person named the app ${q} with @: the message is about it. To read it use read_app; to change it, change_app.` : undefined
    }
    case 'table': {
      const said = await focusContext(services, { kind: 'table', id: m.id })
      return said ? `The person named the list ${q} with @: the message is about it; "it" means this list. ${said.replace(/^The person has the list "[^"]*" open beside this chat, to shape it; "this list" or "this table" means it\. /, '')}` : undefined
    }
    case 'dashboard': return `The person named the dashboard ${q} (id ${m.id}) with @: the message is about it. Read it with read_dashboard; for its numbers use summarize_table or read_rows.`
    case 'automation': return `The person named the automation ${q} (id ${m.id}) with @: the message is about it. Read it with read_automation.`
    case 'note': return `The person named their note ${q} (id ${m.id}) with @: the message is about it. Read it with read_note (by its id) before answering.`
    case 'link': return `The person named their saved link ${q} with @${m.detail ? `; its address: ${m.detail}` : ''}. To open it use open_web_page with that address; to read it, read_web_page.`
    case 'whiteboard': return `The person named the whiteboard ${q} with @. You cannot read a whiteboard's drawing: say so if the question needs it.`
    case 'page': return `The person named the page ${q} of this app with @: the message is about what that page holds.`
  }
}
