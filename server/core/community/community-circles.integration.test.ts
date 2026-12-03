/**
 * PA Studio, the community on the computer (package C4), end to end: a real Personal install (Hero edition) makes a
 * Circle, invites, writes and reads in its channel with other people who talk to the real PHP gateway directly, using
 * the same sealing code.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/community
 * The key of a channel moves on when somebody joins or leaves; this computer follows, keeps the earlier keys for what
 * was written then, and makes the next key itself when a member was removed, for the devices that remain only.
 * Skipped without php or the database.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startCloudSync } from '../cloud/index.ts'
import { deviceIdOf, type DeviceKey } from '../cloud/gateway-sign.ts'
import { gatewayKit, havePhp, sleep, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startCommunity, stopCommunity } from './index.ts'
import { KEYS_FILE_NAME, MIN_READ_GAP_MS } from './conversations.ts'
import { newBoxKey, newClientId, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey, type BoxKey } from './seal.ts'

// each test talks to a real PHP server and a whole install: slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/community circles integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
interface Other { pc: DeviceKey; box: BoxKey; id: string; handle: string; device: string }

describe.skipIf(!PG_URL || !havePhp)('PA Studio: Circles through the computer, sealed channels, against the PHP gateway', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  const k = gatewayKit(() => gw)
  let asha = ''
  let ashaDevice = ''
  let ravi: Other
  let meera: Other
  let circle = ''
  let general = ''

  /** somebody else: a computer of their own with an account and an encryption key, straight at the gateway */
  const other = async (handle: string, name: string, plan = 'personal-hero'): Promise<Other> => {
    const { pc } = await k.computer(plan)
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name })
    expect(r.status, JSON.stringify(r.data)).toBe(201)
    const box = newBoxKey()
    expect((await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })).status).toBe(200)
    return { pc, box, id: r.data.account.id as string, handle, device: deviceIdOf(pc.publicKey) }
  }
  /** asha (PA Studio) asks, the other accepts */
  const connect = async (o: Other): Promise<void> => {
    expect((await h.admin.post('/personal/community/connections', { handle: o.handle })).status).toBe(200)
    expect((await k.send(o.pc, 'POST', '/v1/pf/connections/accept', { handle: 'asha_rao' })).status).toBe(200)
  }
  const stateFor = async (o: Other, conv: string) => (await k.send(o.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data as { conversation: { epoch: number; rekey: boolean }; mine: string | null; devices: { id: string; boxKey: string | null }[] }
  /** what the other person's PA Studio does on joining: a key of its own for the channel, for every member device */
  const nextKey = async (o: Other, conv: string): Promise<{ epoch: number; key: Buffer }> => {
    const st = await stateFor(o, conv)
    const epoch = st.conversation.epoch + 1
    const key = newConversationKey()
    const keys = Object.fromEntries(st.devices.filter((d) => d.boxKey).map((d) => [d.id, sealKey(key, d.boxKey!, { conversation: conv, epoch, device: d.id })]))
    expect((await k.send(o.pc, 'POST', `/v1/pf/conversations/${conv}/keys`, { epoch, create: true, keys })).status).toBe(200)
    return { epoch, key }
  }
  const keyOfOther = async (o: Other, conv: string): Promise<{ epoch: number; key: Buffer }> => {
    const st = await stateFor(o, conv)
    return { epoch: st.conversation.epoch, key: openKey(o.box, st.mine!, { conversation: conv, epoch: st.conversation.epoch, device: o.device }) }
  }
  const say = async (o: Other, conv: string, kk: { epoch: number; key: Buffer }, text: string) => {
    const clientId = newClientId()
    const r = await k.send(o.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: kk.epoch, body: sealMessage(kk.key, { conversation: conv, sender: o.id, epoch: kk.epoch, clientId }, { t: text }) })
    expect(r.status, JSON.stringify(r.data)).toBe(201)
  }
  const rawRead = async (o: Other, conv: string) => (await k.read(await k.ticket(o.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages as { seq: number; sender: string; clientId: string; epoch: number; body: string }[]
  /** what the screen asks, without tripping over the once-a-second rule */
  const messages = async (conv: string) => {
    await sleep(MIN_READ_GAP_MS + 50)
    const r = await h.admin.get(`/personal/community/conversations/${conv}/messages?after=0`)
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    return r.data.messages as { seq: number; mine: boolean; sender: string; text: string | null; unreadable?: true }[]
  }
  const write = async (conv: string, text: string) => {
    const r = await h.admin.post(`/personal/community/conversations/${conv}/messages`, { text })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
  }
  const rows = (statement: string): unknown[][] => JSON.parse(k.sql(statement) || '[]') as unknown[][]

  beforeAll(async () => {
    p = await startPersonalHarness('community4', 'hero', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'rate_ticket' => 100000`], { licencePublicKey: p.licencePublicKey, ownKeyToo: true })
    startCloudSync(h.app.services, { fetch: gw.fetch, localOrigin: h.base, pollMs: 0 })
    startCommunity(h.app.services, { pulseMs: 0 })
  }, 180_000)
  afterAll(async () => {
    if (h) stopCommunity(h.app.services)
    gw?.stop()
    await p?.close()
  }, 120_000)

  it('before joining the community there are no Circles', async () => {
    for (const r of [await h.admin.get('/personal/community/circles'), await h.admin.post('/personal/community/circles', { name: 'Too early' })]) expect([r.status, code(r)]).toEqual([403, 'community_not_joined'])
  })

  it('making a Circle: the owner is in it, and the first channel has its key at once', async () => {
    const j = await h.admin.post('/personal/community/join', { handle: 'asha_rao', name: 'Asha Rao' })
    expect(j.status, JSON.stringify(j.data)).toBe(200)
    asha = j.data.account.id
    expect((await h.admin.post('/personal/community/circles', { name: 'x' })).status).toBe(400)
    const made = await h.admin.post('/personal/community/circles', { name: 'Stock builders', about: 'People who build stock apps' })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    expect(made.data.circle).toMatchObject({ name: 'Stock builders', visibility: 'private', members: 1, me: { role: 'owner' }, channels: [{ name: 'general', open: true }] })
    circle = made.data.circle.id
    general = made.data.circle.channels[0].id
    ashaDevice = rows(`SELECT d.device_id FROM gw_devices d JOIN pf_accounts a ON a.licence_id = d.licence_id WHERE a.account_id = '${asha}'`)[0]![0] as string
    expect(rows(`SELECT epoch, device_id FROM pf_conv_keys WHERE conv_id = '${general}'`)).toEqual([[1, ashaDevice]])
    const list = await h.admin.get('/personal/community/circles')
    expect(list.data).toMatchObject({ circles: [{ id: circle, role: 'owner', unread: 0 }], invitations: [], requests: [], limits: { own: 3 } })
    expect((await h.admin.get(`/personal/community/circles/${circle}`)).data.circle).toMatchObject({ id: circle, people: [{ handle: 'asha_rao', role: 'owner' }] })
    // what is not a Circle, and what is not a method
    expect((await h.admin.get('/personal/community/circles/nonsense')).status).toBe(404)
    expect((await h.admin.post(`/personal/community/circles/${circle}/explode`, {})).status).toBe(404)
  })

  it('inviting needs a connection; a member who joins starts a key of their own, and this computer follows it', async () => {
    ravi = await other('ravi_k', 'Ravi Kumar')
    const early = await h.admin.post(`/personal/community/circles/${circle}/invite`, { handle: 'ravi_k' })
    expect([early.status, code(early)]).toEqual([403, 'denied'])
    await connect(ravi)
    const inv = await h.admin.post(`/personal/community/circles/${circle}/invite`, { handle: '@ravi_k' })
    expect(inv.status, JSON.stringify(inv.data)).toBe(200)
    expect(inv.data.circle.invited).toMatchObject([{ handle: 'ravi_k' }])
    const twice = await h.admin.post(`/personal/community/circles/${circle}/invite`, { handle: 'ravi_k' })
    expect([twice.status, code(twice)]).toEqual([409, 'conflict'])
    // asha writes before he is in
    await write(general, 'Only for me so far')
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/circles/${circle}/accept`, {})).status).toBe(200)
    const two = await nextKey(ravi, general)
    expect(two.epoch).toBe(2)
    // this computer still holds the first key: the gateway refuses it, the computer fetches the new one and sends
    await write(general, 'Welcome, Ravi')
    const got = await rawRead(ravi, general)
    expect(got.map((m) => [m.epoch, openMessage<{ t: string }>(two.key, { conversation: general, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body).t])).toEqual([[2, 'Welcome, Ravi']])
    await say(ravi, general, two, 'Thank you. Where are the plans?')
    // the computer reads both epochs: the earlier key is kept beside the new one, sealed, in the keys file
    expect((await messages(general)).map((m) => [m.mine, m.sender === ravi.id, m.text])).toEqual([[true, false, 'Only for me so far'], [true, false, 'Welcome, Ravi'], [false, true, 'Thank you. Where are the plans?']])
    const kept = JSON.parse(fs.readFileSync(path.join(h.app.services.config.workspaceDir, KEYS_FILE_NAME), 'utf8')).keys[general]
    expect(kept).toMatchObject({ epoch: 2 })
    expect(Object.keys(kept.old)).toEqual(['1'])
    expect(JSON.stringify(kept)).not.toContain(two.key.toString('base64url'))
    // nothing readable at the gateway
    const stored = fs.readFileSync(gw.databaseFile).toString('latin1')
    for (const text of ['Only for me so far', 'Welcome, Ravi', 'Where are the plans']) expect(stored.includes(text), text).toBe(false)
    // the new message is a notice, and counts as unread in the Circle
    const c = await h.admin.post('/personal/community/check')
    expect(c.data.events[0]).toMatchObject({ kind: 'message', ref: general })
    expect((await h.admin.get('/personal/community/circles')).data.circles[0]).toMatchObject({ unread: 1, members: 2 })
    expect((await h.admin.post(`/personal/community/conversations/${general}/read`, { upTo: 3 })).data).toEqual({ readSeq: 3 })
  })

  it('channels and roles from the computer; an announcements channel takes only admins', async () => {
    const made = await h.admin.post(`/personal/community/circles/${circle}/channels`, { name: 'news', post: 'admins' })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    const news = (made.data.circle.channels as { id: string; name: string }[]).find((c) => c.name === 'news')!.id
    // made by this computer: its key is there for both members' devices
    expect(rows(`SELECT device_id FROM pf_conv_keys WHERE conv_id = '${news}' AND epoch = 1 ORDER BY device_id`).map((r) => r[0])).toEqual([ashaDevice, ravi.device].sort())
    await write(news, 'Release on Friday')
    const rk = await keyOfOther(ravi, news)
    const r = await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${news}/messages`, { clientId: newClientId(), epoch: 1, body: sealMessage(rk.key, { conversation: news, sender: ravi.id, epoch: 1, clientId: 'x'.repeat(16) }, { t: 'May I?' }) })
    expect(r.status).toBe(403)
    const renamed = await h.admin.post(`/personal/community/circles/${circle}/channels/${news}`, { name: 'announcements' })
    expect(renamed.data.circle.channels.map((c: { name: string }) => c.name)).toEqual(['general', 'announcements'])
    expect((await h.admin.post(`/personal/community/circles/${circle}/channels/nonsense`, { name: 'x' })).status).toBe(404)
    const role = await h.admin.post(`/personal/community/circles/${circle}/role`, { handle: 'ravi_k', role: 'admin' })
    expect(role.data.circle.people.find((x: { handle: string }) => x.handle === 'ravi_k')).toMatchObject({ role: 'admin' })
    expect((await h.admin.post(`/personal/community/circles/${circle}`, { about: 'Stock, billing and plans' })).data.circle).toMatchObject({ about: 'Stock, billing and plans' })
    const stays = await h.admin.post(`/personal/community/circles/${circle}/leave`, {})
    expect([stays.status, code(stays)]).toEqual([409, 'conflict'])
  })

  it('a removed member opens nothing new: this computer makes the next key for the devices that remain', async () => {
    meera = await other('meera_s', 'Meera Shah', 'personal-free')
    await connect(meera)
    expect((await h.admin.post(`/personal/community/circles/${circle}/invite`, { handle: 'meera_s' })).status).toBe(200)
    expect((await k.send(meera.pc, 'POST', `/v1/pf/circles/${circle}/accept`, {})).status).toBe(200)
    const three = await nextKey(meera, general)
    await say(meera, general, three, 'Hello from Meera')
    expect((await messages(general)).at(-1)).toMatchObject({ text: 'Hello from Meera', mine: false, sender: meera.id })

    const removed = await h.admin.post(`/personal/community/circles/${circle}/remove`, { handle: 'meera_s' })
    expect(removed.status, JSON.stringify(removed.data)).toBe(200)
    expect(removed.data.circle.members).toBe(2)
    expect((await stateFor(ravi, general)).conversation).toMatchObject({ epoch: 3, rekey: true })
    // the next message from this computer: refused with the old key, so it makes the fourth, without her device
    await write(general, 'Now that she is gone')
    expect(rows(`SELECT device_id FROM pf_conv_keys WHERE conv_id = '${general}' AND epoch = 4 ORDER BY device_id`).map((r) => r[0])).toEqual([ashaDevice, ravi.device].sort())
    const four = await keyOfOther(ravi, general)
    expect(four.epoch).toBe(4)
    const last = (await rawRead(ravi, general)).at(-1)!
    expect(openMessage<{ t: string }>(four.key, { conversation: general, sender: last.sender, epoch: 4, clientId: last.clientId }, last.body).t).toBe('Now that she is gone')
    // she gets nothing: no messages, no key, no Circle
    expect(await rawRead(meera, general)).toEqual([])
    expect((await k.send(meera.pc, 'GET', `/v1/pf/conversations/${general}/keys`)).status).toBe(404)
    expect((await k.send(meera.pc, 'GET', `/v1/pf/circles/${circle}`)).status).toBe(404)
    // this computer still reads everything written under the four keys
    expect((await messages(general)).map((m) => m.text)).toEqual(['Only for me so far', 'Welcome, Ravi', 'Thank you. Where are the plans?', 'Hello from Meera', 'Now that she is gone'])
  })

  it('invited to somebody else\'s Circle: the invitation shows, accepting registers this computer and prepares the key; a member changes nothing; leaving', async () => {
    const made = await k.send(ravi.pc, 'POST', '/v1/pf/circles', { name: 'Ravi and friends', visibility: 'listed' })
    expect(made.status, JSON.stringify(made.data)).toBe(201)
    const theirs = made.data.circle.id as string
    const channel = made.data.circle.channels[0].id as string
    expect((await h.admin.get('/personal/community/circles?q=friends')).data.circles).toMatchObject([{ id: theirs, name: 'Ravi and friends', state: null }])
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/circles/${theirs}/invite`, { handle: 'asha_rao' })).status).toBe(200)
    expect((await h.admin.get('/personal/community/circles')).data.invitations).toMatchObject([{ id: theirs, by: { handle: 'ravi_k' } }])
    expect((await h.admin.get(`/personal/community/circles/${theirs}`)).data.circle).toMatchObject({ me: { state: 'invited' } })
    const acc = await h.admin.post(`/personal/community/circles/${theirs}/accept`, {})
    expect(acc.status, JSON.stringify(acc.data)).toBe(200)
    expect(acc.data.circle).toMatchObject({ id: theirs, members: 2, me: { role: 'member', canInvite: false } })
    // the channel had no key: this computer made it, for the owner's device too
    expect((await keyOfOther(ravi, channel)).epoch).toBe(1)
    await write(channel, 'Glad to be here')
    const settings = await h.admin.post(`/personal/community/circles/${theirs}`, { name: 'Mine now' })
    expect([settings.status, code(settings)]).toEqual([403, 'denied'])
    expect((await h.admin.post(`/personal/community/circles/${theirs}/leave`, {})).data).toEqual({ ok: true })
    expect((await h.admin.get('/personal/community/circles')).data.circles.map((c: { id: string }) => c.id)).toEqual([circle])
    // deleting my own Circle
    expect((await h.admin.post(`/personal/community/circles/${circle}/delete`, {})).data).toEqual({ ok: true })
    expect((await h.admin.get(`/personal/community/circles/${circle}`)).status).toBe(404)
  })

  it('joining with a code typed by hand: the key first, then in, then the channel\'s key; a code of my own Circle is shown once', async () => {
    // somebody else's Circle: ravi made a code and told it to asha
    const made = await k.send(ravi.pc, 'POST', '/v1/pf/circles', { name: 'Ravi by code' })
    const theirs = made.data.circle.id as string
    const channel = made.data.circle.channels[0].id as string
    const given = (await k.send(ravi.pc, 'POST', `/v1/pf/circles/${theirs}/code`, {})).data.code.code as string
    for (const body of [{}, { code: '' }, { code: 7 }, { code: 'x'.repeat(61) }]) expect((await h.admin.post('/personal/community/circle-code', body)).status, JSON.stringify(body)).toBe(400)
    const wrong = await h.admin.post('/personal/community/circle-code', { code: 'AAAAA-BBBBB-CCCCC-DDDDD' })
    expect([wrong.status, code(wrong)]).toEqual([404, 'not-found'])
    const joined = await h.admin.post('/personal/community/circle-code', { code: given.toLowerCase() })
    expect(joined.status, JSON.stringify(joined.data)).toBe(200)
    expect(joined.data).toEqual({ circle: { id: theirs, name: 'Ravi by code' }, state: 'member' })
    expect((await h.admin.get(`/personal/community/circles/${theirs}`)).data.circle).toMatchObject({ members: 2, me: { state: 'member', role: 'member' } })
    // the channel had no key: this computer made it on joining, for the owner's device too, and writes at once
    expect((await keyOfOther(ravi, channel)).epoch).toBe(1)
    await write(channel, 'Came in with the code')
    // ravi was told who joined
    expect(rows(`SELECT ref FROM pf_events WHERE account_id = '${ravi.id}' AND kind = 'member' AND ref LIKE '%${theirs}%'`)).toEqual([[`joined:${theirs}:asha_rao`]])

    // a Circle that asks for approval: the code makes a request, and nothing is prepared yet
    const careful = (await k.send(ravi.pc, 'POST', '/v1/pf/circles', { name: 'Ravi looks first', approval: true })).data.circle.id as string
    const second = (await k.send(ravi.pc, 'POST', `/v1/pf/circles/${careful}/code`, {})).data.code.code as string
    expect((await h.admin.post('/personal/community/circle-code', { code: second })).data).toEqual({ circle: { id: careful, name: 'Ravi looks first' }, state: 'requested' })
    expect((await h.admin.get('/personal/community/circles')).data.requests).toMatchObject([{ id: careful }])
    const twice = await h.admin.post('/personal/community/circle-code', { code: second })
    expect([twice.status, code(twice)]).toEqual([409, 'conflict'])

    // my own Circle: a code is made, listed without the code itself, and ended
    const mine = (await h.admin.post('/personal/community/circles', { name: 'Asha by code' })).data.circle.id as string
    const c = await h.admin.post(`/personal/community/circles/${mine}/code`, { days: 3, uses: 5 })
    expect(c.status, JSON.stringify(c.data)).toBe(200)
    expect(c.data.code.code).toMatch(/^([A-HJKMNP-Z2-9]{5}-){3}[A-HJKMNP-Z2-9]{5}$/)
    expect(c.data.circle.codes).toMatchObject([{ id: c.data.code.id, uses: 5, used: 0, by: { handle: 'asha_rao' } }])
    expect(JSON.stringify((await h.admin.get(`/personal/community/circles/${mine}`)).data)).not.toContain(c.data.code.code)
    expect((await k.send(meera.pc, 'POST', '/v1/pf/circles/join', { code: c.data.code.code })).data).toMatchObject({ state: 'member' })
    expect((await h.admin.post(`/personal/community/circles/${mine}/endcode`, { id: c.data.code.id })).data.circle).toMatchObject({ codes: [], members: 2 })
  })

  it('archiving my Circle and bringing it back; a tasks channel takes tasks only and lists them all', async () => {
    const mine = ((await h.admin.get('/personal/community/circles')).data.circles as { id: string; name: string }[]).find((c) => c.name === 'Asha by code')!.id
    const first = (await h.admin.get(`/personal/community/circles/${mine}`)).data.circle.channels[0].id as string
    await write(first, 'Before the archive')
    // a tasks channel
    const made = await h.admin.post(`/personal/community/circles/${mine}/channels`, { name: 'todo', type: 'tasks' })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    const todo = (made.data.circle.channels as { id: string; name: string; type: string }[]).find((ch) => ch.name === 'todo')!
    expect(todo.type).toBe('tasks')
    const text = await h.admin.post(`/personal/community/conversations/${todo.id}/messages`, { text: 'Just talking' })
    expect([text.status, text.data.error?.message]).toEqual([400, 'This channel takes tasks only.'])
    const task = await h.admin.post(`/personal/community/conversations/${todo.id}/tasks`, { assignee: 'meera_s', title: 'Count the stock' })
    expect(task.status, JSON.stringify(task.data)).toBe(200)
    // meera gives ravi... nobody else is here, so she gives one back to asha: a task that is not from me
    const mk = await keyOfOther(meera, todo.id)
    const clientId = newClientId()
    expect((await k.send(meera.pc, 'POST', `/v1/pf/conversations/${todo.id}/messages`, { clientId, epoch: mk.epoch, kind: 'task', assignee: 'asha_rao', body: sealMessage(mk.key, { conversation: todo.id, sender: meera.id, epoch: mk.epoch, clientId }, { t: 'Task', task: { title: 'Check my count', details: '', due: null } }) })).status).toBe(201)
    const list = await h.admin.get(`/personal/community/conversations/${todo.id}/tasks`)
    expect(list.status, JSON.stringify(list.data)).toBe(200)
    expect((list.data.tasks as { title: string; mine: boolean; status: string; to: { handle: string } }[]).map((t) => [t.title, t.mine, t.status, t.to.handle]).sort()).toEqual([['Check my count', true, 'open', 'asha_rao'], ['Count the stock', false, 'open', 'meera_s']])

    // archived: read only for everybody, shown as archived, and a task no longer changes; brought back, it works again
    const done = await h.admin.post(`/personal/community/circles/${mine}/archive`, {})
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    expect(done.data.circle).toMatchObject({ archived: true })
    expect((await h.admin.get('/personal/community/circles')).data.circles.find((c: { id: string }) => c.id === mine)).toMatchObject({ archived: true })
    expect((await h.admin.post(`/personal/community/conversations/${first}/messages`, { text: 'After the archive' })).status).toBe(403)
    const frozen = await h.admin.post(`/personal/community/conversations/${todo.id}/messages/${task.data.seq}/status`, { status: 'cancelled' })
    expect([frozen.status, code(frozen)]).toEqual([409, 'conflict'])
    const noCode = await h.admin.post(`/personal/community/circles/${mine}/code`, {})
    expect([noCode.status, code(noCode)]).toEqual([409, 'conflict'])
    expect((await messages(first)).map((m) => m.text)).toContain('Before the archive')
    expect((await h.admin.post(`/personal/community/circles/${mine}/unarchive`, {})).data.circle).toMatchObject({ archived: false })
    await write(first, 'After it came back')
    expect((await h.admin.post(`/personal/community/conversations/${todo.id}/messages/${task.data.seq}/status`, { status: 'cancelled' })).data).toMatchObject({ status: 'cancelled' })
  })
})

describe.skipIf(!PG_URL)('Circles do not exist in the suite', () => {
  it('their routes answer 404 without APPBUILDER_PRODUCT', async () => {
    const { startHarness } = await import('../kernel-testkit.ts')
    const h = await startHarness('community40')
    try {
      for (const [m, pth] of [['GET', '/personal/community/circles'], ['POST', '/personal/community/circles'], ['GET', '/personal/community/circles/cir_000000000000000000000000'], ['POST', '/personal/community/circles/cir_000000000000000000000000/leave']] as const) {
        expect((await h.admin.req(m, pth, m === 'GET' ? undefined : {})).status, `${m} ${pth}`).toBe(404)
      }
    } finally {
      await h.close()
    }
  }, 120_000)
})
