/**
 * Community (PA Studio), package C3: the rules of a conversation as plain functions, with nothing drawn and no timer.
 * 1. The active conversation rule: an open conversation asks for new messages once a second, one request at a time,
 *    never while the window is hidden, and stops after two minutes without activity until the person continues.
 *    The screen keeps a ChatState and asks these functions what to do; the clock is always handed in.
 * 2. The messages of the view: what came from the server merged with what is still being sent, in order, no doubles.
 * 3. Wording and times: the preview in the list, the day dividers, what a deleted or unreadable message says.
 * 4. Changing a message, the "Read" mark of a direct message, and the line about a new device of the other person.
 */
import type { DeviceCodes, DeviceLine, ListedConversation, Msg } from './communityApi'

/* ------------------------------------------------------------------ the active conversation rule */

export const ASK_EVERY_MS = 1000
export const PAUSE_AFTER_MS = 120_000
/**
 * While the doorbell is live (docs/plan/community-realtime.md) the computer's own server answers "nothing new" without
 * asking the gateway until something rings: the screen may ask four times a second, and pauses only after 30 minutes.
 */
export const LIVE_ASK_EVERY_MS = 250
export const LIVE_PAUSE_AFTER_MS = 30 * 60_000

export type ChatPhase = 'active' | 'paused'
/** `activeAt`: the last activity; `askedAt`: when the last request for new messages was started (null: not yet) */
export interface ChatState { activeAt: number; askedAt: number | null }

/** a conversation that was just opened: active, and nothing asked yet */
export const startChat = (nowMs: number): ChatState => ({ activeAt: nowMs, askedAt: null })
/** paused from exactly two minutes after the last activity (30 minutes while the doorbell is live) */
export const chatPhase = (s: ChatState, nowMs: number, live = false): ChatPhase => (nowMs - s.activeAt >= (live ? LIVE_PAUSE_AFTER_MS : PAUSE_AFTER_MS) ? 'paused' : 'active')
/** typing, sending, a new message, a click or scrolling, or "Continue". Coming back from paused asks at once. */
export const noteActivity = (s: ChatState, nowMs: number, live = false): ChatState => ({ activeAt: nowMs, askedAt: chatPhase(s, nowMs, live) === 'paused' ? null : s.askedAt })
/** a request for new messages starts now */
export const noteAsked = (s: ChatState, nowMs: number): ChatState => ({ ...s, askedAt: nowMs })
/** may a request for new messages start now: active, shown, none on its way, and a second (live: 250 ms) since the last one */
export function shouldAsk(s: ChatState, nowMs: number, hidden: boolean, inFlight: boolean, live = false): boolean {
  if (hidden || inFlight || chatPhase(s, nowMs, live) === 'paused') return false
  // a clock that was set back must not stop the asking
  return s.askedAt === null || nowMs - s.askedAt >= (live ? LIVE_ASK_EVERY_MS : ASK_EVERY_MS) || nowMs < s.askedAt
}

/* ------------------------------------------------------------------ what the server refused */

const codeOf = (e: unknown): unknown => (e as { code?: unknown } | null)?.code
/** asked faster than once a second: nothing new this time, and nothing to show */
export const isTooFast = (e: unknown): boolean => codeOf(e) === 'rate_limited'
/** no longer connected (or the conversation is gone): nothing more can be sent or will arrive */
export const isClosed = (e: unknown): boolean => codeOf(e) === 'denied' || codeOf(e) === 'not-found'

/* ------------------------------------------------------------------ the messages of the view */

export const MESSAGE_MAX = 4000
/** the counter under the composer shows only above this */
export const COUNTER_FROM = 3600
export const DELETED_TEXT = 'This message was deleted.'
export const UNREADABLE_TEXT = 'This message cannot be opened on this computer.'

/** a message in the view: one of the server's, or one of mine on its way (`seq` null, with the id it is sent under) */
export interface ChatMessage extends Omit<Msg, 'seq'> { seq: number | null; clientId?: string; state?: 'sending' | 'failed' }

/** 24 characters of A-Z a-z 0-9 _ - : the id one message is sent under, also when it is sent again */
export function newClientId(): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => abc[b & 63]).join('')
}
/** what the composer holds, as it will be sent; '' when there is nothing to send */
export const sendable = (draft: string): string => { const t = draft.replace(/\r\n/g, '\n').trim(); return t.length > MESSAGE_MAX ? '' : t }
export const pendingMessage = (text: string, clientId: string, at: string): ChatMessage => ({ seq: null, mine: true, text, at, deleted: false, clientId, state: 'sending' })

/**
 * The view after `incoming` arrived: the server's messages in order of `seq`, each once (the newer copy wins), then
 * mine that are still on their way, in the order they were written. One of mine leaves the waiting ones as soon as
 * the real message with its clientId is among the incoming.
 */
export function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const real = new Map<number, ChatMessage>()
  const waiting = new Map<string, ChatMessage>()
  for (const m of [...existing, ...incoming]) {
    if (m.seq !== null) {
      const clientId = m.clientId ?? real.get(m.seq)?.clientId
      real.set(m.seq, clientId ? { ...m, clientId } : m)
    } else if (m.clientId) {
      waiting.set(m.clientId, m)
    }
  }
  for (const m of real.values()) if (m.clientId) waiting.delete(m.clientId)
  return [...[...real.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)), ...waiting.values()]
}
/** one of mine that is on its way: being sent (again), or not sent */
export const withState = (list: ChatMessage[], clientId: string, state: 'sending' | 'failed'): ChatMessage[] => list.map((m) => (m.seq === null && m.clientId === clientId ? { ...m, state } : m))
/** the server took one of mine: it gets its number and its time, and is no longer waiting */
export function markSent(list: ChatMessage[], clientId: string, seq: number, at: string): ChatMessage[] {
  const mine = list.find((m) => m.seq === null && m.clientId === clientId)
  return mine ? mergeMessages(list, [{ seq, mine: true, text: mine.text, at, deleted: false, clientId }]) : list
}
export const markDeleted = (list: ChatMessage[], seq: number): ChatMessage[] => list.map((m) => (m.seq === seq ? { ...m, text: null, deleted: true } : m))

/* ------------------------------------------------------------------ changed messages, read marks, device codes */

export const EDITED_TEXT = 'edited'
export const READ_TEXT = 'Read'
/**
 * Messages that were edited or deleted since the last read: each takes the place of the copy that is shown. One that
 * is not shown (older than what was loaded) is left out, so the view gets no hole.
 */
export function applyChanged(list: ChatMessage[], changed: ChatMessage[]): ChatMessage[] {
  const by = new Map(changed.filter((m) => m.seq !== null).map((m) => [m.seq, m]))
  if (by.size === 0 || !list.some((m) => m.seq !== null && by.has(m.seq))) return list
  return list.map((m) => { const c = m.seq === null ? undefined : by.get(m.seq); return c ? { ...c, ...(m.clientId ? { clientId: m.clientId } : {}) } : m })
}
/** my message after the server took its new text */
export const markEdited = (list: ChatMessage[], seq: number, text: string, edited: string): ChatMessage[] => list.map((m) => (m.seq === seq && !m.deleted ? { ...m, text, edited } : m))
/**
 * May this message be changed now: mine, taken by the server, a plain one that is shown, and younger than `editMs`
 * (the server's time for it; 0: not known, so not offered). The server decides again when it is saved.
 */
export function canEdit(m: ChatMessage, nowMs: number, editMs: number): boolean {
  if (!m.mine || m.seq === null || m.state || m.deleted || m.unreadable || (m.kind ?? 'text') !== 'text' || editMs <= 0) return false
  const at = new Date(m.at).getTime()
  return !Number.isNaN(at) && nowMs - at < editMs
}
/** the message that gets "Read" under it: the last of mine the other person has read; null when there is none (or in a channel) */
export function readMark(list: ChatMessage[], peerRead: number | null | undefined): number | null {
  if (!peerRead) return null
  let top: number | null = null
  for (const m of list) if (m.mine && m.seq !== null && !m.deleted && m.seq <= peerRead && (top === null || m.seq > top)) top = m.seq
  return top
}
/** the other person's devices that were not there when I last said "Seen" */
export const newDevices = (d: DeviceCodes | null): DeviceLine[] => (d && d.kind === 'dm' ? d.theirs.filter((x) => x.isNew) : [])
export const newDeviceLine = (handle: string, count = 1): string => `@${handle} uses ${count > 1 ? 'new devices' : 'a new device'}. Compare ${count > 1 ? 'their codes' : 'its code'} with them if you want to be sure.`
/** the highest number among the server's messages; 0 when there is none */
export const newestSeq = (list: { seq: number | null }[]): number => list.reduce((n, m) => (m.seq !== null && m.seq > n ? m.seq : n), 0)
/** the lowest number among the server's messages; null when there is none */
export const oldestSeq = (list: { seq: number | null }[]): number | null => list.reduce<number | null>((n, m) => (m.seq !== null && (n === null || m.seq < n) ? m.seq : n), null)
/**
 * The message to mark as read, or null when there is nothing to mark: the newest one, once, and only when it is the
 * other person's (what I sent is read already).
 */
export function readTarget(list: ChatMessage[], marked: number): number | null {
  const top = newestSeq(list)
  if (top <= marked) return null
  return list.find((m) => m.seq === top)?.mine ? null : top
}
/** is the view at its newest message (within a few lines of the end) */
export const atBottom = (scrollHeight: number, scrollTop: number, clientHeight: number): boolean => scrollHeight - scrollTop - clientHeight <= 48

/* ------------------------------------------------------------------ the list */

const timeOf = (iso: string): number => { const t = new Date(iso).getTime(); return Number.isNaN(t) ? 0 : t }
/** newest first */
export const sortConversations = (list: ListedConversation[]): ListedConversation[] => [...list].sort((a, b) => timeOf(b.lastAt) - timeOf(a.lastAt))
export const totalUnread = (list: ListedConversation[] | null): number => (list ?? []).reduce((n, c) => n + Math.max(0, c.unread || 0), 0)
/** what a message says where it is shown */
export const messageText = (m: Pick<Msg, 'text' | 'deleted' | 'unreadable'>): string => (m.deleted ? DELETED_TEXT : m.unreadable ? UNREADABLE_TEXT : m.text ?? '')
/** one line about the last message of a conversation */
export function previewText(last: Msg | null): string {
  if (!last) return 'No messages yet.'
  if (last.deleted || last.unreadable) return messageText(last)
  const line = (last.text ?? '').replace(/\s+/g, ' ').trim()
  const short = line.length > 140 ? `${line.slice(0, 140)}...` : line
  return last.mine ? `You: ${short}` : short
}

/* ------------------------------------------------------------------ times */

const dateOf = (iso: string): Date | null => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : d }
const two = (n: number): string => String(n).padStart(2, '0')
/** the day of a moment on this computer's calendar, as '2026-11-30'; '' for a broken date */
export function dayKey(iso: string): string {
  const d = dateOf(iso)
  return d ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` : ''
}
export const timeText = (iso: string): string => dateOf(iso)?.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) ?? ''
const dateText = (iso: string): string => dateOf(iso)?.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) ?? ''
/** in the list: the time for today, the date for any other day */
export const listTime = (iso: string, nowMs: number): string => (dayKey(iso) === dayKey(new Date(nowMs).toISOString()) ? timeText(iso) : dateText(iso))
/** on a divider between days */
export function dayLabel(iso: string, nowMs: number): string {
  const now = new Date(nowMs)
  if (dayKey(iso) === dayKey(now.toISOString())) return 'Today'
  if (dayKey(iso) === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toISOString())) return 'Yesterday'
  return dateText(iso)
}
/** the messages in the order given, cut where the day changes */
export function groupByDay<T extends { at: string }>(list: T[]): { day: string; at: string; items: T[] }[] {
  const out: { day: string; at: string; items: T[] }[] = []
  for (const m of list) {
    const day = dayKey(m.at)
    const last = out[out.length - 1]
    if (last && last.day === day) last.items.push(m)
    else out.push({ day, at: m.at, items: [m] })
  }
  return out
}
