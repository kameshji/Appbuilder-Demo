/**
 * The calendar of PA Studio: the person's events (meetings, appointments, deliveries, days off). Stored in the
 * database of this device; nothing leaves it. A repeating event is one row (src/platform/calendar.ts works out its
 * occurrences); "delete this event only" adds that start to its skip list.
 *
 *   GET    /api/v1/calendar/events?from=&to=   the events that may have an occurrence in [from, to) (ISO instants)
 *   POST   /api/v1/calendar/events             { title, start, end, allDay?, color?, location?, description?, repeat?, repeatUntil? }
 *   PATCH  /api/v1/calendar/events/:id         any of those, or { skip: start } to leave one occurrence out ({ unskip: start } puts it back)
 *   DELETE /api/v1/calendar/events/:id         the event and every occurrence of it
 *
 * Personal only: outside Personal every route answers 404.
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { personalFor } from '../personal/edition.ts'
import { EVENT_COLORS, PLACE_MAX, REPEATS, SKIP_MAX, TEXT_MAX, TITLE_MAX, parseDay, type CalEvent, type EventColor, type Repeat } from '../../../src/platform/calendar.ts'

export { CALENDAR_TABLES, calendarEnvironmentDdl } from './ddl.ts'

/** the most events one read gives (a range is a month or so; repeating events are one row each) */
export const EVENTS_MAX = 2000
/** the longest an event may last */
const LONGEST_DAYS = 366

const T = (): string => `"${currentEnvironment().schema}"."ab_events"`
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const day = (v: unknown): string | null => {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  return String(v).slice(0, 10)
}
const notFound = () => new HttpError(404, 'not-found', 'Event not found.')

interface Row {
  id: string; title: string; starts_at: unknown; ends_at: unknown; all_day: boolean; color: string; location: string; description: string
  repeat: string; repeat_until: unknown; skip: string[] | null; created_on: unknown; modified_on: unknown
}
const COLS = 'id, title, starts_at, ends_at, all_day, color, location, description, repeat, repeat_until, skip, created_on, modified_on'
export function eventOf(r: Row): CalEvent {
  return {
    id: r.id, title: r.title, start: iso(r.starts_at), end: iso(r.ends_at), allDay: r.all_day, color: r.color as EventColor, location: r.location,
    description: r.description, repeat: r.repeat as Repeat, repeatUntil: day(r.repeat_until), skip: r.skip ?? [], createdOn: iso(r.created_on), modifiedOn: iso(r.modified_on),
  }
}

export interface EventInput {
  title?: string; start?: string; end?: string; allDay?: boolean; color?: EventColor; location?: string; description?: string; repeat?: Repeat; repeatUntil?: string | null
}

const instant = (v: unknown, name: string): string => {
  const d = typeof v === 'string' && v.trim() ? new Date(v) : null
  if (!d || Number.isNaN(d.getTime())) throw new HttpError(422, 'invalid', `${name} is a date and time (ISO 8601).`, name)
  return d.toISOString()
}
const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== 'string') throw new HttpError(422, 'invalid', `${name} is text.`, name)
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/\u0000/g, '')
  if (t.length > max) throw new HttpError(422, 'invalid', `${name} holds at most ${max} characters.`, name)
  return t
}

/** the fields of an event as given (all of them for a new one, any for a change); 422 when one is wrong */
export function eventInput(b: Record<string, unknown>, o: { partial: boolean }): EventInput {
  const out: EventInput = {}
  if (b.title !== undefined || !o.partial) {
    const t = text(b.title ?? '', 'title', TITLE_MAX).trim().replace(/\s+/g, ' ')
    out.title = t || '(No title)'
  }
  if (b.start !== undefined || !o.partial) out.start = instant(b.start, 'start')
  if (b.end !== undefined || !o.partial) out.end = instant(b.end, 'end')
  if (b.allDay !== undefined) {
    if (typeof b.allDay !== 'boolean') throw new HttpError(422, 'invalid', 'allDay is true or false.', 'allDay')
    out.allDay = b.allDay
  }
  if (b.color !== undefined) {
    if (!EVENT_COLORS.includes(b.color as EventColor)) throw new HttpError(422, 'invalid', `color is one of: ${EVENT_COLORS.filter(Boolean).join(', ')}.`, 'color')
    out.color = b.color as EventColor
  }
  if (b.location !== undefined) out.location = text(b.location, 'location', PLACE_MAX).trim()
  if (b.description !== undefined) out.description = text(b.description, 'description', TEXT_MAX)
  if (b.repeat !== undefined) {
    if (!REPEATS.includes(b.repeat as Repeat)) throw new HttpError(422, 'invalid', 'repeat is daily, weekdays, weekly, monthly, yearly or empty.', 'repeat')
    out.repeat = b.repeat as Repeat
  }
  if (b.repeatUntil !== undefined) {
    if (b.repeatUntil === null || b.repeatUntil === '') out.repeatUntil = null
    else if (typeof b.repeatUntil !== 'string' || !parseDay(b.repeatUntil)) throw new HttpError(422, 'invalid', 'repeatUntil is a day (YYYY-MM-DD).', 'repeatUntil')
    else out.repeatUntil = b.repeatUntil
  }
  return out
}

/** start before end, and not longer than a year */
function checkSpan(start: string, end: string): void {
  const s = new Date(start).getTime(), e = new Date(end).getTime()
  if (e <= s) throw new HttpError(422, 'invalid', 'The event has to end after it starts.', 'end')
  if (e - s > LONGEST_DAYS * 86_400_000) throw new HttpError(422, 'invalid', `An event lasts at most ${LONGEST_DAYS} days.`, 'end')
}

/** the events that may have an occurrence in [from, to): one-off ones that overlap it, repeating ones that started before its end */
export async function eventsBetween(d: SqlDb, from: string, to: string): Promise<CalEvent[]> {
  const rows = await d.query<Row>(
    `SELECT ${COLS} FROM ${T()}
      WHERE starts_at < $2 AND ((repeat = '' AND ends_at > $1) OR (repeat <> '' AND (repeat_until IS NULL OR repeat_until >= ($1::timestamptz - interval '400 days')::date)))
      ORDER BY starts_at, id LIMIT ${EVENTS_MAX}`,
    [from, to],
  )
  return rows.map(eventOf)
}

/** adds an event (the page and the assistant) */
export async function addEvent(services: CoreServices, d: SqlDb, userId: string, input: EventInput): Promise<CalEvent> {
  const e = { title: '(No title)', allDay: false, color: '' as EventColor, location: '', description: '', repeat: '' as Repeat, repeatUntil: null as string | null, ...input }
  if (!e.start || !e.end) throw new HttpError(422, 'invalid', 'An event needs a start and an end.', 'start')
  checkSpan(e.start, e.end)
  const rows = await d.query<Row>(
    `INSERT INTO ${T()} (id, title, starts_at, ends_at, all_day, color, location, description, repeat, repeat_until, owner_id, created_on, modified_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, clock_timestamp(), clock_timestamp()) RETURNING ${COLS}`,
    [services.uid('evt'), e.title, e.start, e.end, e.allDay, e.color, e.location, e.description, e.repeat, e.repeatUntil, userId],
  )
  return eventOf(rows[0]!)
}

export async function deleteEvent(d: SqlDb, id: string): Promise<boolean> {
  const r = await d.exec(`DELETE FROM ${T()} WHERE id = $1`, [id])
  return r.affectedRows > 0
}

export function calendarRoutes(router: Router, services: CoreServices): void {
  const db = (): SqlDb => {
    // Personal only: in the suite these routes do not exist
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const d = services.state.db
    if (!d) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
    return d
  }
  const body = (ctx: Ctx): Record<string, unknown> => {
    const b = ctx.body
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(422, 'invalid', 'Request body must be a JSON object.')
    return b as Record<string, unknown>
  }

  router.add('GET', '/calendar/events', async (ctx) => {
    const d = db()
    const from = instant(ctx.query.get('from'), 'from')
    const to = instant(ctx.query.get('to'), 'to')
    if (new Date(to) <= new Date(from)) throw new HttpError(422, 'invalid', 'to is after from.', 'to')
    if (new Date(to).getTime() - new Date(from).getTime() > 400 * 86_400_000) throw new HttpError(422, 'invalid', 'Ask for at most a year at a time.', 'to')
    return { events: await eventsBetween(d, from, to) }
  }, { auth: 'user' })

  router.add('POST', '/calendar/events', async (ctx) => {
    const d = db()
    return addEvent(services, d, ctx.user!.user.id, eventInput(body(ctx), { partial: false }))
  }, { auth: 'user' })

  router.add('PATCH', '/calendar/events/:id', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const rows = await d.query<Row>(`SELECT ${COLS} FROM ${T()} WHERE id = $1`, [ctx.params.id])
    if (!rows.length) throw notFound()
    const now = eventOf(rows[0]!)
    if (b.skip !== undefined) {
      const at = instant(b.skip, 'skip')
      if (!now.repeat) throw new HttpError(422, 'invalid', 'Only a repeating event has occurrences to leave out.', 'skip')
      if (now.skip.length >= SKIP_MAX) throw new HttpError(422, 'invalid', 'This event leaves out too many occurrences already. Change the event instead.', 'skip')
      const out = await d.query<Row>(
        `UPDATE ${T()} SET skip = array_append(skip, $2), modified_on = clock_timestamp() WHERE id = $1 RETURNING ${COLS}`, [ctx.params.id, at],
      )
      return eventOf(out[0]!)
    }
    if (b.unskip !== undefined) {
      const at = new Date(instant(b.unskip, 'unskip')).getTime()
      const out = await d.query<Row>(
        `UPDATE ${T()} SET skip = $2, modified_on = clock_timestamp() WHERE id = $1 RETURNING ${COLS}`, [ctx.params.id, now.skip.filter((x) => new Date(x).getTime() !== at)],
      )
      return eventOf(out[0]!)
    }
    const c = eventInput(b, { partial: true })
    if (!Object.keys(c).length) throw new HttpError(422, 'invalid', 'Nothing to change.')
    checkSpan(c.start ?? now.start, c.end ?? now.end)
    // moving the first occurrence of a series moves them all: occurrences left out keep to their old dates no more
    const moved = (c.start !== undefined && c.start !== now.start) || (c.repeat !== undefined && c.repeat !== now.repeat)
    const out = await d.query<Row>(
      `UPDATE ${T()} SET title = COALESCE($2, title), starts_at = COALESCE($3, starts_at), ends_at = COALESCE($4, ends_at), all_day = COALESCE($5, all_day),
              color = COALESCE($6, color), location = COALESCE($7, location), description = COALESCE($8, description), repeat = COALESCE($9, repeat),
              repeat_until = CASE WHEN $10 THEN $11::date ELSE repeat_until END, skip = CASE WHEN $12 THEN '{}' ELSE skip END, modified_on = clock_timestamp()
        WHERE id = $1 RETURNING ${COLS}`,
      [ctx.params.id, c.title ?? null, c.start ?? null, c.end ?? null, c.allDay ?? null, c.color ?? null, c.location ?? null, c.description ?? null, c.repeat ?? null,
        c.repeatUntil !== undefined, c.repeatUntil ?? null, moved],
    )
    if (!out.length) throw notFound()
    return eventOf(out[0]!)
  }, { auth: 'user' })

  router.add('DELETE', '/calendar/events/:id', async (ctx) => {
    if (!(await deleteEvent(db(), ctx.params.id))) throw notFound()
    return { ok: true }
  }, { auth: 'user' })
}
