/**
 * Guests of an event: what the page sends as guests, and their answers coming back by mail. The mail sync hands every
 * new message of an inbox to applyInviteReplies; a text/calendar part with METHOD:REPLY for one of our events marks
 * the guest's answer (Accept, Decline, Maybe) on it. Sending the invites is in index.ts (it uses the Mail account).
 *
 * Kept apart from index.ts so the mail module can import it without importing the calendar's routes.
 */
import { HttpError } from '../contracts.ts'
import type { SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { validAddress } from '../identity/smtp.ts'
import type { ParsedMessage } from '../mail/mime.ts'
import { GUESTS_MAX, type Guest, type GuestStatus } from '../../../src/platform/calendar.ts'
import { eventIdOfUid, readIcs } from '../../../src/platform/ics.ts'

const T = (): string => `"${currentEnvironment().schema}"."ab_events"`

/** "Raja <raja@x.in>", "raja@x.in" or { email, name } -> a guest; null when it is not an address */
function guestOf(v: unknown): { email: string; name: string } | null {
  let email = '', name = ''
  if (typeof v === 'string') {
    const m = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(v)
    if (m) { name = m[1]!.replace(/^"|"$/g, ''); email = m[2]! } else email = v.trim()
  } else if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    email = typeof o.email === 'string' ? o.email.trim() : ''
    name = typeof o.name === 'string' ? o.name : ''
  }
  email = email.toLowerCase()
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\x00-\x1f\x7f"<>]/g, '').trim().slice(0, 120)
  return email && validAddress(email) ? { email, name } : null
}

/** the guests as given (new ones not asked yet; ones already invited keep their answer); 422 on a wrong address */
export function guestsInput(v: unknown, before: Guest[] = []): Guest[] {
  if (!Array.isArray(v)) throw new HttpError(422, 'invalid', 'guests is a list of e-mail addresses.', 'guests')
  const out: Guest[] = []
  for (const x of v) {
    const g = guestOf(x)
    if (!g) throw new HttpError(422, 'invalid', `"${typeof x === 'string' ? x : JSON.stringify(x)}" is not an e-mail address.`, 'guests')
    if (out.some((o) => o.email === g.email)) continue
    const was = before.find((b) => b.email === g.email)
    out.push({ email: g.email, name: g.name || was?.name || '', status: was?.status ?? 'needs-action' })
  }
  if (out.length > GUESTS_MAX) throw new HttpError(422, 'invalid', `An event invites at most ${GUESTS_MAX} guests.`, 'guests')
  return out
}

/** the answers to our invites in a message: each marks its guest on the event; returns how many changed */
export async function applyInviteReplies(_services: CoreServices, d: SqlDb, p: ParsedMessage): Promise<number> {
  let changed = 0
  for (const [i, a] of p.attachments.entries()) {
    if (!/^(text\/calendar|application\/ics)$/i.test(a.contentType) || a.size > 256_000) continue
    const r = readIcs(p.attachmentData[i]!.toString('utf8'))
    if (!r || r.method !== 'REPLY') continue
    const id = eventIdOfUid(r.uid)
    if (!id) continue
    const rows = await d.query<{ guests: Guest[] | null }>(`SELECT guests FROM ${T()} WHERE id = $1`, [id])
    const guests = rows[0]?.guests
    if (!guests?.length) continue
    // only the answers of people we invited count, and only one that names an answer
    const answers = new Map<string, GuestStatus>(r.answers.filter((x) => x.status !== 'needs-action').map((x) => [x.email, x.status]))
    let any = false
    const next = guests.map((g) => {
      const s = answers.get(g.email.toLowerCase())
      if (!s || s === g.status) return g
      any = true
      return { ...g, status: s }
    })
    if (!any) continue
    await d.exec(`UPDATE ${T()} SET guests = $2::jsonb, modified_on = clock_timestamp() WHERE id = $1`, [id, JSON.stringify(next)])
    changed++
  }
  return changed
}
