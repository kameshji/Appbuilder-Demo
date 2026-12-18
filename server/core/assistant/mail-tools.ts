/**
 * The assistant's mail tools (PA Studio, skill pack 1: inbox triage and customer replies). They only read what is already
 * synced on this computer (server/core/mail); nothing is moved, marked or sent by them. A reply goes out only through
 * send_email, which the person approves with the word "send" every time.
 *
 * The model reads mail only when the person asks about it (the tools say so); the Mail page's own drafts are unchanged.
 */
import type { ToolContext, ToolEntry } from './tools.ts'
import { personalFor } from '../personal/edition.ts'
import { T } from '../mail/service.ts'
import { htmlToText } from '../mail/mime.ts'
import { withoutQuote } from '../mail/ai.ts'

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })
const str = (v: unknown): string => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v))
export const MAIL_LIST_MAX = 40
export const MAIL_TEXT_MAX = 6000

function db(c: ToolContext) {
  if (!personalFor(c.services).personal) throw new Error('Mail is part of PA Studio only.')
  return c.db
}
async function accounts(c: ToolContext) {
  const rows = await db(c).query<{ id: string; email: string; label: string }>(`SELECT id, email, label FROM ${T.accounts()} ORDER BY sort, created_on`)
  if (!rows.length) throw new Error('No mail account is set up yet. Add one on the Mail page first.')
  return rows
}
const when = (v: unknown): string => {
  const d = v instanceof Date ? v : new Date(str(v))
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 16).replace('T', ' ')
}
/** the text of a message as the model may read it: plain text, quoted earlier mail left out, cut to MAIL_TEXT_MAX */
export function mailText(m: { body_state: string; body_text: string; body_html: string; snippet: string }): { text: string; cut: boolean; whole: boolean } {
  const whole = m.body_state === 'full'
  const raw = whole ? (m.body_text.trim() || htmlToText(m.body_html)) : m.snippet
  const text = withoutQuote(raw).trim() || raw.trim()
  return { text: text.slice(0, MAIL_TEXT_MAX), cut: text.length > MAIL_TEXT_MAX, whole }
}

interface ListRow { id: string; account_id: string; subject: string; from_name: string; from_addr: string; sent_on: Date | string; seen: boolean; flagged: boolean; answered: boolean; has_attachments: boolean; snippet: string; thread_key: string; categories: string | null }

export const MAIL_TOOLS: ToolEntry[] = [
  {
    name: 'list_mail', title: 'Read the inbox', class: 'read',
    description: 'Lists recent mail in the person\'s inbox on this computer (every mailbox together), newest first: id, from, subject, date, a short preview, unread, starred, answered, attachments, and its categories (Lead, Partnership...). Use it only when the person asks about their mail: to sort it, find what needs them, or answer someone. days: how far back (default 7). unread_only: only mail not read yet. find: a word in the sender or subject. Read one message in full with read_mail.',
    parameters: obj({ days: { type: 'integer', minimum: 1, maximum: 90 }, unread_only: { type: 'boolean' }, find: { type: 'string', maxLength: 100 }, top: { type: 'integer', minimum: 1, maximum: MAIL_LIST_MAX } }),
    run: async (c, a) => {
      const acc = await accounts(c)
      const days = Math.min(90, Math.max(1, Number(a.days) || 7))
      const top = Math.min(MAIL_LIST_MAX, Math.max(1, Number(a.top) || 25))
      const find = str(a.find).trim().toLowerCase()
      const args: unknown[] = [days]
      let where = `m.role = 'inbox' AND m.sent_on >= now() - make_interval(days => $1::int)`
      if (a.unread_only === true) where += ' AND NOT m.seen'
      if (find) { args.push(`%${find.replace(/[\\%_]/g, (x) => `\\${x}`)}%`); where += ` AND (lower(m.subject) LIKE $${args.length} OR lower(m.from_name) LIKE $${args.length} OR lower(m.from_addr) LIKE $${args.length})` }
      args.push(top)
      const rows = await db(c).query<ListRow>(`
        SELECT m.id, m.account_id, m.subject, m.from_name, m.from_addr, m.sent_on, m.seen, m.flagged, m.answered, m.has_attachments, m.snippet, m.thread_key,
          (SELECT string_agg(k.name, ', ' ORDER BY k.sort) FROM ${T.threadCategories()} tc JOIN ${T.categories()} k ON k.id = tc.category_id WHERE tc.thread_key = m.thread_key) AS categories
        FROM ${T.messages()} m WHERE ${where} ORDER BY m.sent_on DESC, m.id DESC LIMIT $${args.length}`, args)
      const mailbox = new Map(acc.map((x) => [x.id, x.email]))
      const unread = await db(c).query<{ n: number }>(`SELECT count(*)::int AS n FROM ${T.messages()} WHERE role = 'inbox' AND NOT seen`)
      return {
        days, unread_in_inbox: unread[0]?.n ?? 0,
        items: rows.map((r) => ({
          id: r.id, from: r.from_name ? `${r.from_name} <${r.from_addr}>` : r.from_addr, subject: r.subject || '(no subject)', date: when(r.sent_on), preview: r.snippet.slice(0, 200),
          unread: !r.seen, ...(r.flagged ? { starred: true } : {}), ...(r.answered ? { answered: true } : {}), ...(r.has_attachments ? { attachments: true } : {}),
          ...(r.categories ? { categories: r.categories } : {}), ...(acc.length > 1 ? { mailbox: mailbox.get(r.account_id) ?? '' } : {}),
        })),
      }
    },
  },
  {
    name: 'read_mail', title: 'Read an e-mail', class: 'read',
    description: 'Reads one e-mail from the inbox by its id (from list_mail): sender, to, subject, date and its text (quoted earlier mail left out). Use it only when the person asks about that mail or wants a reply drafted. To answer, write the reply and send it with send_email (the person approves it); never send without being asked.',
    parameters: obj({ id: { type: 'string', maxLength: 80 } }, ['id']),
    run: async (c, a) => {
      await accounts(c)
      const rows = await db(c).query<{ id: string; subject: string; from_name: string; from_addr: string; to_list: unknown; reply_to: unknown; sent_on: Date | string; body_state: string; body_text: string; body_html: string; snippet: string; attachments: unknown }>(
        `SELECT id, subject, from_name, from_addr, to_list, reply_to, sent_on, body_state, body_text, body_html, snippet, attachments FROM ${T.messages()} WHERE id = $1`, [str(a.id).trim()])
      const m = rows[0]
      if (!m) throw new Error(`There is no e-mail with the id "${str(a.id).slice(0, 80)}". Use list_mail to see the mail and its ids.`)
      const addr = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? (() => { try { return JSON.parse(v) as unknown[] } catch { return [] } })() : [])
        .map((x) => (x && typeof x === 'object' ? str((x as Record<string, unknown>).address) : str(x))).filter(Boolean)
      const files = (Array.isArray(m.attachments) ? m.attachments : []).map((x) => str((x as Record<string, unknown>)?.fileName)).filter(Boolean)
      const t = mailText(m)
      const replyTo = addr(m.reply_to)
      return {
        id: m.id, from: m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr, reply_to: replyTo[0] ?? m.from_addr, to: addr(m.to_list).join(', '), subject: m.subject || '(no subject)', date: when(m.sent_on),
        text: t.text, ...(t.cut ? { note: 'The text was cut; it is longer.' } : {}), ...(!t.whole ? { note: 'Only the preview is on this computer; open it on the Mail page to fetch the rest.' } : {}),
        ...(files.length ? { attachments: files } : {}),
      }
    },
  },
]
