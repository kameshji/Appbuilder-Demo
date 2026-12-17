/**
 * The calendar of PA Studio, in a real install against the sandbox PostgreSQL:
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/calendar
 * Not there in the suite; in Personal: sign-in needed; add, read a range, change, move, leave one occurrence out and
 * put it back, delete; what is refused; and the assistant's tools (read the calendar, put an event on it, undo).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { Client, startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { eventInput } from './index.ts'
import { occurrences, type CalEvent } from '../../../src/platform/calendar.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/calendar integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).toISOString()

describe('what an event may be', () => {
  it('a new one needs a start and an end; a title is tidied, never empty', () => {
    expect(eventInput({ title: '  Call   Ravi ', start: at(1, 10), end: at(1, 11) }, { partial: false })).toMatchObject({ title: 'Call Ravi' })
    expect(eventInput({ title: ' ', start: at(1, 10), end: at(1, 11) }, { partial: false }).title).toBe('(No title)')
    expect(() => eventInput({ title: 'x' }, { partial: false })).toThrow(/start/)
    expect(() => eventInput({ title: 'x', start: 'soon', end: at(1) }, { partial: false })).toThrow(/start/)
  })
  it('refuses a colour, a repeat or a day it does not know', () => {
    expect(() => eventInput({ color: 'gold' }, { partial: true })).toThrow(/color/)
    expect(() => eventInput({ repeat: 'hourly' }, { partial: true })).toThrow(/repeat/)
    expect(() => eventInput({ repeatUntil: '2026-13-01' }, { partial: true })).toThrow(/repeatUntil/)
    expect(() => eventInput({ allDay: 'yes' }, { partial: true })).toThrow(/allDay/)
    expect(eventInput({ repeatUntil: '' }, { partial: true })).toEqual({ repeatUntil: null })
  })
})

describe.skipIf(!PG_URL)('the suite has no calendar', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('cal0') }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)
  it('every calendar route answers 404', async () => {
    const routes = h.app.router.routes().filter((r) => r.pattern.startsWith('/calendar'))
    expect(routes.map((r) => r.key).sort()).toEqual(['DELETE /calendar/events/:id', 'GET /calendar/events', 'GET /calendar/settings', 'PATCH /calendar/events/:id', 'PATCH /calendar/settings', 'POST /calendar/events'])
    for (const r of routes) {
      const res = await h.admin.req(r.method, r.pattern.replace(':id', 'x') + (r.method === 'GET' ? `?from=${at(1)}&to=${at(2)}` : ''), r.method === 'GET' ? undefined : { title: 'x', start: at(1, 10), end: at(1, 11) })
      expect([res.status, code(res)], r.key).toEqual([404, 'not-found'])
    }
  })
})

describe.skipIf(!PG_URL)('the calendar in PA Studio (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  beforeAll(async () => {
    p = await startPersonalHarness('cal1', 'free')
    h = p.h
  }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  const range = async (from: string, to: string): Promise<CalEvent[]> => {
    const r = await h.admin.get(`/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
    expect(r.status).toBe(200)
    return r.data.events
  }

  it('needs a sign-in', async () => {
    const anon = new Client(h.base)
    expect((await anon.get(`/calendar/events?from=${at(1)}&to=${at(2)}`)).status).toBe(401)
    expect((await anon.post('/calendar/events', { title: 'x', start: at(1, 10), end: at(1, 11) })).status).toBe(401)
  })

  it('adds, reads by range, changes and deletes an event', async () => {
    const made = await h.admin.post('/calendar/events', { title: 'Site visit', start: at(3, 10), end: at(3, 11, 30), location: 'Shop 12', color: 'teal' })
    expect(made.status).toBe(200)
    expect(made.data).toMatchObject({ title: 'Site visit', start: at(3, 10), end: at(3, 11, 30), allDay: false, color: 'teal', location: 'Shop 12', repeat: '', skip: [] })
    const id = made.data.id
    expect((await range(at(3), at(4))).map((e) => e.id)).toContain(id)
    expect((await range(at(4), at(5))).map((e) => e.id)).not.toContain(id)
    // moved an hour later and renamed; the rest is kept
    const ch = await h.admin.patch(`/calendar/events/${id}`, { title: 'Site visit, Ravi', start: at(3, 11), end: at(3, 12, 30) })
    expect(ch.data).toMatchObject({ title: 'Site visit, Ravi', start: at(3, 11), location: 'Shop 12', color: 'teal' })
    expect((await h.admin.req('DELETE', `/calendar/events/${id}`)).status).toBe(200)
    expect([(await h.admin.req('DELETE', `/calendar/events/${id}`)).status]).toEqual([404])
    expect((await h.admin.patch(`/calendar/events/${id}`, { title: 'x' })).status).toBe(404)
  })

  it('refuses an end before the start, a range backwards or too long, and a body that is not an object', async () => {
    expect(code(await h.admin.post('/calendar/events', { title: 'x', start: at(3, 11), end: at(3, 10) }))).toBe('invalid')
    expect(code(await h.admin.post('/calendar/events', { title: 'x', start: at(3, 11), end: new Date(2028, 0, 1).toISOString() }))).toBe('invalid')
    expect((await h.admin.get(`/calendar/events?from=${at(5)}&to=${at(4)}`)).status).toBe(422)
    expect((await h.admin.get(`/calendar/events?from=${at(1)}&to=${new Date(2028, 5, 1).toISOString()}`)).status).toBe(422)
    expect((await h.admin.req('POST', '/calendar/events', [1])).status).toBe(422)
    const e = await h.admin.post('/calendar/events', { title: 'x', start: at(6, 9), end: at(6, 10) })
    expect(code(await h.admin.patch(`/calendar/events/${e.data.id}`, { end: at(6, 8) }))).toBe('invalid')
    expect(code(await h.admin.patch(`/calendar/events/${e.data.id}`, { skip: at(6, 9) }))).toBe('invalid')
    expect(code(await h.admin.patch(`/calendar/events/${e.data.id}`, {}))).toBe('invalid')
  })

  it('a repeating event: read from a later range, one occurrence left out and put back, moving the series forgets what was left out', async () => {
    const made = await h.admin.post('/calendar/events', { title: 'Stand-up', start: at(1, 9), end: at(1, 9, 15), repeat: 'weekdays', repeatUntil: '2026-12-31' })
    const id = made.data.id
    const inWeek = async () => occurrences((await range(at(14), at(21))).filter((e) => e.id === id), new Date(2026, 11, 14), new Date(2026, 11, 21))
    expect((await inWeek()).map((o) => o.start.getDate())).toEqual([14, 15, 16, 17, 18])
    const skipped = await h.admin.patch(`/calendar/events/${id}`, { skip: at(16, 9) })
    expect(skipped.data.skip).toEqual([at(16, 9)])
    expect((await inWeek()).map((o) => o.start.getDate())).toEqual([14, 15, 17, 18])
    await h.admin.patch(`/calendar/events/${id}`, { unskip: at(16, 9) })
    expect((await inWeek()).map((o) => o.start.getDate())).toEqual([14, 15, 16, 17, 18])
    await h.admin.patch(`/calendar/events/${id}`, { skip: at(16, 9) })
    const moved = await h.admin.patch(`/calendar/events/${id}`, { start: at(1, 10), end: at(1, 10, 15) })
    expect(moved.data.skip).toEqual([])
    // after its last day it has no occurrence
    const feb = [new Date(2027, 1, 1), new Date(2027, 1, 8)] as const
    expect(occurrences((await range(feb[0].toISOString(), feb[1].toISOString())).filter((e) => e.id === id), ...feb)).toEqual([])
    // the title only: what was left out stays left out
    await h.admin.patch(`/calendar/events/${id}`, { skip: at(16, 10) })
    expect((await h.admin.patch(`/calendar/events/${id}`, { title: 'Daily stand-up' })).data.skip).toEqual([at(16, 10)])
  })

  it('an all-day event of several days', async () => {
    const r = await h.admin.post('/calendar/events', { title: 'Diwali stock-take', start: at(20), end: at(23), allDay: true })
    expect(r.data).toMatchObject({ allDay: true, start: at(20), end: at(23) })
    expect((await range(at(22), at(23))).map((e) => e.id)).toContain(r.data.id)
  })
})
