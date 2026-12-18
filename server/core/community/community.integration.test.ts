/**
 * PA Studio, the community on the computer (package C1), end to end: a real Personal install (Free edition, sandbox
 * PostgreSQL, the real licence service in process) and the real PHP gateway under PHP's own web server.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/community
 * Every activated copy is a member (revision 3): the account is made by the computer itself with nothing personal in
 * it, with the computer's own device key; the person chooses how they appear; the welcome notice arrives through the pulse and is confirmed; the profile changes;
 * a gateway that forgot the computer is registered at again; turning it off deletes the account there and here, and on again makes a new one.
 * Skipped without php or the test database.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startCloudSync } from '../cloud/index.ts'
import { havePhp, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { PERSONAL_FILE_NAME, communityConsent } from '../personal/edition.ts'
import { COMMUNITY_FILE_NAME, startCommunity, stopCommunity } from './index.ts'

// each test talks to a real PHP server (and some to a whole install): slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/community integration] ${SKIP_PG}\n`)
if (!havePhp) console.warn('community.integration.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code

describe.skipIf(!PG_URL || !havePhp)('PA Studio: the community on the computer, against the PHP gateway (Free edition)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  const dir = () => h.app.services.config.workspaceDir
  const sql = (statement: string): unknown[][] => {
    const r = spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $s = $p->query($argv[2]); echo $s ? json_encode($s->fetchAll(PDO::FETCH_NUM)) : "[]";', gw.databaseFile, statement], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(r.stderr)
    return JSON.parse(r.stdout || '[]') as unknown[][]
  }
  const view = async () => (await h.admin.get('/personal/community')).data

  beforeAll(async () => {
    p = await startPersonalHarness('community1', 'free', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`], { licencePublicKey: p.licencePublicKey })
    // the gateway behind its address; no timers: the test asks
    startCloudSync(h.app.services, { fetch: gw.fetch, localOrigin: h.base, pollMs: 0 })
    startCommunity(h.app.services, { pulseMs: 0 })
  }, 180_000)
  afterAll(async () => {
    if (h) stopCommunity(h.app.services)
    gw?.stop()
    await p?.close()
  }, 120_000)

  it('every activated copy is a member: opening Community makes the account by itself, with nothing personal in it and not listed', async () => {
    const v = await view()
    expect(v, JSON.stringify(v)).toMatchObject({ available: true, joined: true, named: false, off: false, account: { name: 'PA Studio member', headline: '', status: 'active' } })
    expect(v.account.handle).toMatch(/^member_[a-z2-9]{6}$/)
    // one account of this licence, with the computer's own key, not found by others until the person chooses to appear
    expect(sql(`SELECT kind FROM gw_devices WHERE licence_id = '${p.licenceId}'`)).toEqual([['computer']])
    expect(sql(`SELECT a.handle, f.named, pr.listed FROM pf_accounts a JOIN pf_forum_members f ON f.account_id = a.account_id JOIN pf_profiles pr ON pr.account_id = a.account_id WHERE a.licence_id = '${p.licenceId}'`)).toEqual([[v.account.handle, 0, 0]])
    expect(sql('SELECT COUNT(*) FROM pf_search')).toEqual([[0]])
    // no name, no e-mail address, no password and nothing of the workspace went there
    const stored = fs.readFileSync(gw.databaseFile).toString('latin1')
    for (const word of ['ada@example.com', 'admin-password-1', 'Ada']) expect(stored.includes(word), word).toBe(false)
    expect(JSON.parse(fs.readFileSync(path.join(dir(), COMMUNITY_FILE_NAME), 'utf8'))).toMatchObject({ named: false, account: { handle: v.account.handle } })
    // asked again: the same account
    expect((await view()).account.id).toBe(v.account.id)
    // writing waits for a name
    const w = await h.admin.post('/personal/community/forum/posts', { topic: 'help', title: 'A first question' })
    expect([w.status, code(w)]).toEqual([403, 'name_needed'])
  })

  it('a handle that cannot be one, or a missing name, is refused here; one the gateway refuses is refused there; nothing changes', async () => {
    for (const handle of ['ab', '1abc', 'has space']) {
      const r = await h.admin.post('/personal/community/name', { handle, name: 'Asha Rao' })
      expect([r.status, code(r)], handle).toEqual([400, 'invalid'])
    }
    expect((await h.admin.post('/personal/community/name', { handle: 'asha_rao', name: ' ' })).status).toBe(400)
    const taken = await h.admin.post('/personal/community/name', { handle: 'support', name: 'Asha Rao' })
    expect([taken.status, code(taken)], JSON.stringify(taken.data)).toEqual([409, 'conflict'])
    expect((await view()).named).toBe(false)
  })

  it('choosing how one appears names the account (the handle once); the welcome notice arrives and is confirmed', async () => {
    const r = await h.admin.post('/personal/community/name', { handle: 'Asha_Rao', name: 'Asha Rao' })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data).toMatchObject({ joined: true, named: true, account: { handle: 'asha_rao', name: 'Asha Rao', status: 'active' } })
    const again = await h.admin.post('/personal/community/name', { handle: 'asha_two', name: 'Asha Rao' })
    expect([again.status, code(again)]).toEqual([409, 'conflict'])
    expect((await h.admin.post('/personal/community/profile', { headline: 'Builds stock apps' })).data.account).toMatchObject({ handle: 'asha_rao', headline: 'Builds stock apps' })
    const c = await h.admin.post('/personal/community/check')
    expect(c.data.events).toMatchObject([{ seq: 1, kind: 'notice', ref: 'welcome' }])
    expect(c.data.lastCheck).toMatchObject({ error: null })
    expect(JSON.parse(fs.readFileSync(path.join(dir(), COMMUNITY_FILE_NAME), 'utf8'))).toMatchObject({ seen: 1, named: true, account: { handle: 'asha_rao' } })
    expect(sql(`SELECT a.handle, a.last_event, s.seen FROM pf_accounts a JOIN pf_seen s ON s.account_id = a.account_id WHERE a.licence_id = '${p.licenceId}'`)).toEqual([['asha_rao', 1, 1]])
    // now writing works, in the topics
    const w = await h.admin.post('/personal/community/forum/posts', { topic: 'help', title: 'A first question', body: 'How do I print on A4?' })
    expect(w.status, JSON.stringify(w.data)).toBe(200)
    expect(w.data.post).toMatchObject({ topic: 'help', title: 'A first question', mine: true, by: { handle: 'asha_rao' } })
    expect((await h.admin.get('/personal/community/forum/posts?topic=help&sort=new')).data.posts.map((x: { id: string }) => x.id)).toEqual([w.data.post.id])
    expect((await h.admin.post(`/personal/community/forum/posts/${w.data.post.id}/delete`, {})).status).toBe(200)
    // a link with the preview this computer made: its picture goes up first and comes back as one of the post's
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    const lw = await h.admin.post('/personal/community/forum/posts', { topic: 'help', title: 'A good article', link: 'https://example.com/gst', preview: { kind: 'page', title: 'GST made simple', description: 'For small shops', site: 'Example', image: png } })
    expect(lw.status, JSON.stringify(lw.data)).toBe(200)
    expect(lw.data.post.preview).toMatchObject({ kind: 'page', title: 'GST made simple', site: 'Example', video: null })
    const pic = await h.admin.get(`/personal/community/pictures/${lw.data.post.preview.image}`)
    expect(pic.status, JSON.stringify(pic.data).slice(0, 200)).toBe(200)
    expect(code(await h.admin.post('/personal/community/forum/posts', { topic: 'help', title: 'Bad', link: 'https://example.com/x', preview: { kind: 'film' } }))).toBe('invalid')
    expect((await h.admin.post(`/personal/community/forum/posts/${lw.data.post.id}/delete`, {})).status).toBe(200)
    // the Free edition still has no cloud feature
    expect(code(await h.admin.post('/personal/cloud/sync/collect'))).toBe('edition_required')
  })

  it('a new event sets the pending flag at the gateway; the next check takes it, and nothing is taken twice', async () => {
    const id = (await view()).account.id as string
    const now = Date.now()
    sql(`UPDATE pf_accounts SET last_event = 2 WHERE account_id = '${id}'`)
    sql(`INSERT INTO pf_events (account_id, seq, kind, ref, at) VALUES ('${id}', 2, 'notice', 'test-two', ${now})`)
    const c = await h.admin.post('/personal/community/check')
    expect(c.status, JSON.stringify(c.data)).toBe(200)
    expect(c.data.events.map((e: { seq: number; ref: string }) => [e.seq, e.ref])).toEqual([[2, 'test-two'], [1, 'welcome']])
    expect(c.data).toMatchObject({ pending: false, lastCheck: { error: null } })
    expect(sql(`SELECT seen FROM pf_seen WHERE account_id = '${id}'`)).toEqual([[2]])
    const again = await h.admin.post('/personal/community/check')
    expect(again.data.events).toHaveLength(2)
  })

  it('the profile is changed at the gateway and kept here', async () => {
    const r = await h.admin.post('/personal/community/profile', { headline: 'Stock and billing apps' })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data.account).toMatchObject({ handle: 'asha_rao', name: 'Asha Rao', headline: 'Stock and billing apps' })
    expect((await h.admin.post('/personal/community/profile', { name: 'A' })).status).toBe(400)
    expect(sql(`SELECT headline FROM pf_accounts WHERE licence_id = '${p.licenceId}'`)).toEqual([['Stock and billing apps']])
  })

  it('a gateway that forgot this computer: it registers again by itself and the account is still the person\'s', async () => {
    sql(`DELETE FROM gw_devices WHERE licence_id = '${p.licenceId}'`)
    sql(`DELETE FROM pf_seen`)
    const c = await h.admin.post('/personal/community/check')
    expect(c.status, JSON.stringify(c.data)).toBe(200)
    expect(c.data).toMatchObject({ joined: true, lastCheck: { error: null }, account: { handle: 'asha_rao' } })
    expect(sql(`SELECT kind FROM gw_devices WHERE licence_id = '${p.licenceId}'`)).toEqual([['computer']])
    // what this computer had taken is told again, so nothing shows as new
    expect(sql(`SELECT seen FROM pf_seen`)).toEqual([[2]])
  })

  it('joining again on a fresh workspace state takes the account the licence already has', async () => {
    fs.rmSync(path.join(dir(), COMMUNITY_FILE_NAME))
    stopCommunity(h.app.services)
    // (the state in memory is the file's: a restart reads it; here the join path is asked directly)
    const r = await h.admin.post('/personal/community/join', { handle: 'other_handle', name: 'Other Name' })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data.account).toMatchObject({ handle: 'asha_rao', name: 'Asha Rao' })
    expect(sql(`SELECT COUNT(*) FROM pf_accounts`)).toEqual([[1]])
  })

  it('leaving deletes the account at the gateway and what is kept here; the handle is free again', async () => {
    const r = await h.admin.req('DELETE', '/personal/community')
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data).toMatchObject({ joined: false, account: null, events: [] })
    expect(communityConsent(h.app.services)).toBeNull()
    expect(sql(`SELECT COUNT(*) FROM pf_accounts`)).toEqual([[0]])
    expect(sql(`SELECT COUNT(*) FROM pf_events`)).toEqual([[0]])
    expect(JSON.parse(fs.readFileSync(path.join(dir(), COMMUNITY_FILE_NAME), 'utf8'))).toMatchObject({ account: null, seen: 0, events: [] })
    expect(code(await h.admin.post('/personal/community/check'))).toBe('community_not_joined')
    // turned off: opening the page makes no new account
    expect(await view()).toMatchObject({ joined: false, off: true, account: null })
    expect(sql(`SELECT COUNT(*) FROM pf_accounts`)).toEqual([[0]])
    expect(JSON.parse(fs.readFileSync(path.join(dir(), PERSONAL_FILE_NAME), 'utf8')).communityOff).toMatchObject({ userId: expect.any(String) })
    // on again: a new account of its own, made by itself
    const on = await h.admin.post('/personal/community/on', {})
    expect(on.status, JSON.stringify(on.data)).toBe(200)
    expect(on.data).toMatchObject({ joined: true, named: false, off: false })
    expect(sql(`SELECT COUNT(*) FROM pf_accounts`)).toEqual([[1]])
  })
})

describe.skipIf(!PG_URL)('the community does not exist in the suite', () => {
  it('its routes answer 404 without APPBUILDER_PRODUCT', async () => {
    const { startHarness } = await import('../kernel-testkit.ts')
    const h = await startHarness('community0')
    try {
      for (const [m, pth] of [['GET', '/personal/community'], ['POST', '/personal/community/join'], ['POST', '/personal/community/check'], ['DELETE', '/personal/community']] as const) {
        expect((await h.admin.req(m, pth, m === 'GET' ? undefined : {})).status, `${m} ${pth}`).toBe(404)
      }
    } finally {
      await h.close()
    }
  }, 120_000)
})
