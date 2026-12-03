/**
 * The platform at the gateway, part C5 (gateway/site/app/share.php; docs/plan/personal-community-spec.md sections 7
 * and 8), under PHP's own web server: a task and an asset as messages of a kind, how a task stands and who may say
 * so, sealed packages only for the members of their conversation, and public listings with their automatic check,
 * their limit by plan and the reports that hide one. Skipped without php.
 */
import { randomBytes } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type DeviceKey } from './gateway-sign.ts'
import { code, gatewayKit, havePhp, startTestGateway, type Sent, type TestGateway } from './gateway-testkit.ts'
import { newClientId } from '../community/seal.ts'

// each test talks to a real PHP server: slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

if (!havePhp) console.warn('share.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

interface Person { pc: DeviceKey; id: string; handle: string }
const sealedText = (n = 60) => randomBytes(n).toString('base64url')
const pack = (o: unknown) => gzipSync(Buffer.from(JSON.stringify(o))).toString('base64')
const PACKAGE = { format: 'appbuilder/own-template', formatVersion: 1, tables: [], item: { app: { name: 'Stock counter' } } }

function shareKit(g: () => TestGateway) {
  const k = gatewayKit(g)
  let n = 0
  const person = async (plan: 'free' | 'hero' = 'free'): Promise<Person> => {
    const handle = `s${String(++n).padStart(3, '0')}_${plan}`
    const { pc } = await k.computer(`personal-${plan}`)
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name: `Person ${n}` })
    if (r.status !== 201) throw new Error(`account: ${code(r)}`)
    return { pc, id: r.data.account.id as string, handle }
  }
  const connect = async (a: Person, b: Person): Promise<void> => {
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: b.handle })
    const r = await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: a.handle })
    if (r.status !== 200) throw new Error(`connect: ${code(r)}`)
  }
  /** two connected people and their conversation, with a key (the gateway only needs the epoch to exist) */
  const pair = async (planA: 'free' | 'hero' = 'free'): Promise<{ a: Person; b: Person; conv: string }> => {
    const a = await person(planA)
    const b = await person()
    await connect(a, b)
    const conv = (await k.send(a.pc, 'POST', '/v1/pf/conversations', { handle: b.handle })).data.conversation.id as string
    await epoch(a, conv)
    return { a, b, conv }
  }
  /** a first key (any bytes: nothing is opened in these tests) */
  const epoch = async (p: Person, conv: string): Promise<void> => {
    const st = (await k.send(p.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    const me = (st.devices as { id: string; account: string }[]).find((d) => d.account === p.id)!.id
    const r = await k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/keys`, { epoch: st.conversation.epoch + 1, create: true, keys: { [me]: 'A'.repeat(168) } })
    if (r.status !== 200) throw new Error(`keys: ${code(r)}`)
  }
  const say = (p: Person, conv: string, extra: Record<string, unknown> = {}, ep = 1): Promise<Sent> => k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId: newClientId(), epoch: ep, body: sealedText(), ...extra })
  const status = (p: Person, conv: string, seq: number, s: string): Promise<Sent> => k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${seq}/status`, { status: s })
  const tasks = async (p: Person) => (await k.send(p.pc, 'GET', '/v1/pf/tasks')).data.tasks as { conversation: string; seq: number; status: string; mine: boolean; from: { handle: string }; to: { handle: string }; message: { kind: string; body: string } }[]
  const read = async (p: Person, conv: string) => (await k.read(await k.ticket(p.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages as { seq: number; kind: string; task?: { assignee: string; status: string }; package?: string; deleted: boolean }[]
  const events = (p: Person, kind: string): number => (JSON.parse(k.sql(`SELECT COUNT(*) FROM pf_events WHERE account_id = '${p.id}' AND kind = '${kind}'`)) as number[][])[0]![0]!
  const rows = (statement: string): unknown[][] => JSON.parse(k.sql(statement) || '[]') as unknown[][]
  const circle = async (owner: Person, members: Person[]): Promise<{ id: string; channel: string }> => {
    const made = await k.send(owner.pc, 'POST', '/v1/pf/circles', { name: 'Working together' })
    if (made.status !== 201) throw new Error(`circle: ${code(made)}`)
    const id = made.data.circle.id as string
    for (const m of members) {
      await connect(owner, m)
      await k.send(owner.pc, 'POST', `/v1/pf/circles/${id}/invite`, { handle: m.handle })
      const r = await k.send(m.pc, 'POST', `/v1/pf/circles/${id}/accept`, {})
      if (r.status !== 200) throw new Error(`accept: ${code(r)}`)
    }
    const channel = made.data.circle.channels[0].id as string
    await epoch(owner, channel)
    return { id, channel }
  }
  return { ...k, person, connect, pair, epoch, say, status, tasks, read, events, rows, circle }
}

describe.skipIf(!havePhp)('working together at the gateway (PHP): tasks, shared assets, public listings', () => {
  let gw: TestGateway
  const k = shareKit(() => gw)
  beforeAll(async () => {
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'rate_ticket' => 100000`, `'rate_circle' => 100000`, `'rate_package' => 100000`, `'rate_search' => 100000`, `'connect_per_day' => 100000`,
      `'package_total_bytes' => 3000`, `'listing_limits' => ['personal-free' => 1, 'personal-hero' => 3]`, `'reports_hide' => 2`])
  }, 30_000)
  afterAll(() => gw?.stop())

  it('a task is a message for somebody else in the conversation; how it stands is said by the right person only', async () => {
    const { a, b, conv } = await k.pair()
    for (const extra of [{ kind: 'order' }, { kind: 'task' }, { kind: 'task', assignee: a.handle }, { kind: 'task', assignee: 'nobody_here' }]) expect(code(await k.say(a, conv, extra)), JSON.stringify(extra)).toBe('400 bad_request')
    const sent = await k.say(a, conv, { kind: 'task', assignee: '@' + b.handle })
    expect(sent.status, JSON.stringify(sent.data)).toBe(201)
    const seq = sent.data.seq as number
    // the person it is for is told with an event of its own; the message says what the gateway knows
    expect(k.events(b, 'task')).toBe(1)
    expect(k.events(b, 'message')).toBe(0)
    expect((await k.read(b, conv))[0]).toMatchObject({ seq, kind: 'task', task: { assignee: b.id, status: 'open' } })
    expect(await k.tasks(b)).toMatchObject([{ conversation: conv, seq, status: 'open', mine: true, from: { handle: a.handle }, to: { handle: b.handle }, message: { kind: 'task' } }])
    expect(await k.tasks(a)).toMatchObject([{ seq, mine: false }])
    // who may say what
    expect(code(await k.status(a, conv, seq, 'done'))).toBe('403 forbidden')
    expect(code(await k.status(b, conv, seq, 'cancelled'))).toBe('403 forbidden')
    expect(code(await k.status(b, conv, seq, 'finished'))).toBe('400 bad_request')
    expect(code(await k.status(b, conv, 99, 'done'))).toBe('404 not_found')
    const done = await k.status(b, conv, seq, 'done')
    expect(done.data).toMatchObject({ conversation: conv, seq, status: 'done' })
    expect(k.events(a, 'task')).toBe(1)
    // the same again tells nobody
    await k.status(b, conv, seq, 'done')
    expect(k.events(a, 'task')).toBe(1)
    expect((await k.read(a, conv))[0]).toMatchObject({ task: { status: 'done' } })
    // the sender opens it again, then cancels: the assignee can no longer change it
    expect((await k.status(a, conv, seq, 'open')).status).toBe(200)
    expect((await k.status(a, conv, seq, 'cancelled')).status).toBe(200)
    expect(code(await k.status(b, conv, seq, 'done'))).toBe('409 cancelled')
    // an ordinary message has no task; somebody outside sees and changes nothing
    const plain = await k.say(b, conv)
    expect((await k.read(a, conv))[1]).toMatchObject({ kind: 'text' })
    expect(code(await k.status(b, conv, plain.data.seq, 'done'))).toBe('404 not_found')
    const out = await k.person()
    expect(code(await k.status(out, conv, seq, 'done'))).toBe('404 not_found')
    expect(await k.tasks(out)).toEqual([])
    // deleted by its sender: the task goes with the message
    expect((await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${seq}/delete`, {})).status).toBe(200)
    expect(await k.tasks(b)).toEqual([])
    expect(k.rows(`SELECT COUNT(*) FROM pf_tasks WHERE conv_id = '${conv}'`)).toEqual([[0]])
  })

  it('a task in a Circle: for a member; the others cannot change it; whoever is removed no longer has it', async () => {
    const owner = await k.person('hero')
    const [m1, m2] = [await k.person(), await k.person()]
    const { id, channel } = await k.circle(owner, [m1, m2])
    const outsider = await k.person()
    expect(code(await k.say(owner, channel, { kind: 'task', assignee: outsider.handle }))).toBe('400 bad_request')
    const sent = await k.say(owner, channel, { kind: 'task', assignee: m1.handle })
    const seq = sent.data.seq as number
    // the other member gets an ordinary notice, and cannot say how the task stands
    expect([k.events(m1, 'task'), k.events(m2, 'task'), k.events(m2, 'message')]).toEqual([1, 0, 1])
    expect(code(await k.status(m2, channel, seq, 'done'))).toBe('404 not_found')
    expect(await k.tasks(m2)).toEqual([])
    expect((await k.status(m1, channel, seq, 'declined')).data).toMatchObject({ status: 'declined' })
    expect(await k.tasks(owner)).toMatchObject([{ status: 'declined', to: { handle: m1.handle } }])
    // removed from the Circle: the task is no longer theirs to see or change
    expect((await k.send(owner.pc, 'POST', `/v1/pf/circles/${id}/remove`, { handle: m1.handle })).status).toBe(200)
    expect(await k.tasks(m1)).toEqual([])
    expect(code(await k.status(m1, channel, seq, 'done'))).toBe('404 not_found')
  })

  it('an asset is a sealed package of its conversation: fetched by its members only, gone with its message, and counted', async () => {
    const { a, b, conv } = await k.pair()
    const body = sealedText(600)
    for (const bad of [{}, { body: 'x' }, { body: 'not base64 url!' + 'a'.repeat(60) }]) expect(code(await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/packages`, bad))).toBe('400 bad_request')
    const up = await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/packages`, { body })
    expect(up.status, JSON.stringify(up.data)).toBe(201)
    const pkg = up.data.package as string
    // not a message yet: nobody is given it
    expect(code(await k.send(b.pc, 'GET', `/v1/pf/packages/${pkg}`))).toBe('404 not_found')
    // the message needs a package of the sender's, in this conversation, not used before
    expect(code(await k.say(a, conv, { kind: 'asset' }))).toBe('400 bad_request')
    expect(code(await k.say(a, conv, { kind: 'asset', package: 'pkg_000000000000000000000000' }))).toBe('400 bad_request')
    expect(code(await k.say(b, conv, { kind: 'asset', package: pkg }))).toBe('400 bad_request')
    const sent = await k.say(a, conv, { kind: 'asset', package: pkg })
    expect(sent.status, JSON.stringify(sent.data)).toBe(201)
    expect(code(await k.say(a, conv, { kind: 'asset', package: pkg }))).toBe('400 bad_request')
    expect(k.events(b, 'asset')).toBe(1)
    expect((await k.read(b, conv))[0]).toMatchObject({ kind: 'asset', package: pkg })
    expect((await k.send(b.pc, 'GET', `/v1/pf/packages/${pkg}`)).data).toEqual({ package: pkg, conversation: conv, seq: sent.data.seq, by: { handle: a.handle, name: expect.any(String) }, body })
    const out = await k.person()
    expect(code(await k.send(out.pc, 'GET', `/v1/pf/packages/${pkg}`))).toBe('404 not_found')
    expect(code(await k.send(out.pc, 'POST', `/v1/pf/conversations/${conv}/packages`, { body }))).toBe('404 not_found')
    // all the packages one account holds have a limit (3000 characters in this test)
    const second = await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/packages`, { body: sealedText(1500) })
    expect(second.status).toBe(201)
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/packages`, { body: sealedText(600) }))).toBe('409 limit_reached')
    // deleted with its message
    expect((await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${sent.data.seq}/delete`, {})).status).toBe(200)
    expect(code(await k.send(b.pc, 'GET', `/v1/pf/packages/${pkg}`))).toBe('404 not_found')
    expect(k.rows(`SELECT COUNT(*) FROM pf_packages WHERE package_id = '${pkg}'`)).toEqual([[0]])
    // no longer connected: nothing new is shared
    await k.send(a.pc, 'POST', '/v1/pf/connections/remove', { handle: b.handle })
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/packages`, { body: sealedText(100) }))).toBe('403 not_connected')
  })

  it('sharing into a Circle needs a plan that allows it; somebody who joins later is not given what was shared before', async () => {
    const owner = await k.person('hero')
    const free = await k.person()
    const { id, channel } = await k.circle(owner, [free])
    expect(code(await k.send(free.pc, 'POST', `/v1/pf/conversations/${channel}/packages`, { body: sealedText(100) }))).toBe('403 edition_required')
    const up = await k.send(owner.pc, 'POST', `/v1/pf/conversations/${channel}/packages`, { body: sealedText(100) })
    expect(up.status).toBe(201)
    expect((await k.say(owner, channel, { kind: 'asset', package: up.data.package })).status).toBe(201)
    expect((await k.send(free.pc, 'GET', `/v1/pf/packages/${up.data.package}`)).status).toBe(200)
    await new Promise((r) => setTimeout(r, 5))
    const late = await k.person()
    await k.connect(owner, late)
    await k.send(owner.pc, 'POST', `/v1/pf/circles/${id}/invite`, { handle: late.handle })
    expect((await k.send(late.pc, 'POST', `/v1/pf/circles/${id}/accept`, {})).status).toBe(200)
    expect(code(await k.send(late.pc, 'GET', `/v1/pf/packages/${up.data.package}`))).toBe('404 not_found')
    // the Circle is deleted: its packages and tasks go with it
    await k.say(owner, channel, { kind: 'task', assignee: free.handle }, 2).catch(() => undefined)
    expect((await k.send(owner.pc, 'POST', `/v1/pf/circles/${id}/delete`, {})).status).toBe(200)
    expect(k.rows(`SELECT (SELECT COUNT(*) FROM pf_packages WHERE conv_id = '${channel}'), (SELECT COUNT(*) FROM pf_tasks WHERE conv_id = '${channel}')`)).toEqual([[0, 0]])
  })

  it('a public listing: checked when it is sent, limited by plan, found, fetched and counted; nothing is listed that was not sent', async () => {
    const maker = await k.person()
    const reader = await k.person()
    expect((await k.send(reader.pc, 'GET', '/v1/pf/listings?q=stock')).data.listings).toEqual([])
    const ok = { kind: 'app', name: 'Stock counter', summary: 'Counts what is on the shelf', body: pack(PACKAGE) }
    const bad: Record<string, unknown>[] = [
      { ...ok, kind: 'connection' }, { ...ok, name: 'x' }, { ...ok, body: 'short' },
      { ...ok, body: Buffer.from('not gzip at all, but long enough to pass the first look at it').toString('base64') },
      { ...ok, body: pack({ ...PACKAGE, format: 'something/else' }) }, { ...ok, body: pack({ ...PACKAGE, tables: 'none' }) }, { ...ok, body: pack([1, 2, 3]) },
      // small when packed, far too large unpacked
      { ...ok, body: pack({ ...PACKAGE, item: { filler: 'a'.repeat(5_100_000) } }) },
    ]
    for (const b of bad) expect((await k.send(maker.pc, 'POST', '/v1/pf/listings', b)).status, JSON.stringify(b).slice(0, 70)).toBe(400)
    expect(k.rows('SELECT COUNT(*) FROM pf_listings')).toEqual([[0]])
    const made = await k.send(maker.pc, 'POST', '/v1/pf/listings', ok)
    expect(made.status, JSON.stringify(made.data)).toBe(201)
    expect(made.data.listing).toMatchObject({ kind: 'app', name: 'Stock counter', installs: 0, status: 'listed', by: { handle: maker.handle } })
    const id = made.data.listing.id as string
    // the Free plan of this test: one listing
    expect(code(await k.send(maker.pc, 'POST', '/v1/pf/listings', { ...ok, name: 'A second one' }))).toBe('409 limit_reached')
    expect((await k.send(maker.pc, 'GET', '/v1/pf/listings')).data).toMatchObject({ listings: [{ id, status: 'listed' }], limit: 1 })
    // found by name, summary or kind; one person's listings; the package, counted once per fetch by somebody else
    for (const q of ['STOCK', 'shelf', 'app']) expect((await k.send(reader.pc, 'GET', `/v1/pf/listings?q=${q}`)).data.listings, q).toMatchObject([{ id }])
    expect((await k.send(reader.pc, 'GET', '/v1/pf/listings?q=' + encodeURIComponent('%'))).data.listings).toEqual([])
    expect((await k.send(reader.pc, 'GET', `/v1/pf/listings?of=${maker.handle}`)).data.listings).toMatchObject([{ id, name: 'Stock counter' }])
    const got = await k.send(reader.pc, 'GET', `/v1/pf/listings/${id}/package`)
    expect(got.data).toMatchObject({ listing: { id }, body: ok.body })
    await k.send(maker.pc, 'GET', `/v1/pf/listings/${id}/package`)
    expect((await k.send(maker.pc, 'GET', '/v1/pf/listings')).data.listings[0]).toMatchObject({ installs: 1 })
    // changed by its maker only
    expect(code(await k.send(reader.pc, 'POST', `/v1/pf/listings/${id}`, { name: 'Mine now' }))).toBe('404 not_found')
    expect(code(await k.send(reader.pc, 'POST', `/v1/pf/listings/${id}/delete`, {}))).toBe('404 not_found')
    expect((await k.send(maker.pc, 'POST', `/v1/pf/listings/${id}`, { summary: 'Counts the shelf and the store room' })).data.listing).toMatchObject({ summary: 'Counts the shelf and the store room', name: 'Stock counter' })
    expect((await k.send(reader.pc, 'GET', '/v1/pf/listings?q=store+room')).data.listings).toHaveLength(1)
    expect(code(await k.send(maker.pc, 'POST', `/v1/pf/listings/${id}`, { body: 'broken' }))).toBe('400 bad_package')
    // blocked: not there for the other
    await k.send(maker.pc, 'POST', '/v1/pf/blocks', { handle: reader.handle })
    expect((await k.send(reader.pc, 'GET', '/v1/pf/listings?q=stock')).data.listings).toEqual([])
    expect(code(await k.send(reader.pc, 'GET', `/v1/pf/listings/${id}/package`))).toBe('404 not_found')
    // the account goes: so does the listing
    expect((await k.send(maker.pc, 'DELETE', '/v1/pf/account')).status).toBe(200)
    expect(k.rows('SELECT COUNT(*) FROM pf_listings')).toEqual([[0]])
  })

  it('reports: not of one\'s own, one per person, and enough different people hide the listing; taking it down removes it', async () => {
    const maker = await k.person('hero')
    const [r1, r2] = [await k.person(), await k.person()]
    const id = (await k.send(maker.pc, 'POST', '/v1/pf/listings', { kind: 'dashboard', name: 'Sales board', body: pack(PACKAGE) })).data.listing.id as string
    expect(code(await k.send(maker.pc, 'POST', `/v1/pf/listings/${id}/report`, { reason: 'It is mine' }))).toBe('400 bad_request')
    expect(code(await k.send(r1.pc, 'POST', `/v1/pf/listings/${id}/report`, { reason: 'no' }))).toBe('400 bad_request')
    for (let i = 0; i < 2; i++) expect((await k.send(r1.pc, 'POST', `/v1/pf/listings/${id}/report`, { reason: 'This copies my app' })).status).toBe(200)
    expect((await k.send(r2.pc, 'GET', '/v1/pf/listings?q=sales')).data.listings).toHaveLength(1)
    expect((await k.send(r2.pc, 'POST', `/v1/pf/listings/${id}/report`, { reason: 'Misleading description' })).status).toBe(200)
    // hidden: not found, not fetched; its maker still sees it, marked
    expect((await k.send(r2.pc, 'GET', '/v1/pf/listings?q=sales')).data.listings).toEqual([])
    expect(code(await k.send(r2.pc, 'GET', `/v1/pf/listings/${id}/package`))).toBe('404 not_found')
    expect((await k.send(maker.pc, 'GET', '/v1/pf/listings')).data.listings).toMatchObject([{ id, status: 'hidden' }])
    // the reports alone hid it: nobody has looked yet
    expect((await k.send(maker.pc, 'GET', '/v1/pf/listings')).data.listings[0]).not.toHaveProperty('decided')
    expect((await k.send(maker.pc, 'POST', `/v1/pf/listings/${id}`, { name: 'Sales board, better' })).data.listing).toMatchObject({ status: 'hidden' })
    expect((await k.send(maker.pc, 'POST', `/v1/pf/listings/${id}/delete`, {})).data).toEqual({ ok: true })
    expect(k.rows(`SELECT (SELECT COUNT(*) FROM pf_listings WHERE listing_id = '${id}'), (SELECT COUNT(*) FROM pf_reports WHERE ref = '${id}')`)).toEqual([[0, 0]])
  })

  it('a tasks channel of a Circle takes tasks only, and lists every task of the channel to its members', async () => {
    const owner = await k.person('hero')
    const [m1, m2, later] = [await k.person(), await k.person(), await k.person()]
    const { id, channel } = await k.circle(owner, [m1, m2])
    const made = await k.send(owner.pc, 'POST', `/v1/pf/circles/${id}/channels`, { name: 'todo', type: 'tasks' })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    const todo = (made.data.circle.channels as { id: string; name: string }[]).find((c) => c.name === 'todo')!.id
    await k.epoch(owner, todo)
    // a plain message and a shared asset are refused there, without anything being read; the ordinary channel takes them
    const refused = await k.say(m1, todo)
    expect([code(refused), refused.data.error.message]).toEqual(['400 bad_request', 'This channel takes tasks only.'])
    const pkg = (await k.send(owner.pc, 'POST', `/v1/pf/conversations/${todo}/packages`, { body: sealedText(80) })).data.package as string
    expect(code(await k.say(owner, todo, { kind: 'asset', package: pkg }))).toBe('400 bad_request')
    expect(code(await k.say(m1, todo, { kind: 'memo' }))).toBe('400 bad_request')
    expect(code(await k.say(m1, channel))).toBe('201 ok')
    // tasks are taken, from any member for any other
    const t1 = (await k.say(owner, todo, { kind: 'task', assignee: m1.handle })).data.seq as number
    const t2 = (await k.say(m1, todo, { kind: 'task', assignee: m2.handle })).data.seq as number
    expect([t1, t2]).toEqual([1, 2])
    expect((await k.read(m2, todo)).map((m) => m.kind)).toEqual(['task', 'task'])
    expect((await k.status(m1, todo, t1, 'done')).data).toMatchObject({ status: 'done' })
    // the list of the channel: every task, also the ones that are neither for me nor from me
    const list = async (p: Person) => k.send(p.pc, 'GET', `/v1/pf/conversations/${todo}/tasks`)
    const seen = (await list(m2)).data.tasks as { seq: number; status: string; mine: boolean; from: { handle: string }; to: { handle: string }; message: { kind: string } }[]
    expect(seen.map((t) => [t.seq, t.status, t.mine, t.from.handle, t.to.handle, t.message.kind]).sort()).toEqual([[1, 'done', false, owner.handle, m1.handle, 'task'], [2, 'open', true, m1.handle, m2.handle, 'task']])
    expect(await k.tasks(m2)).toHaveLength(1) // "my tasks" is still only what is for me or from me
    // nobody outside, and nothing from before somebody joined
    const outsider = await k.person()
    expect(code(await list(outsider))).toBe('404 not_found')
    await k.connect(owner, later)
    await k.send(owner.pc, 'POST', `/v1/pf/circles/${id}/invite`, { handle: later.handle })
    expect((await k.send(later.pc, 'POST', `/v1/pf/circles/${id}/accept`, {})).status).toBe(200)
    expect((await list(later)).data.tasks).toEqual([])
  })

  it('in an archived Circle a task no longer changes', async () => {
    const owner = await k.person('hero')
    const m1 = await k.person()
    const { id, channel } = await k.circle(owner, [m1])
    const seq = (await k.say(owner, channel, { kind: 'task', assignee: m1.handle })).data.seq as number
    expect((await k.send(owner.pc, 'POST', `/v1/pf/circles/${id}/archive`, {})).status).toBe(200)
    expect(code(await k.status(m1, channel, seq, 'done'))).toBe('409 archived')
    expect(code(await k.status(owner, channel, seq, 'cancelled'))).toBe('409 archived')
    expect(code(await k.say(owner, channel, { kind: 'task', assignee: m1.handle }))).toBe('403 not_connected')
    expect(await k.tasks(m1)).toMatchObject([{ status: 'open' }])
    expect((await k.send(owner.pc, 'POST', `/v1/pf/circles/${id}/unarchive`, {})).status).toBe(200)
    expect((await k.status(m1, channel, seq, 'done')).data).toMatchObject({ status: 'done' })
  })
})
