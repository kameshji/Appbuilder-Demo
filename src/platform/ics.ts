/**
 * Meeting invites as iCalendar (RFC 5545, iTIP RFC 5546): what Gmail, Outlook and Apple Mail read as an invite with
 * Accept / Decline, and the replies they send back. Pure: the calendar server builds and sends them (server/core/calendar),
 * the mail sync reads the replies (server/core/calendar/invites.ts).
 *
 * Times: a timed event is written in UTC (…Z); an all-day one as dates (VALUE=DATE), its end the day after its last.
 * A repeating event is one VEVENT with an RRULE; occurrences left out are EXDATEs.
 */
import type { CalEvent, GuestStatus } from './calendar.ts'

export type IcsMethod = 'REQUEST' | 'CANCEL' | 'REPLY'

/** the UID of an event in invites: its id and a fixed domain, so a reply finds the event again */
export const ICS_DOMAIN = 'pa-studio'
export const icsUid = (eventId: string): string => `${eventId}@${ICS_DOMAIN}`
export function eventIdOfUid(uid: string): string | null {
  const m = /^([A-Za-z0-9_-]{1,80})@pa-studio$/.exec(uid.trim())
  return m ? m[1]! : null
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
/** 20261218T053000Z */
export const utcStamp = (d: Date): string =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
/** 20261218, the local day */
const localDate = (d: Date): string => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`

/** TEXT values: backslash, semicolon, comma and new lines escaped */
export const escapeText = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
/** a parameter value (CN): quoted, without quotes or control characters */
// eslint-disable-next-line no-control-regex
const param = (s: string): string => `"${s.replace(/["\x00-\x1f\x7f]/g, '').trim().slice(0, 200)}"`

/** lines longer than 75 octets go on with a space (counted in UTF-8, never cutting a character) */
export function fold(line: string): string {
  const enc = new TextEncoder()
  if (enc.encode(line).length <= 75) return line
  const out: string[] = []
  let cur = ''
  let size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0 }
    cur += ch
    size += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

export interface Invite {
  method: 'REQUEST' | 'CANCEL'
  event: Pick<CalEvent, 'id' | 'title' | 'start' | 'end' | 'allDay' | 'location' | 'description' | 'repeat' | 'repeatUntil' | 'skip' | 'guests'>
  sequence: number
  organizer: { email: string; name?: string }
  /** DTSTAMP: when the invite is sent */
  now: Date
}

const RRULE: Record<Exclude<CalEvent['repeat'], ''>, string> = {
  daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY', monthly: 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY',
}

/** the text/calendar body of an invite (REQUEST) or its cancelling (CANCEL) */
export function inviteIcs(i: Invite): string {
  const e = i.event
  const start = new Date(e.start), end = new Date(e.end)
  const lines = [
    'BEGIN:VCALENDAR', 'PRODID:-//Pothipath//PA Studio//EN', 'VERSION:2.0', 'CALSCALE:GREGORIAN', `METHOD:${i.method}`,
    'BEGIN:VEVENT',
    `UID:${icsUid(e.id)}`,
    `SEQUENCE:${i.sequence}`,
    `DTSTAMP:${utcStamp(i.now)}`,
    ...(e.allDay ? [`DTSTART;VALUE=DATE:${localDate(start)}`, `DTEND;VALUE=DATE:${localDate(end)}`] : [`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`]),
  ]
  if (e.repeat) {
    let rule = RRULE[e.repeat]
    if (e.repeatUntil) {
      const [y, m, d] = e.repeatUntil.split('-').map(Number) as [number, number, number]
      // the last day it repeats on, to its end (local)
      rule += `;UNTIL=${e.allDay ? `${y}${pad(m)}${pad(d)}` : utcStamp(new Date(y, m - 1, d, 23, 59, 59))}`
    }
    lines.push(`RRULE:${rule}`)
    const skip = e.skip.map((s) => new Date(s)).filter((d) => !Number.isNaN(d.getTime()))
    if (skip.length) lines.push(e.allDay ? `EXDATE;VALUE=DATE:${skip.map(localDate).join(',')}` : `EXDATE:${skip.map(utcStamp).join(',')}`)
  }
  lines.push(`SUMMARY:${escapeText(e.title)}`)
  if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`)
  if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`)
  lines.push(`ORGANIZER${i.organizer.name ? `;CN=${param(i.organizer.name)}` : ''}:mailto:${i.organizer.email}`)
  for (const g of e.guests) {
    const st = i.method === 'CANCEL' ? 'NEEDS-ACTION' : g.status.toUpperCase()
    lines.push(`ATTENDEE${g.name ? `;CN=${param(g.name)}` : ''};ROLE=REQ-PARTICIPANT;PARTSTAT=${st};RSVP=TRUE:mailto:${g.email}`)
  }
  lines.push(`STATUS:${i.method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`, 'TRANSP:OPAQUE', 'END:VEVENT', 'END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

/* ------------------------------------------------------------------ reading */

export interface IcsReply { method: string; uid: string; sequence: number; answers: { email: string; status: GuestStatus }[] }

const STATUS: Record<string, GuestStatus> = { ACCEPTED: 'accepted', DECLINED: 'declined', TENTATIVE: 'tentative', 'NEEDS-ACTION': 'needs-action' }

/** the method, UID and each attendee's answer of a calendar part (the first VEVENT); null when it is not one */
export function readIcs(text: string): IcsReply | null {
  // unfold: a line starting with a space or tab goes on the line before
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  let method = ''
  let uid = ''
  let sequence = 0
  let inEvent = false
  let done = false
  const answers: IcsReply['answers'] = []
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const head = line.slice(0, colon)
    const value = line.slice(colon + 1).trim()
    const [name, ...params] = head.split(';')
    const key = name!.toUpperCase()
    if (key === 'METHOD' && !inEvent) method = value.toUpperCase()
    else if (key === 'BEGIN' && value.toUpperCase() === 'VEVENT') { if (done) break; inEvent = true }
    else if (key === 'END' && value.toUpperCase() === 'VEVENT') { inEvent = false; done = true }
    else if (!inEvent) continue
    else if (key === 'UID') uid = value
    else if (key === 'SEQUENCE') sequence = Number.parseInt(value, 10) || 0
    else if (key === 'ATTENDEE') {
      const email = value.replace(/^mailto:/i, '').trim().toLowerCase()
      const ps = params.find((p) => /^PARTSTAT=/i.test(p))
      const status = ps ? STATUS[ps.slice(9).replace(/"/g, '').toUpperCase()] : undefined
      if (email.includes('@') && status) answers.push({ email, status })
    }
  }
  return uid ? { method, uid, sequence, answers } : null
}
