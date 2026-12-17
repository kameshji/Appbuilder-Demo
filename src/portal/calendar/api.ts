/** The calendar's server calls (server/core/calendar) and the colours of its events. */
import { idCall } from '../identityApi'
import type { CalEvent, EventColor, Repeat } from '@/platform/calendar'

export interface EventChange {
  title?: string; start?: string; end?: string; allDay?: boolean; color?: EventColor; location?: string; description?: string; repeat?: Repeat; repeatUntil?: string | null
}
const path = (id: string) => `/calendar/events/${encodeURIComponent(id)}`

export const listEvents = (from: Date, to: Date) =>
  idCall<{ events: CalEvent[] }>('GET', `/calendar/events?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })}`).then((r) => r.events)
export const createEvent = (e: EventChange) => idCall<CalEvent>('POST', '/calendar/events', e)
export const updateEvent = (id: string, e: EventChange) => idCall<CalEvent>('PATCH', path(id), e)
/** leaves one occurrence of a repeating event out */
export const skipOccurrence = (id: string, start: Date) => idCall<CalEvent>('PATCH', path(id), { skip: start.toISOString() })
/** puts a left-out occurrence back */
export const unskipOccurrence = (id: string, start: Date) => idCall<CalEvent>('PATCH', path(id), { unskip: start.toISOString() })
export const deleteEvent = (id: string) => idCall<{ ok: true }>('DELETE', path(id))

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
