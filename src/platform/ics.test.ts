import { describe, expect, it } from 'vitest'
import { eventIdOfUid, escapeText, fold, icsUid, inviteIcs, readIcs, type Invite } from './ics'

const ev = (p: Partial<Invite['event']> = {}): Invite['event'] => ({
  id: 'evt_abc123', title: 'Supplier meeting', start: new Date(Date.UTC(2026, 11, 18, 5, 30)).toISOString(), end: new Date(Date.UTC(2026, 11, 18, 6, 30)).toISOString(),
  allDay: false, location: 'Shop 12, MG Road', description: 'Bring the price list;\nand samples', repeat: '', repeatUntil: null, skip: [],
  guests: [{ email: 'raja@example.test', name: 'Raja', status: 'needs-action' }, { email: 'meera@example.test', name: '', status: 'accepted' }], ...p,
})
const invite = (p: Partial<Invite> = {}, e: Partial<Invite['event']> = {}) =>
  inviteIcs({ method: 'REQUEST', event: ev(e), sequence: 0, organizer: { email: 'me@shop.test', name: 'Kamesh' }, now: new Date(Date.UTC(2026, 11, 17, 9)), ...p })
/** the lines of an invite, unfolded */
const lines = (s: string) => s.replace(/\r\n /g, '').split('\r\n')

describe('meeting invites (iCalendar)', () => {
  it('an invite: the method, the event in UTC, the organiser and each guest with RSVP', () => {
    const s = invite()
    expect(s.endsWith('\r\n')).toBe(true)
    const l = lines(s)
    expect(l).toEqual(expect.arrayContaining([
      'METHOD:REQUEST', 'UID:evt_abc123@pa-studio', 'SEQUENCE:0', 'DTSTAMP:20261217T090000Z', 'DTSTART:20261218T053000Z', 'DTEND:20261218T063000Z',
      'SUMMARY:Supplier meeting', 'LOCATION:Shop 12\\, MG Road', 'DESCRIPTION:Bring the price list\\;\\nand samples',
      'ORGANIZER;CN="Kamesh":mailto:me@shop.test',
      'ATTENDEE;CN="Raja";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:raja@example.test',
      'ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=TRUE:mailto:meera@example.test',
      'STATUS:CONFIRMED',
    ]))
    expect(l[0]).toBe('BEGIN:VCALENDAR')
    expect(l.at(-2)).toBe('END:VCALENDAR')
    expect(l).not.toContain(expect.stringMatching(/^RRULE/))
  })

  it('a cancelling says so, with the higher version', () => {
    const l = lines(invite({ method: 'CANCEL', sequence: 3 }))
    expect(l).toEqual(expect.arrayContaining(['METHOD:CANCEL', 'SEQUENCE:3', 'STATUS:CANCELLED']))
  })

  it('a repeating event: the rule, its last day and the days left out', () => {
    const l = lines(invite({}, { repeat: 'weekdays', repeatUntil: '2027-01-31', skip: [new Date(Date.UTC(2026, 11, 25, 5, 30)).toISOString()] }))
    const rule = l.find((x) => x.startsWith('RRULE:'))!
    expect(rule).toMatch(/^RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=\d{8}T\d{6}Z$/)
    expect(l).toContain('EXDATE:20261225T053000Z')
    expect(lines(invite({}, { repeat: 'monthly' }))).toContain('RRULE:FREQ=MONTHLY')
  })

  it('an all-day event is written as days', () => {
    const l = lines(invite({}, { allDay: true, start: new Date(2026, 11, 24).toISOString(), end: new Date(2026, 11, 26).toISOString() }))
    expect(l).toEqual(expect.arrayContaining(['DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261226']))
  })

  it('long lines are folded at 75 octets without cutting a character', () => {
    const long = `DESCRIPTION:${'नमस्ते '.repeat(40)}`
    const f = fold(long)
    for (const part of f.split('\r\n')) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75)
    expect(f.replace(/\r\n /g, '')).toBe(long)
    expect(escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne')
  })

  it('names in the invite cannot break out of their quotes', () => {
    const l = lines(invite({ organizer: { email: 'me@shop.test', name: 'Kam"esh\r\nX-EVIL:1' } }))
    expect(l.find((x) => x.startsWith('ORGANIZER'))).toBe('ORGANIZER;CN="KameshX-EVIL:1":mailto:me@shop.test')
    expect(l.some((x) => x.startsWith('X-EVIL'))).toBe(false)
  })
})

describe('reading answers', () => {
  it('a reply from Gmail: the event and the guest\'s answer', () => {
    const reply = [
      'BEGIN:VCALENDAR', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN', 'VERSION:2.0', 'CALSCALE:GREGORIAN', 'METHOD:REPLY', 'BEGIN:VEVENT',
      'DTSTART:20261218T053000Z', 'DTEND:20261218T063000Z', 'DTSTAMP:20261217T100000Z', 'ORGANIZER;CN=Kamesh:mailto:me@shop.test',
      'UID:evt_abc123@pa-studio',
      'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Raja;X-NUM-GUESTS=0:mailto:Raja@Exa',
      ' mple.test',
      'SEQUENCE:0', 'STATUS:CONFIRMED', 'SUMMARY:Supplier meeting', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n')
    const r = readIcs(reply)!
    expect(r).toEqual({ method: 'REPLY', uid: 'evt_abc123@pa-studio', sequence: 0, answers: [{ email: 'raja@example.test', status: 'accepted' }] })
    expect(eventIdOfUid(r.uid)).toBe('evt_abc123')
  })

  it('declined and maybe; an invite of another calendar is not ours', () => {
    const r = readIcs('BEGIN:VCALENDAR\nMETHOD:REPLY\nBEGIN:VEVENT\nUID:x@pa-studio\nATTENDEE;PARTSTAT="DECLINED":mailto:a@b.test\nATTENDEE;PARTSTAT=TENTATIVE:MAILTO:c@d.test\nEND:VEVENT\nEND:VCALENDAR')!
    expect(r.answers).toEqual([{ email: 'a@b.test', status: 'declined' }, { email: 'c@d.test', status: 'tentative' }])
    expect(eventIdOfUid('abc@google.com')).toBeNull()
    expect(eventIdOfUid(icsUid('evt_1'))).toBe('evt_1')
    expect(readIcs('hello')).toBeNull()
  })
})
