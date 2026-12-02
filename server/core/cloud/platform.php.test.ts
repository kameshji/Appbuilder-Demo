/**
 * The platform at the gateway, part C1 (gateway/site/app/platform.php; docs/plan/personal-community-spec.md section 5),
 * under PHP's own web server: one account per licence (every Personal edition, the Free one too, which still gets no
 * cloud feature), handle rules, the short read ticket (reads only, bound to its device, ends by itself and with the
 * device or the account), the event log, and the pending flag kept per device. Skipped without php.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newDeviceKey } from './gateway-sign.ts'
import { code, gatewayKit as kit, havePhp, roomInThisMinute, sleep, startTestGateway, type TestGateway } from './gateway-testkit.ts'

// each test talks to a real PHP server (and some to a whole install): slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

if (!havePhp) console.warn('platform.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const SECRET = `'ticket_secret' => '${randomBytes(32).toString('base64')}'`
describe.skipIf(!havePhp)('the platform at the gateway (PHP): accounts, tickets, events, the pending flag', () => {
  let gw: TestGateway
  const k = kit(() => gw)
  beforeAll(async () => { gw = await startTestGateway([SECRET, `'max_phones' => 2`]) }, 30_000)
  afterAll(() => gw?.stop())

  it('every Personal edition gets an account, the Free one too; Free still gets no cloud feature', async () => {
    const free = await k.computer('personal-free')
    expect(code(await k.send(free.pc, 'GET', '/v1/pf/account'))).toBe('404 no_account')
    const made = await k.send(free.pc, 'POST', '/v1/pf/account', { handle: 'Asha_Rao', name: '  Asha\tRao ', headline: 'Builds stock apps' })
    expect(code(made)).toBe('201 ok')
    // the handle in small letters, the name on one line; the welcome notice is pending
    expect(made.data.account).toMatchObject({ handle: 'asha_rao', name: 'Asha Rao', headline: 'Builds stock apps', status: 'active', lastEvent: 1, seen: 0, pending: true })
    expect(made.data.account.id).toMatch(/^acc_[0-9a-f]{24}$/)
    expect((await k.send(free.pc, 'GET', '/v1/account')).data.limits).toMatchObject({ cloudFlows: 0 })
    expect(code(await k.send(free.pc, 'GET', '/v1/mail'))).toBe('403 edition_required')
    const hero = await k.computer('personal-hero')
    expect(code(await k.send(hero.pc, 'POST', '/v1/pf/account', { handle: 'hero_one', name: 'Hero One' }))).toBe('201 ok')
    expect(code(await k.send(hero.pc, 'GET', '/v1/mail'))).toBe('200 ok')
  })

  it('handle rules: shape, reserved names, taken by somebody else, one account per licence; only the computer makes it', async () => {
    const { pc } = await k.computer('personal-free')
    for (const handle of ['ab', '1abc', 'has space', 'dash-ed', 'x'.repeat(31), 'émile', '']) expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle, name: 'Some One' })), handle).toBe('400 bad_handle')
    for (const handle of ['admin', 'PAStudio', 'support']) expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle, name: 'Some One' })), handle).toBe('409 handle_taken')
    expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'asha_rao', name: 'Another Asha' }))).toBe('409 handle_taken')
    expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'some_one', name: 'S' }))).toBe('400 bad_request')
    expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'some_one', name: 'Some One', headline: 7 }))).toBe('400 bad_request')
    // a phone of the licence cannot make the account
    const phone = newDeviceKey()
    expect(code(await k.send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' }))).toBe('201 ok')
    expect(code(await k.send(phone, 'POST', '/v1/pf/account', { handle: 'some_one', name: 'Some One' }))).toBe('403 computer_only')
    expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'some_one', name: 'Some One' }))).toBe('201 ok')
    expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'some_two', name: 'Some One' }))).toBe('409 account_exists')
    // the phone sees the same account
    expect((await k.send(phone, 'GET', '/v1/pf/account')).data.account).toMatchObject({ handle: 'some_one', pending: true })
  })

  it('the pending flag is per device: the phone taking the events does not clear it for the computer', async () => {
    const { pc } = await k.computer('personal-superhero')
    const phone = newDeviceKey()
    await k.send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })
    await k.send(pc, 'POST', '/v1/pf/account', { handle: 'two_devices', name: 'Two Devices' })
    const [tPc, tPhone] = [await k.ticket(pc), await k.ticket(phone)]
    expect((await k.read(tPc, '/v1/pf/pulse')).data).toEqual({ pending: true, lastEvent: 1, seen: 0 })
    expect((await k.read(tPhone, '/v1/pf/pulse')).data).toEqual({ pending: true, lastEvent: 1, seen: 0 })
    const ev = await k.read(tPhone, '/v1/pf/events')
    expect(ev.data).toMatchObject({ events: [{ seq: 1, kind: 'notice', ref: 'welcome' }], more: false, lastEvent: 1 })
    // the phone has taken them
    expect((await k.send(phone, 'POST', '/v1/pf/events/seen', { upTo: 1 })).data).toEqual({ seen: 1, lastEvent: 1, pending: false })
    expect((await k.read(tPhone, '/v1/pf/pulse')).data).toEqual({ pending: false, lastEvent: 1, seen: 1 })
    expect((await k.read(tPhone, '/v1/pf/events')).data.events).toEqual([])
    expect((await k.read(tPhone, '/v1/pf/events?after=0')).data.events).toHaveLength(1)
    // the computer has not
    expect((await k.read(tPc, '/v1/pf/pulse')).data).toEqual({ pending: true, lastEvent: 1, seen: 0 })
    // a number beyond the newest event is cut; it never goes back
    expect((await k.send(pc, 'POST', '/v1/pf/events/seen', { upTo: 999 })).data).toEqual({ seen: 1, lastEvent: 1, pending: false })
    expect((await k.send(pc, 'POST', '/v1/pf/events/seen', { upTo: 0 })).data).toMatchObject({ seen: 1 })
    expect(code(await k.send(pc, 'POST', '/v1/pf/events/seen', { upTo: '1' }))).toBe('400 bad_request')
  })

  it('a ticket only reads, belongs to one device, cannot be changed, and ends with its device', async () => {
    const { pc } = await k.computer('personal-free')
    const phone = newDeviceKey()
    await k.send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })
    expect(code(await k.send(pc, 'POST', '/v1/pf/ticket', {}))).toBe('404 no_account')
    await k.send(pc, 'POST', '/v1/pf/account', { handle: 'ticket_holder', name: 'Ticket Holder' })
    const t = await k.ticket(pc)
    expect(code(await k.read(t, '/v1/pf/pulse'))).toBe('200 ok')
    // it cannot write: every change needs the device's signature
    for (const [method, uri] of [['POST', '/v1/pf/profile'], ['POST', '/v1/pf/events/seen'], ['DELETE', '/v1/pf/account'], ['POST', '/v1/pf/ticket'], ['GET', '/v1/pf/account'], ['GET', '/v1/account']] as const) {
      expect(code(await k.raw(method, uri, { 'X-Ab-Ticket': t }, method === 'POST' ? '{}' : '')), `${method} ${uri}`).toBe('401 unsigned')
    }
    expect(code(await k.read(t, '/v1/pf/pulse', 'POST'))).toBe('405 method_not_allowed')
    // changed in any part, or none at all
    const p = t.split('.')
    const other = (await k.send(phone, 'GET', '/v1/pf/account')).data.account.id as string
    expect(other).toBe(p[2])
    const changed = [
      [p[0], p[1], p[2], String(Number(p[3]) + 60_000), p[4]], [p[0], 'dev_' + 'a'.repeat(24), p[2], p[3], p[4]], [p[0], p[1], 'acc_' + 'b'.repeat(24), p[3], p[4]],
      [p[0], p[1], p[2], p[3], p[4]!.slice(0, -2) + 'AA'], ['v2', p[1], p[2], p[3], p[4]], [p[0], p[1], p[2], p[3]],
    ].map((x) => x.join('.'))
    for (const bad of [...changed, '', 'x', 'a.b.c.d.e']) expect(code(await k.read(bad, '/v1/pf/pulse')), bad).toBe('401 ticket_invalid')
    // the phone's ticket ends when the computer removes the phone
    const tPhone = await k.ticket(phone)
    expect(code(await k.read(tPhone, '/v1/pf/pulse'))).toBe('200 ok')
    const phoneId = tPhone.split('.')[1]!
    expect(code(await k.send(pc, 'DELETE', `/v1/devices/${phoneId}`))).toBe('200 ok')
    expect(code(await k.read(tPhone, '/v1/pf/pulse'))).toBe('401 ticket_invalid')
    expect(code(await k.read(t, '/v1/pf/pulse'))).toBe('200 ok')
  }, 30_000)

  it('a read with a ticket stores no nonce and leaves no log row; a refused one is logged', async () => {
    const { pc } = await k.computer('personal-free')
    await k.send(pc, 'POST', '/v1/pf/account', { handle: 'quiet_reader', name: 'Quiet Reader' })
    const t = await k.ticket(pc)
    const counts = () => JSON.parse(k.sql('SELECT (SELECT COUNT(*) FROM gw_log), (SELECT COUNT(*) FROM gw_nonces)'))[0] as [number, number]
    const before = counts()
    for (let i = 0; i < 5; i++) expect((await k.read(t, i % 2 ? '/v1/pf/events' : '/v1/pf/pulse')).status).toBe(200)
    expect(counts()).toEqual(before)
    await k.read('nonsense', '/v1/pf/pulse')
    expect(counts()).toEqual([before[0] + 1, before[1]])
  })

  it('the profile: the computer changes name and headline, a phone does not; a suspended account is closed', async () => {
    const { pc } = await k.computer('personal-hero')
    const phone = newDeviceKey()
    await k.send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })
    await k.send(pc, 'POST', '/v1/pf/account', { handle: 'profile_person', name: 'Profile Person', headline: 'First' })
    expect(code(await k.send(phone, 'POST', '/v1/pf/profile', { name: 'By Phone' }))).toBe('403 computer_only')
    expect(code(await k.send(pc, 'POST', '/v1/pf/profile', { name: 'P' }))).toBe('400 bad_request')
    const up = await k.send(pc, 'POST', '/v1/pf/profile', { headline: 'Second\n\u0007line  ' + 'x'.repeat(300) })
    expect(up.data.account).toMatchObject({ handle: 'profile_person', name: 'Profile Person' })
    expect(up.data.account.headline).toBe(('Second line ' + 'x'.repeat(300)).slice(0, 160))
    const audit = JSON.parse(k.sql(`SELECT action FROM pf_audit WHERE account_id = '${up.data.account.id}' ORDER BY at, action`)) as [string][]
    expect(audit.map((a) => a[0]).sort()).toEqual(['account.create', 'account.profile'])
    // suspended (our moderation, later): no ticket, no reads, no changes; the person can still see and delete it
    const t = await k.ticket(pc)
    k.sql(`UPDATE pf_accounts SET status = 'suspended' WHERE account_id = '${up.data.account.id}'`)
    expect(code(await k.read(t, '/v1/pf/pulse'))).toBe('401 ticket_invalid')
    expect(code(await k.send(pc, 'POST', '/v1/pf/ticket', {}))).toBe('403 account_suspended')
    expect(code(await k.send(pc, 'POST', '/v1/pf/profile', { name: 'Still Me' }))).toBe('403 account_suspended')
    expect((await k.send(pc, 'GET', '/v1/pf/account')).data.account.status).toBe('suspended')
    expect(code(await k.send(pc, 'DELETE', '/v1/pf/account'))).toBe('200 ok')
  })

  it('deleting the account removes what the platform held and frees the handle; ending the cloud keeps the account', async () => {
    const { pc, lic } = await k.computer('personal-superhero')
    const made = await k.send(pc, 'POST', '/v1/pf/account', { handle: 'comes_and_goes', name: 'Comes Goes' })
    const id = made.data.account.id as string
    await k.send(pc, 'POST', '/v1/pf/events/seen', { upTo: 1 })
    // the cloud account goes (consent for cloud sync withdrawn): devices and their marks go, the platform account stays
    expect(code(await k.send(pc, 'DELETE', '/v1/account'))).toBe('200 ok')
    expect(JSON.parse(k.sql(`SELECT COUNT(*) FROM pf_seen WHERE account_id = '${id}'`))[0][0]).toBe(0)
    expect(code(await k.send(pc, 'POST', '/v1/register', { answer: gw.answerFor(pc, { ...lic, plan: 'personal-superhero' }), publicKey: pc.publicKey, name: 'Computer' }))).toBe('200 ok')
    expect((await k.send(pc, 'GET', '/v1/pf/account')).data.account).toMatchObject({ id, handle: 'comes_and_goes', lastEvent: 1, seen: 0, pending: true })
    // the account itself: only the computer, and then nothing is left
    const t = await k.ticket(pc)
    expect(code(await k.send(pc, 'DELETE', '/v1/pf/account'))).toBe('200 ok')
    expect(code(await k.read(t, '/v1/pf/pulse'))).toBe('401 ticket_invalid')
    expect(code(await k.send(pc, 'GET', '/v1/pf/account'))).toBe('404 no_account')
    for (const table of ['pf_accounts', 'pf_events', 'pf_seen', 'pf_audit']) expect(JSON.parse(k.sql(`SELECT COUNT(*) FROM ${table} WHERE account_id = '${id}'`))[0][0], table).toBe(0)
    const other = await k.computer('personal-free')
    expect(code(await k.send(other.pc, 'POST', '/v1/pf/account', { handle: 'comes_and_goes', name: 'New Owner' }))).toBe('201 ok')
  })

  it('old events are cleaned up; the numbers never go back', async () => {
    const { pc } = await k.computer('personal-free')
    await k.send(pc, 'POST', '/v1/pf/account', { handle: 'old_events', name: 'Old Events' })
    await sleep(20)
    gw.cron([`'pf_event_keep_ms' => 1`])
    const t = await k.ticket(pc)
    expect((await k.read(t, '/v1/pf/events?after=0')).data).toMatchObject({ events: [], lastEvent: 1 })
    expect((await k.read(t, '/v1/pf/pulse')).data).toMatchObject({ pending: true, lastEvent: 1 })
  })
})

describe.skipIf(!havePhp)('the platform at the gateway (PHP): the owner\'s settings', () => {
  it('every ticket ends by itself', async () => {
    const gw = await startTestGateway([SECRET, `'ticket_ttl_ms' => 2500`])
    const k = kit(() => gw)
    try {
      const { pc } = await k.computer('personal-free')
      await k.send(pc, 'POST', '/v1/pf/account', { handle: 'short_ticket', name: 'Short Ticket' })
      const t = await k.ticket(pc)
      await sleep(2800)
      expect(code(await k.read(t, '/v1/pf/pulse'))).toBe('401 ticket_invalid')
      expect(code(await k.read(await k.ticket(pc), '/v1/pf/pulse'))).toBe('200 ok')
    } finally {
      gw.stop()
    }
  }, 30_000)

  it('reads with a ticket are braked per device', async () => {
    const gw = await startTestGateway([SECRET, `'rate_ticket' => 5`])
    const k = kit(() => gw)
    try {
      const { pc } = await k.computer('personal-free')
      await k.send(pc, 'POST', '/v1/pf/account', { handle: 'fast_reader', name: 'Fast Reader' })
      const t = await k.ticket(pc)
      const got: number[] = []
      await roomInThisMinute(10)
      for (let i = 0; i < 7; i++) got.push((await k.read(t, '/v1/pf/pulse')).status)
      expect(got).toEqual([200, 200, 200, 200, 200, 429, 429])
    } finally {
      gw.stop()
    }
  }, 90_000)

  it('without a ticket secret no ticket is given; with no platform plans there are no accounts and Free is refused as before', async () => {
    const plain = await startTestGateway()
    try {
      const k = kit(() => plain)
      const { pc } = await k.computer('personal-free')
      expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'no_ticket', name: 'No Ticket' }))).toBe('201 ok')
      expect(code(await k.send(pc, 'POST', '/v1/pf/ticket', {}))).toBe('503 not_configured')
      expect(code(await k.read('v1.dev_' + 'a'.repeat(24) + '.acc_' + 'b'.repeat(24) + '.9999999999999.AAAA', '/v1/pf/pulse'))).toBe('503 not_configured')
    } finally {
      plain.stop()
    }
    const off = await startTestGateway([SECRET, `'platform_plans' => []`])
    try {
      const k = kit(() => off)
      await expect(k.computer('personal-free')).rejects.toThrow(/403 edition_required/)
      const { pc } = await k.computer('personal-hero')
      expect(code(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'switched_off', name: 'Switched Off' }))).toBe('403 edition_required')
    } finally {
      off.stop()
    }
  }, 60_000)
})
