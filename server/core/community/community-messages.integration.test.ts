/**
 * PA Studio, the community on the computer (package C3), end to end: a real Personal install (Free edition) writes
 * with other people who talk to the real PHP gateway directly, using the same sealing code.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/community
 * What the screens get from this computer is plain text; what lies at the gateway and in the keys file is sealed. A
 * conversation whose key this computer was not given is locked until a device that has it hands it on. A device whose
 * encryption key it did not sign itself is given nothing. Skipped without php or the database.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startCloudSync } from '../cloud/index.ts'
import { deviceIdOf, newDeviceKey, type DeviceKey } from '../cloud/gateway-sign.ts'
import { gatewayKit, havePhp, sleep, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startCommunity, stopCommunity } from './index.ts'
import { DEVICES_FILE_NAME, KEYS_FILE_NAME, MIN_READ_GAP_MS, deviceCode } from './conversations.ts'
import { newBoxKey, newClientId, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey, type BoxKey } from './seal.ts'

// each test talks to a real PHP server (and some to a whole install): slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/community messages integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
interface Other { pc: DeviceKey; box: BoxKey; id: string; handle: string; device: string }

describe.skipIf(!PG_URL || !havePhp)('PA Studio: direct messages through the computer, sealed, against the PHP gateway', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  const k = gatewayKit(() => gw)
  let asha = ''
  let ravi: Other
  let conv = ''
  let key: Buffer

  /** somebody else: a computer of their own with an account and an encryption key, straight at the gateway */
  const other = async (handle: string, name: string, withBox = true): Promise<Other> => {
    const { pc } = await k.computer('personal-hero')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name })
    expect(r.status, JSON.stringify(r.data)).toBe(201)
    const box = newBoxKey()
    if (withBox) expect((await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })).status).toBe(200)
    return { pc, box, id: r.data.account.id as string, handle, device: deviceIdOf(pc.publicKey) }
  }
  /** asha (PA Studio) asks, the other accepts */
  const connect = async (o: Other): Promise<void> => {
    expect((await h.admin.post('/personal/community/connections', { handle: o.handle })).status).toBe(200)
    expect((await k.send(o.pc, 'POST', '/v1/pf/connections/accept', { handle: 'asha_rao' })).status).toBe(200)
  }
  const keyOfOther = async (o: Other, id: string): Promise<Buffer> => {
    const st = (await k.send(o.pc, 'GET', `/v1/pf/conversations/${id}/keys`)).data
    return openKey(o.box, st.mine, { conversation: id, epoch: st.conversation.epoch, device: o.device })
  }
  const say = async (o: Other, id: string, convKey: Buffer, text: string) => {
    const clientId = newClientId()
    const r = await k.send(o.pc, 'POST', `/v1/pf/conversations/${id}/messages`, { clientId, epoch: 1, body: sealMessage(convKey, { conversation: id, sender: o.id, epoch: 1, clientId }, { t: text }) })
    expect(r.status, JSON.stringify(r.data)).toBe(201)
    return r.data.seq as number
  }
  /** what the screen asks, without tripping over the once-a-second rule */
  const messages = async (id: string, query: string) => {
    await sleep(MIN_READ_GAP_MS + 50)
    return h.admin.get(`/personal/community/conversations/${id}/messages?${query}`)
  }

  beforeAll(async () => {
    p = await startPersonalHarness('community3', 'free', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'max_phones' => 2`], { licencePublicKey: p.licencePublicKey, ownKeyToo: true })
    startCloudSync(h.app.services, { fetch: gw.fetch, localOrigin: h.base, pollMs: 0 })
    startCommunity(h.app.services, { pulseMs: 0 })
  }, 180_000)
  afterAll(async () => {
    if (h) stopCommunity(h.app.services)
    gw?.stop()
    await p?.close()
  }, 120_000)

  it('before joining there are no conversations', async () => {
    const r = await h.admin.get('/personal/community/conversations')
    expect([r.status, code(r)]).toEqual([403, 'community_not_joined'])
    expect(code(await h.admin.post('/personal/community/conversations', { handle: 'ravi_k' }))).toBe('community_not_joined')
  })

  it('a conversation opens only with a connection; opening it makes the key and hands the other person\'s device a sealed copy', async () => {
    const j = await h.admin.post('/personal/community/join', { handle: 'asha_rao', name: 'Asha Rao' })
    expect(j.status, JSON.stringify(j.data)).toBe(200)
    asha = j.data.account.id
    ravi = await other('ravi_k', 'Ravi Kumar')
    const early = await h.admin.post('/personal/community/conversations', { handle: 'ravi_k' })
    expect([early.status, code(early)]).toEqual([403, 'denied'])
    expect((await h.admin.post('/personal/community/conversations', { handle: 'nobody_here' })).status).toBe(404)
    await connect(ravi)
    const o = await h.admin.post('/personal/community/conversations', { handle: '@Ravi_K' })
    expect(o.status, JSON.stringify(o.data)).toBe(200)
    expect(o.data.conversation).toMatchObject({ with: { handle: 'ravi_k', name: 'Ravi Kumar' }, open: true, locked: false, lastSeq: 0 })
    conv = o.data.conversation.id
    // the other person's computer opens its copy: the same key, which never travelled unsealed
    key = await keyOfOther(ravi, conv)
    expect(key).toHaveLength(32)
    expect((await h.admin.post('/personal/community/conversations', { handle: 'ravi_k' })).data.conversation.id).toBe(conv)
  })

  it('what the person writes is sealed here and opened by the other; nothing readable lies at the gateway or in the keys file', async () => {
    const sent = await h.admin.post(`/personal/community/conversations/${conv}/messages`, { text: '  SECRETWORD: the stock app is ready.\r\nCall me.  ' })
    expect(sent.status, JSON.stringify(sent.data)).toBe(200)
    expect(sent.data).toMatchObject({ seq: 1 })
    const atGateway = (await k.read(await k.ticket(ravi.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages
    expect(atGateway).toHaveLength(1)
    expect(atGateway[0]).toMatchObject({ seq: 1, sender: asha, epoch: 1, deleted: false })
    expect(openMessage(key, { conversation: conv, sender: asha, epoch: 1, clientId: atGateway[0].clientId }, atGateway[0].body)).toEqual({ t: 'SECRETWORD: the stock app is ready.\nCall me.' })
    expect(fs.readFileSync(gw.databaseFile).toString('latin1').includes('SECRETWORD')).toBe(false)
    const keysFile = fs.readFileSync(path.join(h.app.services.config.workspaceDir, KEYS_FILE_NAME), 'utf8')
    expect(keysFile.includes(key.toString('base64url'))).toBe(false)
    expect(JSON.parse(keysFile)).toMatchObject({ v: 1, box: { device: expect.stringMatching(/^dev_/) }, keys: { [conv]: { epoch: 1 } } })
    // refused before anything is sent: nothing, too long
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages`, { text: '   ' })).status).toBe(400)
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages`, { text: 'x'.repeat(4001) })).status).toBe(400)
    // the same message again (a second try with the screen's id): once
    const id = newClientId()
    const a = await h.admin.post(`/personal/community/conversations/${conv}/messages`, { text: 'Only once', clientId: id })
    const b = await h.admin.post(`/personal/community/conversations/${conv}/messages`, { text: 'Only once', clientId: id })
    expect([a.data.seq, b.data.seq]).toEqual([2, 2])
  })

  it('what the other writes arrives as a notice, is opened here, and is asked for at most about once a second', async () => {
    expect(await say(ravi, conv, key, 'Thanks. Tomorrow at ten?')).toBe(3)
    const c = (await h.admin.post('/personal/community/check')).data
    expect(c.events[0]).toMatchObject({ kind: 'message', ref: conv })
    const list = (await h.admin.get('/personal/community/conversations')).data.conversations
    expect(list).toMatchObject([{ id: conv, open: true, unread: 1, lastSeq: 3, with: { handle: 'ravi_k' }, last: { seq: 3, mine: false, text: 'Thanks. Tomorrow at ten?', deleted: false } }])
    const got = await messages(conv, 'after=0')
    expect(got.status, JSON.stringify(got.data)).toBe(200)
    expect(got.data.messages.map((m: { seq: number; mine: boolean; text: string }) => [m.seq, m.mine, m.text])).toEqual([[1, true, 'SECRETWORD: the stock app is ready.\nCall me.'], [2, true, 'Only once'], [3, false, 'Thanks. Tomorrow at ten?']])
    // asked again at once: told to wait, and the gateway is not asked
    const fast = await h.admin.get(`/personal/community/conversations/${conv}/messages?after=3`)
    expect([fast.status, code(fast)]).toEqual([429, 'rate_limited'])
    expect((await messages(conv, 'after=3')).data).toMatchObject({ messages: [], more: false })
    // history is not held back by that rule
    expect((await h.admin.get(`/personal/community/conversations/${conv}/messages?before=3`)).data.messages.map((m: { seq: number }) => m.seq)).toEqual([1, 2])
    expect((await h.admin.post(`/personal/community/conversations/${conv}/read`, { upTo: 3 })).data).toEqual({ readSeq: 3 })
    expect((await h.admin.get('/personal/community/conversations')).data.conversations[0]).toMatchObject({ unread: 0, readSeq: 3 })
  })

  it('my own message can be deleted for both; the other person\'s cannot', async () => {
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages/3/delete`)).status).toBe(404)
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages/2/delete`)).data).toEqual({ deleted: 2 })
    const got = (await messages(conv, 'after=1')).data.messages
    expect(got[0]).toMatchObject({ seq: 2, mine: true, text: null, deleted: true })
    expect((await k.read(await k.ticket(ravi.pc), `/v1/pf/conversations/${conv}/messages?after=1`)).data.messages[0]).toMatchObject({ seq: 2, body: '', deleted: true })
  })

  it('my own plain message can be changed: sealed again under its own id; what the other person changed arrives with the next read, marked as edited', async () => {
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages`, { text: 'SECRETWORD draft one' })).data).toMatchObject({ seq: 4 })
    // the read says how the conversation stands (the deletion before was its first change)
    const before = (await messages(conv, 'after=3')).data
    expect(before).toMatchObject({ messages: [{ seq: 4, mine: true, text: 'SECRETWORD draft one' }], rev: 1, changed: [], muted: false, editMs: 900000 })
    expect(before.messages[0].edited).toBeUndefined()
    const e = await h.admin.post(`/personal/community/conversations/${conv}/messages/4/edit`, { text: '  SECRETWORD final\r\nversion  ' })
    expect(e.status, JSON.stringify(e.data)).toBe(200)
    expect(e.data).toEqual({ seq: 4, text: 'SECRETWORD final\nversion', edited: expect.stringMatching(/^20\d\d-/) })
    // the other person's computer opens it: the same number and id, the new text, and nothing readable at the gateway
    const g = (await k.read(await k.ticket(ravi.pc), `/v1/pf/conversations/${conv}/messages?after=3`)).data.messages[0]
    expect(g).toMatchObject({ seq: 4, sender: asha, epoch: 1, deleted: false, edited: e.data.edited })
    expect(openMessage(key, { conversation: conv, sender: asha, epoch: 1, clientId: g.clientId }, g.body)).toEqual({ t: 'SECRETWORD final\nversion' })
    expect(fs.readFileSync(gw.databaseFile).toString('latin1').includes('SECRETWORD')).toBe(false)
    // refused: nothing, too long, the other person's message, a deleted one, one that is not there
    const edit = (seq: number, text: string) => h.admin.post(`/personal/community/conversations/${conv}/messages/${seq}/edit`, { text })
    expect((await edit(4, '   ')).status).toBe(400)
    expect((await edit(4, 'x'.repeat(4001))).status).toBe(400)
    for (const seq of [3, 2, 99]) expect((await edit(seq, 'Not mine to change')).status, String(seq)).toBe(404)
    // the other person changes theirs: the screen hands back the rev it knows and is given what changed since
    const theirs = (await k.read(await k.ticket(ravi.pc), `/v1/pf/conversations/${conv}/messages?after=2`)).data.messages[0]
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages/3/edit`, { epoch: 1, body: sealMessage(key, { conversation: conv, sender: ravi.id, epoch: 1, clientId: theirs.clientId }, { t: 'Thanks. Tomorrow at eleven?' }) })).status).toBe(200)
    const next = (await messages(conv, 'after=4&rev=2')).data
    expect(next).toMatchObject({ messages: [], rev: 3, changed: [{ seq: 3, mine: false, text: 'Thanks. Tomorrow at eleven?', edited: expect.any(String) }] })
    expect((await messages(conv, 'after=4&rev=3')).data).toMatchObject({ messages: [], rev: 3, changed: [] })
    // "Read": how far the other person has read comes with the same read
    expect(next.peerRead).toBe(3)
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/read`, { upTo: 4 })).status).toBe(200)
    expect((await messages(conv, 'after=4&rev=3')).data.peerRead).toBe(4)
    // too late: the gateway's time for it has passed
    k.sql(`UPDATE pf_conv_members SET joined_at = joined_at - 901000 WHERE conv_id = '${conv}'`)
    k.sql(`UPDATE pf_messages SET at = at - 901000 WHERE conv_id = '${conv}' AND seq = 4`)
    const late = await edit(4, 'Too late')
    expect([late.status, code(late), late.data.error.message]).toEqual([409, 'conflict', 'A message can be changed for 15 minutes after it was sent.'])
    expect((await h.admin.get('/personal/community/conversations')).data.conversations.find((c: { id: string }) => c.id === conv).last).toMatchObject({ seq: 4, text: 'SECRETWORD final\nversion', edited: e.data.edited })
  })

  it('a muted conversation makes no notice for new messages; the unread number still counts; unmuted, the next message tells again', async () => {
    const lastEvent = () => JSON.parse(k.sql(`SELECT last_event FROM pf_accounts WHERE account_id = '${asha}'`))[0][0] as number
    const mute = (body: unknown) => h.admin.post(`/personal/community/conversations/${conv}/mute`, body)
    expect((await mute({})).status).toBe(400)
    expect((await h.admin.post(`/personal/community/conversations/cnv_${'0'.repeat(24)}/mute`, { muted: true })).status).toBe(404)
    expect((await mute({ muted: true })).data).toEqual({ muted: true })
    const told = lastEvent()
    expect(await say(ravi, conv, key, 'Are you there?')).toBe(5)
    expect(lastEvent()).toBe(told)
    expect((await h.admin.get('/personal/community/conversations')).data.conversations.find((c: { id: string }) => c.id === conv)).toMatchObject({ unread: 1, muted: true })
    expect((await messages(conv, 'after=5')).data.muted).toBe(true)
    expect((await h.admin.post('/personal/community/conversations', { handle: 'ravi_k' })).data.conversation.muted).toBe(true)
    expect((await mute({ muted: false })).data).toEqual({ muted: false })
    expect(await say(ravi, conv, key, 'Hello?')).toBe(6)
    expect(lastEvent()).toBe(told + 1)
  })

  it('device codes: the same code for a device wherever it is worked out; a new device of the other person is said, is handed the key anyway, and is known after "Seen"', async () => {
    const dina = await other('dina_p', 'Dina Patel')
    await connect(dina)
    const id = (await h.admin.post('/personal/community/conversations', { handle: 'dina_p' })).data.conversation.id as string
    const file = () => JSON.parse(fs.readFileSync(path.join(h.app.services.config.workspaceDir, DEVICES_FILE_NAME), 'utf8')) as { v: number; accounts: Record<string, { sealed: string[]; confirmed: string[] }> }
    // the key was sealed for her computer: remembered, and what she has now is what is known
    expect(file()).toMatchObject({ v: 1, accounts: { [dina.id]: { sealed: [dina.device], confirmed: [dina.device] } } })
    const view = async () => (await h.admin.get(`/personal/community/conversations/${id}/devices`)).data as { kind: string; mine: { id: string; code: string; here?: boolean }[]; theirs: { id: string; code: string; isNew?: boolean }[] }
    const first = await view()
    expect(first.kind).toBe('dm')
    expect(first.theirs).toEqual([{ id: dina.device, code: deviceCode(dina.pc.publicKey), isNew: false }])
    expect(first.mine).toHaveLength(1)
    expect(first.mine[0]).toMatchObject({ here: true, code: expect.stringMatching(/^\d{5} \d{5} \d{5} \d{5}$/) })
    // she works out this computer's code from what the gateway gives her: the same; her own is another
    const hers = (await k.send(dina.pc, 'GET', `/v1/pf/conversations/${id}/keys`)).data.devices as { id: string; account: string; publicKey: string }[]
    expect(deviceCode(hers.find((d) => d.account === asha)!.publicKey)).toBe(first.mine[0]!.code)
    expect(first.theirs[0]!.code).not.toBe(first.mine[0]!.code)
    // a second device of hers appears (a phone with an encryption key it signed itself)
    const phone = newDeviceKey()
    const phoneId = deviceIdOf(phone.publicKey)
    expect((await k.send(dina.pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })).status).toBe(201)
    const box = newBoxKey()
    expect((await k.send(phone, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(phone, box.publicKey) })).status).toBe(200)
    const isNew = async () => Object.fromEntries((await view()).theirs.map((d) => [d.id, d.isNew]))
    expect(await isNew()).toEqual({ [dina.device]: false, [phoneId]: true })
    expect((await view()).theirs.find((d) => d.id === phoneId)!.code).toBe(deviceCode(phone.publicKey))
    // information, not a gate: the new device is handed the key when this computer next opens the conversation, before anybody said "Seen"
    expect((await h.admin.post('/personal/community/conversations', { handle: 'dina_p' })).data.conversation).toMatchObject({ id, locked: false })
    const st = (await k.send(phone, 'GET', `/v1/pf/conversations/${id}/keys`)).data
    expect(openKey(box, st.mine, { conversation: id, epoch: 1, device: phoneId }).equals(await keyOfOther(dina, id))).toBe(true)
    expect(file().accounts[dina.id]).toEqual({ sealed: [dina.device, phoneId], confirmed: [dina.device] })
    expect(await isNew()).toEqual({ [dina.device]: false, [phoneId]: true })
    // "Seen" takes only devices the gateway lists for her now, and only the ones named
    const seen = (devices: unknown) => h.admin.post(`/personal/community/conversations/${id}/devices/seen`, { devices })
    expect((await seen([`dev_${'f'.repeat(24)}`, 'nonsense', 7])).status).toBe(200)
    expect(await isNew()).toEqual({ [dina.device]: false, [phoneId]: true })
    expect((await seen([phoneId])).data.theirs.map((d: { isNew: boolean }) => d.isNew)).toEqual([false, false])
    expect(file().accounts[dina.id]!.confirmed).toEqual([dina.device, phoneId])
    expect(await isNew()).toEqual({ [dina.device]: false, [phoneId]: false })
    // a conversation that is not mine: nothing
    expect((await h.admin.get(`/personal/community/conversations/cnv_${'0'.repeat(24)}/devices`)).status).toBe(404)
  })

  it('a conversation whose key this computer was not given is locked, and opens when a device that has it hands it on', async () => {
    const meera = await other('meera_s', 'Meera Shah')
    await connect(meera)
    // meera opens it first and makes the key with a copy only for herself
    const id = (await k.send(meera.pc, 'POST', '/v1/pf/conversations', { handle: 'asha_rao' })).data.conversation.id as string
    const theirs = newConversationKey()
    expect((await k.send(meera.pc, 'POST', `/v1/pf/conversations/${id}/keys`, { epoch: 1, create: true, keys: { [meera.device]: sealKey(theirs, meera.box.publicKey, { conversation: id, epoch: 1, device: meera.device }) } })).status).toBe(200)
    await say(meera, id, theirs, 'Can you read this?')
    const o = await h.admin.post('/personal/community/conversations', { handle: 'meera_s' })
    expect(o.data.conversation).toMatchObject({ id, locked: true })
    expect((await messages(id, 'after=0')).data.messages).toMatchObject([{ seq: 1, mine: false, text: null, unreadable: true }])
    const refused = await h.admin.post(`/personal/community/conversations/${id}/messages`, { text: 'I cannot' })
    expect([refused.status, code(refused)]).toEqual([409, 'conflict'])
    expect(refused.data.error.message).toMatch(/locked on this computer/)
    // meera's computer sees this computer without the key and hands it on, sealed for this computer's own box key
    const devices = (await k.send(meera.pc, 'GET', `/v1/pf/conversations/${id}/keys`)).data.devices as { id: string; account: string; boxKey: string; hasKey: boolean }[]
    const mine = devices.find((d) => d.account === asha)!
    expect(mine.hasKey).toBe(false)
    expect((await k.send(meera.pc, 'POST', `/v1/pf/conversations/${id}/keys`, { epoch: 1, keys: { [mine.id]: sealKey(theirs, mine.boxKey, { conversation: id, epoch: 1, device: mine.id }) } })).data).toEqual({ epoch: 1, stored: 1 })
    expect((await messages(id, 'after=0')).data.messages).toMatchObject([{ seq: 1, mine: false, text: 'Can you read this?' }])
    expect((await h.admin.post(`/personal/community/conversations/${id}/messages`, { text: 'Now I can' })).status).toBe(200)
    expect(openMessage(theirs, { conversation: id, sender: asha, epoch: 1, clientId: (await k.read(await k.ticket(meera.pc), `/v1/pf/conversations/${id}/messages?after=1`)).data.messages[0].clientId }, (await k.read(await k.ticket(meera.pc), `/v1/pf/conversations/${id}/messages?after=1`)).data.messages[0].body)).toEqual({ t: 'Now I can' })
  })

  it('a device whose encryption key it did not sign itself is given no key; a later device is handed the key when this computer next opens the conversation', async () => {
    const john = await other('john_d', 'John Dsouza')
    // a second device of john's, with an encryption key somebody else put there (not signed by that device)
    const phone = newDeviceKey()
    const phoneId = deviceIdOf(phone.publicKey)
    expect((await k.send(john.pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })).status).toBe(201)
    const planted = newBoxKey()
    k.sql(`INSERT INTO pf_device_keys (device_id, account_id, box_key, signature, at) VALUES ('${phoneId}', '${john.id}', '${planted.publicKey}', '${signBoxKey(john.pc, planted.publicKey)}', 1)`)
    await connect(john)
    const id = (await h.admin.post('/personal/community/conversations', { handle: 'john_d' })).data.conversation.id as string
    const holders = () => (JSON.parse(k.sql(`SELECT device_id FROM pf_conv_keys WHERE conv_id = '${id}' ORDER BY device_id`)) as [string][]).map((r) => r[0])
    expect(holders()).toHaveLength(2)
    expect(holders()).not.toContain(phoneId)
    expect(holders()).toContain(john.device)
    // the phone registers its own key, signed by itself: at the next opening it is handed the conversation key
    const real = newBoxKey()
    expect((await k.send(phone, 'POST', '/v1/pf/boxkey', { key: real.publicKey, signature: signBoxKey(phone, real.publicKey) })).status).toBe(200)
    expect(holders()).not.toContain(phoneId)
    expect((await h.admin.post('/personal/community/conversations', { handle: 'john_d' })).data.conversation).toMatchObject({ id, locked: false })
    expect(holders()).toContain(phoneId)
    const st = (await k.send(phone, 'GET', `/v1/pf/conversations/${id}/keys`)).data
    expect(openKey(real, st.mine, { conversation: id, epoch: 1, device: phoneId }).equals(await keyOfOther(john, id))).toBe(true)
  })

  it('no longer connected: reading stays, writing is refused; leaving the community removes the keys from this computer', async () => {
    expect((await h.admin.post('/personal/community/connections/remove', { handle: 'ravi_k' })).status).toBe(200)
    const refused = await h.admin.post(`/personal/community/conversations/${conv}/messages`, { text: 'Hello again' })
    expect([refused.status, code(refused)]).toEqual([403, 'denied'])
    expect((await messages(conv, 'after=0')).data.messages).toHaveLength(6)
    expect((await h.admin.req('DELETE', '/personal/community')).status).toBe(200)
    expect(fs.existsSync(path.join(h.app.services.config.workspaceDir, KEYS_FILE_NAME))).toBe(false)
    expect(fs.existsSync(path.join(h.app.services.config.workspaceDir, DEVICES_FILE_NAME))).toBe(false)
    expect(code(await h.admin.get('/personal/community/conversations'))).toBe('community_not_joined')
  })
})
