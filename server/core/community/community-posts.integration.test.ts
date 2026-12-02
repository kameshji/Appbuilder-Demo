/**
 * PA Studio, the community on the computer (package C6), end to end: a real Personal install posts, sets a photo,
 * likes, comments and reports, with another person who talks to the real PHP gateway directly, and the owner's
 * commands read and work the queue.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/community
 * A report made here reaches the owner's queue; a reported message arrives there with the text this computer opened,
 * not with words a screen sent; a suspended account is told so. Skipped without php or the database.
 */
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startCloudSync } from '../cloud/index.ts'
import { deviceIdOf, newDeviceKey, signRequest, type DeviceKey } from '../cloud/gateway-sign.ts'
import { gatewayKit, havePhp, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startCommunity, stopCommunity } from './index.ts'
import { newBoxKey, newClientId, openKey, sealMessage, signBoxKey } from './seal.ts'

// each test talks to a real PHP server and a whole install: slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/community posts integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
/** a 1 x 1 PNG */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const admin = newDeviceKey()

describe.skipIf(!PG_URL || !havePhp)('PA Studio: posts, pictures and reports through the computer, and the owner\'s queue', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  const k = gatewayKit(() => gw)
  let ravi: { pc: DeviceKey; id: string }
  let theirs = ''

  const owner = async (b: object): Promise<{ status: number; body: any }> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const text = JSON.stringify(b)
    const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
    const r = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
    return { status: r.status, body: await r.json() }
  }

  beforeAll(async () => {
    p = await startPersonalHarness('community6', 'hero', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'rate_ticket' => 100000`, `'admin_public_keys' => ['${admin.publicKey}']`], { licencePublicKey: p.licencePublicKey, ownKeyToo: true })
    startCloudSync(h.app.services, { fetch: gw.fetch, localOrigin: h.base, pollMs: 0 })
    startCommunity(h.app.services, { pulseMs: 0 })
    expect((await h.admin.post('/personal/community/join', { handle: 'asha_rao', name: 'Asha Rao' })).status).toBe(200)
    const { pc } = await k.computer('personal-hero')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle: 'ravi_k', name: 'Ravi Kumar' })
    ravi = { pc, id: r.data.account.id as string }
    await h.admin.post('/personal/community/connections', { handle: 'ravi_k' })
    await k.send(ravi.pc, 'POST', '/v1/pf/connections/accept', { handle: 'asha_rao' })
  }, 180_000)
  afterAll(async () => {
    if (h) stopCommunity(h.app.services)
    gw?.stop()
    await p?.close()
  }, 120_000)

  it('a profile photo: checked at the gateway, kept with the profile, given to the screens as data only', async () => {
    for (const image of ['not base64 !!', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')]) expect((await h.admin.post('/personal/community/photo', { image })).status, image.slice(0, 20)).toBe(400)
    const set = await h.admin.post('/personal/community/photo', { image: PNG })
    expect(set.status, JSON.stringify(set.data)).toBe(200)
    const id = set.data.photo as string
    expect((await h.admin.get('/personal/community')).data.profile).toMatchObject({ photo: id })
    expect((await h.admin.get(`/personal/community/pictures/${id}`)).data).toEqual({ mime: 'image/png', data: PNG })
    expect((await k.send(ravi.pc, 'GET', '/v1/pf/people/asha_rao')).data.person).toMatchObject({ photo: id })
    expect((await h.admin.get('/personal/community/pictures/nonsense')).status).toBe(404)
    expect((await h.admin.post('/personal/community/photo', { image: null })).data).toEqual({ photo: null })
    expect((await h.admin.get('/personal/community')).data.profile).toMatchObject({ photo: null })
  })

  it('posting with a link and a picture; the feed; likes and comments, and the notice for a comment', async () => {
    for (const body of [{ body: '' }, { body: 'Look', link: 'http://example.com' }, { body: 'Look', image: 'not a picture' }]) expect((await h.admin.post('/personal/community/posts', body)).status, JSON.stringify(body)).toBe(400)
    const made = await h.admin.post('/personal/community/posts', { body: 'Our stock app is ready', link: 'https://example.com/stock', image: PNG, visibility: 'connections' })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    expect(made.data.post).toMatchObject({ body: 'Our stock app is ready', link: 'https://example.com/stock', visibility: 'connections', mine: true, by: { handle: 'asha_rao' } })
    const mine = made.data.post.id as string
    expect((await h.admin.get(`/personal/community/pictures/${made.data.post.image}`)).data).toMatchObject({ mime: 'image/png' })
    // the connection sees it, likes it and comments; this computer learns of the comment with a notice
    expect((await k.send(ravi.pc, 'GET', '/v1/pf/feed')).data.posts).toMatchObject([{ id: mine }])
    await k.send(ravi.pc, 'POST', `/v1/pf/posts/${mine}/like`, {})
    expect((await k.send(ravi.pc, 'POST', `/v1/pf/posts/${mine}/comments`, { body: 'Well done' })).status).toBe(201)
    const check = await h.admin.post('/personal/community/check')
    expect(check.data.events[0]).toMatchObject({ kind: 'post', ref: mine })
    const seen = await h.admin.get(`/personal/community/posts/${mine}`)
    expect(seen.data).toMatchObject({ post: { likes: 1, comments: 1 }, comments: [{ body: 'Well done', by: { handle: 'ravi_k' }, canDelete: true }] })
    expect((await h.admin.post(`/personal/community/comments/${seen.data.comments[0].id}/delete`, {})).status).toBe(200)
    // the other person's post in my feed; like, unlike, comment; one person's posts
    theirs = (await k.send(ravi.pc, 'POST', '/v1/pf/posts', { body: 'Miracle cure, call now' })).data.post.id as string
    expect((await h.admin.get('/personal/community/feed')).data.posts.map((x: { id: string }) => x.id)).toEqual([theirs, mine])
    expect((await h.admin.get('/personal/community/feed?scope=public')).data.posts.map((x: { id: string }) => x.id)).toEqual([theirs])
    expect((await h.admin.post(`/personal/community/posts/${theirs}/like`, {})).data).toEqual({ likes: 1, liked: true })
    expect((await h.admin.post(`/personal/community/posts/${theirs}/unlike`, {})).data).toEqual({ likes: 0, liked: false })
    expect((await h.admin.post(`/personal/community/posts/${theirs}/comments`, { body: 'Is this real?' })).status).toBe(200)
    expect((await h.admin.get('/personal/community/posts?of=ravi_k')).data.posts).toHaveLength(1)
    expect((await h.admin.post(`/personal/community/posts/${theirs}/explode`, {})).status).toBe(404)
    const notMine = await h.admin.post(`/personal/community/posts/${theirs}/delete`, {})
    expect(notMine.status).toBe(404)
    expect((await h.admin.post(`/personal/community/posts/${mine}/delete`, {})).status).toBe(200)
  })

  it('a report made here reaches the owner\'s queue; a reported message arrives with the text this computer opened', async () => {
    for (const body of [{ kind: 'post', ref: theirs, reason: 'no' }, { kind: 'planet', ref: theirs, reason: 'It is a scam' }, { kind: 'post', reason: 'It is a scam' }]) expect((await h.admin.post('/personal/community/reports', body)).status, JSON.stringify(body)).toBe(400)
    expect((await h.admin.post('/personal/community/reports', { kind: 'post', ref: theirs, reason: 'It is a scam' })).data).toEqual({ ok: true })
    const q = await owner({ cmd: 'mod-queue' })
    expect(q.status, JSON.stringify(q.body)).toBe(200)
    expect(q.body).toMatchObject({ waiting: 1, reports: [{ kind: 'post', ref: theirs, reason: 'It is a scam', reporter: { handle: 'asha_rao' }, target: { handle: 'ravi_k' }, content: { text: 'Miracle cure, call now' } }] })

    // a sealed message from ravi; the screen names it, and cannot choose the words that go with the report
    const conv = (await h.admin.post('/personal/community/conversations', { handle: 'ravi_k' })).data.conversation.id as string
    const box = newBoxKey()
    await k.send(ravi.pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(ravi.pc, box.publicKey) })
    // asha's computer hands the key on when it next opens the conversation
    await h.admin.post('/personal/community/conversations', { handle: 'ravi_k' })
    const st = (await k.send(ravi.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    const key = openKey(box, st.mine, { conversation: conv, epoch: 1, device: deviceIdOf(ravi.pc.publicKey) })
    const clientId = newClientId()
    const seq = (await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: 1, body: sealMessage(key, { conversation: conv, sender: ravi.id, epoch: 1, clientId }, { t: 'Pay me or I tell everybody' }) })).data.seq as number
    const rep = await h.admin.post('/personal/community/reports', { kind: 'message', conversation: conv, seq, reason: 'A threat', evidence: 'Words the screen made up' })
    expect(rep.status, JSON.stringify(rep.data)).toBe(200)
    const msg = (await owner({ cmd: 'mod-queue' })).body.reports.find((r: { kind: string }) => r.kind === 'message')
    expect(msg).toMatchObject({ ref: `${conv}:${seq}`, reason: 'A threat', target: { handle: 'ravi_k' }, content: { text: 'Pay me or I tell everybody', asGivenByReporter: true } })
    expect((await h.admin.post('/personal/community/reports', { kind: 'message', conversation: conv, seq: 999, reason: 'Not there' })).status).toBe(404)

    // the owner hides the post: it leaves my feed
    const post = (await owner({ cmd: 'mod-queue' })).body.reports.find((r: { kind: string }) => r.kind === 'post')
    expect((await owner({ cmd: 'mod-resolve', id: post.id, action: 'hide' })).status).toBe(200)
    expect((await h.admin.get('/personal/community/feed')).data.posts).toEqual([])
  })

  it('a suspended account is told so, and works again when the suspension is lifted', async () => {
    expect((await k.send(ravi.pc, 'POST', '/v1/pf/reports', { kind: 'account', ref: 'asha_rao', reason: 'Testing the suspension' })).status).toBe(200)
    const mineReport = (await owner({ cmd: 'mod-queue' })).body.reports.find((r: { kind: string }) => r.kind === 'account')
    expect((await owner({ cmd: 'mod-resolve', id: mineReport.id, action: 'suspend' })).status).toBe(200)
    const refused = await h.admin.get('/personal/community/feed')
    expect([refused.status, code(refused)]).toEqual([403, 'denied'])
    expect(refused.data.error.message).toMatch(/suspended/)
    expect((await owner({ cmd: 'mod-resolve', id: mineReport.id, action: 'unsuspend' })).status).toBe(200)
    expect((await h.admin.get('/personal/community/feed')).status).toBe(200)
    // the decision arrived as a notice
    const check = await h.admin.post('/personal/community/check')
    expect(check.data.events.map((e: { ref: string }) => e.ref)).toContain('moderation-suspend-account')
  })
})
