/**
 * PA Studio, the community on the computer (package C5), end to end: a real Personal install (Hero edition) gives
 * and gets tasks, shares one of its own templates and takes one, and makes a template public, with another person
 * who talks to the real PHP gateway directly, using the same sealing code.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/community
 * A task for me becomes one of my own Tasks, once, and finishing it there tells the sender. What is shared is sealed;
 * what came from somebody else is not shared on; nothing reaches the gateway readable unless it was made public.
 * Skipped without php or the database.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startCloudSync } from '../cloud/index.ts'
import { deviceIdOf, type DeviceKey } from '../cloud/gateway-sign.ts'
import { gatewayKit, havePhp, sleep, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startCommunity, stopCommunity } from './index.ts'
import { MIN_READ_GAP_MS } from './conversations.ts'
import { SHARED_FILE_NAME } from './share.ts'
import { newBoxKey, newClientId, openKey, openMessage, sealMessage, signBoxKey, type BoxKey } from './seal.ts'

// each test talks to a real PHP server and a whole install: slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/community share integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
interface Other { pc: DeviceKey; box: BoxKey; id: string; handle: string; device: string }
interface Sealed { seq: number; sender: string; clientId: string; epoch: number; body: string; kind: string; package?: string; task?: { status: string } }

describe.skipIf(!PG_URL || !havePhp)('PA Studio: tasks, shared assets and public templates through the computer, against the PHP gateway', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  const k = gatewayKit(() => gw)
  let asha = ''
  let ravi: Other
  let conv = ''
  let key: Buffer
  let tableTemplate = ''
  let taken = ''

  const sayAs = async (o: Other, content: unknown, extra: Record<string, unknown> = {}): Promise<number> => {
    const clientId = newClientId()
    const r = await k.send(o.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: 1, body: sealMessage(key, { conversation: conv, sender: o.id, epoch: 1, clientId }, content), ...extra })
    expect(r.status, JSON.stringify(r.data)).toBe(201)
    return r.data.seq as number
  }
  const rawRead = async (o: Other) => (await k.read(await k.ticket(o.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages as Sealed[]
  const open = <T>(m: Sealed) => openMessage<T>(key, { conversation: conv, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body)
  const messages = async () => {
    await sleep(MIN_READ_GAP_MS + 50)
    return (await h.admin.get(`/personal/community/conversations/${conv}/messages?after=0`)).data.messages as { seq: number; kind?: string; task?: { title: string; status: string }; asset?: Record<string, unknown>; text: string | null }[]
  }
  const activity = async (id: string) => (await h.admin.post('/query', { plan: { version: 2, table: 'Activities', filter: { col: 'id', op: 'eq', value: id } } })).data.rows[0] as Record<string, unknown> | undefined
  const rows = (statement: string): unknown[][] => JSON.parse(k.sql(statement) || '[]') as unknown[][]
  const stored = () => fs.readFileSync(gw.databaseFile).toString('latin1')
  /** ravi shares a package of his own making into the conversation */
  const shareAs = async (o: Other, pkg: unknown): Promise<number> => {
    const pkgKey = randomBytes(32)
    const sealed = sealMessage(pkgKey, { conversation: conv, sender: o.id, epoch: 0, clientId: 'package' }, { z: gzipSync(Buffer.from(JSON.stringify(pkg))).toString('base64') })
    const up = await k.send(o.pc, 'POST', `/v1/pf/conversations/${conv}/packages`, { body: sealed })
    expect(up.status, JSON.stringify(up.data)).toBe(201)
    return sayAs(o, { t: 'Shared', asset: { name: 'Meeting notes', kind: 'note', description: '', contains: ['Note'], bytes: sealed.length, key: pkgKey.toString('base64url') } }, { kind: 'asset', package: up.data.package })
  }
  const NOTE = { kind: 'note', name: 'Meeting notes', description: 'How we run the weekly meeting', definition: { format: 'appbuilder/own-template', formatVersion: 1, tables: [], item: { subject: 'Weekly meeting', body: '<p>Agenda first</p>' } } }

  beforeAll(async () => {
    p = await startPersonalHarness('community5', 'hero', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'rate_ticket' => 100000`], { licencePublicKey: p.licencePublicKey, ownKeyToo: true })
    startCloudSync(h.app.services, { fetch: gw.fetch, localOrigin: h.base, pollMs: 0 })
    startCommunity(h.app.services, { pulseMs: 0 })
    // asha joins, ravi exists, they are connected and have a conversation with its key
    const j = await h.admin.post('/personal/community/join', { handle: 'asha_rao', name: 'Asha Rao' })
    expect(j.status, JSON.stringify(j.data)).toBe(200)
    asha = j.data.account.id
    const { pc } = await k.computer('personal-hero')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle: 'ravi_k', name: 'Ravi Kumar' })
    const box = newBoxKey()
    await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })
    ravi = { pc, box, id: r.data.account.id as string, handle: 'ravi_k', device: deviceIdOf(pc.publicKey) }
    await h.admin.post('/personal/community/connections', { handle: 'ravi_k' })
    await k.send(ravi.pc, 'POST', '/v1/pf/connections/accept', { handle: 'asha_rao' })
    conv = (await h.admin.post('/personal/community/conversations', { handle: 'ravi_k' })).data.conversation.id
    const st = (await k.send(ravi.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    key = openKey(ravi.box, st.mine, { conversation: conv, epoch: 1, device: ravi.device })
  }, 180_000)
  afterAll(async () => {
    if (h) stopCommunity(h.app.services)
    gw?.stop()
    await p?.close()
  }, 120_000)

  it('a task for somebody else is a sealed message; how it stands comes back', async () => {
    for (const body of [{ title: 'No one' }, { assignee: 'ravi_k' }, { assignee: 'ravi_k', title: 'x', due: 'someday' }]) expect((await h.admin.post(`/personal/community/conversations/${conv}/tasks`, body)).status, JSON.stringify(body)).toBe(400)
    const sent = await h.admin.post(`/personal/community/conversations/${conv}/tasks`, { assignee: '@ravi_k', title: 'Send the stock list', details: 'The one for March', due: '2027-01-15' })
    expect(sent.status, JSON.stringify(sent.data)).toBe(200)
    const seq = sent.data.seq as number
    const got = (await rawRead(ravi)).find((m) => m.seq === seq)!
    expect(got).toMatchObject({ kind: 'task', task: { assignee: ravi.id, status: 'open' } })
    expect(open<{ task: { title: string; details: string; due: string } }>(got).task).toEqual({ title: 'Send the stock list', details: 'The one for March', due: '2027-01-15T00:00:00.000Z' })
    expect(stored().includes('Send the stock list')).toBe(false)
    expect((await messages()).find((m) => m.seq === seq)).toMatchObject({ kind: 'task', task: { title: 'Send the stock list', status: 'open' } })
    // not mine to finish; ravi finishes it; the sender sees it, and no task of my own was made for it
    const no = await h.admin.post(`/personal/community/conversations/${conv}/messages/${seq}/status`, { status: 'done' })
    expect([no.status, code(no)]).toEqual([403, 'denied'])
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${seq}/status`, { status: 'done' })).status).toBe(200)
    const list = await h.admin.get('/personal/community/tasks')
    expect(list.status, JSON.stringify(list.data)).toBe(200)
    expect(list.data.tasks).toMatchObject([{ conversation: conv, seq, status: 'done', mine: false, title: 'Send the stock list', to: { handle: 'ravi_k' }, localTask: null }])
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages/${seq}/status`, { status: 'cancelled' })).data).toMatchObject({ status: 'cancelled' })
  })

  it('a task for me becomes one of my own Tasks, once; finishing it there tells the sender; a cancelled one is cancelled here', async () => {
    const seq = await sayAs(ravi, { t: 'Task', task: { title: 'Review the billing app', details: 'Before Friday', due: '2027-02-01T10:00:00.000Z' } }, { kind: 'task', assignee: 'asha_rao' })
    const first = await h.admin.get('/personal/community/tasks')
    const mine = (first.data.tasks as { seq: number; mine: boolean; localTask: string | null; title: string; from: { handle: string } }[]).find((t) => t.seq === seq)!
    expect(mine).toMatchObject({ mine: true, title: 'Review the billing app', from: { handle: 'ravi_k' } })
    expect(mine.localTask).toBeTruthy()
    const local = await activity(mine.localTask!)
    expect(local).toMatchObject({ Type: 'Task', Subject: 'Review the billing app', Status: 'Open' })
    expect(String(local!.Description)).toContain('Before Friday')
    expect(String(local!.Description)).toContain('From @ravi_k (Ravi Kumar)')
    expect(String(local!.DueOn)).toContain('2027-02-01')
    // asked again: the same task, not a second one
    const again = await h.admin.get('/personal/community/tasks')
    expect(again.data.tasks.find((t: { seq: number }) => t.seq === seq).localTask).toBe(mine.localTask)
    expect((await h.admin.post('/query', { plan: { version: 2, table: 'Activities', filter: { col: 'Subject', op: 'eq', value: 'Review the billing app' } } })).data.rows).toHaveLength(1)
    // finished in my own Tasks: the next look tells the sender
    expect((await h.admin.patch(`/data/Activities/rows/${mine.localTask}`, { changes: { Status: 'Done' } })).status).toBe(200)
    expect((await h.admin.get('/personal/community/tasks')).data.tasks.find((t: { seq: number }) => t.seq === seq)).toMatchObject({ status: 'done' })
    expect((await k.send(ravi.pc, 'GET', '/v1/pf/tasks')).data.tasks.find((t: { seq: number }) => t.seq === seq)).toMatchObject({ status: 'done', mine: false })
    // a second one, cancelled by its sender after it arrived here
    const two = await sayAs(ravi, { t: 'Task', task: { title: 'Call the supplier', details: '', due: null } }, { kind: 'task', assignee: 'asha_rao' })
    const here = (await h.admin.get('/personal/community/tasks')).data.tasks.find((t: { seq: number }) => t.seq === two).localTask as string
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${two}/status`, { status: 'cancelled' })).status).toBe(200)
    await h.admin.get('/personal/community/tasks')
    expect(await activity(here)).toMatchObject({ Status: 'Cancelled' })
    // one that was cancelled before this computer saw it never becomes a task here
    const three = await sayAs(ravi, { t: 'Task', task: { title: 'Never mind', details: '', due: null } }, { kind: 'task', assignee: 'asha_rao' })
    await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${three}/status`, { status: 'cancelled' })
    expect((await h.admin.get('/personal/community/tasks')).data.tasks.find((t: { seq: number }) => t.seq === three)).toMatchObject({ status: 'cancelled', localTask: null })
  })

  it('one of my own templates is shared sealed: the other opens it with the key from the message; a draft is not shared', async () => {
    const table = await h.admin.post('/tables', { displayName: 'Shelf Counts Zq', name: 'ShelfCountsZq', columns: [{ displayName: 'Item', type: 'text' }, { displayName: 'Counted', type: 'number' }] })
    expect(table.status, JSON.stringify(table.data)).toBe(200)
    await h.admin.post('/data/ShelfCountsZq/rows', { values: { Item: 'A row that must not travel' } })
    const draft = await h.admin.post('/templates/own', { kind: 'table', sourceId: table.data.id, name: 'Shelf count table' })
    expect(draft.status, JSON.stringify(draft.data)).toBe(200)
    tableTemplate = draft.data.template.id
    const early = await h.admin.post(`/personal/community/conversations/${conv}/assets`, { templateId: tableTemplate })
    expect([early.status, code(early)]).toEqual([409, 'conflict'])
    expect((await h.admin.post(`/personal/community/conversations/${conv}/assets`, { templateId: 'utpl_nothing' })).status).toBe(404)
    await h.admin.patch(`/templates/own/${tableTemplate}`, { status: 'published' })
    const sent = await h.admin.post(`/personal/community/conversations/${conv}/assets`, { templateId: tableTemplate })
    expect(sent.status, JSON.stringify(sent.data)).toBe(200)
    // ravi: the message names the package; the key is inside the sealed text; the package opens to the definition
    const m = (await rawRead(ravi)).find((x) => x.seq === sent.data.seq)!
    expect(m).toMatchObject({ kind: 'asset', package: sent.data.package })
    const content = open<{ asset: { name: string; kind: string; key: string; contains: string[] } }>(m)
    expect(content.asset).toMatchObject({ name: 'Shelf count table', kind: 'table' })
    const got = (await k.send(ravi.pc, 'GET', `/v1/pf/packages/${m.package}`)).data
    const inner = openMessage<{ z: string }>(Buffer.from(content.asset.key, 'base64url'), { conversation: conv, sender: asha, epoch: 0, clientId: 'package' }, got.body)
    const pkg = JSON.parse(gunzipSync(Buffer.from(inner.z, 'base64')).toString('utf8'))
    expect(pkg).toMatchObject({ kind: 'table', name: 'Shelf count table', definition: { format: 'appbuilder/own-template', formatVersion: 1 } })
    expect(JSON.stringify(pkg)).toContain('ShelfCountsZq')
    expect(JSON.stringify(pkg)).not.toContain('must not travel')
    // the gateway holds nothing it can read; the screens never get the key
    expect(stored().includes('ShelfCountsZq')).toBe(false)
    const shown = (await messages()).find((x) => x.seq === sent.data.seq)!
    expect(shown).toMatchObject({ kind: 'asset', asset: { name: 'Shelf count table', kind: 'table', package: sent.data.package } })
    expect(JSON.stringify(shown)).not.toContain(content.asset.key)
    expect((await h.admin.get('/personal/community/sharing')).data.templates[tableTemplate]).toEqual({ listing: null, shared: 1 })
    // my own: nothing to take
    const own = await h.admin.post(`/personal/community/conversations/${conv}/messages/${sent.data.seq}/take`, {})
    expect([own.status, code(own)]).toEqual([409, 'conflict'])
  })

  it('what somebody shared becomes a template here that says who it came from, can be used, and is not shared on', async () => {
    const seq = await shareAs(ravi, NOTE)
    const take = await h.admin.post(`/personal/community/conversations/${conv}/messages/${seq}/take`, {})
    expect(take.status, JSON.stringify(take.data)).toBe(200)
    expect(take.data.template).toMatchObject({ kind: 'note', name: 'Meeting notes', status: 'published', origin: { from: 'ravi_k', name: 'Ravi Kumar', via: 'conversation' } })
    taken = take.data.template.id
    expect((await h.admin.get('/templates/own')).data.items.find((t: { id: string }) => t.id === taken)).toMatchObject({ origin: { from: 'ravi_k' } })
    const used = await h.admin.post(`/templates/own/${taken}/use`, {})
    expect(used.status, JSON.stringify(used.data)).toBe(200)
    expect(await activity(used.data.created.id)).toMatchObject({ Type: 'Note', Body: '<p>Agenda first</p>' })
    // taken a second time: a second template with a name of its own
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages/${seq}/take`, {})).data.template).toMatchObject({ name: 'Meeting notes (2)' })
    // not mine to pass on or to make public
    for (const r of [await h.admin.post(`/personal/community/conversations/${conv}/assets`, { templateId: taken }), await h.admin.post('/personal/community/listings', { templateId: taken })]) {
      expect([r.status, code(r)]).toEqual([403, 'denied'])
      expect(r.data.error.message).toContain('@ravi_k')
    }
    // a package of the wrong shape, an ordinary message, a message that is not there
    const bad = await shareAs(ravi, { kind: 'connection', name: 'Their database', definition: NOTE.definition })
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages/${bad}/take`, {})).status).toBe(422)
    const text = await sayAs(ravi, { t: 'Just words' })
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages/${text}/take`, {})).status).toBe(404)
    expect((await h.admin.post(`/personal/community/conversations/${conv}/messages/9999/take`, {})).status).toBe(404)
  })

  it('private until made public: then it is found and installed by others, reported, and taken down again', async () => {
    // nothing of this computer's templates is listed, though two were shared privately
    expect(rows('SELECT COUNT(*) FROM pf_listings')).toEqual([[0]])
    const made = await h.admin.post('/personal/community/listings', { templateId: tableTemplate, summary: 'Count what is on the shelf' })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    expect(made.data.listing).toMatchObject({ kind: 'table', name: 'Shelf count table', summary: 'Count what is on the shelf', status: 'listed', by: { handle: 'asha_rao' } })
    const id = made.data.listing.id as string
    const twice = await h.admin.post('/personal/community/listings', { templateId: tableTemplate })
    expect([twice.status, code(twice)]).toEqual([409, 'conflict'])
    expect((await h.admin.get('/personal/community/sharing')).data).toMatchObject({ limit: 10, templates: { [tableTemplate]: { shared: 1, listing: { id, status: 'listed', installs: 0 } } } })
    // somebody else finds it and gets the readable package: the definition, never rows
    expect((await k.send(ravi.pc, 'GET', '/v1/pf/listings?q=shelf')).data.listings).toMatchObject([{ id }])
    const body = (await k.send(ravi.pc, 'GET', `/v1/pf/listings/${id}/package`)).data.body as string
    const def = gunzipSync(Buffer.from(body, 'base64')).toString('utf8')
    expect(def).toContain('ShelfCountsZq')
    expect(def).not.toContain('must not travel')
    // the words change; the package is sent again from the template as it is now
    expect((await h.admin.post(`/personal/community/listings/${id}/update`, { summary: 'Counts the shelf', templateId: tableTemplate })).data.listing).toMatchObject({ summary: 'Counts the shelf' })

    // ravi's listing: found here, installed as a template that says where it came from, reported
    const theirs = (await k.send(ravi.pc, 'POST', '/v1/pf/listings', { kind: 'note', name: 'Weekly meeting notes', summary: 'An agenda', body: gzipSync(Buffer.from(JSON.stringify(NOTE.definition))).toString('base64') })).data.listing.id as string
    expect((await h.admin.get('/personal/community/listings?q=weekly')).data.listings).toMatchObject([{ id: theirs, by: { handle: 'ravi_k' } }])
    expect((await h.admin.get('/personal/community/listings?of=ravi_k')).data.listings).toHaveLength(1)
    const inst = await h.admin.post(`/personal/community/listings/${theirs}/install`, {})
    expect(inst.status, JSON.stringify(inst.data)).toBe(200)
    expect(inst.data.template).toMatchObject({ kind: 'note', name: 'Weekly meeting notes', origin: { from: 'ravi_k', via: 'listing' } })
    expect((await h.admin.post(`/personal/community/listings/${theirs}/report`, { reason: 'This is copied from somewhere' })).data).toEqual({ ok: true })
    expect((await h.admin.post(`/personal/community/listings/${theirs}/report`, { reason: 'x' })).status).toBe(400)
    expect((await h.admin.post(`/personal/community/listings/${theirs}/explode`, {})).status).toBe(404)
    // a public template that is deleted here does not stay public
    const gone = (await h.admin.post('/templates/own', { kind: 'table', sourceId: (await h.admin.get('/templates/own')).data.items.find((t: { id: string }) => t.id === tableTemplate).sourceId, name: 'Soon deleted', status: 'published' })).data.template.id as string
    const goneListing = (await h.admin.post('/personal/community/listings', { templateId: gone })).data.listing.id as string
    expect((await h.admin.req('DELETE', `/templates/own/${gone}`)).status).toBe(200)
    expect((await h.admin.get('/personal/community/sharing')).data.listings.map((l: { id: string }) => l.id)).toEqual([id])
    expect(rows(`SELECT COUNT(*) FROM pf_listings WHERE listing_id = '${goneListing}'`)).toEqual([[0]])
    // taken down: gone at the gateway, private again here
    expect((await h.admin.post(`/personal/community/listings/${id}/delete`, {})).data).toEqual({ ok: true })
    expect((await k.send(ravi.pc, 'GET', '/v1/pf/listings?q=shelf')).data.listings).toEqual([])
    expect((await h.admin.get('/personal/community/sharing')).data.templates[tableTemplate]).toEqual({ listing: null, shared: 1 })
    expect(stored().includes('ShelfCountsZq')).toBe(false)
  })

  it('"use while a member": the term travels sealed, is remembered with the taken template, and the template goes when I am no longer in the Circle', async () => {
    // ravi's Circle; asha is invited and accepts on this computer, which makes the channel's key
    const made = await k.send(ravi.pc, 'POST', '/v1/pf/circles', { name: 'Shelf makers' })
    expect(made.status, JSON.stringify(made.data)).toBe(201)
    const circle = made.data.circle.id as string
    const channel = made.data.circle.channels[0].id as string
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/circles/${circle}/invite`, { handle: 'asha_rao' })).status).toBe(200)
    expect((await h.admin.post(`/personal/community/circles/${circle}/accept`, {})).status).toBe(200)
    const st = (await k.send(ravi.pc, 'GET', `/v1/pf/conversations/${channel}/keys`)).data
    const chKey = openKey(ravi.box, st.mine, { conversation: channel, epoch: 1, device: ravi.device })
    /** ravi shares the note into a conversation; `asset`: what he writes beside the usual fields */
    const shareInto = async (into: string, withKey: Buffer, asset: Record<string, unknown>): Promise<number> => {
      const pkgKey = randomBytes(32)
      const sealed = sealMessage(pkgKey, { conversation: into, sender: ravi.id, epoch: 0, clientId: 'package' }, { z: gzipSync(Buffer.from(JSON.stringify({ ...NOTE, name: 'Shelf rules' }))).toString('base64') })
      const up = await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${into}/packages`, { body: sealed })
      expect(up.status, JSON.stringify(up.data)).toBe(201)
      const clientId = newClientId()
      const content = { t: 'Shared', asset: { name: 'Shelf rules', kind: 'note', description: '', contains: ['Note'], bytes: sealed.length, key: pkgKey.toString('base64url'), ...asset } }
      const r = await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${into}/messages`, { clientId, epoch: 1, body: sealMessage(withKey, { conversation: into, sender: ravi.id, epoch: 1, clientId }, content), kind: 'asset', package: up.data.package })
      expect(r.status, JSON.stringify(r.data)).toBe(201)
      return r.data.seq as number
    }
    const ownIds = async () => ((await h.admin.get('/templates/own')).data.items as { id: string }[]).map((t) => t.id)
    const take = (into: string, seq: number) => h.admin.post(`/personal/community/conversations/${into}/messages/${seq}/take`, {})

    // my own sharing: the term is "copy" or "member", and "member" only in a channel of a Circle I am in
    const post = (into: string, body: Record<string, unknown>) => h.admin.post(`/personal/community/conversations/${into}/assets`, { templateId: tableTemplate, ...body })
    for (const [into, body] of [[channel, { term: 'forever' }], [conv, { term: 'member', circle }], [channel, { term: 'member' }], [channel, { term: 'member', circle: 'cir_000000000000000000000000' }]] as const) {
      const r = await post(into, body)
      expect([r.status, code(r)], JSON.stringify(body)).toEqual([400, 'invalid'])
    }
    const sent = await post(channel, { term: 'member', circle })
    expect(sent.status, JSON.stringify(sent.data)).toBe(200)
    const raw = ((await k.read(await k.ticket(ravi.pc), `/v1/pf/conversations/${channel}/messages?after=0`)).data.messages as Sealed[]).find((m) => m.seq === sent.data.seq)!
    const opened = openMessage<{ t: string; asset: Record<string, unknown> }>(chKey, { conversation: channel, sender: raw.sender, epoch: raw.epoch, clientId: raw.clientId }, raw.body)
    expect(opened.asset).toMatchObject({ name: 'Shelf count table', term: 'member', circle, circleName: 'Shelf makers' })
    expect(opened.t).toBe('Shared: Shelf count table (to use while a member of Shelf makers)')
    // the gateway knows a package was shared, not under which term
    expect(JSON.stringify(rows(`SELECT kind, ref FROM pf_messages WHERE conv_id = '${channel}' AND seq = ${sent.data.seq}`))).not.toContain('member')
    // "copy" stays what it was: nothing about a term is written
    const copy = await post(channel, { term: 'copy' })
    const rawCopy = ((await k.read(await k.ticket(ravi.pc), `/v1/pf/conversations/${channel}/messages?after=0`)).data.messages as Sealed[]).find((m) => m.seq === copy.data.seq)!
    expect(openMessage<{ asset: Record<string, unknown> }>(chKey, { conversation: channel, sender: rawCopy.sender, epoch: rawCopy.epoch, clientId: rawCopy.clientId }, rawCopy.body).asset.term).toBeUndefined()

    // taking: a term that names a Circle is honoured only in a channel of that Circle
    const inDm = await take(conv, await shareInto(conv, key, { term: 'member', circle }))
    expect([inDm.status, code(inDm)]).toEqual([409, 'conflict'])
    const unknown = await take(channel, await shareInto(channel, chKey, { term: 'lease' }))
    expect([unknown.status, code(unknown)]).toEqual([409, 'conflict'])
    const kept = await take(channel, await shareInto(channel, chKey, {}))
    expect(kept.status, JSON.stringify(kept.data)).toBe(200)
    expect(kept.data.term).toBeUndefined()
    const got = await take(channel, await shareInto(channel, chKey, { term: 'member', circle, circleName: 'Something else' }))
    expect(got.status, JSON.stringify(got.data)).toBe(200)
    expect(got.data).toMatchObject({ term: 'member', circle: { id: circle, name: 'Shelf makers' }, template: { kind: 'note', origin: { from: 'ravi_k', via: 'conversation' } } })
    const lent = got.data.template.id as string
    const file = path.join(h.app.services.config.workspaceDir, SHARED_FILE_NAME)
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).terms).toMatchObject({ [lent]: { circle, circleName: 'Shelf makers', from: 'ravi_k', conversation: channel } })
    // something is made from it; while I am a member nothing happens to it
    const used = await h.admin.post(`/templates/own/${lent}/use`, {})
    expect(used.status, JSON.stringify(used.data)).toBe(200)
    const first = await h.admin.get('/personal/community/sharing')
    expect(first.data.terms).toMatchObject({ [lent]: { circle, circleName: 'Shelf makers', from: 'ravi_k' } })
    expect(first.data.notices).toEqual([])
    expect(await ownIds()).toEqual(expect.arrayContaining([lent, kept.data.template.id, taken]))

    // removed from the Circle: the next look after the tasks takes the template away, and only that one
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/circles/${circle}/remove`, { handle: 'asha_rao' })).status).toBe(200)
    expect((await h.admin.get('/personal/community/tasks')).status).toBe(200)
    const ids = await ownIds()
    expect(ids).not.toContain(lent)
    expect(ids).toEqual(expect.arrayContaining([kept.data.template.id, taken, tableTemplate]))
    // what was already made from it stays
    expect(await activity(used.data.created.id)).toMatchObject({ Type: 'Note' })
    const after = await h.admin.get('/personal/community/sharing')
    expect(after.data.terms).toEqual({})
    expect(after.data.notices).toHaveLength(1)
    expect(after.data.notices[0].text).toBe('"Shelf rules (2)" was removed from your templates. @ravi_k shared it to use while you are a member of Shelf makers, and you are no longer a member. What you already made from it stays.')
    // asked again: nothing more happens; read: the line goes
    expect((await h.admin.get('/personal/community/sharing')).data.notices).toHaveLength(1)
    expect((await h.admin.post('/personal/community/sharing/seen', {})).data).toEqual({ ok: true })
    expect((await h.admin.get('/personal/community/sharing')).data.notices).toEqual([])
  })

  it('leaving the community removes the record of what was shared', async () => {
    const file = path.join(h.app.services.config.workspaceDir, SHARED_FILE_NAME)
    expect(fs.existsSync(file)).toBe(true)
    expect((await h.admin.req('DELETE', '/personal/community')).status).toBe(200)
    expect(fs.existsSync(file)).toBe(false)
    expect(code(await h.admin.get('/personal/community/tasks'))).toBe('community_not_joined')
  })
})
