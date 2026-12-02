/**
 * The platform at the gateway, part C4 (gateway/site/app/circle.php; docs/plan/personal-community-spec.md section 6),
 * under PHP's own web server, with the product's real sealing code: the Circle class. Who may make one, the
 * permission of every method (owner, admin, member, outsider), invitations and requests, the limits by plan, channels
 * as conversations, and what leaving means: out of every channel at once, a new key before anything new is taken, and
 * nothing from before joining for somebody new. Skipped without php.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { deviceIdOf, type DeviceKey } from './gateway-sign.ts'
import { code, gatewayKit, havePhp, startTestGateway, type Sent, type TestGateway } from './gateway-testkit.ts'
import { newBoxKey, newClientId, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey, type BoxKey } from '../community/seal.ts'

// each test talks to a real PHP server: slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

if (!havePhp) console.warn('circle.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

interface Person { pc: DeviceKey; box: BoxKey; id: string; handle: string; device: string }
interface Channel { id: string; name: string; post: string; archived: boolean; open: boolean; unread: number }

function circleKit(g: () => TestGateway) {
  const k = gatewayKit(g)
  let n = 0
  const person = async (plan: 'free' | 'hero' | 'superhero' = 'free'): Promise<Person> => {
    const handle = `p${String(++n).padStart(3, '0')}_${plan}`
    const { pc } = await k.computer(`personal-${plan}`)
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name: `Person ${n}` })
    if (r.status !== 201) throw new Error(`account ${handle}: ${code(r)}`)
    const box = newBoxKey()
    await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })
    return { pc, box, id: r.data.account.id as string, handle, device: deviceIdOf(pc.publicKey) }
  }
  const connect = async (a: Person, b: Person): Promise<void> => {
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: b.handle })
    const r = await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: a.handle })
    if (r.status !== 200) throw new Error(`connect: ${code(r)}`)
  }
  const post = (p: Person, path: string, body: unknown = {}): Promise<Sent> => k.send(p.pc, 'POST', `/v1/pf/circles${path}`, body)
  const get = (p: Person, path = ''): Promise<Sent> => k.send(p.pc, 'GET', `/v1/pf/circles${path}`)
  const make = async (owner: Person, body: Record<string, unknown> = {}): Promise<string> => {
    const r = await post(owner, '', { name: 'Stock builders', ...body })
    if (r.status !== 201) throw new Error(`circle: ${code(r)}`)
    return r.data.circle.id as string
  }
  /** owner invites (connecting first), the person accepts */
  const bring = async (circle: string, owner: Person, p: Person): Promise<void> => {
    await connect(owner, p)
    const i = await post(owner, `/${circle}/invite`, { handle: p.handle })
    if (i.status !== 200) throw new Error(`invite: ${code(i)}`)
    const a = await post(p, `/${circle}/accept`)
    if (a.status !== 200) throw new Error(`accept: ${code(a)}`)
  }
  const channels = async (p: Person, circle: string): Promise<Channel[]> => (await get(p, `/${circle}`)).data.circle.channels as Channel[]
  /** p makes the channel's next key for every member device with a box key */
  const makeKey = async (p: Person, conv: string, epoch: number): Promise<Buffer> => {
    const key = newConversationKey()
    const devices = (await k.send(p.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.devices as { id: string; boxKey: string | null }[]
    const keys = Object.fromEntries(devices.filter((d) => d.boxKey).map((d) => [d.id, sealKey(key, d.boxKey!, { conversation: conv, epoch, device: d.id })]))
    const r = await k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/keys`, { epoch, create: true, keys })
    if (r.status !== 200) throw new Error(`keys: ${code(r)}`)
    return key
  }
  const say = (p: Person, conv: string, key: Buffer, text: string, epoch = 1) => {
    const clientId = newClientId()
    return k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch, body: sealMessage(key, { conversation: conv, sender: p.id, epoch, clientId }, { t: text }) })
  }
  /** what a device reads with a ticket, each message opened with the key of its epoch */
  const read = async (p: Person, conv: string, keys: Record<number, Buffer>): Promise<string[]> => {
    const r = await k.read(await k.ticket(p.pc), `/v1/pf/conversations/${conv}/messages?after=0`)
    if (r.status !== 200) throw new Error(`read: ${code(r)}`)
    return (r.data.messages as { sender: string; clientId: string; epoch: number; body: string }[]).map((m) => openMessage<{ t: string }>(keys[m.epoch]!, { conversation: conv, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body).t)
  }
  /** what the gateway gives a device with a ticket, unopened */
  const rawRead = async (p: Person, conv: string): Promise<unknown[]> => (await k.read(await k.ticket(p.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages as unknown[]
  const rows = (statement: string): unknown[][] => JSON.parse(k.sql(statement) || '[]') as unknown[][]
  return { ...k, person, connect, post, get, make, bring, channels, makeKey, say, read, rawRead, rows }
}

describe.skipIf(!havePhp)('Circles at the gateway (PHP): one class, its permissions, its channels, leaving', () => {
  let gw: TestGateway
  const k = circleKit(() => gw)
  beforeAll(async () => {
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'rate_ticket' => 100000`, `'rate_circle' => 100000`, `'connect_per_day' => 100000`,
      `'circle_limits' => ['personal-free' => [2, 0, 0], 'personal-hero' => [20, 2, 4], 'personal-superhero' => [1000000, 20, 100]]`])
  }, 30_000)
  afterAll(() => gw?.stop())

  it('making a Circle: by the plan, with the owner in it and a first channel; what is sent is checked', async () => {
    const free = await k.person('free')
    expect(code(await k.post(free, '', { name: 'No room' }))).toBe('403 edition_required')
    const hero = await k.person('hero')
    for (const body of [{}, { name: 'x' }, { name: 'Good name', visibility: 'open' }, { name: 'Good name', invite: 'all' }, { name: 'Good name', about: 5 }]) {
      expect(code(await k.post(hero, '', body)), JSON.stringify(body).slice(0, 50)).toBe('400 bad_request')
    }
    const r = await k.post(hero, '', { name: '  Stock builders ', about: 'People who build stock apps' })
    expect(r.status, JSON.stringify(r.data)).toBe(201)
    expect(r.data.circle).toMatchObject({ name: 'Stock builders', about: 'People who build stock apps', visibility: 'private', invite: 'admins', members: 1, memberLimit: 4, me: { state: 'member', role: 'owner', canInvite: true }, invited: [], requested: [], banned: [] })
    expect(r.data.circle.people).toMatchObject([{ handle: hero.handle, role: 'owner' }])
    expect(r.data.circle.channels).toMatchObject([{ name: 'general', post: 'everyone', archived: false, open: true, unread: 0 }])
    // the plan's number of own Circles
    await k.make(hero)
    expect(code(await k.post(hero, '', { name: 'A third' }))).toBe('403 edition_required')
    const mine = await k.get(hero)
    expect(mine.data).toMatchObject({ invitations: [], requests: [], limits: { join: 20, own: 2, members: 4 } })
    expect(mine.data.circles).toHaveLength(2)
    expect(mine.data.circles[0]).toMatchObject({ role: 'owner', unread: 0, members: 1 })
    expect(k.rows(`SELECT COUNT(*) FROM pf_audit WHERE account_id = '${hero.id}' AND action = 'circle.create'`)).toEqual([[2]])
  })

  it('a private Circle does not exist for anybody outside; an invitation goes only to a connection, and shows the card', async () => {
    const owner = await k.person('hero')
    const friend = await k.person()
    const stranger = await k.person()
    const id = await k.make(owner)
    for (const p of [friend, stranger]) expect(code(await k.get(p, `/${id}`))).toBe('404 not_found')
    expect(code(await k.get(owner, '/cir_000000000000000000000000'))).toBe('404 not_found')
    expect(code(await k.get(owner, '/nonsense'))).toBe('404 not_found')
    for (const path of ['/accept', '/decline', '/request', '/leave']) expect(code(await k.post(stranger, `/${id}${path}`)), path).toBe('404 not_found')
    // not connected: no invitation
    expect(code(await k.post(owner, `/${id}/invite`, { handle: friend.handle }))).toBe('403 not_connected')
    expect(code(await k.post(owner, `/${id}/invite`, { handle: 'nobody_here' }))).toBe('404 not_found')
    await k.connect(owner, friend)
    const before = k.rows(`SELECT last_event FROM pf_accounts WHERE account_id = '${friend.id}'`)[0]![0] as number
    const inv = await k.post(owner, `/${id}/invite`, { handle: friend.handle })
    expect(inv.status, JSON.stringify(inv.data)).toBe(200)
    expect(inv.data.circle.invited).toMatchObject([{ handle: friend.handle }])
    expect(code(await k.post(owner, `/${id}/invite`, { handle: friend.handle }))).toBe('409 already')
    // the invited person: an event, the card and nothing more, the invitation in their list
    expect(k.rows(`SELECT kind, ref FROM pf_events WHERE account_id = '${friend.id}' AND seq > ${before}`)).toEqual([['invite', id]])
    const card = await k.get(friend, `/${id}`)
    expect(card.data.circle).toEqual({ id, name: 'Stock builders', about: '', visibility: 'private', members: 1, me: { state: 'invited' } })
    expect((await k.get(friend)).data.invitations).toMatchObject([{ id, by: { handle: owner.handle } }])
    // declined: gone again
    expect((await k.post(friend, `/${id}/decline`)).status).toBe(200)
    expect(code(await k.get(friend, `/${id}`))).toBe('404 not_found')
    // invited again and accepted: a member, in the channel
    await k.post(owner, `/${id}/invite`, { handle: friend.handle })
    expect((await k.post(friend, `/${id}/accept`)).status).toBe(200)
    const view = await k.get(friend, `/${id}`)
    expect(view.data.circle).toMatchObject({ members: 2, me: { state: 'member', role: 'member', canInvite: false } })
    expect(view.data.circle.invited).toBeUndefined()
    expect(code(await k.post(owner, `/${id}/invite`, { handle: friend.handle }))).toBe('409 already')
  })

  it('every method has its permission: member, admin, owner', async () => {
    const owner = await k.person('hero')
    const admin = await k.person()
    const member = await k.person()
    const other = await k.person()
    const id = await k.make(owner)
    for (const p of [admin, member]) await k.bring(id, owner, p)
    await k.connect(member, other)
    await k.connect(admin, other)
    const general = (await k.channels(owner, id))[0]!.id

    // a member changes nothing
    const adminOnly: [string, unknown][] = [['', { name: 'Renamed' }], ['/approve', { handle: other.handle }], ['/reject', { handle: other.handle }], ['/remove', { handle: admin.handle }], ['/ban', { handle: admin.handle }], ['/unban', { handle: admin.handle }], ['/channels', { name: 'plans' }], [`/channels/${general}`, { name: 'main' }]]
    for (const [path, body] of adminOnly) expect(code(await k.post(member, `/${id}${path}`, body)), `member ${path}`).toBe('403 forbidden')
    for (const [path, body] of [['/role', { handle: admin.handle, role: 'admin' }], ['/owner', { handle: admin.handle }], ['/delete', {}]] as [string, unknown][]) expect(code(await k.post(member, `/${id}${path}`, body)), `member ${path}`).toBe('403 forbidden')
    // invitations: admins only, until the Circle says members
    expect(code(await k.post(member, `/${id}/invite`, { handle: other.handle }))).toBe('403 forbidden')

    // the owner makes an admin; what an admin may and may not
    expect(code(await k.post(owner, `/${id}/role`, { handle: admin.handle, role: 'boss' }))).toBe('400 bad_request')
    expect(code(await k.post(owner, `/${id}/role`, { handle: owner.handle, role: 'member' }))).toBe('404 not_found')
    const made = await k.post(owner, `/${id}/role`, { handle: admin.handle, role: 'admin' })
    expect(made.data.circle.people.find((p: { handle: string }) => p.handle === admin.handle)).toMatchObject({ role: 'admin' })
    for (const [path, body] of [['/role', { handle: member.handle, role: 'admin' }], ['/owner', { handle: member.handle }], ['/delete', {}], ['/remove', { handle: owner.handle }], ['/ban', { handle: owner.handle }]] as [string, unknown][]) expect(code(await k.post(admin, `/${id}${path}`, body)), `admin ${path}`).toBe('403 forbidden')
    expect((await k.post(admin, `/${id}`, { invite: 'members', about: 'Now with a description' })).data.circle).toMatchObject({ invite: 'members', about: 'Now with a description', name: 'Stock builders' })
    expect(code(await k.post(admin, `/${id}`, {}))).toBe('400 bad_request')
    // now a member may invite a connection of theirs
    expect((await k.post(member, `/${id}/invite`, { handle: other.handle })).status).toBe(200)
    expect((await k.get(member, `/${id}`)).data.circle.me).toMatchObject({ canInvite: true })
    expect((await k.post(admin, `/${id}/reject`, { handle: other.handle })).data.circle.invited).toEqual([])

    // a second admin: one admin cannot remove another, the owner can
    await k.post(owner, `/${id}/role`, { handle: member.handle, role: 'admin' })
    expect(code(await k.post(admin, `/${id}/remove`, { handle: member.handle }))).toBe('403 forbidden')
    await k.post(owner, `/${id}/role`, { handle: member.handle, role: 'member' })
    expect((await k.post(admin, `/${id}/remove`, { handle: member.handle })).data.circle.members).toBe(2)
    expect(code(await k.get(member, `/${id}`))).toBe('404 not_found')

    // the owner stays: cannot leave, cannot be removed; handing over needs a plan that may own it
    expect(code(await k.post(owner, `/${id}/leave`))).toBe('409 owner_stays')
    expect(code(await k.post(owner, `/${id}/owner`, { handle: admin.handle }))).toBe('409 limit_reached')
    const heir = await k.person('hero')
    await k.bring(id, owner, heir)
    const handed = await k.post(owner, `/${id}/owner`, { handle: heir.handle })
    expect(handed.data.circle.me).toMatchObject({ role: 'admin' })
    expect((await k.get(heir, `/${id}`)).data.circle.me).toMatchObject({ role: 'owner' })
    expect((await k.post(owner, `/${id}/leave`)).status).toBe(200)
    // deleted by its owner: nothing is left of it
    expect((await k.post(heir, `/${id}/delete`)).data).toEqual({ ok: true })
    expect(code(await k.get(admin, `/${id}`))).toBe('404 not_found')
    for (const t of ['pf_circles', 'pf_circle_members', 'pf_channels']) expect(k.rows(`SELECT COUNT(*) FROM ${t} WHERE circle_id = '${id}'`), t).toEqual([[0]])
    expect(k.rows(`SELECT COUNT(*) FROM pf_conversations WHERE circle_id = '${id}'`)).toEqual([[0]])
    expect(k.rows(`SELECT COUNT(*) FROM pf_conv_members WHERE conv_id = '${general}'`)).toEqual([[0]])
    // every change left its row
    const actions = k.rows(`SELECT DISTINCT action FROM pf_audit WHERE detail LIKE '${id}%' ORDER BY action`).map((r) => r[0])
    expect(actions).toEqual(['circle.accept', 'circle.create', 'circle.delete', 'circle.invite', 'circle.leave', 'circle.owner', 'circle.reject', 'circle.remove', 'circle.role', 'circle.update'])
  })

  it('a listed Circle is found and asked to join; approve, reject, ban and unban; the limits by plan', async () => {
    const owner = await k.person('hero')
    const [a, b, c, d] = [await k.person(), await k.person(), await k.person(), await k.person()]
    const id = await k.make(owner, { name: 'Billing Makers Guild', about: 'Invoices and GST', visibility: 'listed' })
    const hidden = await k.make(owner, { name: 'Billing in private' })
    const found = await k.get(a, '?q=' + encodeURIComponent('BILLING'))
    expect(found.data.circles).toEqual([{ id, name: 'Billing Makers Guild', about: 'Invoices and GST', visibility: 'listed', members: 1, state: null }])
    expect((await k.get(a, '?q=gst')).data.circles).toHaveLength(1)
    expect((await k.get(a, '?q=' + encodeURIComponent('%'))).data.circles).toEqual([])
    expect((await k.get(a, `/${id}`)).data.circle).toMatchObject({ members: 1, me: { state: null } })
    expect(code(await k.post(a, `/${hidden}/request`))).toBe('404 not_found')

    // asking: the owner is told; asked twice is said
    for (const p of [a, b, c, d]) expect((await k.post(p, `/${id}/request`)).status, p.handle).toBe(200)
    expect(code(await k.post(a, `/${id}/request`))).toBe('409 already')
    expect(k.rows(`SELECT COUNT(*) FROM pf_events WHERE account_id = '${owner.id}' AND kind = 'invite' AND ref = '${id}'`)).toEqual([[4]])
    expect((await k.get(a)).data.requests).toMatchObject([{ id }])
    const view = await k.get(owner, `/${id}`)
    expect(view.data.circle.requested.map((p: { handle: string }) => p.handle).sort()).toEqual([a, b, c, d].map((p) => p.handle).sort())
    // approve three: the Circle is full at four people (the plan in this test)
    for (const p of [a, b, c]) expect((await k.post(owner, `/${id}/approve`, { handle: p.handle })).status, p.handle).toBe(200)
    expect(code(await k.post(owner, `/${id}/approve`, { handle: d.handle }))).toBe('409 circle_full')
    expect((await k.post(owner, `/${id}/reject`, { handle: d.handle })).data.circle).toMatchObject({ members: 4, requested: [] })
    expect(code(await k.post(owner, `/${id}/approve`, { handle: d.handle }))).toBe('404 not_found')
    // banned: out, sees nothing, cannot ask, is not found by the search; unbanned: may ask again
    const banned = await k.post(owner, `/${id}/ban`, { handle: a.handle })
    expect(banned.data.circle).toMatchObject({ members: 3, banned: [{ handle: a.handle }] })
    expect(code(await k.get(a, `/${id}`))).toBe('404 not_found')
    expect(code(await k.post(a, `/${id}/request`))).toBe('404 not_found')
    expect((await k.get(a, '?q=billing')).data.circles).toEqual([])
    expect((await k.get(a)).data).toMatchObject({ circles: [], invitations: [], requests: [] })
    await k.connect(owner, a)
    expect(code(await k.post(owner, `/${id}/invite`, { handle: a.handle }))).toBe('409 banned')
    expect((await k.post(owner, `/${id}/unban`, { handle: a.handle })).data.circle.banned).toEqual([])
    expect((await k.post(a, `/${id}/request`)).status).toBe(200)
    // an admin's invitation to somebody who asked lets them in
    expect((await k.post(owner, `/${id}/invite`, { handle: a.handle })).data.circle).toMatchObject({ members: 4, requested: [] })

    // a person's own limit (two Circles in the Free plan of this test)
    const two = await k.person('hero')
    const three = await k.person('hero')
    for (const o of [two, three]) await k.connect(o, b)
    const second = await k.make(two)
    const third = await k.make(three)
    await k.post(two, `/${second}/invite`, { handle: b.handle })
    expect((await k.post(b, `/${second}/accept`)).status).toBe(200)
    await k.post(three, `/${third}/invite`, { handle: b.handle })
    expect(code(await k.post(b, `/${third}/accept`))).toBe('409 limit_reached')
    // private again: who waited is no longer waiting, and it is no longer found
    await k.post(d, `/${id}/request`).catch(() => undefined)
    expect((await k.post(owner, `/${id}`, { visibility: 'private' })).data.circle).toMatchObject({ visibility: 'private', requested: [] })
    expect((await k.get(d, '?q=billing')).data.circles).toEqual([])
  })

  it('a channel is a conversation of the members: sealed, announcements for admins, archived, and nothing from before joining', async () => {
    const owner = await k.person('hero')
    const [a, late] = [await k.person(), await k.person()]
    const id = await k.make(owner)
    await k.bring(id, owner, a)
    const general = (await k.channels(owner, id))[0]!.id
    // channels: made, named, renamed by an admin
    for (const body of [{ name: 'Has Space' }, { name: '' }, { name: 'ok', post: 'nobody' }]) expect(code(await k.post(owner, `/${id}/channels`, body)), JSON.stringify(body)).toBe('400 bad_request')
    expect(code(await k.post(owner, `/${id}/channels`, { name: 'general' }))).toBe('409 already')
    const made = await k.post(owner, `/${id}/channels`, { name: 'News', post: 'admins' })
    const news = (made.data.circle.channels as Channel[]).find((c) => c.name === 'news')!
    expect(news).toMatchObject({ post: 'admins', open: true })
    expect((await k.channels(a, id)).find((c) => c.id === news.id)).toMatchObject({ open: false })
    expect(code(await k.post(owner, `/${id}/channels/${news.id}`, { name: 'general' }))).toBe('409 already')
    expect(code(await k.post(owner, `/${id}/channels/cnv_000000000000000000000000`, { name: 'x' }))).toBe('404 not_found')

    // sealed talk in general; the gateway holds nothing readable
    const key = await k.makeKey(owner, general, 1)
    const mine = (await k.send(a.pc, 'GET', `/v1/pf/conversations/${general}/keys`)).data
    expect(mine.conversation).toMatchObject({ kind: 'channel', epoch: 1, open: true, rekey: false, with: null })
    expect(openKey(a.box, mine.mine, { conversation: general, epoch: 1, device: a.device }).equals(key)).toBe(true)
    expect((await k.say(owner, general, key, 'Welcome to the secret plan')).status).toBe(201)
    expect((await k.say(a, general, key, 'Glad to be here')).status).toBe(201)
    expect(await k.read(a, general, { 1: key })).toEqual(['Welcome to the secret plan', 'Glad to be here'])
    expect(k.sql(`SELECT body FROM pf_messages WHERE conv_id = '${general}'`)).not.toContain('secret plan')
    expect((await k.get(owner)).data.circles.find((c: { id: string }) => c.id === id)).toMatchObject({ unread: 1 })
    expect((await k.channels(owner, id))[0]).toMatchObject({ unread: 1, lastSeq: 2 })
    // announcements: only admins write
    const newsKey = await k.makeKey(owner, news.id, 1)
    expect(code(await k.say(a, news.id, newsKey, 'May I?'))).toBe('403 not_connected')
    expect((await k.say(owner, news.id, newsKey, 'Release on Friday')).status).toBe(201)
    expect(await k.read(a, news.id, { 1: newsKey })).toEqual(['Release on Friday'])
    // archived: read, nothing new
    expect((await k.post(owner, `/${id}/channels/${news.id}`, { archived: true })).data.circle.channels.find((c: Channel) => c.id === news.id)).toMatchObject({ archived: true, open: false })
    expect(code(await k.say(owner, news.id, newsKey, 'One more'))).toBe('403 not_connected')
    expect(await k.read(owner, news.id, { 1: newsKey })).toEqual(['Release on Friday'])

    // somebody who joins later reads from then on, whatever key they are handed
    await new Promise((r) => setTimeout(r, 5))
    await k.bring(id, owner, late)
    expect((await k.channels(late, id))[0]).toMatchObject({ unread: 0 })
    const devices = (await k.send(owner.pc, 'GET', `/v1/pf/conversations/${general}/keys`)).data.devices as { id: string; hasKey: boolean }[]
    expect(devices.find((x) => x.id === late.device)).toMatchObject({ hasKey: false })
    expect((await k.send(owner.pc, 'POST', `/v1/pf/conversations/${general}/keys`, { epoch: 1, keys: { [late.device]: sealKey(key, late.box.publicKey, { conversation: general, epoch: 1, device: late.device }) } })).data).toEqual({ epoch: 1, stored: 1 })
    expect(await k.read(late, general, { 1: key })).toEqual([])
    await k.say(a, general, key, 'Hello, late one')
    expect(await k.read(late, general, { 1: key })).toEqual(['Hello, late one'])
    // somebody who is not in the Circle: the channel does not exist
    const out = await k.person()
    expect(code(await k.send(out.pc, 'GET', `/v1/pf/conversations/${general}/keys`))).toBe('404 not_found')
    expect((await k.rawRead(out, general))).toEqual([])
  })

  it('somebody who left opens nothing new: out of every channel at once, and nothing is taken before a new key is made', async () => {
    const owner = await k.person('hero')
    const [stays, goes] = [await k.person(), await k.person()]
    const id = await k.make(owner)
    for (const p of [stays, goes]) await k.bring(id, owner, p)
    const general = (await k.channels(owner, id))[0]!.id
    const one = await k.makeKey(owner, general, 1)
    await k.say(goes, general, one, 'Before I go')
    expect(await k.read(goes, general, { 1: one })).toEqual(['Before I go'])

    expect((await k.post(owner, `/${id}/remove`, { handle: goes.handle })).data.circle.members).toBe(2)
    // gone at once: no key, no messages, no place, and what was sealed for their device is deleted
    expect(code(await k.send(goes.pc, 'GET', `/v1/pf/conversations/${general}/keys`))).toBe('404 not_found')
    expect(await k.rawRead(goes, general)).toEqual([])
    expect(code(await k.say(goes, general, one, 'Still here?'))).toBe('404 not_found')
    expect(k.rows(`SELECT COUNT(*) FROM pf_conv_keys WHERE conv_id = '${general}' AND device_id = '${goes.device}'`)).toEqual([[0]])
    // the channel waits for a new key: the old one is refused, for everybody
    expect((await k.send(stays.pc, 'GET', `/v1/pf/conversations/${general}/keys`)).data.conversation).toMatchObject({ epoch: 1, rekey: true })
    expect(code(await k.say(stays, general, one, 'With the old key'))).toBe('409 epoch_old')
    // a member device makes the next key; the one who left is not among the devices and cannot be given it
    expect(code(await k.send(stays.pc, 'POST', `/v1/pf/conversations/${general}/keys`, { epoch: 2, create: true, keys: { [stays.device]: sealKey(one, stays.box.publicKey, { conversation: general, epoch: 2, device: stays.device }), [goes.device]: sealKey(one, goes.box.publicKey, { conversation: general, epoch: 2, device: goes.device }) } }))).toBe('400 bad_request')
    const two = await k.makeKey(stays, general, 2)
    expect((await k.send(owner.pc, 'GET', `/v1/pf/conversations/${general}/keys`)).data.conversation).toMatchObject({ epoch: 2, rekey: false })
    expect(code(await k.say(stays, general, one, 'Old key again'))).toBe('409 epoch_old')
    expect((await k.say(stays, general, two, 'Only for us now', 2)).status).toBe(201)
    // those who stay read both: the earlier key is still handed to them by its epoch
    const old = (await k.send(owner.pc, 'GET', `/v1/pf/conversations/${general}/keys?epoch=1`)).data
    expect(old).toMatchObject({ epoch: 1 })
    expect(openKey(owner.box, old.mine, { conversation: general, epoch: 1, device: owner.device }).equals(one)).toBe(true)
    expect(await k.read(owner, general, { 1: one, 2: two })).toEqual(['Before I go', 'Only for us now'])
    expect(await k.rawRead(goes, general)).toEqual([])

    // leaving by oneself does the same
    expect((await k.post(stays, `/${id}/leave`)).status).toBe(200)
    expect(code(await k.get(stays, `/${id}`))).toBe('404 not_found')
    expect((await k.send(owner.pc, 'GET', `/v1/pf/conversations/${general}/keys`)).data.conversation).toMatchObject({ rekey: true })
    expect(await k.rawRead(stays, general)).toEqual([])
  })

  it('an account that is deleted leaves its Circles; one it owned goes to an admin, and ends with its last member', async () => {
    const owner = await k.person('hero')
    const [admin, member] = [await k.person('hero'), await k.person()]
    const id = await k.make(owner)
    for (const p of [admin, member]) await k.bring(id, owner, p)
    await k.post(owner, `/${id}/role`, { handle: admin.handle, role: 'admin' })
    const alone = await k.make(owner, { name: 'Only me' })
    expect((await k.send(owner.pc, 'DELETE', '/v1/pf/account')).status).toBe(200)
    const view = await k.get(admin, `/${id}`)
    expect(view.data.circle).toMatchObject({ members: 2, me: { role: 'owner' } })
    expect(k.rows(`SELECT owner FROM pf_circles WHERE circle_id = '${id}'`)).toEqual([[admin.id]])
    expect(k.rows(`SELECT COUNT(*) FROM pf_circles WHERE circle_id = '${alone}'`)).toEqual([[0]])
    expect(k.rows(`SELECT COUNT(*) FROM pf_conversations WHERE circle_id = '${alone}'`)).toEqual([[0]])
    expect(k.rows(`SELECT COUNT(*) FROM pf_circle_members WHERE account_id = '${owner.id}'`)).toEqual([[0]])
  })
})
