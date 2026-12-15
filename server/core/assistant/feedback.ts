/**
 * Feedback on the assistant's answers (PA Studio): a like or a dislike per message of a chat. A dislike carries the
 * person's two answers, "What did you expect?" and "What did you get instead?". Stored in ab_assistant_feedback (ddl.ts),
 * one row per message (a new choice replaces the old one; "none" takes it back), with the chat, the message, both
 * answers and the time. The system table Assistant feedback (sys_assistant_feedback) shows the rows read-only.
 *
 * Only an answer of the assistant or a question it asked can get feedback (log entries of kind assistant or ask).
 */
import { HttpError } from '../contracts.ts'
import type { SqlDb } from '../contracts.ts'
import type { LogEntry } from './run.ts'

export type FeedbackKind = 'like' | 'dislike'
export const FEEDBACK_TEXT_MAX = 2000
export const FEEDBACK_MESSAGE_MAX = 4000

export interface FeedbackInput { index: number; kind: FeedbackKind | 'none'; expected: string; got: string }

/** the request body checked: { index, kind: like | dislike | none, expected?, got? } */
export function checkFeedback(body: Record<string, unknown>, log: LogEntry[]): FeedbackInput & { message: string } {
  const index = body.index
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= log.length) throw new HttpError(422, 'invalid', 'index is the number of a message of this chat.', 'index')
  const e = log[index]!
  if (e.kind !== 'assistant' && e.kind !== 'ask') throw new HttpError(422, 'invalid', 'Only an answer of the assistant can get feedback.', 'index')
  const kind = body.kind
  if (kind !== 'like' && kind !== 'dislike' && kind !== 'none') throw new HttpError(422, 'invalid', 'kind is "like", "dislike" or "none".', 'kind')
  const text = (k: 'expected' | 'got'): string => {
    const v = body[k]
    if (v === undefined || v === null) return ''
    if (typeof v !== 'string') throw new HttpError(422, 'invalid', `${k} is a text.`, k)
    if (v.length > FEEDBACK_TEXT_MAX) throw new HttpError(422, 'invalid', `At most ${FEEDBACK_TEXT_MAX} characters.`, k)
    return v.trim()
  }
  const expected = kind === 'dislike' ? text('expected') : ''
  const got = kind === 'dislike' ? text('got') : ''
  const message = (e.kind === 'assistant' ? e.text : e.element && typeof e.element === 'object' && 'question' in e.element ? String(e.element.question) : '').slice(0, FEEDBACK_MESSAGE_MAX)
  return { index, kind, expected, got, message }
}

const T = (schema: string): string => `${schema}."ab_assistant_feedback"`

/** stores (or takes back) the feedback on one message */
export async function saveFeedback(db: SqlDb, schema: string, o: { id: string; chatId: string; chatTitle: string; userId: string | null } & FeedbackInput & { message: string }): Promise<void> {
  if (o.kind === 'none') {
    await db.exec(`DELETE FROM ${T(schema)} WHERE chat_id = $1 AND message_index = $2`, [o.chatId, o.index])
    return
  }
  await db.exec(
    `INSERT INTO ${T(schema)} (id, chat_id, chat_title, message_index, message_text, kind, expected, got, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (chat_id, message_index) DO UPDATE SET chat_title = EXCLUDED.chat_title, message_text = EXCLUDED.message_text, kind = EXCLUDED.kind,
       expected = EXCLUDED.expected, got = EXCLUDED.got, user_id = EXCLUDED.user_id, modified_on = now()`,
    [o.id, o.chatId, o.chatTitle.slice(0, 200), o.index, o.message, o.kind, o.expected, o.got, o.userId],
  )
}

/** a chat was taken back to an earlier message: the feedback on the messages taken away goes with them */
export async function dropFeedbackFrom(db: SqlDb, schema: string, chatId: string, from: number): Promise<void> {
  await db.exec(`DELETE FROM ${T(schema)} WHERE chat_id = $1 AND message_index >= $2`, [chatId, from])
}

/** the feedback given in a chat, by message number */
export async function feedbackOf(db: SqlDb, schema: string, chatId: string): Promise<Record<number, FeedbackKind>> {
  const rows = await db.query<{ message_index: number; kind: string }>(`SELECT message_index, kind FROM ${T(schema)} WHERE chat_id = $1`, [chatId])
  const out: Record<number, FeedbackKind> = {}
  for (const r of rows) if (r.kind === 'like' || r.kind === 'dislike') out[Number(r.message_index)] = r.kind
  return out
}
