/**
 * The platform at the gateway, part C3 (gateway/site/app/conversation.php; docs/plan/personal-community-spec.md
 * sections 5.3 and 5.4), under PHP's own web server, with the product's real sealing code (community/seal.ts): a
 * device's encryption key, the conversation between two connected people, its key handed to each device, sealed
 * messages in order and exactly once, the read with a ticket that an open conversation repeats, and what ends a
 * conversation. The gateway's database never holds anything it could read. Skipped without php.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { deviceIdOf, newDeviceKey, type DeviceKey } from './gateway-sign.ts'
import { code, gatewayKit, havePhp, roomInThisMinute, startTestGateway, type TestGateway } from './gateway-testkit.ts'
import { newBoxKey, newClientId, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey, type BoxKey } from '../community/seal.ts'

// each test talks to a real PHP server (and some to a whole install): slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

if (!havePhp) console.warn('conversation.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const SECRET = `'ticket_secret' => '${randomBytes(32).toString('base64')}'`
interface Person { pc: DeviceKey; box: BoxKey; id: string; handle: string; device: string }

function chatKit(g: () => TestGateway) {
  const k = gatewayKit(g)
  const boxFor = async (device: DeviceKey): Promise<BoxKey> => {
    const box = newBoxKey()
    const r = await k.send(device, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(device, box.publicKey) })
    if (r.status !== 200) throw new Error(`boxkey: ${code(r)}`)
    return box
  }
  const person = async (handle: string, name: string): Promise<Person> => {
    const { pc } = await k.computer('personal-free')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name })
    if (r.status !== 201) throw new Error(`account ${handle}: ${code(r)}`)
    return { pc, box: await boxFor(pc), id: r.data.account.id as string, handle, device: deviceIdOf(pc.publicKey) }
  }
  const connect = async (a: Person, b: Person): Promise<void> => {
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: b.handle })
    const r = await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: a.handle })
    if (r.status !== 200) throw new Error(`connect: ${code(r)}`)
  }
  const open = async (a: Person, b: Person): Promise<string> => {
    const r = await k.send(a.pc, 'POST', '/v1/pf/conversations', { handle: b.handle })
    if (r.status !== 200) throw new Error(`open: ${code(r)}`)
    return r.data.conversation.id as string
  }
  /** a makes the conversation key and hands it to every member device that has a box key */
  const makeKey = async (a: Person, conv: string, epoch = 1): Promise<Buffer> => {
    const key = newConversationKey()
    const devices = (await k.send(a.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.devices as { id: string; boxKey: string | null }[]
    const keys = Object.fromEntries(devices.filter((d) => d.boxKey).map((d) => [d.id, sealKey(key, d.boxKey!, { conversation: conv, epoch, device: d.id })]))
    const r = await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/keys`, { epoch, create: true, keys })
    if (r.status !== 200) throw new Error(`keys: ${code(r)}`)
    return key
  }
  /** two connected people with an open conversation and its key */
  const pair = async (ha: string, hb: string): Promise<{ a: Person; b: Person; conv: string; key: Buffer }> => {
    const a = await person(ha, 'Person A')
    const b = await person(hb, 'Person B')
    await connect(a, b)
    const conv = await open(a, b)
    return { a, b, conv, key: await makeKey(a, conv) }
  }
  const say = (p: Person, conv: string, key: Buffer, text: string, o: { clientId?: string; epoch?: number } = {}) => {
    const clientId = o.clientId ?? newClientId()
    const epoch = o.epoch ?? 1
    return k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch, body: sealMessage(key, { conversation: conv, sender: p.id, epoch, clientId }, { t: text }) })
  }
  /** what a member reads with a ticket, opened */
  const read = async (p: Person, conv: string, key: Buffer, query = 'after=0'): Promise<{ seq: number; text: string | null; from: string }[]> => {
    const r = await k.read(await k.ticket(p.pc), `/v1/pf/conversations/${conv}/messages?${query}`)
    if (r.status !== 200) throw new Error(`read: ${code(r)}`)
    return (r.data.messages as { seq: number; sender: string; clientId: string; epoch: number; body: string; deleted: boolean }[]).map((m) => ({
      seq: m.seq, from: m.sender, text: m.deleted ? null : openMessage<{ t: string }>(key, { conversation: conv, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body).t,
    }))
  }
  const lastEvent = (id: string): number => JSON.parse(k.sql(`SELECT last_event FROM pf_accounts WHERE account_id = '${id}'`))[0][0] as number
  return { ...k, rawRead: k.read, boxFor, person, connect, open, makeKey, pair, say, read, lastEvent }
}

describe.skipIf(!havePhp)('conversations at the gateway (PHP): keys, sealed messages, the repeated read', () => {
  let gw: TestGateway
  const k = chatKit(() => gw)
  beforeAll(async () => { gw = await startTestGateway([SECRET, `'max_phones' => 2`, `'rate_ticket' => 100000`]) }, 30_000)
  afterAll(() => gw?.stop())

  it('a device\'s encryption key is taken only when that device signed it', async () => {
    const { pc } = await k.computer('personal-free')
    await k.send(pc, 'POST', '/v1/pf/account', { handle: 'box_owner', name: 'Box Owner' })
    const box = newBoxKey()
    const other = newDeviceKey()
    for (const body of [{ key: box.publicKey }, { key: box.publicKey, signature: signBoxKey(other, box.publicKey) }, { key: box.publicKey, signature: signBoxKey(pc, newBoxKey().publicKey) }, { key: 'short', signature: signBoxKey(pc, 'short') }, { key: 'A' + box.publicKey.slice(1), signature: signBoxKey(pc, 'A' + box.publicKey.slice(1)) }]) {
      expect(code(await k.send(pc, 'POST', '/v1/pf/boxkey', body)), JSON.stringify(body).slice(0, 60)).toBe('400 bad_request')
    }
    expect((await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })).data).toEqual({ device: deviceIdOf(pc.publicKey), key: box.publicKey })
    expect(JSON.parse(k.sql(`SELECT box_key FROM pf_device_keys WHERE device_id = '${deviceIdOf(pc.publicKey)}'`))).toEqual([[box.publicKey]])
  })

  it('a conversation is opened only with a connection; both sides get the same one', async () => {
    const a = await k.person('opens_first', 'Opens First')
    const b = await k.person('gets_opened', 'Gets Opened')
    const c = await k.person('a_stranger', 'A Stranger')
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/conversations', { handle: 'gets_opened' }))).toBe('403 not_connected')
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/conversations', { handle: 'opens_first' }))).toBe('403 not_connected')
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/conversations', { handle: 'nobody_at_all' }))).toBe('404 not_found')
    await k.connect(a, b)
    const first = await k.send(a.pc, 'POST', '/v1/pf/conversations', { handle: 'gets_opened' })
    expect(first.data.conversation).toMatchObject({ kind: 'dm', epoch: 0, lastSeq: 0, readSeq: 0, open: true, with: { handle: 'gets_opened', name: 'Gets Opened' } })
    const id = first.data.conversation.id as string
    expect(id).toMatch(/^cnv_[0-9a-f]{24}$/)
    expect(await k.open(a, b)).toBe(id)
    expect(await k.open(b, a)).toBe(id)
    expect((await k.send(b.pc, 'GET', '/v1/pf/conversations')).data.conversations).toMatchObject([{ id, unread: 0, last: null, with: { handle: 'opens_first' } }])
    // somebody who is not in it: it does not exist
    for (const [m, uri] of [['GET', `/v1/pf/conversations/${id}/keys`], ['POST', `/v1/pf/conversations/${id}/read`], ['POST', `/v1/pf/conversations/${id}/messages`]] as const) {
      expect(code(await k.send(c.pc, m, uri, m === 'POST' ? { upTo: 1, clientId: newClientId(), epoch: 1, body: 'A'.repeat(60) } : undefined)), uri).toBe('404 not_found')
    }
    expect((await k.send(c.pc, 'GET', '/v1/pf/conversations')).data.conversations).toEqual([])
  })

  it('the conversation key: made once, handed to each device sealed for it, handed on only by a device that has it', async () => {
    const a = await k.person('key_maker', 'Key Maker')
    const b = await k.person('key_taker', 'Key Taker')
    await k.connect(a, b)
    const conv = await k.open(a, b)
    const key = newConversationKey()
    const seal = (device: string, boxKey: string, epoch = 1) => sealKey(key, boxKey, { conversation: conv, epoch, device })
    const before = (await k.send(a.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    expect(before.mine).toBeNull()
    expect(before.devices.map((d: { id: string; account: string; boxKey: string; hasKey: boolean }) => [d.id, d.account, d.boxKey, d.hasKey]).sort()).toEqual([[a.device, a.id, a.box.publicKey, false], [b.device, b.id, b.box.publicKey, false]].sort())
    const both = { [a.device]: seal(a.device, a.box.publicKey), [b.device]: seal(b.device, b.box.publicKey) }
    const post = (p: DeviceKey, body: unknown) => k.send(p, 'POST', `/v1/pf/conversations/${conv}/keys`, body)
    // refused: no copy for the maker, a device that is not in the conversation, a wrong epoch, nothing sealed
    expect(code(await post(a.pc, { epoch: 1, create: true, keys: { [b.device]: both[b.device] } }))).toBe('400 bad_request')
    expect(code(await post(a.pc, { epoch: 1, create: true, keys: { ...both, ['dev_' + 'f'.repeat(24)]: both[a.device] } }))).toBe('400 bad_request')
    expect(code(await post(a.pc, { epoch: 2, create: true, keys: both }))).toBe('409 epoch_exists')
    expect(code(await post(a.pc, { epoch: 1, create: true, keys: {} }))).toBe('400 bad_request')
    expect(code(await post(b.pc, { epoch: 1, keys: both }))).toBe('403 no_key')
    expect((await post(a.pc, { epoch: 1, create: true, keys: both })).data).toEqual({ epoch: 1, stored: 2 })
    // made once: the other side cannot make another
    expect(code(await post(b.pc, { epoch: 1, create: true, keys: both }))).toBe('409 epoch_exists')
    const forB = (await k.send(b.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    expect(forB.conversation.epoch).toBe(1)
    expect(openKey(b.box, forB.mine, { conversation: conv, epoch: 1, device: b.device }).equals(key)).toBe(true)
    expect(() => openKey(a.box, forB.mine, { conversation: conv, epoch: 1, device: b.device })).toThrow()
    // a second device of b (a phone): it has no key until a device that has one hands it on
    const phone = newDeviceKey()
    await k.send(b.pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })
    const phoneBox = await k.boxFor(phone)
    const phoneId = deviceIdOf(phone.publicKey)
    expect((await k.send(phone, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.mine).toBeNull()
    expect(code(await post(phone, { epoch: 1, keys: { [phoneId]: seal(phoneId, phoneBox.publicKey) } }))).toBe('403 no_key')
    // handing on never replaces a key that is there
    expect((await post(b.pc, { epoch: 1, keys: { [phoneId]: seal(phoneId, phoneBox.publicKey), [a.device]: 'A'.repeat(168) } })).data).toEqual({ epoch: 1, stored: 1 })
    const forPhone = (await k.send(phone, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    expect(openKey(phoneBox, forPhone.mine, { conversation: conv, epoch: 1, device: phoneId }).equals(key)).toBe(true)
    expect(openKey(a.box, (await k.send(a.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.mine, { conversation: conv, epoch: 1, device: a.device }).equals(key)).toBe(true)
    // a device that registers another encryption key loses what was sealed for the old one
    await k.boxFor(phone)
    expect((await k.send(phone, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.mine).toBeNull()
  })

  it('messages: sealed, in order, exactly once; the gateway holds nothing it can read; the other is told once per stretch', async () => {
    const { a, b, conv, key } = await k.pair('writes_first', 'writes_back')
    const told = k.lastEvent(b.id)
    const first = await k.say(a, conv, key, 'SECRETWORD one: the stock app is ready')
    expect([code(first), first.data.seq, first.data.stored]).toEqual(['201 ok', 1, true])
    // sent again with the same id (the answer got lost): stored once
    const again = await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId: 'sameidsameidsameid00', epoch: 1, body: sealMessage(key, { conversation: conv, sender: a.id, epoch: 1, clientId: 'sameidsameidsameid00' }, { t: 'SECRETWORD two' }) })
    const twice = await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId: 'sameidsameidsameid00', epoch: 1, body: sealMessage(key, { conversation: conv, sender: a.id, epoch: 1, clientId: 'sameidsameidsameid00' }, { t: 'SECRETWORD two' }) })
    expect([again.data.seq, again.data.stored, code(twice), twice.data.seq, twice.data.stored]).toEqual([2, true, '200 ok', 2, false])
    await k.say(a, conv, key, 'SECRETWORD three')
    // three messages, one event for the reader
    expect(k.lastEvent(b.id)).toBe(told + 1)
    expect(JSON.parse(k.sql(`SELECT kind, ref FROM pf_events WHERE account_id = '${b.id}' ORDER BY seq DESC LIMIT 1`))).toEqual([['message', conv]])
    expect(await k.read(b, conv, key)).toEqual([{ seq: 1, from: a.id, text: 'SECRETWORD one: the stock app is ready' }, { seq: 2, from: a.id, text: 'SECRETWORD two' }, { seq: 3, from: a.id, text: 'SECRETWORD three' }])
    expect(await k.read(b, conv, key, 'after=2')).toMatchObject([{ seq: 3 }])
    expect(await k.read(b, conv, key, 'before=3')).toMatchObject([{ seq: 1 }, { seq: 2 }])
    // the lists: unread for the reader, none for the writer; the last message comes with it, sealed
    const listB = (await k.send(b.pc, 'GET', '/v1/pf/conversations')).data.conversations[0]
    expect(listB).toMatchObject({ id: conv, open: true, lastSeq: 3, readSeq: 0, unread: 3, last: { seq: 3, sender: a.id } })
    expect((await k.send(a.pc, 'GET', '/v1/pf/conversations')).data.conversations[0]).toMatchObject({ unread: 0, readSeq: 3 })
    // read: the count goes; the next message tells again
    expect((await k.send(b.pc, 'POST', `/v1/pf/conversations/${conv}/read`, { upTo: 99 })).data).toEqual({ readSeq: 3 })
    expect((await k.send(b.pc, 'POST', `/v1/pf/conversations/${conv}/read`, { upTo: 1 })).data).toEqual({ readSeq: 3 })
    await k.say(a, conv, key, 'SECRETWORD four')
    expect(k.lastEvent(b.id)).toBe(told + 2)
    const reply = await k.say(b, conv, key, 'SECRETWORD reply')
    expect(reply.data.seq).toBe(5)
    expect((await k.read(a, conv, key, 'after=4'))).toEqual([{ seq: 5, from: b.id, text: 'SECRETWORD reply' }])
    // nothing readable lies at the gateway
    const stored = fs.readFileSync(gw.databaseFile).toString('latin1')
    expect(stored.includes('SECRETWORD')).toBe(false)
    expect(stored.includes(key.toString('base64url'))).toBe(false)
    // refused: an old epoch, no sealed text, too long, an id that is not one
    expect(code(await k.say(a, conv, key, 'x', { epoch: 2 }))).toBe('409 epoch_old')
    const post = (body: unknown) => k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, body)
    expect(code(await post({ clientId: newClientId(), epoch: 1, body: 'plain text!' }))).toBe('400 bad_request')
    expect(code(await post({ clientId: newClientId(), epoch: 1, body: 'A'.repeat(22001) }))).toBe('400 bad_request')
    expect(code(await post({ clientId: 'short', epoch: 1, body: 'A'.repeat(60) }))).toBe('400 bad_request')
  })

  it('a message that was changed, or moved, at the gateway does not open', async () => {
    const { a, b, conv, key } = await k.pair('honest_sender', 'careful_reader')
    await k.say(a, conv, key, 'Pay 100')
    await k.say(a, conv, key, 'Pay 900')
    // somebody with the database swaps the two bodies
    const rows = JSON.parse(k.sql(`SELECT seq, body FROM pf_messages WHERE conv_id = '${conv}' ORDER BY seq`)) as [number, string][]
    k.sql(`UPDATE pf_messages SET body = '${rows[1]![1]}' WHERE conv_id = '${conv}' AND seq = 1`)
    await expect(k.read(b, conv, key)).rejects.toThrow(/could not be opened/)
  })

  it('my own message can be deleted: its sealed text goes; nobody else can delete it', async () => {
    const { a, b, conv, key } = await k.pair('deletes_own', 'cannot_delete')
    await k.say(a, conv, key, 'Said too much')
    expect(code(await k.send(b.pc, 'POST', `/v1/pf/conversations/${conv}/messages/1/delete`, {}))).toBe('404 not_found')
    expect((await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages/1/delete`, {})).data).toEqual({ deleted: 1 })
    expect(await k.read(b, conv, key)).toEqual([{ seq: 1, from: a.id, text: null }])
    expect(JSON.parse(k.sql(`SELECT body, deleted FROM pf_messages WHERE conv_id = '${conv}'`))).toEqual([['', 1]])
  })

  it('a ticket reads only conversations its account is in; a signed read is not a way around it', async () => {
    const { a, conv, key } = await k.pair('inside_one', 'inside_two')
    const outsider = await k.person('out_side', 'Out Side')
    await k.say(a, conv, key, 'For two people')
    const r = await k.rawRead(await k.ticket(outsider.pc), `/v1/pf/conversations/${conv}/messages?after=0`)
    expect([code(r), r.data.messages]).toEqual(['200 ok', []])
    expect(code(await k.send(a.pc, 'GET', `/v1/pf/conversations/${conv}/messages?after=0`))).toBe('401 ticket_invalid')
    expect(code(await k.raw('POST', `/v1/pf/conversations/${conv}/messages`, { 'X-Ab-Ticket': await k.ticket(a.pc) }, '{}'))).toBe('401 unsigned')
  })

  it('no longer connected: what was written stays readable, nothing new is taken; blocked: gone from both lists', async () => {
    const { a, b, conv, key } = await k.pair('was_connected', 'still_reads')
    await k.say(a, conv, key, 'Before')
    await k.send(a.pc, 'POST', '/v1/pf/connections/remove', { handle: 'still_reads' })
    expect(code(await k.say(a, conv, key, 'After'))).toBe('403 not_connected')
    expect(code(await k.say(b, conv, key, 'After'))).toBe('403 not_connected')
    expect(await k.read(b, conv, key)).toEqual([{ seq: 1, from: a.id, text: 'Before' }])
    expect((await k.send(b.pc, 'GET', '/v1/pf/conversations')).data.conversations[0]).toMatchObject({ id: conv, open: false })
    expect((await k.send(b.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.conversation.open).toBe(false)
    await k.send(b.pc, 'POST', '/v1/pf/blocks', { handle: 'was_connected' })
    expect((await k.send(a.pc, 'GET', '/v1/pf/conversations')).data.conversations).toEqual([])
    expect((await k.send(b.pc, 'GET', '/v1/pf/conversations')).data.conversations).toEqual([])
  })

  it('an account that is deleted leaves its conversations, and the sealed text it wrote goes', async () => {
    const { a, b, conv, key } = await k.pair('goes_away', 'is_left')
    await k.say(a, conv, key, 'From the one who leaves')
    await k.say(b, conv, key, 'From the one who stays')
    expect(code(await k.send(a.pc, 'DELETE', '/v1/pf/account'))).toBe('200 ok')
    expect(JSON.parse(k.sql(`SELECT seq, sender, body, deleted FROM pf_messages WHERE conv_id = '${conv}' ORDER BY seq`))).toMatchObject([[1, '', '', 1], [2, b.id, expect.any(String), 0]])
    expect(JSON.parse(k.sql(`SELECT COUNT(*) FROM pf_device_keys WHERE device_id = '${a.device}'`))).toEqual([[0]])
    expect((await k.send(b.pc, 'GET', '/v1/pf/conversations')).data.conversations).toEqual([])
    // the last one out: nothing of the conversation is left
    expect(code(await k.send(b.pc, 'DELETE', '/v1/pf/account'))).toBe('200 ok')
    for (const table of ['pf_conversations', 'pf_conv_members', 'pf_conv_keys', 'pf_messages']) expect(JSON.parse(k.sql(`SELECT COUNT(*) FROM ${table} WHERE conv_id = '${conv}'`)), table).toEqual([[0]])
  })

  it('my own plain message can be changed for a while: the same number and id, new sealed text, marked as edited; whoever has the conversation open learns of it with the next read', async () => {
    const { a, b, conv, key } = await k.pair('edits_own', 'reads_edit')
    const mid = 'editme_editme_editme_01'
    await k.say(a, conv, key, 'SECRETWORD Meet at nine', { clientId: mid })
    await k.say(b, conv, key, 'Fine')
    const t = await k.ticket(b.pc)
    const at = (query: string) => k.rawRead(t, `/v1/pf/conversations/${conv}/messages?${query}`)
    // the read says how the conversation stands: nothing changed yet, and a message may be changed for 15 minutes
    expect((await at('after=0')).data).toMatchObject({ rev: 0, changed: [], peerRead: 1, muted: false, editMs: 900000 })
    const edit = (p: Person, seq: number, text: string, o: { epoch?: number; clientId?: string } = {}) => k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${seq}/edit`, {
      epoch: o.epoch ?? 1, body: sealMessage(key, { conversation: conv, sender: p.id, epoch: o.epoch ?? 1, clientId: o.clientId ?? mid }, { t: text }),
    })
    // refused: somebody else's message, one that is not there, nothing sealed, a key that is not the current one
    expect(code(await edit(b, 1, 'Not mine'))).toBe('404 not_found')
    expect(code(await edit(a, 9, 'Not there'))).toBe('404 not_found')
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages/1/edit`, { epoch: 1, body: 'plain text!' }))).toBe('400 bad_request')
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages/1/edit`, { body: 'A'.repeat(60) }))).toBe('400 bad_request')
    expect(code(await edit(a, 1, 'Old key', { epoch: 2 }))).toBe('409 epoch_old')
    const told = k.lastEvent(b.id)
    const done = await edit(a, 1, 'SECRETWORD Meet at ten')
    expect([code(done), done.data.seq, done.data.rev]).toEqual(['200 ok', 1, 1])
    expect(done.data.edited).toMatch(/^20\d\d-/)
    // a change is not a new message: no notice, no new number, the order stays
    expect(k.lastEvent(b.id)).toBe(told)
    expect(JSON.parse(k.sql(`SELECT last_seq, rev FROM pf_conversations WHERE conv_id = '${conv}'`))).toEqual([[2, 1]])
    expect(await k.read(b, conv, key)).toEqual([{ seq: 1, from: a.id, text: 'SECRETWORD Meet at ten' }, { seq: 2, from: b.id, text: 'Fine' }])
    // the reader that knew rev 0 asks for what is new: no new message, and the changed one comes with the answer
    const next = (await at('after=2&rev=0')).data
    expect(next.messages).toEqual([])
    expect(next.rev).toBe(1)
    expect(next.changed).toMatchObject([{ seq: 1, sender: a.id, clientId: mid, epoch: 1, deleted: false, edited: done.data.edited }])
    // the seal still says which conversation, whose, and which message
    expect(openMessage(key, { conversation: conv, sender: a.id, epoch: 1, clientId: mid }, next.changed[0].body)).toEqual({ t: 'SECRETWORD Meet at ten' })
    expect(() => openMessage(key, { conversation: conv, sender: b.id, epoch: 1, clientId: mid }, next.changed[0].body)).toThrow()
    // a reader that knows it already, or says no rev, is given nothing twice
    expect((await at('after=2&rev=1')).data).toMatchObject({ rev: 1, changed: [] })
    expect((await at('after=2')).data).toMatchObject({ rev: 1, changed: [] })
    // the list shows the last message with its mark; the page of history too
    await edit(b, 2, 'Fine, at ten', { clientId: (await at('after=1')).data.messages[0].clientId })
    expect((await k.send(a.pc, 'GET', '/v1/pf/conversations')).data.conversations[0].last).toMatchObject({ seq: 2, edited: expect.any(String) })
    expect((await at('before=3')).data.messages.map((m: { seq: number; edited?: string }) => [m.seq, typeof m.edited])).toEqual([[1, 'string'], [2, 'string']])
    expect(fs.readFileSync(gw.databaseFile).toString('latin1').includes('SECRETWORD')).toBe(false)
    // a deletion is a change too: readers learn of it the same way; what is deleted is not changed any more
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages/1/delete`, {}))).toBe('200 ok')
    expect((await at('after=2&rev=2')).data).toMatchObject({ rev: 3, changed: [{ seq: 1, deleted: true, body: '' }] })
    expect((await at('after=2&rev=2')).data.changed[0].edited).toBeUndefined()
    expect(code(await edit(a, 1, 'Back again'))).toBe('404 not_found')
    // too late: the time is the gateway's setting
    const late = 'editme_editme_editme_02'
    const third = (await k.say(a, conv, key, 'Sent long ago', { clientId: late })).data.seq as number
    k.sql(`UPDATE pf_messages SET at = at - 901000 WHERE conv_id = '${conv}' AND seq = ${third}`)
    const closed = await edit(a, third, 'Too late', { clientId: late })
    expect(code(closed)).toBe('409 edit_closed')
    expect(closed.data.error.message).toBe('A message can be changed for 15 minutes after it was sent.')
    // a task or a shared asset is more than its text: only a plain message
    const task = 'editme_editme_editme_03'
    const fourth = (await k.say(a, conv, key, 'A task', { clientId: task })).data.seq as number
    k.sql(`UPDATE pf_messages SET kind = 'task' WHERE conv_id = '${conv}' AND seq = ${fourth}`)
    expect(code(await edit(a, fourth, 'Another task', { clientId: task }))).toBe('409 not_editable')
    // no longer connected: nothing is written, also not into an old message
    const fifth = (await k.say(a, conv, key, 'Last words', { clientId: 'editme_editme_editme_04' })).data.seq as number
    await k.send(a.pc, 'POST', '/v1/pf/connections/remove', { handle: 'reads_edit' })
    expect(code(await edit(a, fifth, 'Changed after', { clientId: 'editme_editme_editme_04' }))).toBe('403 not_connected')
    expect(JSON.parse(k.sql(`SELECT rev FROM pf_conversations WHERE conv_id = '${conv}'`))).toEqual([[3]])
  })

  it('many changes at once are given in parts, the oldest first, and none is lost', async () => {
    const { a, b, conv, key } = await k.pair('changes_many', 'reads_many')
    await k.say(a, conv, key, 'one')
    const id = (await k.rawRead(await k.ticket(b.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages[0].clientId as string
    // 150 messages changed since rev 0 (written straight into the database: the brake on messages a minute is another test)
    k.sql(`WITH RECURSIVE n(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i < 150) INSERT INTO pf_messages (conv_id, seq, sender, client_id, epoch, body, at, deleted, kind, ref, edited_at, rev) SELECT g.conv_id, n.i, g.sender, '${id}_' || n.i, g.epoch, g.body, g.at, 0, g.kind, g.ref, g.at, n.i FROM pf_messages g, n WHERE g.conv_id = '${conv}' AND g.seq = 1`)
    k.sql(`UPDATE pf_messages SET rev = 1, edited_at = at WHERE conv_id = '${conv}' AND seq = 1`)
    k.sql(`UPDATE pf_conversations SET rev = 150, last_seq = 150 WHERE conv_id = '${conv}'`)
    const t = await k.ticket(b.pc)
    const first = (await k.rawRead(t, `/v1/pf/conversations/${conv}/messages?after=150&rev=0`)).data
    expect([first.changed.length, first.changed[0].seq, first.changed[99].seq, first.rev]).toEqual([100, 1, 100, 100])
    const rest = (await k.rawRead(t, `/v1/pf/conversations/${conv}/messages?after=150&rev=${first.rev}`)).data
    expect([rest.changed.length, rest.changed[0].seq, rest.changed[49].seq, rest.rev]).toEqual([50, 101, 150, 150])
  })

  it('a direct message says how far the other person has read, with the read that is asked anyway; a channel does not; nobody outside is told anything', async () => {
    const { a, b, conv, key } = await k.pair('wants_to_know', 'reads_slowly')
    const outsider = await k.person('not_in_it', 'Not In It')
    await k.say(a, conv, key, 'First')
    await k.say(a, conv, key, 'Second')
    const t = await k.ticket(a.pc)
    const peerRead = async () => (await k.rawRead(t, `/v1/pf/conversations/${conv}/messages?after=2`)).data.peerRead
    expect(await peerRead()).toBe(0)
    const members = () => k.sql(`SELECT account_id, read_seq, notified, muted FROM pf_conv_members WHERE conv_id = '${conv}' ORDER BY account_id`)
    const before = members()
    // asking writes nothing
    for (let i = 0; i < 3; i++) await peerRead()
    expect(members()).toBe(before)
    expect((await k.send(b.pc, 'POST', `/v1/pf/conversations/${conv}/read`, { upTo: 1 })).data).toEqual({ readSeq: 1 })
    expect(await peerRead()).toBe(1)
    await k.send(b.pc, 'POST', `/v1/pf/conversations/${conv}/read`, { upTo: 99 })
    expect(await peerRead()).toBe(2)
    // the reader's own side: what the writer has read (everything up to the writer's own last message)
    expect((await k.rawRead(await k.ticket(b.pc), `/v1/pf/conversations/${conv}/messages?before=3`)).data.peerRead).toBe(2)
    // somebody who is not in the conversation: no messages and nothing about it
    expect((await k.rawRead(await k.ticket(outsider.pc), `/v1/pf/conversations/${conv}/messages?after=0&rev=0`)).data).toEqual({ messages: [], more: false })
    // a channel has many readers: no mark (the kind is all this rule looks at)
    k.sql(`UPDATE pf_conversations SET kind = 'channel' WHERE conv_id = '${conv}'`)
    expect(await peerRead()).toBeNull()
  })

  it('a muted conversation makes no notice for new messages, for that account only; the unread number still counts; a phone may mute too', async () => {
    const { a, b, conv, key } = await k.pair('talks_a_lot', 'wants_quiet')
    const outsider = await k.person('mutes_nothing', 'Mutes Nothing')
    const mute = (p: DeviceKey, body: unknown) => k.send(p, 'POST', `/v1/pf/conversations/${conv}/mute`, body)
    expect(code(await mute(b.pc, {}))).toBe('400 bad_request')
    expect(code(await mute(b.pc, { muted: 'yes' }))).toBe('400 bad_request')
    expect(code(await mute(outsider.pc, { muted: true }))).toBe('404 not_found')
    expect((await mute(b.pc, { muted: true })).data).toEqual({ muted: true })
    const told = k.lastEvent(b.id)
    await k.say(a, conv, key, 'One')
    await k.say(a, conv, key, 'Two')
    expect(k.lastEvent(b.id)).toBe(told)
    expect((await k.send(b.pc, 'GET', '/v1/pf/conversations')).data.conversations[0]).toMatchObject({ id: conv, unread: 2, muted: true })
    expect((await k.send(b.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.conversation.muted).toBe(true)
    expect((await k.rawRead(await k.ticket(b.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.muted).toBe(true)
    // the other person muted nothing: their notices go on
    expect((await k.send(a.pc, 'GET', '/v1/pf/conversations')).data.conversations[0].muted).toBe(false)
    const toldA = k.lastEvent(a.id)
    await k.say(b, conv, key, 'Answer')
    expect(k.lastEvent(a.id)).toBe(toldA + 1)
    // a phone of the account turns it off again: the next message tells
    const phone = newDeviceKey()
    expect(code(await k.send(b.pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' }))).toBe('201 ok')
    expect((await mute(phone, { muted: false })).data).toEqual({ muted: false })
    await k.say(a, conv, key, 'Three')
    expect(k.lastEvent(b.id)).toBe(told + 1)
  })
})

describe.skipIf(!havePhp)('conversations at the gateway (PHP): the brakes', () => {
  it('an open conversation may ask about once a second, not faster; messages a minute are limited', async () => {
    const gw = await startTestGateway([SECRET, `'rate_ticket' => 65`, `'rate_message' => 3`])
    const k = chatKit(() => gw)
    try {
      const { a, conv, key } = await k.pair('asks_fast', 'answers_slow')
      await roomInThisMinute(25)
      for (let i = 0; i < 3; i++) expect(code(await k.say(a, conv, key, `m${i}`))).toBe('201 ok')
      expect(code(await k.say(a, conv, key, 'one too many'))).toBe('429 rate_limited')
      const t = await k.ticket(a.pc)
      const got: number[] = []
      for (let i = 0; i < 70; i++) got.push((await k.rawRead(t, `/v1/pf/conversations/${conv}/messages?after=3`)).status)
      // 65 reads in the minute are answered, the rest are refused: one a second fits, two a second does not
      expect(got.filter((s) => s === 200)).toHaveLength(65)
      expect(got.slice(65)).toEqual([429, 429, 429, 429, 429])
    } finally {
      gw.stop()
    }
  }, 150_000)
})
