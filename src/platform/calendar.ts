/**
 * The calendar of PA Studio: what an event is, how a repeating event turns into its occurrences, and how events that
 * overlap in a day sit side by side. Shared by the page (src/portal/calendar) and the server (the assistant's tools).
 *
 * Times are instants (ISO 8601). Days, weekdays and "the same time next week" are in the local zone of this computer:
 * PA Studio runs on the person's own computer, so the page and the server share one zone. An all-day event starts at
 * midnight of its first day and ends at midnight after its last day.
 */

export const REPEATS = ['', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const
export type Repeat = typeof REPEATS[number]

/** the colours an event may have ('' = the calendar's own colour) */
export const EVENT_COLORS = ['', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'] as const
export type EventColor = typeof EVENT_COLORS[number]

export const TITLE_MAX = 200
export const TEXT_MAX = 4000
export const PLACE_MAX = 300
/** occurrences of one event left out ("delete this event only") */
export const SKIP_MAX = 500
/** the most guests one event invites */
export const GUESTS_MAX = 50

/** a guest's answer to the invite (PARTSTAT): not yet, yes, no, maybe */
export type GuestStatus = 'needs-action' | 'accepted' | 'declined' | 'tentative'
export interface Guest { email: string; name: string; status: GuestStatus }

export interface CalEvent {
  id: string
  title: string
  /** ISO instants; end is after start */
  start: string
  end: string
  allDay: boolean
  color: EventColor
  location: string
  description: string
  repeat: Repeat
  /** last day it repeats on (YYYY-MM-DD, local), null: for ever */
  repeatUntil: string | null
  /** the starts (ISO) of occurrences left out */
  skip: string[]
  /** the people invited; their answers come back by mail */
  guests: Guest[]
  /** the mail account the invites went out from (the Mail page), null: none sent */
  inviteFrom: string | null
  createdOn: string
  modifiedOn: string
}

export interface Occurrence {
  event: CalEvent
  start: Date
  end: Date
  /** event id and start: unique on a page */
  key: string
}

const DAY = 86_400_000

/** local midnight of that day */
export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}
export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
}
export function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1, d.getHours(), d.getMinutes())
}
export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}
/** YYYY-MM-DD of a local day */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** a YYYY-MM-DD as local midnight; null when it is not one */
export function parseDay(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return dayKey(d) === s ? d : null
}
/** the first day of the week that holds d (weeks start on Sunday, as in most calendars) */
export function startOfWeek(d: Date, weekStart = 0): Date {
  const s = startOfDay(d)
  return addDays(s, -((s.getDay() - weekStart + 7) % 7))
}
/** the 6 weeks a month page shows: from the week of the 1st */
export function monthGrid(month: Date, weekStart = 0): Date[] {
  const first = startOfWeek(new Date(month.getFullYear(), month.getMonth(), 1), weekStart)
  return Array.from({ length: 42 }, (_, i) => addDays(first, i))
}

/** the start of the n-th occurrence (n = 0: the event itself), or null when that one does not exist (the 31st of a short month) */
function nth(start: Date, repeat: Repeat, n: number): Date | null {
  const y = start.getFullYear(), m = start.getMonth(), d = start.getDate(), h = start.getHours(), mi = start.getMinutes()
  if (repeat === 'daily' || repeat === 'weekdays') return new Date(y, m, d + n, h, mi)
  if (repeat === 'weekly') return new Date(y, m, d + 7 * n, h, mi)
  if (repeat === 'monthly' || repeat === 'yearly') {
    const at = repeat === 'monthly' ? new Date(y, m + n, d, h, mi) : new Date(y + n, m, d, h, mi)
    return at.getDate() === d ? at : null
  }
  return n === 0 ? start : null
}

/** roughly how many occurrences lie before t (a little fewer, never more), to skip ahead in a long series */
function before(start: Date, repeat: Repeat, t: Date): number {
  const ms = t.getTime() - start.getTime()
  if (ms <= 0) return 0
  if (repeat === 'daily' || repeat === 'weekdays') return Math.max(0, Math.floor(ms / DAY) - 2)
  if (repeat === 'weekly') return Math.max(0, Math.floor(ms / (7 * DAY)) - 1)
  const months = (t.getFullYear() - start.getFullYear()) * 12 + (t.getMonth() - start.getMonth())
  if (repeat === 'monthly') return Math.max(0, months - 2)
  if (repeat === 'yearly') return Math.max(0, Math.floor(months / 12) - 1)
  return 0
}

/** the occurrences of these events that overlap [from, to), sorted by start (all-day first on a tie) */
export function occurrences(events: CalEvent[], from: Date, to: Date): Occurrence[] {
  const out: Occurrence[] = []
  for (const e of events) {
    const s0 = new Date(e.start), e0 = new Date(e.end)
    if (Number.isNaN(s0.getTime()) || Number.isNaN(e0.getTime())) continue
    const dur = Math.max(0, e0.getTime() - s0.getTime())
    const until = e.repeatUntil ? parseDay(e.repeatUntil) : null
    const untilEnd = until ? addDays(until, 1).getTime() : Infinity
    const skip = new Set(e.skip.map((x) => new Date(x).getTime()))
    const push = (s: Date) => {
      if (skip.has(s.getTime())) return
      const end = e.allDay ? alignAllDayEnd(s, dur) : new Date(s.getTime() + dur)
      if (s < to && end > from) out.push({ event: e, start: s, end, key: `${e.id}@${s.toISOString()}` })
    }
    if (!e.repeat) { push(s0); continue }
    // an all-day series keeps its days whatever the clock does; a timed one keeps its time of day
    let n = before(s0, e.repeat, new Date(from.getTime() - dur))
    for (let guard = 0; guard < 2000; guard++, n++) {
      const s = nth(s0, e.repeat, n)
      if (s === null) {
        if (n > 0 && (e.repeat === 'monthly' || e.repeat === 'yearly')) continue
        break
      }
      if (s >= to || s.getTime() >= untilEnd) break
      if (e.repeat === 'weekdays' && (s.getDay() === 0 || s.getDay() === 6)) continue
      push(s)
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || Number(b.event.allDay) - Number(a.event.allDay) || (b.end.getTime() - b.start.getTime()) - (a.end.getTime() - a.start.getTime()))
}

/** the end of an all-day occurrence: as many whole days after its start as the event has */
function alignAllDayEnd(s: Date, dur: number): Date {
  return addDays(s, Math.max(1, Math.round(dur / DAY)))
}

/** is this occurrence drawn in the all-day row of a week (all-day, or 24 hours and more)? */
export function inAllDayRow(o: Pick<Occurrence, 'start' | 'end' | 'event'>): boolean {
  return o.event.allDay || o.end.getTime() - o.start.getTime() >= DAY
}

export interface Placed<T> { item: T; col: number; cols: number }
/**
 * Timed events of one day, side by side where they overlap (the columns of a day in a week view): each event gets the
 * first free column; a group of events that overlap one another shares the number of columns of the widest moment.
 */
export function layoutDay<T extends { start: Date; end: Date }>(items: T[]): Placed<T>[] {
  const sorted = [...items].sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime())
  const out: Placed<T>[] = []
  let group: Placed<T>[] = []
  let colsEnd: number[] = []
  let groupEnd = -Infinity
  const close = () => {
    for (const p of group) p.cols = colsEnd.length
    group = []
    colsEnd = []
  }
  for (const it of sorted) {
    const s = it.start.getTime()
    // at least 15 minutes tall on the page, so a short event still takes room
    const e = Math.max(it.end.getTime(), s + 15 * 60_000)
    if (s >= groupEnd) { close(); groupEnd = -Infinity }
    let col = colsEnd.findIndex((end) => end <= s)
    if (col < 0) { col = colsEnd.length; colsEnd.push(e) } else colsEnd[col] = e
    const p = { item: it, col, cols: 1 }
    group.push(p)
    out.push(p)
    groupEnd = Math.max(groupEnd, e)
  }
  close()
  return out
}

/** how the repeat reads: "Every week on Tuesday" */
export function repeatText(repeat: Repeat, start: Date, until?: string | null): string {
  if (!repeat) return 'Does not repeat'
  const weekday = start.toLocaleDateString('en-IN', { weekday: 'long' })
  const base = repeat === 'daily' ? 'Every day'
    : repeat === 'weekdays' ? 'Every weekday (Monday to Friday)'
      : repeat === 'weekly' ? `Every week on ${weekday}`
        : repeat === 'monthly' ? `Every month on day ${start.getDate()}`
          : `Every year on ${start.toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}`
  const u = until ? parseDay(until) : null
  return u ? `${base}, until ${u.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : base
}

export interface Lane<T> { item: T; startCol: number; span: number; lane: number }
/**
 * Bars across the days of one week (the all-day row of a week, a row of a month): each item covers the days from its
 * start to its end (clamped to the week), and takes the lowest lane free on all of them. Longer bars go first, as in
 * most calendars, so a trip of several days stays on one line.
 */
export function lanes<T extends { start: Date; end: Date }>(items: T[], weekStart: Date, days = 7): Lane<T>[] {
  const first = startOfDay(weekStart).getTime()
  const col = (d: Date) => {
    // whole days from the week's first day, in local days (a clock change keeps its day)
    const s = startOfDay(d)
    return Math.round((s.getTime() - first) / DAY)
  }
  const spans = items.map((item) => {
    const a = Math.max(0, col(item.start))
    // an end at midnight belongs to the day before
    const endDay = item.end.getTime() > item.start.getTime() && sameDay(item.end, startOfDay(item.end)) && item.end.getHours() === 0 && item.end.getMinutes() === 0
      ? col(new Date(item.end.getTime() - 1)) : col(item.end)
    const b = Math.min(days - 1, Math.max(a, endDay))
    return { item, startCol: a, span: b - a + 1 }
  }).filter((s) => s.startCol < days && s.startCol + s.span > 0)
  spans.sort((x, y) => x.startCol - y.startCol || y.span - x.span)
  const taken: boolean[][] = []
  return spans.map((s) => {
    let lane = 0
    for (;; lane++) {
      const row = (taken[lane] ??= Array(days).fill(false) as boolean[])
      if (row.slice(s.startCol, s.startCol + s.span).every((t) => !t)) {
        for (let i = s.startCol; i < s.startCol + s.span; i++) row[i] = true
        break
      }
    }
    return { ...s, lane }
  })
}
