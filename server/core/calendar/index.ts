/**
 * The calendar of PA Studio: the person's events (meetings, appointments, deliveries, days off). Stored in the
 * database of this device; nothing leaves it. A repeating event is one row (src/platform/calendar.ts works out its
 * occurrences); "delete this event only" adds that start to its skip list.
 *
 *   GET    /api/v1/calendar/events?from=&to=   the events that may have an occurrence in [from, to) (ISO instants)
 *   POST   /api/v1/calendar/events             { title, start, end, allDay?, color?, location?, description?, repeat?, repeatUntil? }
 *   PATCH  /api/v1/calendar/events/:id         any of those, or { skip: start } to leave one occurrence out ({ unskip: start } puts it back)
 *   DELETE /api/v1/calendar/events/:id         the event and every occurrence of it (?notify=0: guests are not told)
 *
 * Guests (17 Dec 2026): { guests: ["Raja <raja@x.in>", ...], sendInvites?, inviteFrom? } on POST / PATCH. With guests the
 * invite goes out by mail from the person's own mailbox (the Mail page; inviteFrom names which, else the first), as a
 * text/calendar REQUEST: the guest's mail program shows Accept / Decline and puts it in their calendar. A change that
 * matters to them (time, title, place, notes, repeat, guests, a left-out day) sends the new version; guests taken off and
 * a deleted event get a CANCEL. Their answers come back by mail (invites.ts). The answer of a write says what was sent:
 * { ...event, invites: { sent, from, problem } }; the event is saved even when the mail could not go.
 *
 *   GET   /api/v1/calendar/settings               { inviteCredit }
 *   PATCH /api/v1/calendar/settings               { inviteCredit: false } -> invites no longer end with
 *                                                 "Sent with Pothipath PA Studio" (on by default)
 *
 * Personal only: outside Personal every route answers 404.
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { personalFor } from '../personal/edition.ts'
import { sendMail, syncSoon, T as MAIL_T, type AccountRow } from '../mail/service.ts'
import { guestsInput } from './invites.ts'
import { inviteIcs } from '../../../src/platform/ics.ts'
import { EVENT_COLORS, PLACE_MAX, REPEATS, SKIP_MAX, TEXT_MAX, TITLE_MAX, parseDay, type CalEvent, type EventColor, type Guest, type Repeat } from '../../../src/platform/calendar.ts'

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
  repeat: string; repeat_until: unknown; skip: string[] | null; guests: Guest[] | null; invite_from: string | null; sequence: number; created_on: unknown; modified_on: unknown
}
const COLS = 'id, title, starts_at, ends_at, all_day, color, location, description, repeat, repeat_until, skip, guests, invite_from, sequence, created_on, modified_on'
export function eventOf(r: Row): CalEvent {
  return {
    id: r.id, title: r.title, start: iso(r.starts_at), end: iso(r.ends_at), allDay: r.all_day, color: r.color as EventColor, location: r.location,
    description: r.description, repeat: r.repeat as Repeat, repeatUntil: day(r.repeat_until), skip: r.skip ?? [],
    guests: r.guests ?? [], inviteFrom: r.invite_from ?? null, createdOn: iso(r.created_on), modifiedOn: iso(r.modified_on),
  }
}

export interface EventInput {
  title?: string; start?: string; end?: string; allDay?: boolean; color?: EventColor; location?: string; description?: string; repeat?: Repeat; repeatUntil?: string | null
  guests?: Guest[]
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
  if (b.guests !== undefined) out.guests = guestsInput(b.guests)
  return out
}

/* ------------------------------------------------------------------ invites */

export interface InviteResult { sent: number; from: string | null; problem: string | null }

/** the mailbox invites go from: the one named, else the first of the Mail page; null when there is none */
async function inviteAccount(d: SqlDb, id: string | null | undefined): Promise<AccountRow | null> {
  try {
    if (id) {
      const a = (await d.query<AccountRow>(`SELECT * FROM ${MAIL_T.accounts()} WHERE id = $1`, [id]))[0]
      if (a) return a
    }
    return (await d.query<AccountRow>(`SELECT * FROM ${MAIL_T.accounts()} ORDER BY sort, created_on LIMIT 1`))[0] ?? null
  } catch {
    // the mail tables are not there (outside Personal)
    return null
  }
}

const whenText = (e: CalEvent): string => {
  const s = new Date(e.start), en = new Date(e.end)
  const dayF: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
  const t = (x: Date) => x.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
  if (e.allDay) {
    const last = new Date(en.getTime() - 86_400_000)
    return last.toDateString() === s.toDateString() ? `${s.toLocaleDateString('en-IN', dayF)} (all day)` : `${s.toLocaleDateString('en-IN', dayF)} to ${last.toLocaleDateString('en-IN', dayF)}`
  }
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  return `${s.toLocaleDateString('en-IN', dayF)}, ${t(s)} to ${s.toDateString() === en.toDateString() ? t(en) : `${en.toLocaleDateString('en-IN', dayF)}, ${t(en)}`} (${tz})`
}
/** the line invites end with, unless the person turned it off */
export const INVITE_CREDIT = 'Sent with Pothipath PA Studio: https://pastudio.pothipath.com'
const SETTINGS = (): string => `"${currentEnvironment().schema}"."ab_calendar_settings"`
export interface CalendarSettings { inviteCredit: boolean }
export async function calendarSettings(d: SqlDb): Promise<CalendarSettings> {
  const r = (await d.query<{ invite_credit: boolean }>(`SELECT invite_credit FROM ${SETTINGS()} WHERE id = 'calendar'`))[0]
  return { inviteCredit: r ? r.invite_credit : true }
}

const REPEAT_TEXT: Record<string, string> = { daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' }

/** the text part of an invite: for people whose mail program does not show invites */
function inviteText(e: CalEvent, kind: 'new' | 'update' | 'cancel', from: string, credit: boolean): string {
  const lines = [
    kind === 'cancel' ? `This event has been cancelled: ${e.title}` : kind === 'update' ? `This invitation has been updated: ${e.title}` : `You are invited: ${e.title}`,
    '',
    `When: ${whenText(e)}`,
    ...(e.repeat ? [`Repeats: ${REPEAT_TEXT[e.repeat]}${e.repeatUntil ? ` until ${e.repeatUntil}` : ''}`] : []),
    ...(e.location ? [`Where: ${e.location}`] : []),
    `Organiser: ${from}`,
    ...(e.guests.length ? [`Guests: ${e.guests.map((g) => g.name ? `${g.name} <${g.email}>` : g.email).join(', ')}`] : []),
    ...(e.description ? ['', e.description] : []),
    '',
    kind === 'cancel' ? '' : 'Reply with Yes, No or Maybe from your mail or calendar app.',
    ...(credit ? ['', '--', INVITE_CREDIT] : []),
  ]
  return lines.join('\n').trim() + '\n'
}

/**
 * tells the guests by mail: a new or changed event goes to its guests (REQUEST), guests taken off and a cancelled event
 * get a CANCEL. Never throws: a mail that could not go is the result's problem.
 */
export async function notifyGuests(services: CoreServices, d: SqlDb, e: CalEvent, o: { before?: CalEvent | null; cancel?: boolean; accountId?: string | null; sequence: number }): Promise<InviteResult> {
  const before = o.before ?? null
  const removed = before ? before.guests.filter((g) => !e.guests.some((x) => x.email === g.email)) : []
  if (!e.guests.length && !removed.length) return { sent: 0, from: null, problem: null }
  const a = await inviteAccount(d, o.accountId ?? e.inviteFrom)
  if (!a) return { sent: 0, from: null, problem: 'No invite was sent: add your mailbox on the Mail page first, then save the event again.' }
  const organizer = { email: a.email, ...(a.from_name ? { name: a.from_name } : {}) }
  const now = new Date()
  const { inviteCredit } = await calendarSettings(d)
  let sent = 0
  const problems: string[] = []
  const send = async (method: 'REQUEST' | 'CANCEL', ev: CalEvent, recipients: Guest[], kind: 'new' | 'update' | 'cancel') => {
    if (!recipients.length) return
    const subject = `${kind === 'cancel' ? 'Cancelled' : kind === 'update' ? 'Updated invitation' : 'Invitation'}: ${ev.title} @ ${whenText(ev)}`.replace(/[\r\n]+/g, ' ').slice(0, 250)
    try {
      await sendMail(services, d, {
        account: a, to: recipients.map((g) => g.email), cc: [], bcc: [], subject, text: inviteText(ev, kind, organizer.name ? `${organizer.name} <${organizer.email}>` : organizer.email, inviteCredit),
        calendar: { method, ics: inviteIcs({ method, event: ev, sequence: o.sequence, organizer, now }) },
      })
      sent += recipients.length
    } catch (err) {
      problems.push((err as Error).message)
    }
  }
  if (o.cancel) await send('CANCEL', e, e.guests, 'cancel')
  else {
    // the ones taken off: a cancelling that names only them
    if (removed.length) await send('CANCEL', { ...e, guests: removed }, removed, 'cancel')
    await send('REQUEST', e, e.guests, before?.inviteFrom ? 'update' : 'new')
  }
  if (sent) syncSoon(services, a.id, 1000)
  return { sent, from: a.email, problem: problems.length ? `The invites could not all be sent: ${problems[0]}` : null }
}

/** a change the guests should hear about (not a colour) */
function mattersToGuests(a: CalEvent, b: CalEvent): boolean {
  const k = (e: CalEvent) => JSON.stringify([e.title, e.start, e.end, e.allDay, e.location, e.description, e.repeat, e.repeatUntil, e.skip, e.guests.map((g) => g.email).sort()])
  return k(a) !== k(b)
}

/** after a write: invites when guests are there (and not turned off); stores the mailbox and the new version */
async function afterWrite(services: CoreServices, d: SqlDb, ev: CalEvent, before: CalEvent | null, b: Record<string, unknown>): Promise<CalEvent & { invites?: InviteResult }> {
  if (b.sendInvites === false) return ev
  if (!ev.guests.length && !before?.guests.length) return ev
  if (before && !mattersToGuests(before, ev)) return ev
  const seq = await d.query<{ sequence: number }>(`SELECT sequence FROM ${T()} WHERE id = $1`, [ev.id])
  // the first invite is version 0; every later one a higher number, so their calendars take the newest
  const sequence = before?.inviteFrom ? (seq[0]?.sequence ?? 0) + 1 : 0
  const accountId = typeof b.inviteFrom === 'string' ? b.inviteFrom : ev.inviteFrom
  const invites = await notifyGuests(services, d, ev, { before, accountId, sequence })
  if (!invites.sent) return { ...ev, invites }
  const acc = await inviteAccount(d, accountId)
  const rows = await d.query<Row>(`UPDATE ${T()} SET invite_from = $2, sequence = $3 WHERE id = $1 RETURNING ${COLS}`, [ev.id, acc?.id ?? null, sequence])
  return { ...(rows[0] ? eventOf(rows[0]) : ev), invites }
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
  const e = { title: '(No title)', allDay: false, color: '' as EventColor, location: '', description: '', repeat: '' as Repeat, repeatUntil: null as string | null, guests: [] as Guest[], ...input }
  if (!e.start || !e.end) throw new HttpError(422, 'invalid', 'An event needs a start and an end.', 'start')
  checkSpan(e.start, e.end)
  const rows = await d.query<Row>(
    `INSERT INTO ${T()} (id, title, starts_at, ends_at, all_day, color, location, description, repeat, repeat_until, guests, owner_id, created_on, modified_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, clock_timestamp(), clock_timestamp()) RETURNING ${COLS}`,
    [services.uid('evt'), e.title, e.start, e.end, e.allDay, e.color, e.location, e.description, e.repeat, e.repeatUntil, JSON.stringify(e.guests), userId],
  )
  return eventOf(rows[0]!)
}

/** adds an event and emails its guests (the page and the assistant) */
export async function addEventAndInvite(services: CoreServices, d: SqlDb, userId: string, input: EventInput, b: Record<string, unknown> = {}): Promise<CalEvent & { invites?: InviteResult }> {
  return afterWrite(services, d, await addEvent(services, d, userId, input), null, b)
}

export async function deleteEvent(d: SqlDb, id: string): Promise<boolean> {
  const r = await d.exec(`DELETE FROM ${T()} WHERE id = $1`, [id])
  return r.affectedRows > 0
}

/** deletes an event; guests who had an invite are told it is off (unless notify is false). false: it was not there */
export async function removeEvent(services: CoreServices, d: SqlDb, id: string, o: { notify?: boolean } = {}): Promise<{ invites?: InviteResult } | false> {
  const rows = await d.query<Row>(`SELECT ${COLS} FROM ${T()} WHERE id = $1`, [id])
  if (!rows.length || !(await deleteEvent(d, id))) return false
  const e = eventOf(rows[0]!)
  if (e.inviteFrom && e.guests.length && o.notify !== false) return { invites: await notifyGuests(services, d, e, { cancel: true, sequence: rows[0]!.sequence + 1 }) }
  return {}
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

  router.add('GET', '/calendar/settings', async () => calendarSettings(db()), { auth: 'user' })
  router.add('PATCH', '/calendar/settings', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (typeof b.inviteCredit !== 'boolean') throw new HttpError(422, 'invalid', 'inviteCredit is true or false.', 'inviteCredit')
    await d.exec(
      `INSERT INTO ${SETTINGS()} (id, invite_credit, modified_on) VALUES ('calendar', $1, clock_timestamp())
       ON CONFLICT (id) DO UPDATE SET invite_credit = EXCLUDED.invite_credit, modified_on = EXCLUDED.modified_on`, [b.inviteCredit],
    )
    return calendarSettings(d)
  }, { auth: 'user' })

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
    const b = body(ctx)
    return addEventAndInvite(services, d, ctx.user!.user.id, eventInput(b, { partial: false }), b)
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
      return afterWrite(services, d, eventOf(out[0]!), now, b)
    }
    if (b.unskip !== undefined) {
      const at = new Date(instant(b.unskip, 'unskip')).getTime()
      const out = await d.query<Row>(
        `UPDATE ${T()} SET skip = $2, modified_on = clock_timestamp() WHERE id = $1 RETURNING ${COLS}`, [ctx.params.id, now.skip.filter((x) => new Date(x).getTime() !== at)],
      )
      return afterWrite(services, d, eventOf(out[0]!), now, b)
    }
    const c = eventInput(b, { partial: true })
    // guests already asked keep their answer
    if (b.guests !== undefined) c.guests = guestsInput(b.guests, now.guests)
    if (!Object.keys(c).length) throw new HttpError(422, 'invalid', 'Nothing to change.')
    checkSpan(c.start ?? now.start, c.end ?? now.end)
    // moving the first occurrence of a series moves them all: occurrences left out keep to their old dates no more
    const moved = (c.start !== undefined && c.start !== now.start) || (c.repeat !== undefined && c.repeat !== now.repeat)
    // another time: the guests are asked again
    const retimed = moved || (c.end !== undefined && c.end !== now.end) || (c.allDay !== undefined && c.allDay !== now.allDay)
    const guests = (c.guests ?? now.guests).map((g) => (retimed ? { ...g, status: 'needs-action' as const } : g))
    const out = await d.query<Row>(
      `UPDATE ${T()} SET title = COALESCE($2, title), starts_at = COALESCE($3, starts_at), ends_at = COALESCE($4, ends_at), all_day = COALESCE($5, all_day),
              color = COALESCE($6, color), location = COALESCE($7, location), description = COALESCE($8, description), repeat = COALESCE($9, repeat),
              repeat_until = CASE WHEN $10 THEN $11::date ELSE repeat_until END, skip = CASE WHEN $12 THEN '{}' ELSE skip END, guests = $13::jsonb, modified_on = clock_timestamp()
        WHERE id = $1 RETURNING ${COLS}`,
      [ctx.params.id, c.title ?? null, c.start ?? null, c.end ?? null, c.allDay ?? null, c.color ?? null, c.location ?? null, c.description ?? null, c.repeat ?? null,
        c.repeatUntil !== undefined, c.repeatUntil ?? null, moved, JSON.stringify(guests)],
    )
    if (!out.length) throw notFound()
    return afterWrite(services, d, eventOf(out[0]!), now, b)
  }, { auth: 'user' })

  router.add('DELETE', '/calendar/events/:id', async (ctx) => {
    const r = await removeEvent(services, db(), ctx.params.id, { notify: ctx.query.get('notify') !== '0' })
    if (!r) throw notFound()
    return { ok: true, ...r }
  }, { auth: 'user' })
}
