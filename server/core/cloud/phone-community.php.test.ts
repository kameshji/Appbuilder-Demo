/**
 * The platform at the gateway for a PHONE (C7 part 2), under PHP's own web server: a phone that its computer added is
 * a device of the same licence and so of the same account, in every edition; it has its own "seen" mark, its own
 * encryption key and its own copy of a conversation's key; what changes the account or a Circle stays with the
 * computer; a removed phone holds nothing. Skipped without php.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { deviceIdOf, newDeviceKey, type DeviceKey } from './gateway-sign.ts'
import { code, gatewayKit, havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'
import { boxKeyIsOf, newBoxKey, newClientId, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey } from '../community/seal.ts'

vi.setConfig({ testTimeout: 30_000 })
if (!havePhp) console.warn('phone-community.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

describe.skipIf(!havePhp)('the community for a phone at the gateway (PHP)', () => {
  let gw: TestGateway
  const k = gatewayKit(() => gw)
  beforeAll(async () => { gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'rate_ticket' => 100000`, `'max_phones' => 2`]) }, 30_000)
  afterAll(() => gw?.stop())

  const withAccount = async (handle: string, plan = 'personal-free') => {
    const { pc } = await k.computer(plan)
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name: `Person ${handle}` })
    if (r.status !== 201) throw new Error(`account: ${code(r)}`)
    return { pc, id: r.data.account.id as string, handle }
  }
  const addPhone = async (pc: DeviceKey): Promise<DeviceKey> => {
    const phone = newDeviceKey()
    const r = await k.send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })
    if (r.status !== 201) throw new Error(`phone: ${code(r)}`)
    return phone
  }

  it('a phone of a Free licence is a device of the same account, with its own mark for what it has seen; the account stays the computer\'s to make and delete', async () => {
    const a = await withAccount('phone_owner')
    const phone = await addPhone(a.pc)
    // only a computer adds a phone, and only up to the limit
    expect(code(await k.send(phone, 'POST', '/v1/devices', { publicKey: newDeviceKey().publicKey, name: 'Another' }))).toBe('403 computer_only')
    const mine = await k.send(phone, 'GET', '/v1/pf/account')
    expect(mine.status, JSON.stringify(mine.data)).toBe(200)
    expect(mine.data.account).toMatchObject({ id: a.id, handle: 'phone_owner', pending: true, seen: 0, lastEvent: 1 })
    // the phone confirms the welcome notice for itself; the computer's own mark is not moved by that
    const ticket = await k.ticket(phone)
    expect((await k.read(ticket, '/v1/pf/events?after=0')).data.events).toMatchObject([{ seq: 1, kind: 'notice', ref: 'welcome' }])
    expect((await k.send(phone, 'POST', '/v1/pf/events/seen', { upTo: 1 })).status).toBe(200)
    expect((await k.read(ticket, '/v1/pf/pulse')).data).toMatchObject({ pending: false })
    expect((await k.send(a.pc, 'GET', '/v1/pf/account')).data.account).toMatchObject({ pending: true, seen: 0 })
    // what stays with the computer
    expect(code(await k.send(phone, 'POST', '/v1/pf/account', { handle: 'second_one', name: 'Second One' }))).toBe('403 computer_only')
    expect(code(await k.send(phone, 'DELETE', '/v1/pf/account'))).toBe('403 computer_only')
    expect(code(await k.send(phone, 'POST', '/v1/pf/circles', { name: 'From the phone' }))).toBe('403 computer_only')
    expect(code(await k.send(phone, 'POST', '/v1/pf/listings', { kind: 'note', name: 'From the phone', body: 'x' }))).toBe('403 computer_only')
    // the Free edition still has no cloud feature for the phone either
    expect(code(await k.send(phone, 'GET', '/v1/mail'))).toBe('403 edition_required')
  })

  it('the phone has its own encryption key and its own copy of a conversation\'s key; it reads and writes sealed; removed, it holds nothing', async () => {
    const a = await withAccount('phone_writer')
    const b = await withAccount('phone_friend')
    const phone = await addPhone(a.pc)
    const phoneId = deviceIdOf(phone.publicKey)
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: b.handle })
    await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: a.handle })
    // each device registers a box key it signed itself
    const boxes = new Map<DeviceKey, ReturnType<typeof newBoxKey>>()
    for (const d of [a.pc, b.pc, phone]) {
      const box = newBoxKey()
      boxes.set(d, box)
      expect((await k.send(d, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(d, box.publicKey) })).status).toBe(200)
    }
    // the phone opens the conversation and makes its key for every member device: both computers and itself
    const conv = (await k.send(phone, 'POST', '/v1/pf/conversations', { handle: b.handle })).data.conversation.id as string
    const st = (await k.send(phone, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    const devices = st.devices as { id: string; publicKey: string; boxKey: string; boxSignature: string }[]
    expect(devices).toHaveLength(3)
    expect(devices.every((d) => boxKeyIsOf({ id: d.id, publicKey: d.publicKey }, d.boxKey, d.boxSignature))).toBe(true)
    const key = newConversationKey()
    const made = await k.send(phone, 'POST', `/v1/pf/conversations/${conv}/keys`, { epoch: 1, create: true, keys: Object.fromEntries(devices.map((d) => [d.id, sealKey(key, d.boxKey, { conversation: conv, epoch: 1, device: d.id })])) })
    expect(made.data).toEqual({ epoch: 1, stored: 3 })
    const clientId = newClientId()
    expect((await k.send(phone, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: 1, body: sealMessage(key, { conversation: conv, sender: a.id, epoch: 1, clientId }, { t: 'Written on the phone' }) })).status).toBe(201)
    // the other person, and the phone owner's own computer, open it with their own copies
    for (const d of [b.pc, a.pc]) {
      const mine = (await k.send(d, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.mine as string
      const theirs = openKey(boxes.get(d)!, mine, { conversation: conv, epoch: 1, device: deviceIdOf(d.publicKey) })
      const m = (await k.read(await k.ticket(d), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages[0]
      expect(openMessage(theirs, { conversation: conv, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body)).toEqual({ t: 'Written on the phone' })
      expect(m.sender).toBe(a.id)
    }
    // the answer reaches the phone with a ticket of its own
    const c2 = newClientId()
    await k.send(b.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId: c2, epoch: 1, body: sealMessage(key, { conversation: conv, sender: b.id, epoch: 1, clientId: c2 }, { t: 'Read on the phone' }) })
    const got = (await k.read(await k.ticket(phone), `/v1/pf/conversations/${conv}/messages?after=1`)).data.messages
    expect(got).toHaveLength(1)
    expect(openMessage(key, { conversation: conv, sender: b.id, epoch: 1, clientId: c2 }, got[0].body)).toEqual({ t: 'Read on the phone' })

    // removed by its computer: the phone is no device any more, and its keys are gone
    expect((await k.send(a.pc, 'DELETE', `/v1/devices/${phoneId}`)).status).toBe(200)
    expect((await k.send(phone, 'GET', '/v1/pf/account')).status).toBe(401)
    expect(JSON.parse(k.sql(`SELECT (SELECT COUNT(*) FROM pf_device_keys WHERE device_id = '${phoneId}'), (SELECT COUNT(*) FROM pf_conv_keys WHERE device_id = '${phoneId}'), (SELECT COUNT(*) FROM pf_seen WHERE device_id = '${phoneId}')`))).toEqual([[0, 0, 0]])
    expect((await k.send(a.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.devices).toHaveLength(2)
  })
})
