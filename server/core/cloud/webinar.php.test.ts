/**
 * Webinar booking and the newsletter list (gateway/site/app/webinar.php) under PHP's own web server: the page, a
 * booking with its confirmation and the owner's note, what is refused, booking again, unsubscribing. Mail is written
 * to files. Skipped without php.
 */
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('webinar.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const mailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-webinar-mail-'))
let gw: TestGateway

const post = (p: string, fields: Record<string, string>) =>
  fetch(gw.base + p, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' })
const mails = () => fs.readdirSync(mailDir).sort().map((f) => fs.readFileSync(path.join(mailDir, f), 'utf8'))
const slots = `'webinar_slots' => ['en' => ['label' => 'English', 'when' => 'Sunday, 2 pm', 'start' => '2099-01-01T14:00:00+05:30', 'end' => '2099-01-01T15:00:00+05:30', 'meet' => 'https://meet.google.com/aaa-bbbb-ccc'], 'old' => ['label' => 'Old', 'when' => 'past', 'start' => '2001-01-01T14:00:00+05:30', 'end' => '2001-01-01T15:00:00+05:30', 'meet' => 'https://meet.google.com/zzz-zzzz-zzz']]`
const countKey = randomBytes(32).toString('base64url')
const good = { slot: 'en', name: 'Asha Rao', email: 'Asha@Example.com', whatsapp: '98765 43210', agree: '1', website: '' }

describe.skipIf(!havePhp)('webinar booking (PHP)', () => {
  beforeAll(async () => {
    gw = await startTestGateway([
      `'mail_transport' => 'file:${mailDir.replace(/\\/g, '/')}'`, `'licence_signing_seed' => '${randomBytes(32).toString('base64')}'`,
      `'sales_email' => 'owner@example.com'`, `'webinar_count_key_hash' => '${createHash('sha256').update(countKey).digest('hex')}'`, slots, `'whatsapp_community_url' => 'https://chat.whatsapp.com/AbCdEf123'`,
    ], { licencePublicKey: '' })
  })
  afterAll(() => { gw?.stop(); fs.rmSync(mailDir, { recursive: true, force: true }) })

  it('shows the landing page with the open session and the closed one', async () => {
    const r = await fetch(gw.base + '/webinar')
    expect(r.status).toBe(200)
    const html = await r.text()
    expect(html).toContain('Book your seat')
    expect(html).toContain('value="en" checked')
    expect(html).toMatch(/value="old" disabled/)
    expect(r.headers.get('content-security-policy')).toContain("form-action 'self'")
  })

  it('books a seat: the page and the e-mail carry the Meet link, the calendar link and the community link; the owner is told', async () => {
    const n = mails().length
    const r = await post('/webinar', { ...good, newsletter: '1' })
    expect(r.status).toBe(200)
    const html = await r.text()
    expect(html).toContain('You are booked, Asha.')
    expect(html).toContain('https://meet.google.com/aaa-bbbb-ccc')
    expect(html).toContain('calendar.google.com/calendar/render?action=TEMPLATE')
    expect(html).toContain('https://chat.whatsapp.com/AbCdEf123')
    const sent = mails().slice(n)
    expect(sent).toHaveLength(2)
    const mine = sent.find((m) => m.startsWith('To: asha@example.com'))!
    expect(mine).toContain('Join on Google Meet: https://meet.google.com/aaa-bbbb-ccc')
    expect(mine).toContain('https://chat.whatsapp.com/AbCdEf123')
    expect(mine).toMatch(/newsletter\/unsubscribe\?t=[A-Za-z0-9_-]{43}/)
    const owner = sent.find((m) => m.startsWith('To: owner@example.com'))!
    expect(owner).toContain('WhatsApp: +919876543210')
    expect(owner).toContain('Newsletter: yes')
    expect(owner).toContain('1 so far')
  })

  it('booking the same session again keeps one booking and sends the confirmation again', async () => {
    const n = mails().length
    const r = await post('/webinar', { ...good, whatsapp: '+44 7700 900123' })
    expect(r.status).toBe(200)
    const owner = mails().slice(n).find((m) => m.startsWith('To: owner@example.com'))!
    expect(owner).toContain('1 so far')
    expect(owner).toContain('WhatsApp: +447700900123')
  })

  it('refuses a bad number, a missing agreement, a closed session, and says what to fix', async () => {
    expect(await (await post('/webinar', { ...good, whatsapp: '12' })).text()).toContain('Please give a WhatsApp number')
    expect(await (await post('/webinar', { ...good, agree: '' })).text()).toContain('Please tick the box')
    expect(await (await post('/webinar', { ...good, slot: 'old' })).text()).toContain('Please choose a session that is still open')
    const n = mails().length
    await post('/webinar', { ...good, website: 'robot' })
    expect(mails().length).toBe(n)
  })

  it('the unsubscribe link asks first, then takes the address off the list', async () => {
    const mine = mails().reverse().find((m) => m.startsWith('To: asha@example.com') && m.includes('unsubscribe'))!
    const t = /unsubscribe\?t=([A-Za-z0-9_-]{43})/.exec(mine)![1]
    const ask = await fetch(gw.base + '/newsletter/unsubscribe?t=' + t)
    expect(await ask.text()).toContain('Stop the newsletter?')
    const done = await post('/newsletter/unsubscribe', { t })
    expect(await done.text()).toContain('You are off the list')
    expect(await (await fetch(gw.base + '/newsletter/unsubscribe?t=' + t)).text()).toContain('You are off the list')
  })

  it('cron reminds each booker once in the hour before the session, and not earlier', async () => {
    const at = (ms: number) => new Date(ms).toISOString()
    const soon = (startMs: number) => `'webinar_slots' => ['en' => ['label' => 'English', 'when' => 'Sunday, 2 pm', 'start' => '${at(startMs)}', 'end' => '${at(startMs + 3600000)}', 'meet' => 'https://meet.google.com/aaa-bbbb-ccc']]`
    const extra = (startMs: number) => [soon(startMs), `'webinar_remind_min_age' => 0`]
    expect(gw.cron(extra(Date.now() + 2 * 3600000))).toContain('"reminders":0')
    const n = mails().length
    expect(gw.cron(extra(Date.now() + 30 * 60000))).toContain('"reminders":1')
    expect(gw.cron(extra(Date.now() + 29 * 60000))).toContain('"reminders":0')
    const sent = mails().slice(n)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatch(/^To: asha@example\.com/)
    expect(sent[0]).toContain('Subject: Starting soon: PA Studio live webinar (English)')
    expect(sent[0]).toContain('Join on Google Meet: https://meet.google.com/aaa-bbbb-ccc')
  })

  it('the count page shows bookings per session to the right key only, without e-mail or phone', async () => {
    for (const q of ['', '?k=' + randomBytes(32).toString('base64url'), '?k=short']) expect((await fetch(gw.base + '/webinar/count' + q)).status).toBe(404)
    const r = await fetch(gw.base + '/webinar/count?k=' + countKey)
    expect(r.status).toBe(200)
    const html = await r.text()
    expect(html).toMatch(/English: [1-9]/)
    expect(html).toContain('Asha Rao')
    expect(html).not.toContain('asha@example.com')
    expect(html).not.toContain('9876543210')
    expect(html).toContain('Booking alerts go to o…@example.com')
  })
})
