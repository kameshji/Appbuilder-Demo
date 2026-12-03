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

  it('several pictures, an edit, a mention, the notice for a like and a repost, through the computer', async () => {
    const refs = async (): Promise<string[]> => (await h.admin.post('/personal/community/check')).data.events.map((e: { ref: string }) => e.ref)
    // older than a week, so the smaller numbers of a new account do not stop the posts below
    k.sql(`UPDATE pf_accounts SET created_at = created_at - ${8 * 86400000}`)
    expect((await h.admin.post('/personal/community/posts', { body: 'Too many', images: [PNG, PNG, PNG, PNG, PNG] })).status).toBe(400)
    expect((await h.admin.post('/personal/community/posts', { body: 'Not a picture', images: [PNG, 'not base64 !!'] })).status).toBe(400)
    const made = await h.admin.post('/personal/community/posts', { body: 'Two pictures of the stock app', images: [PNG, PNG] })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    expect(made.data.post.images).toHaveLength(2)
    expect(made.data.post).toMatchObject({ image: made.data.post.images[0], edited: null })
    for (const id of made.data.post.images as string[]) expect((await h.admin.get(`/personal/community/pictures/${id}`)).data).toEqual({ mime: 'image/png', data: PNG })
    const mine = made.data.post.id as string

    // an edit: the words, the link and who sees it; the pictures stay; the person it now mentions is told
    expect((await h.admin.post(`/personal/community/posts/${mine}/edit`, { body: '' })).status).toBe(400)
    expect((await h.admin.post(`/personal/community/posts/${mine}/edit`, { body: 'Hi', link: 'http://example.com' })).status).toBe(400)
    const edited = await h.admin.post(`/personal/community/posts/${mine}/edit`, { body: 'Two pictures, and thanks to @ravi_k', link: 'https://example.com/stock', visibility: 'connections' })
    expect(edited.status, JSON.stringify(edited.data)).toBe(200)
    expect(edited.data.post).toMatchObject({ body: 'Two pictures, and thanks to @ravi_k', link: 'https://example.com/stock', visibility: 'connections', images: made.data.post.images })
    expect(edited.data.post.edited).toMatch(/^20\d\d-/)
    expect(JSON.parse(k.sql(`SELECT ref FROM pf_events WHERE account_id = '${ravi.id}' AND ref LIKE 'mention:%'`))).toEqual([[`mention:${mine}`]])
    // somebody else's post is not mine to edit
    const theirPost = (await k.send(ravi.pc, 'POST', '/v1/pf/posts', { body: 'A word for @asha_rao' })).data.post.id as string
    expect((await h.admin.post(`/personal/community/posts/${theirPost}/edit`, { body: 'Changed by somebody else' })).status).toBe(404)

    // a like and a mention arrive as notices that name the post
    await k.send(ravi.pc, 'POST', `/v1/pf/posts/${mine}/like`, {})
    const got = await refs()
    expect(got).toContain(`like:${mine}`)
    expect(got).toContain(`mention:${theirPost}`)

    // a repost of a public post, with words of my own; it carries the original until that is gone
    expect((await h.admin.post('/personal/community/posts', { repost: 'nonsense' })).status).toBe(404)
    expect((await h.admin.post('/personal/community/posts', { repost: mine, body: 'Mine is for connections' })).status).toBe(400)
    const repost = await h.admin.post('/personal/community/posts', { repost: theirPost, body: 'Read what Ravi wrote' })
    expect(repost.status, JSON.stringify(repost.data)).toBe(200)
    expect(repost.data.post).toMatchObject({ body: 'Read what Ravi wrote', mine: true, repost: { available: true, post: { id: theirPost, body: 'A word for @asha_rao', by: { handle: 'ravi_k' } } } })
    expect((await h.admin.get('/personal/community/feed')).data.posts.find((x: { id: string }) => x.id === repost.data.post.id)).toMatchObject({ repost: { available: true } })
    await k.send(ravi.pc, 'POST', `/v1/pf/posts/${theirPost}/delete`, {})
    expect((await h.admin.get(`/personal/community/posts/${repost.data.post.id}`)).data.post).toMatchObject({ body: 'Read what Ravi wrote', repost: { available: false } })
    for (const id of [mine, repost.data.post.id as string]) expect((await h.admin.post(`/personal/community/posts/${id}/delete`, {})).status).toBe(200)
  })

  it('an appeal from this computer reaches the owner\'s queue, once per decision; a suspended account can still send one', async () => {
    const queue = async (): Promise<any[]> => (await owner({ cmd: 'mod-queue' })).body.reports // eslint-disable-line @typescript-eslint/no-explicit-any
    const why = 'This post is my own work and breaks no rule.'
    const mine = (await h.admin.post('/personal/community/posts', { body: 'My honest offer' })).data.post.id as string
    expect((await h.admin.get('/personal/community/appeals')).data).toEqual({ suspended: false, appeals: [] })
    expect((await k.send(ravi.pc, 'POST', '/v1/pf/reports', { kind: 'post', ref: mine, reason: 'Looks like a scam' })).status).toBe(200)
    const report = (await queue()).find((r) => r.ref === mine)
    expect((await owner({ cmd: 'mod-resolve', id: report.id, action: 'hide' })).status).toBe(200)
    expect((await h.admin.get('/personal/community/appeals')).data).toEqual({ suspended: false, appeals: [{ kind: 'post', ref: mine, text: 'My honest offer', appealed: false, answered: false }] })
    // hidden: it cannot be edited now
    expect((await h.admin.post(`/personal/community/posts/${mine}/edit`, { body: 'Nothing to see here' })).status).toBe(403)

    for (const body of [{ kind: 'post', ref: mine, text: 'Too short' }, { kind: 'post', ref: mine }, { kind: 'planet', ref: mine, text: why }, { kind: 'account', text: why }]) expect((await h.admin.post('/personal/community/appeals', body)).status, JSON.stringify(body)).toBe(400)
    expect((await h.admin.post('/personal/community/appeals', { kind: 'post', ref: 'nonsense', text: why })).status).toBe(404)
    expect((await h.admin.post('/personal/community/appeals', { kind: 'post', ref: mine, text: why })).status).toBe(200)
    const again = await h.admin.post('/personal/community/appeals', { kind: 'post', ref: mine, text: why })
    expect([again.status, code(again)]).toEqual([409, 'conflict'])
    expect(again.data.error.message).toMatch(/once/)
    expect((await h.admin.get('/personal/community/appeals')).data.appeals).toMatchObject([{ ref: mine, appealed: true, answered: false }])
    const appeal = (await queue()).find((r) => r.ref === mine)
    expect(appeal).toMatchObject({ appeal: true, kind: 'post', reason: why, reporter: { handle: 'asha_rao' }, target: { handle: 'asha_rao' }, content: { text: 'My honest offer', hidden: true } })
    // granted: the post is shown again and the answer arrives as the notice there already was
    expect((await owner({ cmd: 'mod-resolve', id: appeal.id, action: 'restore' })).status).toBe(200)
    expect((await h.admin.post('/personal/community/check')).data.events.map((e: { ref: string }) => e.ref)).toContain('moderation-restore-post')
    expect((await h.admin.get('/personal/community/appeals')).data).toEqual({ suspended: false, appeals: [] })
    expect((await k.send(ravi.pc, 'GET', `/v1/pf/posts/${mine}`)).status).toBe(200)

    // suspended: everything is refused, the screen learns why, and the one appeal goes through
    expect((await k.send(ravi.pc, 'POST', '/v1/pf/reports', { kind: 'account', ref: 'asha_rao', reason: 'Testing the appeal' })).status).toBe(200)
    const about = (await queue()).find((r) => r.kind === 'account' && !r.appeal)
    expect((await owner({ cmd: 'mod-resolve', id: about.id, action: 'suspend' })).status).toBe(200)
    expect((await h.admin.get('/personal/community/feed')).status).toBe(403)
    expect((await h.admin.get('/personal/community/appeals')).data).toEqual({ suspended: true, appeals: [] })
    expect((await h.admin.post('/personal/community/appeals', { kind: 'post', ref: mine, text: why })).status).toBe(403)
    expect((await h.admin.post('/personal/community/appeals', { kind: 'account', text: 'I did nothing of the kind. Please look again.' })).status).toBe(200)
    expect((await h.admin.post('/personal/community/appeals', { kind: 'account', text: 'I did nothing of the kind. Please look again.' })).status).toBe(409)
    const suspension = (await queue()).find((r) => r.kind === 'account' && r.appeal)
    expect(suspension).toMatchObject({ reason: 'I did nothing of the kind. Please look again.', reporter: { handle: 'asha_rao', status: 'suspended' } })
    expect((await owner({ cmd: 'mod-resolve', id: suspension.id, action: 'unsuspend' })).status).toBe(200)
    expect((await h.admin.get('/personal/community/feed')).status).toBe(200)
    expect((await h.admin.get('/personal/community/appeals')).data).toEqual({ suspended: false, appeals: [] })
    expect((await h.admin.post('/personal/community/check')).data.events.map((e: { ref: string }) => e.ref)).toContain('moderation-unsuspend-account')
  })
})
