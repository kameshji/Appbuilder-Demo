/**
 * An answer as it comes in. A call to the assistant's messages, decision or answer route asks for a stream
 * ({ stream: true }); the server then sends one JSON object per line:
 *   { t: 'status', text }     what it does now ("Reading your tasks"), shown as the live thinking status
 *   { t: 'thinking', d }      more of the model's thinking
 *   { t: 'text', d }          more of the answer (a draft: the answer itself comes as an entry)
 *   { t: 'reset' }            the draft so far is not the answer (it became a tool call): cleared
 *   { t: 'entry', entry, index }  a part of the chat added, or changed (same callId: a step that ran, a question answered)
 *   { t: 'done', chat }       the whole chat as saved: it takes the place of everything live
 *   { t: 'error', message }   the request failed (shown like any failed call)
 * A server that does not stream answers with the chat as one JSON object; that is read as before.
 * What is live is kept here (one answer at a time) for the chat page to show: useLive().
 */
import { useSyncExternalStore } from 'react'
import { PlatformError } from '@/platform'
import { API_BASE, CSRF_HEADER } from '@/platform/http'
import { environmentHeaders } from '@/platform/environments'
import { toError } from '../../serverApi'

export interface LiveEntry { kind: string; callId?: string; title?: string; name?: string; class?: string; args?: string; text?: string }
export interface Live { status: string; thinking: string; text: string; entries: LiveEntry[]; started: number }

const EMPTY: Live = { status: '', thinking: '', text: '', entries: [], started: 0 }
let live: Live = EMPTY
const subs = new Set<() => void>()
const set = (l: Live) => { live = l; for (const f of subs) f() }

export function useLive(): Live {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => live, () => live)
}

/** true while an answer is coming in: the agent is thinking or writing (the striker spins, QuickAssistant) */
export function useAgentWorking(): boolean {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => live.started > 0, () => false)
}

type Event = { t: 'status'; text: string } | { t: 'thinking' | 'text'; d: string } | { t: 'reset' } | { t: 'entry'; entry: LiveEntry; index?: number } | { t: 'done'; chat: unknown } | { t: 'error'; message?: string; status?: number }

/** applies one line of the stream to what is live; returns the chat when it is done */
export function applyEvent(l: Live, e: Event): { live: Live; chat?: unknown; error?: string } {
  switch (e.t) {
    case 'status': return { live: { ...l, status: e.text } }
    case 'thinking': return { live: { ...l, thinking: l.thinking + e.d } }
    case 'text': return { live: { ...l, text: l.text + e.d } }
    case 'reset': return { live: { ...l, text: '' } }
    case 'entry': {
      // a changed entry (same call) takes its old place; a new one is added
      const at = e.entry.callId ? l.entries.findIndex((x) => x.callId === e.entry.callId) : -1
      const entries = at >= 0 ? l.entries.map((x, i) => (i === at ? e.entry : x)) : [...l.entries, e.entry]
      return { live: { ...l, entries, status: '', ...(e.entry.kind === 'assistant' ? { text: '', thinking: '' } : {}) } }
    }
    case 'done': return { live: l, chat: e.chat }
    case 'error': return { live: l, error: e.message || 'The assistant could not answer.' }
    default: return { live: l }
  }
}

export async function streamCall<T>(path: string, body: Record<string, unknown>): Promise<T> {
  set({ ...EMPTY, status: 'Thinking', started: Date.now() })
  try {
    let res: Response
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { [CSRF_HEADER]: '1', ...environmentHeaders(), 'Content-Type': 'application/json', Accept: 'application/x-ndjson, application/json' },
        body: JSON.stringify({ ...body, stream: true }),
      })
    } catch {
      throw new PlatformError('unavailable', 'The server cannot be reached.')
    }
    if (!res.ok) throw await toError(res)
    if (!/ndjson/i.test(res.headers.get('content-type') ?? '') || !res.body) return (await res.json()) as T
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let rest = ''
    let l = live
    for (;;) {
      const { value, done } = await reader.read()
      rest += value ?? ''
      const lines = done ? [rest] : rest.split('\n')
      rest = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        let e: Event
        try { e = JSON.parse(line) as Event } catch { continue }
        const r = applyEvent(l, e)
        if (r.error) throw new PlatformError('unavailable', r.error)
        if (r.chat) return r.chat as T
        l = r.live
        set(l)
      }
      if (done) break
    }
    throw new PlatformError('unavailable', 'The answer stopped before it was complete.')
  } finally {
    set(EMPTY)
  }
}
