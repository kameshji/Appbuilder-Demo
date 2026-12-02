/**
 * PA Studio, the community on the computer (package C1), end to end: a real Personal install (Free edition, sandbox
 * PostgreSQL, the real licence service in process) and the real PHP gateway under PHP's own web server.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/community
 * Nothing goes to the gateway before the person joins; joining works in the Free edition and makes the account with
 * the computer's own device key; the welcome notice arrives through the pulse and is confirmed; the profile changes;
 * a gateway that forgot the computer is registered at again; leaving deletes the account there and here.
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
import { startCloudSync, CLOUD_SYNC_FILE_NAME } from '../cloud/index.ts'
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

  it('before joining: nothing is kept, the gateway is never asked, and the calls that need the account are refused', async () => {
    expect(await view()).toMatchObject({ available: true, joined: false, account: null, pending: false, events: [] })
    const c = await h.admin.post('/personal/community/check')
    expect([c.status, code(c)]).toEqual([403, 'community_not_joined'])
    const pr = await h.admin.post('/personal/community/profile', { name: 'Somebody' })
    expect([pr.status, code(pr)]).toEqual([403, 'community_not_joined'])
    expect(fs.existsSync(path.join(dir(), COMMUNITY_FILE_NAME))).toBe(false)
    expect(fs.existsSync(path.join(dir(), CLOUD_SYNC_FILE_NAME))).toBe(false)
    expect(fs.existsSync(gw.databaseFile) ? fs.readFileSync(gw.databaseFile).toString('latin1').includes(p.licenceId) : false).toBe(false)
  })

  it('a handle that cannot be one, or a missing name, is refused here, and joining is not recorded', async () => {
    for (const handle of ['ab', '1abc', 'has space', '']) {
      const r = await h.admin.post('/personal/community/join', { handle, name: 'Asha Rao' })
      expect([r.status, code(r)], handle).toEqual([400, 'invalid'])
    }
    expect((await h.admin.post('/personal/community/join', { handle: 'asha_rao', name: ' ' })).status).toBe(400)
    // a handle the gateway refuses: the consent given for this try is taken back
    const taken = await h.admin.post('/personal/community/join', { handle: 'support', name: 'Asha Rao' })
    expect([taken.status, code(taken)], JSON.stringify(taken.data)).toEqual([409, 'conflict'])
    expect(communityConsent(h.app.services)).toBeNull()
    expect((await view()).joined).toBe(false)
  })

  it('joining in the Free edition makes the account with the computer\'s own key; the welcome notice arrives and is confirmed', async () => {
    const r = await h.admin.post('/personal/community/join', { handle: 'Asha_Rao', name: 'Asha Rao', headline: 'Builds stock apps' })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data).toMatchObject({ joined: true, pending: false, account: { handle: 'asha_rao', name: 'Asha Rao', headline: 'Builds stock apps', status: 'active' } })
    expect(r.data.events).toMatchObject([{ seq: 1, kind: 'notice', ref: 'welcome' }])
    expect(r.data.lastCheck).toMatchObject({ error: null })
    // the consent is on file; the workspace keeps the account and how far it has read
    expect(JSON.parse(fs.readFileSync(path.join(dir(), PERSONAL_FILE_NAME), 'utf8')).community).toMatchObject({ version: 1 })
    expect(JSON.parse(fs.readFileSync(path.join(dir(), COMMUNITY_FILE_NAME), 'utf8'))).toMatchObject({ seen: 1, account: { handle: 'asha_rao' } })
    // at the gateway: one computer of this licence, the account, and the computer's mark at the newest event
    expect(sql(`SELECT kind FROM gw_devices WHERE licence_id = '${p.licenceId}'`)).toEqual([['computer']])
    expect(sql(`SELECT a.handle, a.last_event, s.seen FROM pf_accounts a JOIN pf_seen s ON s.account_id = a.account_id WHERE a.licence_id = '${p.licenceId}'`)).toEqual([['asha_rao', 1, 1]])
    // no password, no e-mail address and nothing of the workspace went there
    const stored = fs.readFileSync(gw.databaseFile).toString('latin1')
    expect(stored.includes('ada@example.com')).toBe(false)
    expect(stored.includes('admin-password-1')).toBe(false)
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
