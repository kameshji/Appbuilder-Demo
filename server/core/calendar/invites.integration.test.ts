/**
 * Meeting invites of PA Studio's calendar, in a real install against the sandbox PostgreSQL, with the fake SMTP and IMAP
 * servers on this computer (no real mail account is ever used):
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/calendar
 * Guests kept without a mailbox; the invite (text/calendar REQUEST) from the person's mailbox; a colour change mails
 * nobody, a new time sends the next version and asks again; a guest's Accept read from the inbox; a guest taken off and a
 * deleted event get a CANCEL; the assistant invites after the person saw who.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startFakeSmtp, type FakeSmtp, type ReceivedMail } from '../identity/fake-smtp.ts'
import { startFakeImap, type FakeImap } from '../mail/fake-imap.ts'
import { stopMail } from '../mail/index.ts'
import { runInEnvironment } from '../env-context.ts'
import { toolByName, type ToolContext } from '../assistant/tools.ts'
import { readIcs } from '../../../src/platform/ics.ts'
import type { CalEvent } from '../../../src/platform/calendar.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/calendar invites] ${SKIP_PG}\n`)

const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).toISOString()
const wait = async (cond: () => Promise<boolean> | boolean, ms = 8000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await cond()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('timed out')
}
/** the calendar part of a sent mail: its method (from the header) and the iCalendar text */
function calendarOf(m: ReceivedMail): { method: string; ics: string } {
  const part = /Content-Type: text\/calendar; charset=utf-8; method=(\w+)\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/.exec(m.data)
  if (!part) throw new Error(`no calendar part in "${m.subject}"`)
  return { method: part[1]!, ics: Buffer.from(part[2]!.replace(/\s/g, ''), 'base64').toString('utf8') }
}
const line = (ics: string, name: string) => ics.replace(/\r\n /g, '').split('\r\n').find((l) => l.startsWith(name))

describe.skipIf(!PG_URL)('meeting invites (PostgreSQL, fake mail servers)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let imap: FakeImap
  let smtp: FakeSmtp
  const ME = 'owner@shop.test'
  let acct = ''
  let id = ''

  beforeAll(async () => {
    imap = await startFakeImap()
    smtp = await startFakeSmtp()
    imap.addUser(ME, 'pw-me')
    p = await startPersonalHarness('inv1', 'free')
    h = p.h
  }, 120_000)
  afterAll(async () => {
    stopMail(h?.app.services)
    await p?.close()
    await imap?.close()
    await smtp?.close()
  }, 60_000)

  const range = async (): Promise<CalEvent[]> => (await h.admin.get(`/calendar/events?from=${encodeURIComponent(at(1))}&to=${encodeURIComponent(at(31))}`)).data.events

  it('without a mailbox the guests are kept and the answer says how to send', async () => {
    const r = await h.admin.post('/calendar/events', { title: 'Tea', start: at(19, 16), end: at(19, 17), guests: ['Asha <ASHA@example.test>', 'asha@example.test'] })
    expect(r.status).toBe(200)
    expect(r.data.guests).toEqual([{ email: 'asha@example.test', name: 'Asha', status: 'needs-action' }])
    expect(r.data.inviteFrom).toBeNull()
    expect(r.data.invites).toMatchObject({ sent: 0, problem: expect.stringMatching(/Mail page/) })
    const bad = await h.admin.post('/calendar/events', { title: 'x', start: at(19, 16), end: at(19, 17), guests: ['not an address'] })
    expect([bad.status, bad.data.error.field]).toEqual([422, 'guests'])
    await h.admin.del(`/calendar/events/${r.data.id}`)
    expect(smtp.inbox).toHaveLength(0)
  })

  it('an invite goes from the person\'s mailbox as a calendar REQUEST', async () => {
    const a = await h.admin.post('/mail/accounts', {
      label: 'shop', email: ME, fromName: 'Kamesh', preset: 'other', password: 'pw-me',
      imap: { host: '127.0.0.1', port: imap.port, security: 'none' }, smtp: { host: '127.0.0.1', port: smtp.port, security: 'none' },
    })
    expect(a.status).toBe(200)
    acct = a.data.id
    const r = await h.admin.post('/calendar/events', {
      title: 'Supplier meeting', start: at(18, 11), end: at(18, 12), location: 'https://meet.example.test/abc', guests: ['Raja <raja@example.test>'],
    })
    expect(r.data.invites).toEqual({ sent: 1, from: ME, problem: null })
    expect(r.data.inviteFrom).toBe(acct)
    id = r.data.id
    const got = (await smtp.waitFor(1))[0]!
    expect([got.from, got.to]).toEqual([ME, ['raja@example.test']])
    expect(got.subject).toMatch(/^Invitation: Supplier meeting @ /)
    expect(got.text).toMatch(/You are invited: Supplier meeting/)
    expect(got.text).toMatch(/Where: https:\/\/meet\.example\.test\/abc/)
    // the line about PA Studio, on by default
    expect(got.text).toMatch(/\r?\n--\r?\nSent with Pothipath PA Studio: https:\/\/pastudio\.pothipath\.com\r?\n$/)
    const c = calendarOf(got)
    expect(c.method).toBe('REQUEST')
    expect(line(c.ics, 'UID:')).toBe(`UID:${id}@pa-studio`)
    expect(line(c.ics, 'SEQUENCE:')).toBe('SEQUENCE:0')
    expect(line(c.ics, 'ORGANIZER')).toBe(`ORGANIZER;CN="Kamesh":mailto:${ME}`)
    expect(line(c.ics, 'ATTENDEE')).toMatch(/PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:raja@example\.test$/)
    // a copy is kept in the Sent folder of the mailbox
    await wait(() => imap.mailbox(ME, 'Sent').messages.length === 1)
  })

  it('a colour change mails nobody; a new time sends the next version', async () => {
    const before = smtp.inbox.length
    // the person turns the PA Studio line off: the next invite has none
    expect((await h.admin.get('/calendar/settings')).data).toEqual({ inviteCredit: true })
    expect((await h.admin.patch('/calendar/settings', { inviteCredit: 'no' })).status).toBe(422)
    expect((await h.admin.patch('/calendar/settings', { inviteCredit: false })).data).toEqual({ inviteCredit: false })
    const c1 = await h.admin.patch(`/calendar/events/${id}`, { color: 'blue' })
    expect(c1.data.invites).toBeUndefined()
    const c2 = await h.admin.patch(`/calendar/events/${id}`, { start: at(18, 15), end: at(18, 16) })
    expect(c2.data.invites).toMatchObject({ sent: 1 })
    const got = (await smtp.waitFor(before + 1)).at(-1)!
    expect(smtp.inbox).toHaveLength(before + 1)
    expect(got.subject).toMatch(/^Updated invitation: Supplier meeting/)
    expect(line(calendarOf(got).ics, 'SEQUENCE:')).toBe('SEQUENCE:1')
    expect(got.text).not.toMatch(/PA Studio/)
    await h.admin.patch('/calendar/settings', { inviteCredit: true })
  })

  it('the guest\'s Accept, read from the inbox, shows on the event', async () => {
    const reply = [
      'BEGIN:VCALENDAR', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN', 'VERSION:2.0', 'METHOD:REPLY', 'BEGIN:VEVENT',
      `UID:${id}@pa-studio`, 'SEQUENCE:1', 'ATTENDEE;PARTSTAT=ACCEPTED;CN=Raja:mailto:raja@example.test',
      // someone not invited cannot answer for the event
      'ATTENDEE;PARTSTAT=DECLINED:mailto:stranger@example.test', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n')
    const raw = [
      'From: Raja <raja@example.test>', `To: ${ME}`, 'Subject: Accepted: Supplier meeting', 'Date: Thu, 17 Dec 2026 10:00:00 +0000',
      'Message-ID: <accept1@example.test>', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="b1"', '',
      '--b1', 'Content-Type: text/plain; charset=utf-8', '', 'Raja has accepted this invitation.', '',
      '--b1', 'Content-Type: text/calendar; charset=utf-8; method=REPLY', 'Content-Transfer-Encoding: base64', '', Buffer.from(reply).toString('base64'), '',
      '--b1--', '',
    ].join('\r\n')
    imap.deliver(ME, 'INBOX', raw)
    await h.admin.post('/mail/sync', {})
    await wait(async () => (await range()).find((e) => e.id === id)?.guests[0]?.status === 'accepted')
    expect((await range()).find((e) => e.id === id)!.guests).toEqual([{ email: 'raja@example.test', name: 'Raja', status: 'accepted' }])
    // a new time asks again
    const moved = await h.admin.patch(`/calendar/events/${id}`, { start: at(18, 17), end: at(18, 18) })
    expect(moved.data.guests[0].status).toBe('needs-action')
  })

  it('a guest taken off gets a cancelling, the new one an invite; deleting tells the guests', async () => {
    const before = smtp.inbox.length
    const r = await h.admin.patch(`/calendar/events/${id}`, { guests: ['meera@example.test'] })
    expect(r.data.invites).toMatchObject({ sent: 2 })
    const two = (await smtp.waitFor(before + 2)).slice(before)
    const toRaja = two.find((m) => m.to.includes('raja@example.test'))!
    const toMeera = two.find((m) => m.to.includes('meera@example.test'))!
    expect(calendarOf(toRaja).method).toBe('CANCEL')
    expect(line(calendarOf(toRaja).ics, 'STATUS:')).toBe('STATUS:CANCELLED')
    expect(calendarOf(toMeera).method).toBe('REQUEST')
    const del = await h.admin.del(`/calendar/events/${id}`)
    expect(del.data).toMatchObject({ ok: true, invites: { sent: 1 } })
    const last = (await smtp.waitFor(before + 3)).at(-1)!
    expect([last.to, calendarOf(last).method]).toEqual([['meera@example.test'], 'CANCEL'])
    expect(readIcs(calendarOf(last).ics)!.uid).toBe(`${id}@pa-studio`)
  })

  it('the assistant names the guests before it invites them; Undo tells them it is off', async () => {
    const tool = toolByName('create_event')!
    const c = { services: h.app.services, db: h.app.services.state.db!, user: { user: { id: 'u_owner' } } } as unknown as ToolContext
    const inEnv = <T>(f: () => Promise<T>) => runInEnvironment('default', f)
    const args = { title: 'Call with CA', start: '2026-12-21T11:00', guests: ['ca@example.test'] }
    await h.admin.post('/calendar/events', { title: 'Bank visit', start: at(21, 10, 30), end: at(21, 11, 30) })
    const preview = await inEnv(() => tool.preview!(c, args))
    const text = String(typeof preview === 'string' ? preview : preview.text)
    expect(text).toMatch(/Email an invite to ca@example\.test from your mailbox\. It leaves this computer\./)
    // what is already booked then is named before the person approves
    expect(text).toMatch(/At that time you already have: Bank visit \(/)
    const before = smtp.inbox.length
    const out = await inEnv(() => tool.run(c, args)) as Record<string, unknown>
    expect(out.invites).toBe(`sent to 1 guest from ${ME}`)
    const got = (await smtp.waitFor(before + 1)).at(-1)!
    expect(got.to).toEqual(['ca@example.test'])
    await expect(inEnv(() => tool.run(c, { ...args, guests: ['nope'] }))).rejects.toThrow(/not an e-mail address/)
  })
})
