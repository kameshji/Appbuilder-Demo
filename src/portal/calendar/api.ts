/** The calendar's server calls (server/core/calendar) and the colours of its events. */
import { idCall } from '../identityApi'
import type { CalEvent, EventColor, Repeat } from '@/platform/calendar'

export interface EventChange {
  title?: string; start?: string; end?: string; allDay?: boolean; color?: EventColor; location?: string; description?: string; repeat?: Repeat; repeatUntil?: string | null
  /** people to invite ("Name <email>" or an address); they get an invite by mail */
  guests?: string[]
  /** the mailbox the invites go from (the Mail page); left out: the one used before, else the first */
  inviteFrom?: string
  /** false: save only, mail nobody */
  sendInvites?: boolean
}
/** what a write sent to the guests (server/core/calendar notifyGuests) */
export interface InviteResult { sent: number; from: string | null; problem: string | null }
type Written = CalEvent & { invites?: InviteResult }
const path = (id: string) => `/calendar/events/${encodeURIComponent(id)}`

export const listEvents = (from: Date, to: Date) =>
  idCall<{ events: CalEvent[] }>('GET', `/calendar/events?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })}`).then((r) => r.events)
export const createEvent = (e: EventChange) => idCall<Written>('POST', '/calendar/events', e)
export const updateEvent = (id: string, e: EventChange) => idCall<Written>('PATCH', path(id), e)
/** leaves one occurrence of a repeating event out */
export const skipOccurrence = (id: string, start: Date) => idCall<Written>('PATCH', path(id), { skip: start.toISOString() })
/** puts a left-out occurrence back */
export const unskipOccurrence = (id: string, start: Date) => idCall<Written>('PATCH', path(id), { unskip: start.toISOString() })
/** notify false: guests are not told (the event never went out) */
export const deleteEvent = (id: string, o: { notify?: boolean } = {}) => idCall<{ ok: true; invites?: InviteResult }>('DELETE', `${path(id)}${o.notify === false ? '?notify=0' : ''}`)

/** the calendar's settings: inviteCredit, invites end with "Sent with Pothipath PA Studio" */
export interface CalendarSettings { inviteCredit: boolean }
export const getCalendarSettings = () => idCall<CalendarSettings>('GET', '/calendar/settings')
export const setCalendarSettings = (s: CalendarSettings) => idCall<CalendarSettings>('PATCH', '/calendar/settings', s)

/** the mailboxes invites can go from (the Mail page) */
export interface Mailbox { id: string; email: string; label: string }
export const listMailboxes = () => idCall<{ accounts: Mailbox[] }>('GET', '/mail/accounts').then((r) => r.accounts.map((a) => ({ id: a.id, email: a.email, label: a.label })), () => [] as Mailbox[])

/** a line about what went to the guests, for a toast; null when nothing was meant to go */
export function inviteNote(r: { invites?: InviteResult } | null | undefined, kind: 'sent' | 'cancel' = 'sent'): { text: string; ok: boolean } | null {
  const i = r?.invites
  if (!i) return null
  if (i.problem) return { text: i.problem, ok: false }
  if (!i.sent) return null
  const who = `${i.sent} guest${i.sent === 1 ? '' : 's'}`
  return { text: kind === 'cancel' ? `Told ${who} it is cancelled.` : `Invite mailed to ${who} from ${i.from}.`, ok: true }
}

/** the hue of each colour (oklch); '' is the calendar's own colour */
const HUES: Record<Exclude<EventColor, '' | 'gray'>, number> = { red: 25, orange: 55, yellow: 90, green: 150, teal: 190, blue: 250, purple: 300, pink: 350 }
export const COLOR_NAMES: Record<EventColor, string> = {
  '': 'Calendar colour', red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', teal: 'Teal', blue: 'Blue', purple: 'Purple', pink: 'Pink', gray: 'Grey',
}
/** an event colour as a CSS value */
export function eventColor(c: EventColor): string {
  if (!c) return 'var(--app-calendar)'
  if (c === 'gray') return 'oklch(var(--app-l) 0.02 260)'
  return `oklch(var(--app-l) var(--app-c) ${HUES[c]})`
}
/** the block of an event: a wash of its colour with a solid edge */
export function eventPaint(c: EventColor, o: { past?: boolean } = {}): React.CSSProperties {
  const col = eventColor(c)
  return {
    background: `color-mix(in oklab, ${col} ${o.past ? 12 : 20}%, var(--background))`,
    borderColor: col,
    color: 'var(--foreground)',
    opacity: o.past ? 0.75 : 1,
  }
}
