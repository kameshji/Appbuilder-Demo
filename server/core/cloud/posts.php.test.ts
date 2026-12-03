/**
 * The platform at the gateway, part C6 (gateway/site/app/posts.php and moderation.php; docs/plan/personal-community-
 * spec.md section 9), under PHP's own web server: pictures checked by their content, posts with their visibility,
 * the feed, likes and comments, the smaller limits of a new account, reports of every kind, and the owner's queue:
 * a report reaches it, and hiding, restoring, dismissing and suspending do what they say. Then what was added later:
 * editing a post (and a report that keeps the words it was made about), several pictures, mentions, the notice for a
 * like, reposts, and an appeal by the person concerned. Skipped without php.
 */
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newDeviceKey, signRequest, type DeviceKey } from './gateway-sign.ts'
import { code, gatewayKit, havePhp, startTestGateway, type Sent, type TestGateway } from './gateway-testkit.ts'
import { newClientId } from '../community/seal.ts'

// each test talks to a real PHP server: slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

if (!havePhp) console.warn('posts.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

interface Person { pc: DeviceKey; id: string; handle: string }
/** a 1 x 1 PNG */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const admin = newDeviceKey()

function postKit(g: () => TestGateway) {
  const k = gatewayKit(g)
  let n = 0
  const person = async (plan: 'free' | 'hero' = 'free'): Promise<Person> => {
    const handle = `w${String(++n).padStart(3, '0')}_${plan}`
    const { pc } = await k.computer(`personal-${plan}`)
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name: `Writer ${n}` })
    if (r.status !== 201) throw new Error(`account: ${code(r)}`)
    return { pc, id: r.data.account.id as string, handle }
  }
  const connect = async (a: Person, b: Person): Promise<void> => {
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: b.handle })
    const r = await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: a.handle })
    if (r.status !== 200) throw new Error(`connect: ${code(r)}`)
  }
  const post = async (p: Person, body: Record<string, unknown>): Promise<string> => {
    const r = await k.send(p.pc, 'POST', '/v1/pf/posts', body)
    if (r.status !== 201) throw new Error(`post: ${code(r)}`)
    return r.data.post.id as string
  }
  const feed = async (p: Person, query = ''): Promise<{ id: string; body: string; mine: boolean; hidden?: boolean; likes: number; liked: boolean; comments: number }[]> => (await k.send(p.pc, 'GET', `/v1/pf/feed${query}`)).data.posts
  const report = (p: Person, body: Record<string, unknown>): Promise<Sent> => k.send(p.pc, 'POST', '/v1/pf/reports', body)
  /** older than a week, so the limits of a new account do not apply */
  const settled = (p: Person): void => { k.sql(`UPDATE pf_accounts SET created_at = created_at - ${8 * 86400000} WHERE account_id = '${p.id}'`) }
  const rows = (statement: string): unknown[][] => JSON.parse(k.sql(statement) || '[]') as unknown[][]
  const events = (p: Person, kind: string): string[] => rows(`SELECT ref FROM pf_events WHERE account_id = '${p.id}' AND kind = '${kind}' ORDER BY seq`).map((r) => String(r[0]))
  const ownerCmd = async (b: object): Promise<{ status: number; body: any }> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const text = JSON.stringify(b)
    const headers = { ...signRequest(admin, { audience: g().audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
    const r = await fetch(g().base + '/v1/admin', { method: 'POST', headers, body: text })
    return { status: r.status, body: await r.json() }
  }
  return { ...k, person, connect, post, feed, report, settled, rows, events, ownerCmd }
}

describe.skipIf(!havePhp)('posts, reports and the owner\'s queue at the gateway (PHP)', () => {
  let gw: TestGateway
  const k = postKit(() => gw)
  beforeAll(async () => {
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'admin_public_keys' => ['${admin.publicKey}']`, `'rate_search' => 100000`, `'rate_feed' => 100000`, `'rate_upload' => 100000`, `'rate_image' => 100000`,
      `'reports_hide' => 2`, `'posts_per_day_new' => 2`, `'comments_per_day_new' => 2`, `'connect_per_day_new' => 1`, `'mentions_per_day_new' => 2`, `'appeals_per_day' => 1000`])
  }, 30_000)
  afterAll(() => gw?.stop())

  it('a picture is what its content says: JPEG, PNG or WebP, small enough; it is given back as data with the type found', async () => {
    const a = await k.person()
    const b = await k.person()
    const bad: Record<string, unknown>[] = [
      {}, { kind: 'photo' }, { kind: 'file', data: PNG }, { kind: 'photo', data: 'not base64 !!' },
      { kind: 'photo', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64') },
      { kind: 'photo', data: Buffer.from('<html><body>hello, I am a web page pretending to be a picture</body></html>').toString('base64') },
      { kind: 'photo', data: Buffer.from('GIF89a' + 'x'.repeat(60)).toString('base64') },
      { kind: 'photo', data: randomBytes(500_000).toString('base64') },
    ]
    for (const body of bad) expect((await k.send(a.pc, 'POST', '/v1/pf/uploads', body)).status, JSON.stringify(body).slice(0, 60)).toBe(400)
    const up = await k.send(a.pc, 'POST', '/v1/pf/uploads', { kind: 'photo', data: PNG })
    expect(up.status, JSON.stringify(up.data)).toBe(201)
    expect(up.data).toMatchObject({ mime: 'image/png', width: 1, height: 1 })
    const id = up.data.upload as string
    // not used yet: only its sender has it
    expect(code(await k.send(b.pc, 'GET', `/v1/pf/uploads/${id}`))).toBe('404 not_found')
    expect((await k.send(a.pc, 'POST', '/v1/pf/photo', { upload: id })).data).toEqual({ photo: id })
    expect((await k.send(b.pc, 'GET', `/v1/pf/uploads/${id}`)).data).toEqual({ mime: 'image/png', data: PNG })
    expect((await k.send(b.pc, 'GET', `/v1/pf/people/${a.handle}`)).data.person).toMatchObject({ photo: id })
    expect((await k.send(a.pc, 'GET', '/v1/pf/account')).data.profile).toMatchObject({ photo: id })
    // somebody else's picture is not mine to use; a new photo replaces the old one; none removes it
    expect(code(await k.send(b.pc, 'POST', '/v1/pf/photo', { upload: id }))).toBe('400 bad_request')
    const second = (await k.send(a.pc, 'POST', '/v1/pf/uploads', { kind: 'photo', data: PNG })).data.upload as string
    await k.send(a.pc, 'POST', '/v1/pf/photo', { upload: second })
    expect(code(await k.send(b.pc, 'GET', `/v1/pf/uploads/${id}`))).toBe('404 not_found')
    expect((await k.send(a.pc, 'POST', '/v1/pf/photo', { upload: null })).data).toEqual({ photo: null })
    expect(k.rows(`SELECT COUNT(*) FROM pf_uploads WHERE account_id = '${a.id}'`)).toEqual([[0]])
  })

  it('a post: text, an https link, a picture, a card of the writer\'s own listing; who sees it; the feed', async () => {
    const writer = await k.person('hero')
    const friend = await k.person()
    const stranger = await k.person()
    k.settled(writer)
    await k.connect(writer, friend)
    for (const body of [{}, { body: '' }, { body: 'a'.repeat(2001) }, { body: 'Hi', visibility: 'secret' }, { body: 'Hi', image: 'upl_000000000000000000000000' }, { body: 'Hi', listing: 'lst_000000000000000000000000' }]) {
      expect(code(await k.send(writer.pc, 'POST', '/v1/pf/posts', body)), JSON.stringify(body).slice(0, 50)).toBe('400 bad_request')
    }
    for (const link of ['http://example.com', 'javascript:alert(1)', 'https://user:pw@example.com', 'https://', 'https://exa mple.com', 'https://example.com/"><script>', 'ftp://example.com']) {
      expect(code(await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: 'Look', link })), link).toBe('400 bad_link')
    }
    const image = (await k.send(writer.pc, 'POST', '/v1/pf/uploads', { kind: 'post', data: PNG })).data.upload as string
    const made = await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: '  Our new stock app is ready.\r\n\r\n\r\n\r\n<b>Try it</b>  ', link: 'https://example.com/stock?x=1', image })
    expect(made.status, JSON.stringify(made.data)).toBe(201)
    // text is kept as text (it is shown escaped), blank lines are folded, the picture is now used
    expect(made.data.post).toMatchObject({ body: 'Our new stock app is ready.\n\n<b>Try it</b>', link: 'https://example.com/stock?x=1', image, visibility: 'public', likes: 0, liked: false, comments: 0, mine: true, by: { handle: writer.handle } })
    const pub = made.data.post.id as string
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: 'Again', image }))).toBe('400 bad_request')
    expect((await k.send(stranger.pc, 'GET', `/v1/pf/uploads/${image}`)).status).toBe(200)
    const close = await k.post(writer, { body: 'Only for people I know', visibility: 'connections' })
    // the feed: the friend has both, the stranger nothing; the public list has the public one only
    expect((await k.feed(friend)).map((p) => p.id)).toEqual([close, pub])
    expect(await k.feed(stranger)).toEqual([])
    expect((await k.feed(stranger, '?scope=public')).map((p) => p.id)).toEqual([pub])
    expect((await k.feed(friend, '?scope=public')).map((p) => p.id)).toEqual([pub])
    expect((await k.send(stranger.pc, 'GET', `/v1/pf/posts?of=${writer.handle}`)).data.posts.map((p: { id: string }) => p.id)).toEqual([pub])
    expect((await k.send(friend.pc, 'GET', `/v1/pf/posts?of=${writer.handle}`)).data.posts).toHaveLength(2)
    expect(code(await k.send(stranger.pc, 'GET', `/v1/pf/posts/${close}`))).toBe('404 not_found')
    expect(code(await k.send(stranger.pc, 'POST', `/v1/pf/posts/${close}/like`, {}))).toBe('404 not_found')
    // pages
    const older = (await k.send(friend.pc, 'GET', `/v1/pf/feed?before=${(await k.send(friend.pc, 'GET', '/v1/pf/feed')).data.posts[0].stamp}`)).data
    expect(older.posts.map((p: { id: string }) => p.id)).toEqual([pub])
    // a blocked person sees none of it; deleting takes the picture with it; only the writer deletes
    await k.send(writer.pc, 'POST', '/v1/pf/blocks', { handle: stranger.handle })
    expect(await k.feed(stranger, '?scope=public')).toEqual([])
    expect(code(await k.send(stranger.pc, 'GET', `/v1/pf/uploads/${image}`))).toBe('404 not_found')
    expect(code(await k.send(friend.pc, 'POST', `/v1/pf/posts/${pub}/delete`, {}))).toBe('404 not_found')
    expect((await k.send(writer.pc, 'POST', `/v1/pf/posts/${pub}/delete`, {})).status).toBe(200)
    expect(k.rows(`SELECT COUNT(*) FROM pf_uploads WHERE upload_id = '${image}'`)).toEqual([[0]])
  })

  it('likes count once; comments tell the writer and are deleted by their writer or the post\'s', async () => {
    const writer = await k.person()
    const [a, b] = [await k.person(), await k.person()]
    for (const p of [writer, a, b]) k.settled(p)
    const id = await k.post(writer, { body: 'What do you use for invoices?' })
    for (let i = 0; i < 2; i++) expect((await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/like`, {})).data).toEqual({ likes: 1, liked: true })
    expect((await k.send(b.pc, 'POST', `/v1/pf/posts/${id}/like`, {})).data.likes).toBe(2)
    expect((await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/unlike`, {})).data).toEqual({ likes: 1, liked: false })
    expect((await k.feed(b, '?scope=public')).find((p) => p.id === id)).toMatchObject({ likes: 1, liked: true })
    for (const body of [{}, { body: ' ' }, { body: 'x'.repeat(501) }]) expect(code(await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/comments`, body))).toBe('400 bad_request')
    const c1 = (await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/comments`, { body: 'The billing template, mostly.' })).data.comment as string
    const c2 = (await k.send(b.pc, 'POST', `/v1/pf/posts/${id}/comments`, { body: 'A spreadsheet, sadly.' })).data.comment as string
    await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/comments`, { body: 'Thank you both.' })
    // the first like told the writer once; each comment of somebody else tells them
    expect(k.events(writer, 'post')).toEqual([`like:${id}`, id, id])
    const seen = (await k.send(a.pc, 'GET', `/v1/pf/posts/${id}`)).data
    expect(seen.post).toMatchObject({ comments: 3 })
    expect(seen.comments.map((c: { body: string; mine: boolean; canDelete: boolean }) => [c.body, c.mine, c.canDelete])).toEqual([['The billing template, mostly.', true, true], ['A spreadsheet, sadly.', false, false], ['Thank you both.', false, false]])
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/comments/${c2}/delete`, {}))).toBe('404 not_found')
    expect((await k.send(a.pc, 'POST', `/v1/pf/comments/${c1}/delete`, {})).status).toBe(200)
    expect((await k.send(writer.pc, 'POST', `/v1/pf/comments/${c2}/delete`, {})).status).toBe(200)
    expect((await k.send(writer.pc, 'GET', `/v1/pf/posts/${id}`)).data.post).toMatchObject({ comments: 1 })
    // the account goes: its posts, likes and comments go
    await k.send(b.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    expect((await k.send(b.pc, 'DELETE', '/v1/pf/account')).status).toBe(200)
    expect((await k.send(writer.pc, 'GET', `/v1/pf/posts/${id}`)).data.post).toMatchObject({ likes: 0 })
    expect((await k.send(writer.pc, 'DELETE', '/v1/pf/account')).status).toBe(200)
    expect(k.rows(`SELECT (SELECT COUNT(*) FROM pf_posts WHERE post_id = '${id}'), (SELECT COUNT(*) FROM pf_comments WHERE post_id = '${id}'), (SELECT COUNT(*) FROM pf_post_likes WHERE post_id = '${id}')`)).toEqual([[0, 0, 0]])
  })

  it('a new account does less each day: posts, comments, requests to connect', async () => {
    const fresh = await k.person()
    const old = await k.person()
    k.settled(old)
    const id = await k.post(fresh, { body: 'First' })
    await k.post(fresh, { body: 'Second' })
    const third = await k.send(fresh.pc, 'POST', '/v1/pf/posts', { body: 'Third' })
    expect(code(third)).toBe('429 rate_limited')
    expect(third.data.error.message).toMatch(/new account/)
    for (let i = 0; i < 2; i++) expect((await k.send(fresh.pc, 'POST', `/v1/pf/posts/${id}/comments`, { body: `Comment ${i}` })).status).toBe(201)
    expect(code(await k.send(fresh.pc, 'POST', `/v1/pf/posts/${id}/comments`, { body: 'One more' }))).toBe('429 rate_limited')
    const [p1, p2] = [await k.person(), await k.person()]
    expect((await k.send(fresh.pc, 'POST', '/v1/pf/connections', { handle: p1.handle })).status).toBe(201)
    expect(code(await k.send(fresh.pc, 'POST', '/v1/pf/connections', { handle: p2.handle }))).toBe('429 rate_limited')
    // an account that has been here a week is not held to these numbers
    for (let i = 0; i < 4; i++) await k.post(old, { body: `Post ${i}` })
    for (const p of [p1, p2]) expect((await k.send(old.pc, 'POST', '/v1/pf/connections', { handle: p.handle })).status).toBe(201)
  })

  it('reports: only of what one can see, never of one\'s own, one per person; enough of them hide a post or a comment', async () => {
    const writer = await k.person()
    const [r1, r2, blocked] = [await k.person(), await k.person(), await k.person()]
    for (const p of [writer, r1, r2]) k.settled(p)
    const id = await k.post(writer, { body: 'Buy followers cheap' })
    const comment = (await k.send(r1.pc, 'POST', `/v1/pf/posts/${id}/comments`, { body: 'Also buy mine' })).data.comment as string
    for (const body of [{}, { kind: 'post' }, { kind: 'planet', ref: id, reason: 'It is spam' }, { kind: 'post', ref: id, reason: 'no' }]) expect(code(await k.report(r1, body))).toBe('400 bad_request')
    expect(code(await k.report(writer, { kind: 'post', ref: id, reason: 'It is my own' }))).toBe('400 bad_request')
    expect(code(await k.report(r1, { kind: 'post', ref: 'pst_000000000000000000000000', reason: 'Not there' }))).toBe('404 not_found')
    await k.send(writer.pc, 'POST', '/v1/pf/blocks', { handle: blocked.handle })
    expect(code(await k.report(blocked, { kind: 'post', ref: id, reason: 'I cannot see it' }))).toBe('404 not_found')
    // twice by the same person is one report
    for (let i = 0; i < 2; i++) expect((await k.report(r1, { kind: 'post', ref: id, reason: 'It is spam' })).data).toEqual({ ok: true })
    expect((await k.feed(r2, '?scope=public')).some((p) => p.id === id)).toBe(true)
    expect((await k.report(r2, { kind: 'post', ref: id, reason: 'Spam again' })).data).toEqual({ ok: true, hidden: true })
    // hidden for everybody but its writer, who sees it marked
    expect((await k.feed(r2, '?scope=public')).some((p) => p.id === id)).toBe(false)
    expect(code(await k.send(r2.pc, 'GET', `/v1/pf/posts/${id}`))).toBe('404 not_found')
    expect((await k.feed(writer)).find((p) => p.id === id)).toMatchObject({ hidden: true })
    // the reports alone hid it: nobody has looked yet, and the post says so
    expect((await k.feed(writer)).find((p) => p.id === id)).not.toHaveProperty('decided')
    // the other kinds: a comment, an account, a Circle, a message with what the reporter's device opened
    const other = await k.post(writer, { body: 'A second post' })
    const c2 = (await k.send(r1.pc, 'POST', `/v1/pf/posts/${other}/comments`, { body: 'Rude words' })).data.comment as string
    expect((await k.report(writer, { kind: 'comment', ref: c2, reason: 'This is rude' })).status).toBe(200)
    expect((await k.report(r2, { kind: 'comment', ref: c2, reason: 'Rude indeed' })).data).toMatchObject({ hidden: true })
    expect((await k.send(writer.pc, 'GET', `/v1/pf/posts/${other}`)).data).toMatchObject({ post: { comments: 0 }, comments: [] })
    expect(code(await k.report(r1, { kind: 'comment', ref: comment, reason: 'My own comment' }))).toBe('404 not_found')
    expect((await k.report(r1, { kind: 'account', ref: '@' + writer.handle, reason: 'A fake profile' })).status).toBe(200)
    expect(k.rows(`SELECT ref, target FROM pf_reports WHERE kind = 'account'`)).toEqual([[writer.id, writer.id]])
    // a message: the reporter must be in the conversation; the gateway takes the text from the reporter
    await k.connect(writer, r1)
    const conv = (await k.send(writer.pc, 'POST', '/v1/pf/conversations', { handle: r1.handle })).data.conversation.id as string
    const st = (await k.send(writer.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    const dev = (st.devices as { id: string; account: string }[]).find((d) => d.account === writer.id)!.id
    await k.send(writer.pc, 'POST', `/v1/pf/conversations/${conv}/keys`, { epoch: 1, create: true, keys: { [dev]: 'A'.repeat(168) } })
    const seq = (await k.send(writer.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId: newClientId(), epoch: 1, body: randomBytes(60).toString('base64url') })).data.seq as number
    expect(code(await k.report(r1, { kind: 'message', ref: `${conv}:${seq}`, reason: 'A threat' }))).toBe('400 bad_request')
    expect(code(await k.report(r2, { kind: 'message', ref: `${conv}:${seq}`, reason: 'A threat', evidence: 'I was not there' }))).toBe('404 not_found')
    expect(code(await k.report(writer, { kind: 'message', ref: `${conv}:${seq}`, reason: 'My own', evidence: 'x' }))).toBe('400 bad_request')
    expect((await k.report(r1, { kind: 'message', ref: `${conv}:${seq}`, reason: 'A threat', evidence: 'Pay me or else' })).status).toBe(200)
    expect(k.rows(`SELECT target, evidence FROM pf_reports WHERE kind = 'message'`)).toEqual([[writer.id, 'Pay me or else']])
  })

  it('the owner\'s queue: a report reaches it with what it is about; hide, restore, dismiss and suspend do what they say and are written down', async () => {
    const writer = await k.person('hero')
    const reporter = await k.person()
    for (const p of [writer, reporter]) k.settled(p)
    k.sql(`UPDATE pf_reports SET state = 'done' WHERE state = 'new'`)
    const id = await k.post(writer, { body: 'Miracle cure, call now', link: 'https://example.com/cure' })
    expect((await k.report(reporter, { kind: 'post', ref: id, reason: 'A scam' })).status).toBe(200)
    // only with the owner's key
    expect((await fetch(gw.base + '/v1/owner', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ab-Owner-Token': 'abo_' + 'x'.repeat(43) }, body: JSON.stringify({ cmd: 'mod-queue' }) })).status).toBe(401)
    const q = await k.ownerCmd({ cmd: 'mod-queue' })
    expect(q.status, JSON.stringify(q.body)).toBe(200)
    expect(q.body).toMatchObject({ waiting: 1, reports: [{ kind: 'post', ref: id, reason: 'A scam', state: 'new', reports: 1, reporter: { handle: reporter.handle }, target: { handle: writer.handle, status: 'active' }, content: { text: 'Miracle cure, call now\nhttps://example.com/cure', hidden: false } }] })
    const rid = q.body.reports[0].id as string
    // with an owner token too (the Admin Centre uses one)
    const token = (await k.ownerCmd({ cmd: 'token-new', label: 'Admin Centre' })).body.token as string
    const viaToken = await fetch(gw.base + '/v1/owner', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ab-Owner-Token': token }, body: JSON.stringify({ cmd: 'mod-queue' }) })
    expect(((await viaToken.json()) as { waiting: number }).waiting).toBe(1)
    for (const b of [{ cmd: 'mod-resolve', id: rid, action: 'burn' }, { cmd: 'mod-resolve', id: 'nothing', action: 'hide' }]) expect((await k.ownerCmd(b)).status).not.toBe(200)

    // hide: gone for others, the writer is told, the report is done, the audit log has it
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: rid, action: 'hide', note: 'Scam link' })).body).toEqual({ report: rid, action: 'hide' })
    expect((await k.feed(reporter, '?scope=public')).some((p) => p.id === id)).toBe(false)
    expect(k.events(writer, 'notice')).toContain('moderation-hide-post')
    // its writer sees it marked as hidden by a decision, not by the reports alone
    expect((await k.feed(writer)).find((p) => p.id === id)).toMatchObject({ hidden: true, decided: true })
    expect((await k.ownerCmd({ cmd: 'mod-queue' })).body).toMatchObject({ waiting: 0, reports: [] })
    expect((await k.ownerCmd({ cmd: 'mod-queue', state: 'done', limit: 1 })).body.reports[0]).toMatchObject({ id: rid, state: 'done', resolution: 'hide Scam link', content: { hidden: true } })
    expect(k.rows(`SELECT command FROM lic_audit WHERE command LIKE 'mod-%'`)).toEqual([['mod-hide']])
    // restore shows it again
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: rid, action: 'restore' })).status).toBe(200)
    expect((await k.feed(reporter, '?scope=public')).some((p) => p.id === id)).toBe(true)

    // an account: it cannot be hidden, it is suspended; then nothing of it shows and it can do nothing
    expect((await k.report(reporter, { kind: 'account', ref: writer.handle, reason: 'Sells scams' })).status).toBe(200)
    const aid = (await k.ownerCmd({ cmd: 'mod-queue' })).body.reports[0].id as string
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: aid, action: 'hide' })).status).toBe(400)
    expect((await k.ownerCmd({ cmd: 'mod-account', handle: '@' + writer.handle })).body).toMatchObject({ account: { handle: writer.handle, status: 'active' }, posts: 1, reportsAbout: 2 })
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: aid, action: 'suspend' })).status).toBe(200)
    expect(code(await k.send(writer.pc, 'GET', '/v1/pf/feed'))).toBe('403 account_suspended')
    expect((await k.feed(reporter, '?scope=public')).some((p) => p.id === id)).toBe(false)
    expect((await k.send(reporter.pc, 'GET', `/v1/pf/people?q=${writer.handle}`)).data.people).toEqual([])
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: aid, action: 'unsuspend' })).status).toBe(200)
    expect((await k.send(writer.pc, 'GET', '/v1/pf/feed')).status).toBe(200)
    expect((await k.send(reporter.pc, 'GET', `/v1/pf/people?q=${writer.handle}`)).data.people).toHaveLength(1)

    // dismissed: what two reports had hidden by themselves is shown again
    const other = await k.person()
    k.settled(other)
    const fine = await k.post(writer, { body: 'An ordinary post' })
    await k.report(reporter, { kind: 'post', ref: fine, reason: 'I dislike it' })
    expect((await k.report(other, { kind: 'post', ref: fine, reason: 'Me too' })).data).toMatchObject({ hidden: true })
    const two = (await k.ownerCmd({ cmd: 'mod-queue' })).body
    expect(two).toMatchObject({ waiting: 2 })
    expect(two.reports[0]).toMatchObject({ reports: 2, content: { hidden: true } })
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: two.reports[0].id, action: 'dismiss' })).status).toBe(200)
    expect((await k.ownerCmd({ cmd: 'mod-queue' })).body.waiting).toBe(0)
    expect((await k.feed(other, '?scope=public')).some((p) => p.id === fine)).toBe(true)
    // a listing reported the old way is in the same queue
    const listing = (await k.send(writer.pc, 'POST', '/v1/pf/listings', { kind: 'note', name: 'Notes', body: (await import('node:zlib')).gzipSync(Buffer.from(JSON.stringify({ format: 'appbuilder/own-template', formatVersion: 1, tables: [], item: {} }))).toString('base64') })).data.listing.id as string
    expect((await k.send(reporter.pc, 'POST', `/v1/pf/listings/${listing}/report`, { reason: 'Copied from me' })).status).toBe(200)
    const lq = (await k.ownerCmd({ cmd: 'mod-queue' })).body.reports[0]
    expect(lq).toMatchObject({ kind: 'listing', ref: listing, content: { text: 'Notes (note)' } })
    // hidden by a decision: its maker's list says so (hidden by the reports alone it carries no `decided`: share.php.test.ts)
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: lq.id, action: 'hide' })).status).toBe(200)
    expect((await k.send(writer.pc, 'GET', '/v1/pf/listings')).data.listings).toMatchObject([{ id: listing, status: 'hidden', decided: true }])
  })

  it('editing: only the writer, the words, the link and who sees it; marked as edited; not while hidden; a report keeps the words it was made about', async () => {
    const writer = await k.person()
    const [r1, r2, stranger] = [await k.person(), await k.person(), await k.person()]
    for (const p of [writer, r1, r2]) k.settled(p)
    k.sql(`UPDATE pf_reports SET state = 'done' WHERE state = 'new'`)
    const image = (await k.send(writer.pc, 'POST', '/v1/pf/uploads', { kind: 'post', data: PNG })).data.upload as string
    const id = await k.post(writer, { body: 'Buy followers cheap', link: 'https://example.com/buy', image })
    expect((await k.send(writer.pc, 'GET', `/v1/pf/posts/${id}`)).data.post).toMatchObject({ edited: null, images: [image] })
    expect(code(await k.send(r1.pc, 'POST', `/v1/pf/posts/${id}/edit`, { body: 'Not mine to change' }))).toBe('404 not_found')
    for (const body of [{}, { body: ' ' }, { body: 'x'.repeat(2001) }, { body: 'Hi', visibility: 'secret' }]) expect(code(await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/edit`, body)), JSON.stringify(body).slice(0, 40)).toBe('400 bad_request')
    expect(code(await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/edit`, { body: 'Hi', link: 'http://example.com' }))).toBe('400 bad_link')
    // the same words again change nothing and mark nothing
    expect((await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/edit`, { body: 'Buy followers cheap' })).data.post).toMatchObject({ edited: null, link: 'https://example.com/buy' })
    // reported as it reads now; then its writer changes it
    expect((await k.report(r1, { kind: 'post', ref: id, reason: 'It is spam' })).status).toBe(200)
    const edited = await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/edit`, { body: 'Have a nice day', link: '', visibility: 'connections' })
    expect(edited.status, JSON.stringify(edited.data)).toBe(200)
    expect(edited.data.post).toMatchObject({ body: 'Have a nice day', link: null, visibility: 'connections', image, images: [image], mine: true })
    expect(edited.data.post.edited).toMatch(/^20\d\d-/)
    // who sees it follows the edit: a stranger no longer does
    expect(code(await k.send(stranger.pc, 'GET', `/v1/pf/posts/${id}`))).toBe('404 not_found')
    await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/edit`, { body: 'Have a nice day', visibility: 'public' })
    expect((await k.send(stranger.pc, 'GET', `/v1/pf/posts/${id}`)).data.post).toMatchObject({ body: 'Have a nice day', link: null })
    // the owner is shown what was reported, and how it reads today
    const q = (await k.ownerCmd({ cmd: 'mod-queue' })).body
    expect(q.reports).toMatchObject([{ kind: 'post', ref: id, appeal: false, content: { text: 'Buy followers cheap\nhttps://example.com/buy', now: 'Have a nice day', hidden: false } }])
    // a second report hides it: now it cannot be changed
    expect((await k.report(r2, { kind: 'post', ref: id, reason: 'Spam, edited since' })).data).toMatchObject({ hidden: true })
    expect(code(await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/edit`, { body: 'Nothing to see' }))).toBe('403 forbidden')
    expect(k.rows(`SELECT body FROM pf_posts WHERE post_id = '${id}'`)).toEqual([['Have a nice day']])
    // deleted by its writer: the reports still say what it was
    expect((await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/delete`, {})).status).toBe(200)
    const after = (await k.ownerCmd({ cmd: 'mod-queue' })).body.reports as { content: Record<string, unknown> }[]
    expect(after.map((r) => r.content)).toEqual([{ text: 'Buy followers cheap\nhttps://example.com/buy', hidden: false, deleted: true }, { text: 'Have a nice day', hidden: false, deleted: true }])
    // a comment is kept with its report too
    const other = await k.post(writer, { body: 'A calm post' })
    const comment = (await k.send(r1.pc, 'POST', `/v1/pf/posts/${other}/comments`, { body: 'Rude words' })).data.comment as string
    await k.report(writer, { kind: 'comment', ref: comment, reason: 'This is rude' })
    await k.send(r1.pc, 'POST', `/v1/pf/comments/${comment}/delete`, {})
    expect((await k.ownerCmd({ cmd: 'mod-queue' })).body.reports.find((r: { kind: string }) => r.kind === 'comment').content).toEqual({ text: 'Rude words', hidden: false, deleted: true })
  })

  it('several pictures: up to four on a post, each one a picture of the writer sent first; one the old way still works', async () => {
    const writer = await k.person()
    const other = await k.person()
    k.settled(writer)
    const up = async (p: Person): Promise<string> => (await k.send(p.pc, 'POST', '/v1/pf/uploads', { kind: 'post', data: PNG })).data.upload as string
    const five = [await up(writer), await up(writer), await up(writer), await up(writer), await up(writer)]
    const theirs = await up(other)
    for (const images of [five, [five[0], five[0]], [five[0], theirs], [five[0], 'upl_000000000000000000000000'], ['nonsense'], 'not a list', { a: five[0] }]) {
      expect(code(await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: 'Pictures', images })), JSON.stringify(images).slice(0, 60)).toBe('400 bad_request')
    }
    // nothing was used by the refused posts
    expect(k.rows(`SELECT COUNT(*) FROM pf_uploads WHERE account_id = '${writer.id}' AND used = 1`)).toEqual([[0]])
    const made = await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: 'Four pictures', images: five.slice(0, 4) })
    expect(made.status, JSON.stringify(made.data)).toBe(201)
    expect(made.data.post).toMatchObject({ image: five[0], images: five.slice(0, 4) })
    const id = made.data.post.id as string
    expect((await k.feed(other, '?scope=public') as unknown as { id: string; images: string[] }[]).find((p) => p.id === id)!.images).toEqual(five.slice(0, 4))
    for (const u of five.slice(0, 4)) expect((await k.send(other.pc, 'GET', `/v1/pf/uploads/${u}`)).status).toBe(200)
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: 'Again', images: [five[3]] }))).toBe('400 bad_request')
    // one picture the old way
    const old = await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: 'One picture', image: five[4] })
    expect(old.data.post).toMatchObject({ image: five[4], images: [five[4]] })
    expect((await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: 'No picture' })).data.post).toMatchObject({ image: null, images: [] })
    // deleting the post takes all its pictures with it
    expect((await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/delete`, {})).status).toBe(200)
    expect(k.rows(`SELECT upload_id FROM pf_uploads WHERE account_id = '${writer.id}'`)).toEqual([[five[4]]])
  })

  it('mentions: at most five; the person is told once, only when they can see the post, never across a block, never oneself; a daily number', async () => {
    const writer = await k.person()
    const [friend, stranger, blocked] = [await k.person(), await k.person(), await k.person()]
    for (const p of [writer, friend, stranger]) k.settled(p)
    await k.connect(writer, friend)
    await k.send(blocked.pc, 'POST', '/v1/pf/blocks', { handle: writer.handle })
    const mentionsOf = (p: Person): string[] => k.events(p, 'post').filter((r) => r.startsWith('mention:'))
    const six = ['aaa', 'bbb', 'ccc', 'ddd', 'eee', 'fff'].map((h) => `@${h}_x`).join(' ')
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/posts', { body: `Hello ${six}` }))).toBe('400 bad_request')
    // a public post: the friend and the stranger are told; not the one who blocked the writer, not the writer, nobody for an address or an unknown handle
    const pub = await k.post(writer, { body: `Hello @${friend.handle}, @${stranger.handle.toUpperCase()} and @${blocked.handle}. I am @${writer.handle}. Write to me@${stranger.handle}.com or @nobody_here. @${friend.handle} again.` })
    expect(mentionsOf(friend)).toEqual([`mention:${pub}`])
    expect(mentionsOf(stranger)).toEqual([`mention:${pub}`])
    expect(mentionsOf(blocked)).toEqual([])
    expect(mentionsOf(writer)).toEqual([])
    // the text is kept as text
    expect((await k.send(friend.pc, 'GET', `/v1/pf/posts/${pub}`)).data.post.body).toContain(`@${friend.handle}, @${stranger.handle.toUpperCase()}`)
    // a post for connections: somebody who cannot see it learns nothing of it
    const close = await k.post(writer, { body: `Only for @${friend.handle} and @${stranger.handle}`, visibility: 'connections' })
    expect(mentionsOf(friend)).toEqual([`mention:${pub}`, `mention:${close}`])
    expect(mentionsOf(stranger)).toEqual([`mention:${pub}`])
    // a comment: the mentioned person is told about the post; the post's writer has the notice of the comment and no second one
    expect(code(await k.send(friend.pc, 'POST', `/v1/pf/posts/${pub}/comments`, { body: `Too many: ${six}` }))).toBe('400 bad_request')
    expect((await k.send(friend.pc, 'POST', `/v1/pf/posts/${pub}/comments`, { body: `Ask @${stranger.handle} or @${writer.handle}` })).status).toBe(201)
    expect(mentionsOf(stranger)).toEqual([`mention:${pub}`, `mention:${pub}`])
    expect(k.events(writer, 'post')).toEqual([pub])
    expect((await k.send(friend.pc, 'POST', `/v1/pf/posts/${close}/comments`, { body: `And @${stranger.handle}?` })).status).toBe(201)
    expect(mentionsOf(stranger)).toHaveLength(2)
    // under somebody else's post too: no notice across a block between the one who writes and the one named
    await k.send(stranger.pc, 'POST', '/v1/pf/blocks', { handle: friend.handle })
    expect((await k.send(friend.pc, 'POST', `/v1/pf/posts/${pub}/comments`, { body: `Once more, @${stranger.handle}` })).status).toBe(201)
    expect(mentionsOf(stranger)).toHaveLength(2)
    // an edit tells only the people it newly names
    const third = await k.person()
    expect((await k.send(writer.pc, 'POST', `/v1/pf/posts/${pub}/edit`, { body: `Hello @${friend.handle} and @${third.handle}` })).status).toBe(200)
    expect(mentionsOf(third)).toEqual([`mention:${pub}`])
    expect(mentionsOf(friend)).toEqual([`mention:${pub}`, `mention:${close}`])
    expect(code(await k.send(writer.pc, 'POST', `/v1/pf/posts/${pub}/edit`, { body: `Hello ${six}` }))).toBe('400 bad_request')
    // the daily number (2 for a new account here): the post is written, the third person is not told
    const fresh = await k.person()
    const many = await k.post(fresh, { body: `@${friend.handle} @${stranger.handle} @${third.handle}` })
    expect([friend, stranger, third].map((p) => mentionsOf(p).includes(`mention:${many}`))).toEqual([true, true, false])
  })

  it('a like tells the writer once per post until the writer has looked at it; never for one\'s own like', async () => {
    const writer = await k.person()
    const [a, b] = [await k.person(), await k.person()]
    k.settled(writer)
    const id = await k.post(writer, { body: 'Our release is out' })
    const likes = (): string[] => k.events(writer, 'post').filter((r) => r.startsWith('like:'))
    await k.send(writer.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    expect(likes()).toEqual([])
    await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    await k.send(b.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    expect(likes()).toEqual([`like:${id}`])
    // somebody else reading the post changes nothing; the writer reading it does
    await k.send(a.pc, 'GET', `/v1/pf/posts/${id}`)
    await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/unlike`, {})
    await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    expect(likes()).toHaveLength(1)
    expect((await k.send(writer.pc, 'GET', `/v1/pf/posts/${id}`)).data.post).toMatchObject({ likes: 3 })
    await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/unlike`, {})
    expect(likes()).toHaveLength(1)
    await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    await k.send(b.pc, 'POST', `/v1/pf/posts/${id}/unlike`, {})
    await k.send(b.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    expect(likes()).toEqual([`like:${id}`, `like:${id}`])
    // the writer's feed counts as looking, too
    await k.feed(writer)
    await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/unlike`, {})
    await k.send(a.pc, 'POST', `/v1/pf/posts/${id}/like`, {})
    expect(likes()).toHaveLength(3)
  })

  it('a repost points at a public post and shows it, or says it is no longer available; a repost of a repost points at the original; it counts as a post', async () => {
    const writer = await k.person()
    const [a, b, c] = [await k.person(), await k.person(), await k.person()]
    for (const p of [writer, a, b]) k.settled(p)
    await k.connect(writer, a)
    type Seen = { id: string; body: string; repost?: { available: boolean; post?: { id: string; body: string; by: { handle: string } } } }
    const seen = async (p: Person, id: string): Promise<Seen> => (await k.send(p.pc, 'GET', `/v1/pf/posts/${id}`)).data.post
    const original = await k.post(writer, { body: 'The original words', link: 'https://example.com/a' })
    const close = await k.post(writer, { body: 'For connections', visibility: 'connections' })
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/posts', { repost: 'pst_000000000000000000000000' }))).toBe('404 not_found')
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/posts', { repost: 'nonsense' }))).toBe('404 not_found')
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/posts', { repost: close, body: 'Look' }))).toBe('400 bad_request')
    expect(code(await k.send(b.pc, 'POST', '/v1/pf/posts', { repost: close }))).toBe('404 not_found')
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/posts', { repost: original, link: 'https://example.com/mine' }))).toBe('400 bad_request')
    // with words of one's own, or with none
    const made = await k.send(a.pc, 'POST', '/v1/pf/posts', { repost: original, body: 'Read this' })
    expect(made.status, JSON.stringify(made.data)).toBe(201)
    expect(made.data.post).toMatchObject({ body: 'Read this', mine: true, repost: { available: true, post: { id: original, body: 'The original words', link: 'https://example.com/a', by: { handle: writer.handle } } } })
    const first = made.data.post.id as string
    // a repost of a repost points at the original
    const second = (await k.send(b.pc, 'POST', '/v1/pf/posts', { repost: first })).data.post
    expect(second).toMatchObject({ body: '', repost: { available: true, post: { id: original } } })
    expect(k.rows(`SELECT repost_of FROM pf_posts WHERE post_id IN ('${first}', '${second.id}')`)).toEqual([[original], [original]])
    expect((await k.feed(c, '?scope=public') as unknown as Seen[]).find((p) => p.id === first)).toMatchObject({ repost: { available: true, post: { id: original } } })
    // an ordinary post says nothing about a repost
    expect(await seen(c, original)).not.toHaveProperty('repost')
    // the original's writer blocks a reader: that reader sees the repost, not the original in it
    await k.send(writer.pc, 'POST', '/v1/pf/blocks', { handle: c.handle })
    expect((await seen(c, first)).repost).toEqual({ available: false })
    expect((await seen(b, first)).repost).toMatchObject({ available: true })
    // for connections only from now on: a connection still sees it there, a stranger does not
    await k.send(writer.pc, 'POST', `/v1/pf/posts/${original}/edit`, { body: 'The original words', visibility: 'connections' })
    expect((await seen(b, first)).repost).toEqual({ available: false })
    expect((await seen(a, first)).repost).toMatchObject({ available: true })
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/posts', { repost: first }))).toBe('400 bad_request')
    await k.send(writer.pc, 'POST', `/v1/pf/posts/${original}/edit`, { body: 'The original words', visibility: 'public' })
    // hidden: not available, also not to its own writer inside a repost
    k.sql(`UPDATE pf_posts SET status = 'hidden' WHERE post_id = '${original}'`)
    expect((await seen(b, first)).repost).toEqual({ available: false })
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/posts', { repost: original }))).toBe('404 not_found')
    k.sql(`UPDATE pf_posts SET status = 'shown' WHERE post_id = '${original}'`)
    expect((await seen(b, first)).repost).toMatchObject({ available: true })
    // deleted: the reposts stay and say so
    expect((await k.send(writer.pc, 'POST', `/v1/pf/posts/${original}/delete`, {})).status).toBe(200)
    expect(await seen(b, first)).toMatchObject({ body: 'Read this', repost: { available: false } })
    expect(await seen(a, second.id)).toMatchObject({ repost: { available: false } })
    // a repost is a post of the day (2 for a new account here)
    const source = await k.post(a, { body: 'Something to pass on' })
    const fresh = await k.person()
    for (let i = 0; i < 2; i++) expect((await k.send(fresh.pc, 'POST', '/v1/pf/posts', { repost: source })).status).toBe(201)
    expect(code(await k.send(fresh.pc, 'POST', '/v1/pf/posts', { repost: source }))).toBe('429 rate_limited')
  })

  it('an appeal: once per decision, by the person concerned, from the computer; it reaches the queue and is answered with the owner\'s actions; the one call a suspended account has', async () => {
    const writer = await k.person()
    const reporter = await k.person()
    for (const p of [writer, reporter]) k.settled(p)
    k.sql(`UPDATE pf_reports SET state = 'done' WHERE state = 'new'`)
    const why = 'This is my own work and breaks no rule.'
    const queue = async (): Promise<any[]> => (await k.ownerCmd({ cmd: 'mod-queue' })).body.reports // eslint-disable-line @typescript-eslint/no-explicit-any
    const hide = async (ref: string, kind = 'post'): Promise<string> => {
      expect((await k.report(reporter, { kind, ref, reason: 'Looks like a scam' })).status).toBe(200)
      const rid = (await queue()).find((r) => r.ref === ref).id as string
      expect((await k.ownerCmd({ cmd: 'mod-resolve', id: rid, action: 'hide' })).status).toBe(200)
      return rid
    }
    const shown = await k.post(writer, { body: 'A post nobody minds' })
    const first = await k.post(writer, { body: 'My honest offer' })
    await hide(first)
    expect((await k.send(writer.pc, 'GET', '/v1/pf/appeals')).data).toEqual({ appeals: [{ kind: 'post', ref: first, text: 'My honest offer', appealed: false, answered: false }] })

    // what cannot be appealed, and by whom
    for (const body of [{ kind: 'post', ref: first }, { kind: 'post', ref: first, text: 'Too short' }, { kind: 'post', ref: first, text: 'x'.repeat(1001) }, { kind: 'planet', ref: first, text: why }, { kind: 'post', text: why }, { kind: 'account', text: why }]) {
      expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', body)), JSON.stringify(body).slice(0, 50)).toBe('400 bad_request')
    }
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: shown, text: why }))).toBe('404 not_found')
    expect(code(await k.send(reporter.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: first, text: why }))).toBe('404 not_found')
    const phone = newDeviceKey()
    expect((await k.send(writer.pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })).status).toBe(201)
    expect(code(await k.send(phone, 'POST', '/v1/pf/appeals', { kind: 'post', ref: first, text: why }))).toBe('403 computer_only')
    expect(await queue()).toEqual([])

    // once
    expect((await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: first, text: `  ${why}  ` })).status).toBe(201)
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: first, text: 'Let me say it again, louder.' }))).toBe('409 already')
    expect((await k.send(writer.pc, 'GET', '/v1/pf/appeals')).data.appeals).toMatchObject([{ ref: first, appealed: true, answered: false }])
    // in the queue with its text; it is no report of somebody else
    const q = await queue()
    expect(q).toMatchObject([{ kind: 'post', ref: first, appeal: true, reason: why, state: 'new', reports: 1, reporter: { handle: writer.handle }, target: { handle: writer.handle }, content: { text: 'My honest offer', hidden: true } }])
    expect((await k.ownerCmd({ cmd: 'mod-account', handle: writer.handle })).body).toMatchObject({ reportsAbout: 1, reportsBy: 0, appeals: 1 })
    // dismissed: the decision stays, the person is told, and that was the one appeal
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: q[0].id, action: 'dismiss', note: 'Still a scam' })).status).toBe(200)
    expect(k.rows(`SELECT status FROM pf_posts WHERE post_id = '${first}'`)).toEqual([['hidden']])
    expect(k.events(writer, 'notice').slice(-1)).toEqual(['moderation-keep-post'])
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: first, text: why }))).toBe('409 already')
    expect((await k.send(writer.pc, 'GET', '/v1/pf/appeals')).data.appeals).toMatchObject([{ ref: first, appealed: true, answered: true }])
    expect(await queue()).toEqual([])
    expect(String(k.rows(`SELECT details FROM lic_audit WHERE command = 'mod-dismiss' ORDER BY at DESC LIMIT 1`)[0]![0])).toContain('"appeal":true')

    // granted: shown again with the existing notice; a later decision about the same post can be appealed again
    const second = await k.post(writer, { body: 'Another honest offer' })
    const rid = await hide(second)
    expect((await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: second, text: why })).status).toBe(201)
    const appeal = (await queue()).find((r) => r.ref === second)
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: appeal.id, action: 'restore' })).status).toBe(200)
    expect(k.events(writer, 'notice').slice(-1)).toEqual(['moderation-restore-post'])
    expect((await k.feed(reporter, '?scope=public')).some((p) => p.id === second)).toBe(true)
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: second, text: why }))).toBe('404 not_found')
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: rid, action: 'hide' })).status).toBe(200)
    expect((await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: second, text: 'Hidden a second time, and wrong again.' })).status).toBe(201)
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: second, text: why }))).toBe('409 already')

    // what reports alone hid (nobody has looked yet) can be appealed; dismissing the REPORT shows it again and answers the appeal
    const other = await k.person()
    k.settled(other)
    const third = await k.post(writer, { body: 'Two people dislike this' })
    await k.report(reporter, { kind: 'post', ref: third, reason: 'I dislike it' })
    expect((await k.report(other, { kind: 'post', ref: third, reason: 'Me too' })).data).toMatchObject({ hidden: true })
    expect((await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'post', ref: third, text: why })).status).toBe(201)
    // an appeal is not a reporter
    const about = (await queue()).filter((r) => r.ref === third)
    expect(about.map((r) => [r.appeal, r.reports])).toEqual([[false, 2], [false, 2], [true, 2]])
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: about[0].id, action: 'dismiss' })).status).toBe(200)
    expect(k.rows(`SELECT status FROM pf_posts WHERE post_id = '${third}'`)).toEqual([['shown']])
    expect(k.events(writer, 'notice').slice(-1)).toEqual(['moderation-restore-post'])
    expect((await queue()).filter((r) => r.ref === third)).toEqual([])

    // a comment
    const theirs = await k.post(reporter, { body: 'A post to comment on' })
    const comment = (await k.send(writer.pc, 'POST', `/v1/pf/posts/${theirs}/comments`, { body: 'My comment' })).data.comment as string
    await hide(comment, 'comment')
    expect((await k.send(writer.pc, 'GET', '/v1/pf/appeals')).data.appeals.map((a: { kind: string; ref: string }) => [a.kind, a.ref])).toEqual([['post', second], ['post', first], ['comment', comment]])
    expect((await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'comment', ref: comment, text: why })).status).toBe(201)

    // a suspended account: nothing works but this one call, once
    expect((await k.report(reporter, { kind: 'account', ref: writer.handle, reason: 'Sells scams' })).status).toBe(200)
    const aid = (await queue()).find((r) => r.kind === 'account' && !r.appeal).id as string
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: aid, action: 'suspend' })).status).toBe(200)
    for (const [method, uri, body] of [['GET', '/v1/pf/feed', undefined], ['GET', '/v1/pf/appeals', undefined], ['POST', '/v1/pf/posts', { body: 'Hello' }], ['POST', '/v1/pf/appeals', { kind: 'post', ref: second, text: why }], ['POST', '/v1/pf/reports', { kind: 'post', ref: theirs, reason: 'Revenge' }]] as const) {
      expect(code(await k.send(writer.pc, method, uri, body)), `${method} ${uri}`).toBe('403 account_suspended')
    }
    expect(code(await k.send(phone, 'POST', '/v1/pf/appeals', { kind: 'account', text: why }))).toBe('403 computer_only')
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'account', text: 'no' }))).toBe('400 bad_request')
    expect((await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'account', text: 'I sell nothing. Please look again.' })).status).toBe(201)
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'account', text: 'I sell nothing. Please look again.' }))).toBe('409 already')
    const mine = (await queue()).find((r) => r.kind === 'account' && r.appeal)
    expect(mine).toMatchObject({ ref: writer.id, reason: 'I sell nothing. Please look again.', reporter: { handle: writer.handle, status: 'suspended' }, target: { handle: writer.handle } })
    // kept: still suspended, and no second appeal
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: mine.id, action: 'dismiss' })).status).toBe(200)
    expect(k.events(writer, 'notice').slice(-1)).toEqual(['moderation-keep-account'])
    expect(code(await k.send(writer.pc, 'GET', '/v1/pf/feed'))).toBe('403 account_suspended')
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'account', text: 'I sell nothing. Please look again.' }))).toBe('409 already')
    // lifted: the account works, and it has no suspension to appeal
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: mine.id, action: 'unsuspend' })).status).toBe(200)
    expect(k.events(writer, 'notice').slice(-1)).toEqual(['moderation-unsuspend-account'])
    expect((await k.send(writer.pc, 'GET', '/v1/pf/feed')).status).toBe(200)
    expect(code(await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'account', text: why }))).toBe('400 bad_request')
    // suspended a second time is a new decision
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: aid, action: 'suspend' })).status).toBe(200)
    expect((await k.send(writer.pc, 'POST', '/v1/pf/appeals', { kind: 'account', text: why })).status).toBe(201)
    // the account goes: its appeals go with it
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: aid, action: 'unsuspend' })).status).toBe(200)
    expect((await k.send(writer.pc, 'DELETE', '/v1/pf/account')).status).toBe(200)
    expect(k.rows(`SELECT COUNT(*) FROM pf_reports WHERE reporter = '${writer.id}'`)).toEqual([[0]])
  })
})
