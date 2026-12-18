/**
 * The community in topics at the gateway (gateway/site/app/forum.php; docs/plan/personal-community-spec.md section 17),
 * under PHP's own web server: the account the computer makes by itself (nothing personal, not listed, reads and votes
 * but does not write until a name is chosen; the handle once), the topics, posts with a title, votes, score, karma,
 * Hot / New / Top, pinned and locked posts, flairs and who sets them, threaded comments with their depth limit and
 * their notices, deleting, blocking, search, a member's profile, Pothipath's staff role, and reports of posts and
 * comments through the queue of C6. Skipped without php.
 */
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newDeviceKey, signRequest, type DeviceKey } from './gateway-sign.ts'
import { code, gatewayKit, havePhp, startTestGateway, type Sent, type TestGateway } from './gateway-testkit.ts'

vi.setConfig({ testTimeout: 30_000 })
if (!havePhp) console.warn('forum.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

interface Member { pc: DeviceKey; id: string; handle: string }
const admin = newDeviceKey()

function forumKit(g: () => TestGateway) {
  const k = gatewayKit(g)
  let n = 0
  /** an account the computer made by itself, then named (unless `named` is false) */
  const member = async (o: { named?: boolean; plan?: string } = {}): Promise<Member> => {
    const { pc } = await k.computer(o.plan ?? 'personal-free')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { auto: true })
    if (r.status !== 201) throw new Error(`auto account: ${code(r)}`)
    let handle = r.data.account.handle as string
    if (o.named !== false) {
      handle = `f${String(++n).padStart(3, '0')}_member`
      const named = await k.send(pc, 'POST', '/v1/pf/forum/name', { handle, name: `Member ${n}` })
      if (named.status !== 200) throw new Error(`name: ${code(named)}`)
    }
    return { pc, id: r.data.account.id as string, handle }
  }
  const post = async (m: Member, body: Record<string, unknown>): Promise<string> => {
    const r = await k.send(m.pc, 'POST', '/v1/pf/forum/posts', { topic: 'help', title: 'A question about bills', ...body })
    if (r.status !== 201) throw new Error(`post: ${code(r)} ${JSON.stringify(r.data)}`)
    return r.data.post.id as string
  }
  const comment = async (m: Member, postId: string, body: string, parent?: string): Promise<Sent> => k.send(m.pc, 'POST', `/v1/pf/forum/posts/${postId}/comments`, { body, ...(parent ? { parent } : {}) })
  const vote = (m: Member, target: string, value: number): Promise<Sent> => k.send(m.pc, 'POST', '/v1/pf/forum/vote', { target, value })
  const list = async (m: Member, query: string): Promise<{ id: string; score: number; pinned: boolean }[]> => {
    const r = await k.send(m.pc, 'GET', `/v1/pf/forum/posts?${query}`)
    if (r.status !== 200) throw new Error(`list: ${code(r)}`)
    return r.data.posts
  }
  const open = (m: Member, id: string): Promise<Sent> => k.send(m.pc, 'GET', `/v1/pf/forum/posts/${id}`)
  const me = async (m: Member): Promise<{ named: boolean; role: string | null; karma: { post: number; comment: number } }> => (await k.send(m.pc, 'GET', '/v1/pf/forum')).data.me
  const rows = (statement: string): unknown[][] => JSON.parse(k.sql(statement) || '[]') as unknown[][]
  const events = (m: Member, kind: string): string[] => rows(`SELECT ref FROM pf_events WHERE account_id = '${m.id}' AND kind = '${kind}' ORDER BY seq`).map((r) => String(r[0]))
  const settled = (m: Member): void => { k.sql(`UPDATE pf_accounts SET created_at = created_at - ${8 * 86400000} WHERE account_id = '${m.id}'`) }
  const ownerCmd = async (b: object): Promise<{ status: number; body: any }> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const text = JSON.stringify(b)
    const headers = { ...signRequest(admin, { audience: g().audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
    const r = await fetch(g().base + '/v1/admin', { method: 'POST', headers, body: text })
    return { status: r.status, body: await r.json() }
  }
  return { ...k, member, post, comment, vote, list, open, me, rows, events, settled, ownerCmd }
}

describe.skipIf(!havePhp)('the community in topics at the gateway (PHP)', () => {
  let gw: TestGateway
  const k = forumKit(() => gw)
  beforeAll(async () => {
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'admin_public_keys' => ['${admin.publicKey}']`, `'rate_search' => 100000`, `'rate_feed' => 100000`,
      `'rate_vote' => 100000`, `'rate_upload' => 100000`, `'reports_hide' => 2`, `'posts_per_day_new' => 3`])
  }, 30_000)
  afterAll(() => gw?.stop())

  it('every copy is a member: the computer makes the account by itself, with nothing personal and not listed; it reads and votes, writes after choosing a name, and the handle once', async () => {
    const { pc } = await k.computer('personal-free')
    const made = await k.send(pc, 'POST', '/v1/pf/account', { auto: true })
    expect(made.status, JSON.stringify(made.data)).toBe(201)
    expect(made.data.account.handle).toMatch(/^member_[a-z2-9]{6}$/)
    expect(made.data.account).toMatchObject({ name: 'PA Studio member', headline: '' })
    const m: Member = { pc, id: made.data.account.id, handle: made.data.account.handle }
    // asked again (the computer starts again): the same account
    const again = await k.send(pc, 'POST', '/v1/pf/account', { auto: true })
    expect(again.status).toBe(200)
    expect(again.data.account.id).toBe(m.id)
    // not found by others until the person chooses to appear
    const other = await k.member()
    expect((await k.send(other.pc, 'GET', `/v1/pf/people?q=${m.handle}`)).data.people).toEqual([])
    expect(await k.me(m)).toEqual({ named: false, role: null, karma: { post: 0, comment: 0 } })
    // reads and votes; does not write
    const theirs = await k.post(other, { title: 'GST on a bill of supply?' })
    expect((await k.list(m, 'sort=new')).map((p) => p.id)).toContain(theirs)
    expect((await k.vote(m, theirs, 1)).data).toMatchObject({ score: 1, myVote: 1 })
    expect(code(await k.send(m.pc, 'POST', '/v1/pf/forum/posts', { topic: 'help', title: 'Hello there' }))).toBe('403 name_needed')
    expect(code(await k.comment(m, theirs, 'Me too'))).toBe('403 name_needed')
    // choosing: a handle of the rules, not one that looks like ours or like an automatic one
    for (const [handle, want] of [['Bad Handle', '400 bad_handle'], ['admin', '409 handle_taken'], ['member_abc123', '409 handle_taken'], [other.handle, '409 handle_taken']] as const) {
      expect(code(await k.send(m.pc, 'POST', '/v1/pf/forum/name', { handle, name: 'Asha Traders' })), handle).toBe(want)
    }
    expect(code(await k.send(m.pc, 'POST', '/v1/pf/forum/name', { handle: 'asha_traders', name: 'x' }))).toBe('400 bad_request')
    const named = await k.send(m.pc, 'POST', '/v1/pf/forum/name', { handle: 'asha_traders', name: 'Asha Traders' })
    expect(named.status).toBe(200)
    expect(named.data.account).toMatchObject({ handle: 'asha_traders', name: 'Asha Traders' })
    expect(named.data.me.named).toBe(true)
    expect((await k.send(other.pc, 'GET', '/v1/pf/people?q=asha')).data.people.map((p: { handle: string }) => p.handle)).toEqual(['asha_traders'])
    // the handle stays; the name may change
    expect(code(await k.send(m.pc, 'POST', '/v1/pf/forum/name', { handle: 'asha_two', name: 'Asha' }))).toBe('409 handle_fixed')
    expect((await k.send(m.pc, 'POST', '/v1/pf/forum/name', { name: 'Asha T.' })).data.account).toMatchObject({ handle: 'asha_traders', name: 'Asha T.' })
    expect((await k.comment(m, theirs, 'Me too')).status).toBe(201)
  })

  it('topics, posts with a title, flairs and who sets them, Announcements for Pothipath only', async () => {
    const m = await k.member()
    k.settled(m)
    const topics = (await k.send(m.pc, 'GET', '/v1/pf/forum')).data.topics as { id: string; staffOnly: boolean; flairs: { id: string; by: string }[] }[]
    expect(topics.map((t) => t.id)).toEqual(['announcements', 'help', 'billing-gst', 'automations', 'show-your-app', 'ideas', 'phone', 'introductions', 'lounge'])
    expect(topics[0].staffOnly).toBe(true)
    const bad: [Record<string, unknown>, string][] = [
      [{ topic: 'nowhere', title: 'Hello there' }, '404 not_found'], [{ topic: 'help', title: 'Hi' }, '400 bad_request'], [{ topic: 'help', title: 'x'.repeat(301) }, '400 bad_request'],
      [{ topic: 'help', title: 'Hello there', body: 'x'.repeat(10_001) }, '400 bad_request'], [{ topic: 'help', title: 'Hello there', link: 'http://example.com' }, '400 bad_link'],
      [{ topic: 'help', title: 'Hello there', flair: 'shipped' }, '400 bad_request'], [{ topic: 'ideas', title: 'Dark mode please', flair: 'shipped' }, '403 forbidden'],
      [{ topic: 'announcements', title: 'Version 2 is out' }, '403 forbidden'], [{ topic: 'help', title: 'Hello there', images: ['upl_000000000000000000000000'] }, '400 bad_request'],
      [{ topic: 'help', title: 'Hello there', listing: 'lst_000000000000000000000000' }, '400 bad_request'],
    ]
    for (const [body, want] of bad) expect(code(await k.send(m.pc, 'POST', '/v1/pf/forum/posts', body)), JSON.stringify(body).slice(0, 70)).toBe(want)
    const made = await k.send(m.pc, 'POST', '/v1/pf/forum/posts', { topic: 'ideas', title: '  Dark   mode\nplease  ', body: '<b>Night</b> work\r\n\r\n\r\n\r\nis common', link: 'https://example.com/x', flair: 'idea' })
    expect(made.status, JSON.stringify(made.data)).toBe(201)
    // text stays text, on one line for the title; the writer's own vote is not counted
    expect(made.data.post).toMatchObject({ topic: 'ideas', title: 'Dark mode please', body: '<b>Night</b> work\n\nis common', link: 'https://example.com/x', flair: 'idea', score: 0, myVote: 0, comments: 0, pinned: false, locked: false, mine: true, by: { handle: m.handle } })
    const id = made.data.post.id as string
    expect(code(await k.vote(m, id, 1))).toBe('400 bad_request')
    // the writer edits the body, the link and a flair of their own; the title stays
    const edited = await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${id}/edit`, { body: 'Night work is common.', link: null, title: 'Changed?' })
    expect(edited.data.post).toMatchObject({ title: 'Dark mode please', body: 'Night work is common.', link: null })
    expect(edited.data.post.edited).not.toBeNull()
    expect(code(await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${id}/edit`, { flair: 'planned' }))).toBe('403 forbidden')
    // staff: Pothipath's role, given by the owner; they post in Announcements and set any flair, which the writer cannot change back
    const staff = await k.member()
    expect((await k.ownerCmd({ cmd: 'forum-role', handle: staff.handle, role: 'admin' })).body).toEqual({ handle: staff.handle, role: 'admin' })
    expect((await k.send(staff.pc, 'POST', '/v1/pf/forum/posts', { topic: 'announcements', title: 'PA Studio 1.2 is out', flair: 'release' })).status).toBe(201)
    expect((await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', { target: id, action: 'flair', flair: 'planned' })).status).toBe(200)
    expect(code(await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${id}/edit`, { flair: 'idea' }))).toBe('403 forbidden')
    expect((await k.open(m, id)).data.post.flair).toBe('planned')
    expect(code(await k.send(m.pc, 'POST', '/v1/pf/forum/mod', { target: id, action: 'lock' }))).toBe('403 forbidden')
    // the owner changes a topic without a release
    expect((await k.ownerCmd({ cmd: 'forum-topic', id: 'lounge', name: 'Chai corner', about: 'Small talk.', flairs: [['fun', 'Fun', 'writer']] })).body.topic).toMatchObject({ id: 'lounge', flairs: [{ id: 'fun', label: 'Fun', by: 'writer' }] })
  })

  it('votes: once per person, changed or taken back; score, Hot / New / Top, and the karma of the writer', async () => {
    const writer = await k.member()
    k.settled(writer)
    const voters = [await k.member(), await k.member(), await k.member()]
    const topic = 'topic=automations'
    const old = await k.post(writer, { topic: 'automations', title: 'Old but loved' })
    k.sql(`UPDATE pf_threads SET created_at = created_at - ${3 * 86400000} WHERE post_id = '${old}'`)
    const fresh = await k.post(writer, { topic: 'automations', title: 'Brand new' })
    const disliked = await k.post(writer, { topic: 'automations', title: 'Not so good' })
    for (const v of voters) expect((await k.vote(v, old, 1)).status).toBe(200)
    expect((await k.vote(voters[0], disliked, -1)).data).toEqual({ target: disliked, score: -1, myVote: -1 })
    expect((await k.vote(voters[1], disliked, -1)).data.score).toBe(-2)
    // changed and taken back
    expect((await k.vote(voters[1], disliked, 1)).data.score).toBe(0)
    expect((await k.vote(voters[1], disliked, 0)).data.score).toBe(-1)
    for (const v of [2, '1', null, 5]) expect(code(await k.vote(voters[0], old, v as number))).toBe('400 bad_request')
    expect(code(await k.vote(voters[0], 'thr_000000000000000000000000', 1))).toBe('404 not_found')
    expect((await k.list(voters[0], `${topic}&sort=new`)).map((p) => p.id)).toEqual([disliked, fresh, old])
    expect((await k.list(voters[0], `${topic}&sort=top&t=all`)).map((p) => [p.id, p.score])).toEqual([[old, 3], [fresh, 0], [disliked, -1]])
    // top of the day leaves the old one out
    expect((await k.list(voters[0], `${topic}&sort=top&t=day`)).map((p) => p.id)).toEqual([fresh, disliked])
    // hot: three days of age outweigh three votes (between a score of 0 and -1 the age decides, as log10(1) is 0)
    const hot = (await k.list(voters[0], `${topic}&sort=hot`)).map((p) => p.id)
    expect(hot[2]).toBe(old)
    expect(new Set(hot.slice(0, 2))).toEqual(new Set([fresh, disliked]))
    expect((await k.list(voters[0], topic)).map((p) => p.id)).toEqual(hot)
    expect((await k.me(writer)).karma).toEqual({ post: 2, comment: 0 })
    // the voter sees their own vote
    expect((await k.open(voters[0], old)).data.post).toMatchObject({ score: 3, myVote: 1 })
    expect((await k.open(voters[1], disliked)).data.post).toMatchObject({ score: -1, myVote: 0 })
  })

  it('comments are threaded, 8 deep; the writers are told once until they look; deleting keeps what answers it; votes give comment karma', async () => {
    const op = await k.member()
    const a = await k.member()
    const b = await k.member()
    k.settled(op); k.settled(a); k.settled(b)
    const id = await k.post(op, { title: 'Printing on A4' })
    const first = (await k.comment(a, id, 'Use the A4 layout in Print.')).data.comment.id as string
    const answered = await k.comment(b, id, 'That worked, thanks.', first)
    // the new comment comes back whole, as the screen shows it
    expect(answered.data.comment).toMatchObject({ parent: first, depth: 1, body: 'That worked, thanks.', score: 0, myVote: 0, mine: true, edited: null, by: { handle: b.handle } })
    const answer = answered.data.comment.id as string
    // the post's writer once, the comment's writer once
    expect(k.events(op, 'forum')).toEqual([`reply:${id}`])
    expect(k.events(a, 'forum')).toEqual([`reply:${id}`])
    await k.comment(b, id, 'One more thing.', first)
    expect(k.events(op, 'forum')).toEqual([`reply:${id}`])
    // looking at the post: the next answer tells again
    await k.open(op, id)
    await k.comment(a, id, 'Also check the margins.')
    expect(k.events(op, 'forum')).toEqual([`reply:${id}`, `reply:${id}`])
    // the depth: a chain of 8 levels, the 9th refused
    let parent = answer
    for (let d = 2; d < 8; d++) parent = (await k.comment(d % 2 ? a : b, id, `Level ${d}`, parent)).data.comment.id as string
    expect(code(await k.comment(a, id, 'Level 8', parent))).toBe('400 too_deep')
    expect(code(await k.comment(a, id, 'Lost', 'rpl_000000000000000000000000'))).toBe('404 not_found')
    for (const body of ['', 'x'.repeat(4001)]) expect(code(await k.comment(a, id, body))).toBe('400 bad_request')
    // votes on comments are comment karma
    expect((await k.vote(op, first, 1)).data.score).toBe(1)
    expect((await k.vote(b, first, 1)).data.score).toBe(2)
    expect((await k.me(a)).karma.comment).toBe(2)
    // the tree as a reader gets it: parents, depths, the best first
    const read = await k.open(b, id)
    const comments = read.data.comments as { id: string; parent: string | null; depth: number; score: number; body: string; deleted?: boolean }[]
    expect(read.data.post.comments).toBe(comments.length)
    expect(comments[0]).toMatchObject({ id: first, parent: null, depth: 0, score: 2 })
    expect(comments.find((c) => c.id === answer)).toMatchObject({ parent: first, depth: 1 })
    // deleted with answers: "[deleted]" with its place; its karma goes
    expect((await k.send(a.pc, 'POST', `/v1/pf/forum/comments/${first}/delete`)).status).toBe(200)
    const after = (await k.open(b, id)).data.comments as { id: string; deleted?: boolean; by: unknown; body: string }[]
    expect(after.find((c) => c.id === first)).toMatchObject({ deleted: true, by: null, body: '' })
    expect(after.find((c) => c.id === answer)).toBeTruthy()
    expect((await k.me(a)).karma.comment).toBe(0)
    // a comment of somebody else is not mine to edit; my own is, and says so
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/forum/comments/${answer}/edit`, { body: 'Mine now' }))).toBe('404 not_found')
    const edited = await k.send(b.pc, 'POST', `/v1/pf/forum/comments/${answer}/edit`, { body: 'That worked. Thanks!' })
    expect(edited.status).toBe(200)
    expect(edited.data.comment).toMatchObject({ id: answer, body: 'That worked. Thanks!', mine: true })
    expect(edited.data.comment.edited).toEqual(expect.any(String))
    expect(((await k.open(a, id)).data.comments as { id: string; edited: string | null }[]).find((c) => c.id === answer)!.edited).not.toBeNull()
  })

  it('a post deleted with comments keeps its title and its comments; without comments it goes', async () => {
    const m = await k.member()
    const r = await k.member()
    k.settled(m)
    const lonely = await k.post(m, { title: 'Nobody answers this' })
    const busy = await k.post(m, { title: 'Everybody answers this', body: 'Long text' })
    await k.vote(r, busy, 1)
    await k.comment(r, busy, 'An answer')
    for (const id of [lonely, busy]) expect((await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${id}/delete`)).status).toBe(200)
    expect(code(await k.open(r, lonely))).toBe('404 not_found')
    const kept = await k.open(r, busy)
    expect(kept.data.post).toMatchObject({ title: 'Everybody answers this', body: '', by: null, deleted: true, score: 0 })
    expect(kept.data.comments).toHaveLength(1)
    expect((await k.list(r, 'topic=help&sort=new')).map((p) => p.id)).not.toContain(busy)
    expect(code(await k.vote(r, busy, 1))).toBe('409 gone')
    expect(code(await k.comment(r, busy, 'Late'))).toBe('409 gone')
    expect((await k.me(m)).karma.post).toBe(0)
  })

  it('blocking: a blocked person\'s posts are not listed; their comment is a placeholder that keeps its answers', async () => {
    const op = await k.member()
    const rude = await k.member()
    const reader = await k.member()
    k.settled(op); k.settled(rude)
    const id = await k.post(op, { topic: 'lounge', title: 'Morning chai' })
    const theirs = await k.post(rude, { topic: 'lounge', title: 'Something rude' })
    const c = (await k.comment(rude, id, 'A rude comment')).data.comment.id as string
    await k.comment(op, id, 'Please be kind.', c)
    expect((await k.send(reader.pc, 'POST', '/v1/pf/blocks', { handle: rude.handle })).status).toBe(200)
    expect((await k.list(reader, 'topic=lounge&sort=new')).map((p) => p.id)).toEqual([id])
    expect(code(await k.open(reader, theirs))).toBe('404 not_found')
    const comments = (await k.open(reader, id)).data.comments as { id: string; blocked?: boolean; body: string; by: unknown }[]
    expect(comments.find((x) => x.id === c)).toMatchObject({ blocked: true, body: '', by: null })
    expect(comments).toHaveLength(2)
    expect(code(await k.vote(reader, c, -1))).toBe('404 not_found')
  })

  it('staff remove, restore, lock and pin; the writer is told and still sees their own; others do not find it', async () => {
    const staff = await k.member()
    await k.ownerCmd({ cmd: 'forum-role', handle: staff.handle, role: 'mod' })
    expect((await k.me(staff)).role).toBe('mod')
    const m = await k.member()
    const r = await k.member()
    k.settled(m)
    const id = await k.post(m, { topic: 'billing-gst', title: 'Buy my course now' })
    const keep = await k.post(m, { topic: 'billing-gst', title: 'HSN codes on a bill' })
    const c = (await k.comment(r, keep, 'Spam comment')).data.comment.id as string
    for (const body of [{ target: id, action: 'explode' }, { target: c, action: 'lock' }, { target: 'thr_x', action: 'remove' }]) expect(code(await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', body))).toBe('400 bad_request')
    expect((await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', { target: id, action: 'remove' })).status).toBe(200)
    expect(code(await k.open(r, id))).toBe('404 not_found')
    expect((await k.open(m, id)).data.post).toMatchObject({ removed: true, mine: true })
    expect(k.events(m, 'forum')).toContain(`removed:${id}`)
    expect((await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', { target: c, action: 'remove' })).status).toBe(200)
    const seen = (await k.open(m, keep)).data
    expect(seen.comments[0]).toMatchObject({ id: c, removed: true, body: '' })
    expect(seen.post.comments).toBe(0)
    expect((await k.open(r, keep)).data.comments[0]).toMatchObject({ removed: true, body: 'Spam comment', mine: true })
    expect((await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', { target: id, action: 'restore' })).status).toBe(200)
    expect((await k.open(r, id)).status).toBe(200)
    // locked: no comments, no edits; votes still count
    await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', { target: keep, action: 'lock' })
    expect(code(await k.comment(r, keep, 'Too late'))).toBe('403 locked')
    expect(code(await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${keep}/edit`, { body: 'x' }))).toBe('403 locked')
    expect((await k.vote(r, keep, 1)).status).toBe(200)
    // pinned first under Hot in its topic, at most 2
    const third = await k.post(m, { topic: 'billing-gst', title: 'Third one' })
    for (const p of [id, keep]) expect((await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', { target: p, action: 'pin' })).status).toBe(200)
    expect(code(await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', { target: third, action: 'pin' }))).toBe('409 limit_reached')
    const hot = await k.list(r, 'topic=billing-gst')
    expect(hot.slice(0, 2).every((p) => p.pinned)).toBe(true)
    expect(hot[2].id).toBe(third)
    // every staff action left a row
    expect(k.rows(`SELECT COUNT(*) FROM pf_audit WHERE account_id = '${staff.id}' AND action LIKE 'forum.mod.%'`)).toEqual([[6]])
    // the role is taken back
    await k.ownerCmd({ cmd: 'forum-role', handle: staff.handle, role: 'none' })
    expect(code(await k.send(staff.pc, 'POST', '/v1/pf/forum/mod', { target: id, action: 'unpin' }))).toBe('403 forbidden')
  })

  it('reports of posts and comments go to the owner\'s queue; two reporters hide; the owner restores', async () => {
    const m = await k.member()
    const [x, y] = [await k.member(), await k.member()]
    k.settled(m)
    const id = await k.post(m, { topic: 'lounge', title: 'Rude title here', body: 'Rude words' })
    const c = (await k.comment(m, id, 'A rude comment')).data.comment.id as string
    expect(code(await k.send(m.pc, 'POST', '/v1/pf/reports', { kind: 'thread', ref: id, reason: 'This is rude' }))).toBe('400 bad_request')
    expect((await k.send(x.pc, 'POST', '/v1/pf/reports', { kind: 'reply', ref: c, reason: 'Rude comment' })).status).toBe(200)
    expect((await k.send(x.pc, 'POST', '/v1/pf/reports', { kind: 'thread', ref: id, reason: 'This is rude' })).data).toEqual({ ok: true })
    expect((await k.send(y.pc, 'POST', '/v1/pf/reports', { kind: 'thread', ref: id, reason: 'Rude, really' })).data).toEqual({ ok: true, hidden: true })
    // what one cannot see any more, one cannot report
    expect(code(await k.send(y.pc, 'POST', '/v1/pf/reports', { kind: 'reply', ref: c, reason: 'Rude comment' }))).toBe('404 not_found')
    expect(code(await k.open(x, id))).toBe('404 not_found')
    expect((await k.open(m, id)).data.post).toMatchObject({ hidden: true })
    const queue = (await k.ownerCmd({ cmd: 'mod-queue' })).body.reports as { id: string; kind: string; ref: string; content: { text: string; hidden: boolean } }[]
    const about = queue.filter((r) => r.ref === id)
    expect(about).toHaveLength(2)
    expect(about[0].content).toMatchObject({ text: 'Rude title here\nRude words', hidden: true })
    expect(queue.find((r) => r.ref === c)?.kind).toBe('reply')
    // the writer can appeal what the reports hid
    expect(((await k.send(m.pc, 'GET', '/v1/pf/appeals')).data.appeals as { kind: string; ref: string }[]).map((a) => [a.kind, a.ref])).toEqual([['thread', id]])
    expect((await k.ownerCmd({ cmd: 'mod-resolve', id: about[0].id, action: 'restore' })).status).toBe(200)
    expect((await k.open(x, id)).status).toBe(200)
  })

  it('search finds posts by their words; a member\'s profile has karma, posts and comments; a deleted account takes its votes back', async () => {
    const m = await k.member()
    const v = await k.member()
    k.settled(m)
    const id = await k.post(m, { topic: 'phone', title: 'Epson printer from the phone', body: 'Works over Wi-Fi with the A4 layout.' })
    await k.post(m, { topic: 'phone', title: 'Scanner question' })
    await k.comment(v, id, 'Which model exactly?')
    await k.vote(v, id, 1)
    const found = async (q: string, more = ''): Promise<string[]> => ((await k.send(v.pc, 'GET', `/v1/pf/forum/search?q=${encodeURIComponent(q)}${more}`)).data.posts as { id: string }[]).map((p) => p.id)
    expect(await found('epson')).toEqual([id])
    expect(await found('wi-fi', '&topic=phone')).toEqual([id])
    expect(await found('epson', '&topic=help')).toEqual([])
    expect(await found('100%')).toEqual([])
    expect(code(await k.send(v.pc, 'GET', '/v1/pf/forum/search?q=a'))).toBe('400 bad_request')
    const profile = (await k.send(v.pc, 'GET', `/v1/pf/forum/people/${m.handle}`)).data
    expect(profile.member).toMatchObject({ handle: m.handle, named: true, karma: { post: 1, comment: 0 }, relation: 'none' })
    expect(profile.posts).toHaveLength(2)
    expect((await k.send(m.pc, 'GET', `/v1/pf/forum/people/${v.handle}`)).data.comments[0]).toMatchObject({ post: id, title: 'Epson printer from the phone', body: 'Which model exactly?' })
    // the voter leaves: their vote and their comment go, the writer's karma with it
    expect((await k.send(v.pc, 'DELETE', '/v1/pf/account')).status).toBe(200)
    expect((await k.open(m, id)).data).toMatchObject({ post: { score: 0, comments: 0 }, comments: [] })
    expect((await k.me(m)).karma.post).toBe(0)
    expect(k.rows(`SELECT COUNT(*) FROM pf_votes WHERE account_id = '${v.id}'`)).toEqual([[0]])
  })

  it('a link with its preview: made on the writer\'s computer, its picture one of their uploads; a video is read from the link here; a deleted post takes the preview and its picture along', async () => {
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    const m = await k.member()
    k.settled(m) // more than a new account's three posts a day
    const reader = await k.member()
    const up = (await k.send(m.pc, 'POST', '/v1/pf/uploads', { kind: 'post', data: PNG })).data.upload as string
    const page = await k.post(m, { link: 'https://example.com/blog/a', preview: { kind: 'page', title: 'A  blog\npost', description: 'What we learnt', site: 'Example', image: up } })
    const seen = (await k.open(reader, page)).data.post
    expect(seen.preview).toEqual({ kind: 'page', title: 'A blog post', description: 'What we learnt', site: 'Example', image: up, video: null })
    // the reader may read the picture: it is used now
    expect((await k.send(reader.pc, 'GET', `/v1/pf/uploads/${up}`)).status).toBe(200)
    expect((await k.list(reader, 'topic=help&sort=new')).find((p) => p.id === page)).toMatchObject({ preview: { kind: 'page', image: up } })
    // a video: what the computer says about the kind does not count, the link does
    const yt = await k.post(m, { link: 'https://youtu.be/dQw4w9WgXcQ', preview: { kind: 'page', title: 'A video' } })
    expect((await k.open(reader, yt)).data.post.preview).toMatchObject({ kind: 'video', video: { provider: 'youtube', id: 'dQw4w9WgXcQ' } })
    const vm = await k.post(m, { link: 'https://vimeo.com/76979871', preview: { kind: 'video', title: 'V' } })
    expect((await k.open(reader, vm)).data.post.preview.video).toEqual({ provider: 'vimeo', id: '76979871' })
    // refused: a "video" that is no video link, a picture that is not theirs or was used, a picture preview without its picture
    const bad = async (body: object) => (await k.send(m.pc, 'POST', '/v1/pf/forum/posts', { topic: 'help', title: 'Bad preview', ...body })).status
    expect(await bad({ link: 'https://example.com/x', preview: { kind: 'video', title: 'x' } })).toBe(400)
    expect(await bad({ link: 'https://example.com/x', preview: { kind: 'image' } })).toBe(400)
    expect(await bad({ link: 'https://example.com/x', preview: { kind: 'page', image: up } })).toBe(400)
    const theirs = (await k.send(reader.pc, 'POST', '/v1/pf/uploads', { kind: 'post', data: PNG })).data.upload as string
    expect(await bad({ link: 'https://example.com/x', preview: { kind: 'page', image: theirs } })).toBe(400)
    expect(await bad({ link: 'https://example.com/x', preview: 'yes' })).toBe(400)
    // without a link a preview is ignored; an older computer sends none: a plain link
    const plain = await k.post(m, { link: 'https://example.com/plain' })
    expect((await k.open(reader, plain)).data.post.preview).toBeNull()
    // another link drops the old preview (and its picture); the new one comes with it
    const up2 = (await k.send(m.pc, 'POST', '/v1/pf/uploads', { kind: 'post', data: PNG })).data.upload as string
    const edited = await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${page}/edit`, { link: 'https://example.org/other', preview: { kind: 'page', title: 'Other', image: up2 } })
    expect(edited.status, JSON.stringify(edited.data)).toBe(200)
    expect(edited.data.post.preview).toMatchObject({ title: 'Other', image: up2 })
    expect(k.rows(`SELECT COUNT(*) FROM pf_uploads WHERE upload_id = '${up}'`)).toEqual([[0]])
    // the body changes, the link not: the preview stays
    expect((await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${page}/edit`, { body: 'More words' })).data.post.preview).toMatchObject({ title: 'Other' })
    // deleted without comments: the post, its preview and its picture go
    expect((await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${page}/delete`, {})).status).toBe(200)
    expect(k.rows(`SELECT (SELECT COUNT(*) FROM pf_previews WHERE post_id = '${page}'), (SELECT COUNT(*) FROM pf_uploads WHERE upload_id = '${up2}')`)).toEqual([[0, 0]])
  })

  it('a deleted post kept for its comments goes with the last of them; the cleanup takes the ones left from before', async () => {
    const m = await k.member()
    const other = await k.member()
    const id = await k.post(m, { body: 'Kept for a while' })
    const c = (await k.comment(other, id, 'An answer')).data.comment.id as string
    expect((await k.send(m.pc, 'POST', `/v1/pf/forum/posts/${id}/delete`, {})).status).toBe(200)
    expect((await k.open(other, id)).data.post).toMatchObject({ deleted: true })
    expect((await k.send(other.pc, 'POST', `/v1/pf/forum/comments/${c}/delete`, {})).status).toBe(200)
    expect((await k.open(other, id)).status).toBe(404)
    // one left behind by an older gateway: a deleted post without comments
    const old = await k.post(m, { body: 'Older' })
    k.sql(`UPDATE pf_threads SET status = 'deleted', account_id = '' WHERE post_id = '${old}'`)
    gw.cron()
    expect(k.rows(`SELECT COUNT(*) FROM pf_threads WHERE post_id = '${old}'`)).toEqual([[0]])
  })
})
