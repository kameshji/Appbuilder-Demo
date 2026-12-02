/**
 * Appbuilder Personal in a real install, against the sandbox PostgreSQL, with the real licence service in process (its
 * own database) and an injected install clock (docs/plan/personal-spec.md, package P1):
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/personal
 * The suite is unchanged without APPBUILDER_PRODUCT. In Personal: nothing works until activated; a licence that is not
 * a Personal licence does not activate; Free has limits and no cloud; Hero and Super Hero have cloud features, each
 * only after consent; an upgrade at the licence service applies at the next check; a week without the licence service
 * makes the install read-only (reading goes on) until it answers again.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type http from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG, createDatabase, dropDatabase, pgServer, testDatabaseName } from '../testdb.ts'
import { Client, startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { LICENCE_READ_ONLY_CODE, readOnlyGateFor } from '../hosting/read-only.ts'
import { PERSONAL_GRACE_MS, generateLicenceKey, loadSigningKey } from '../licence/answer.ts'
import { licenceFor, startLicence } from '../licence/index.ts'
import { runLicenceCli } from '../../licence-service/cli.ts'
import { createHandler, listen } from '../../licence-service/service.ts'
import { openDb } from '../../licence-service/store.ts'
import type { PgDb } from '../../connectors/postgres/db.ts'
import { isSystemTableId } from '../../../src/platform/system-tables.ts'
import { signStamp } from './stamp.ts'
import { MANY_PEOPLE_PREFIXES, MANY_PEOPLE_ROUTES, ONE_PERSON_CODE, SELF_ONLY_ROUTES, manyPeopleRoute, onePersonRefusal } from './one-person.ts'
import { ACTIVATION_FILE_NAME, CLOUD_FEATURES, ENTITLEMENTS, PERSONAL_FILE_NAME, allowedBeforeActivation, cloudEndpoint, personalFor, personalLicenceEnv, startPersonal } from './edition.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/personal integration] ${SKIP_PG}\n`)

const PASS = 'test-passphrase-only'
const DAY = 24 * 3600_000
const CLOUD_PATHS = CLOUD_FEATURES.map((f) => `/personal/cloud/${f}/status`)
const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
const FLOW = (name: string) => ({ name, settings: { concurrency: 'parallel', timeoutMinutes: 60, retentionDays: 30, onError: 'fail' }, trigger: { type: 'manual', inputs: [], from: 'any' }, steps: [{ id: 'a', name: 'A', kind: 'compose', value: '1' }] })

describe.skipIf(!PG_URL)('the suite (no APPBUILDER_PRODUCT) is unchanged', () => {
  let h: KernelHarness
  beforeAll(async () => {
    h = await startHarness('pers0')
  }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)

  it('status names no product; nothing is locked; cloud routes and the Personal write routes do not exist; no limits', async () => {
    const st = await h.admin.get('/status')
    for (const k of ['product', 'edition', 'activated']) expect(st.data, k).not.toHaveProperty(k)
    expect((await h.admin.get('/workspace')).status).toBe(200)
    expect((await h.admin.get('/personal')).data).toMatchObject({ personal: false, activated: false })
    for (const p of CLOUD_PATHS) {
      const r = await h.admin.get(p)
      expect([r.status, code(r)], p).toEqual([404, 'not-found'])
      // also for somebody who is not signed in: the route does not exist here
      expect((await new Client(h.base).get(p)).status, p).toBe(404)
    }
    expect((await h.admin.post('/personal/activate', { licenceId: 'lic_abcdef012345', installKey: 'abl_' + 'a'.repeat(43) })).status).toBe(404)
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'sync', granted: true })).status).toBe(404)
    expect(fs.existsSync(path.join(h.tmp, ACTIVATION_FILE_NAME))).toBe(false)
    expect(() => cloudEndpoint(h.app.services, 'sync')).toThrow(/Unknown API route/)
    // more tables than the Free edition allows
    for (let i = 0; i <= ENTITLEMENTS.free.tables!; i++) expect((await h.admin.post('/tables', { displayName: `S ${i}`, name: `SuiteT${i}`, columns: [{ displayName: 'Title', type: 'text' }] })).status, String(i)).toBe(200)
  }, 120_000)
})

describe.skipIf(!PG_URL)('Appbuilder Personal: activation, editions, limits, the cloud gate, the weekly check (PostgreSQL)', () => {
  let h: KernelHarness
  let svcDbName = ''
  let svcEnv: NodeJS.ProcessEnv = {}
  let svcDb: PgDb
  let server: http.Server | null = null
  let port = 0
  let env: NodeJS.ProcessEnv = {}
  let now = Date.now()
  const clock = () => now
  const k = generateLicenceKey(PASS)
  const lic: Record<'free' | 'hero' | 'superhero' | 'suite', { id: string; key: string }> = { free: { id: '', key: '' }, hero: { id: '', key: '' }, superhero: { id: '', key: '' }, suite: { id: '', key: '' } }
  const out: string[] = []
  const cli = async (...argv: string[]) => {
    out.length = 0
    const c = await runLicenceCli(argv, svcEnv, { out: (s) => { out.push(s) }, err: (s) => { out.push(s) } })
    expect(c, out.join('\n')).toBe(0)
    return out.join('\n')
  }
  const startService = async () => {
    server = await listen(createHandler({ db: svcDb, key: loadSigningKey(k.privatePem, PASS) }), { host: '127.0.0.1', port })
    port = (server.address() as AddressInfo).port
  }
  const stopService = async () => {
    const s = server
    server = null
    await new Promise<void>((r) => {
      if (!s) return r()
      s.close(() => r())
      s.closeAllConnections()
    })
  }
  const cloud = async (c: Client = h.admin) => Promise.all(CLOUD_PATHS.map(async (p) => { const r = await c.get(p); return r.status === 200 ? 200 : `${r.status} ${code(r)}` }))
  const personal = async () => (await h.admin.get('/personal')).data
  const activate = (x: { id: string; key: string }) => h.admin.post('/personal/activate', { licenceId: x.id, installKey: x.key })
  const table = (i: number | string) => h.admin.post('/tables', { displayName: `P ${i}`, name: `PersT${i}`, columns: [{ displayName: 'Title', type: 'text' }] })
  /** the server as it starts: Personal with the test clock, the licence client with what activation stored */
  const restart = () => {
    startPersonal(h.app.services, { env, licence: { clock } })
    return startLicence(h.app.services, { env: personalLicenceEnv(h.app.services, env), clock })
  }

  beforeAll(async () => {
    svcDbName = testDatabaseName('perssvc')
    await createDatabase(svcDbName)
    const c = pgServer!
    svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(c.user)}:${encodeURIComponent(c.password)}@${c.host}:${c.port}/${svcDbName}` }
    await cli('migrate')
    svcDb = openDb(svcEnv)
    const org = async (name: string, ...more: string[]) => {
      const id = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', name, '--kind', 'lifetime', '--full', '1', '--operator', '0', ...more))![1]!
      return { id, key: /^(abl_\S+)$/m.exec(await cli('key', 'issue', id))![1]! }
    }
    lic.free = await org('Free person', '--plan', 'personal-free')
    lic.hero = await org('Hero person', '--plan', 'personal-hero', '--maintenance-until', '2028-11-21')
    lic.superhero = await org('Super person', '--plan', 'personal-superhero')
    lic.suite = await org('Some company', '--plan', 'standard')
    await startService()
    env = { APPBUILDER_PRODUCT: 'personal', APPBUILDER_LICENCE_URL: `http://127.0.0.1:${port}`, APPBUILDER_LICENCE_PUBLIC_KEY: k.publicPem }
    h = await startHarness('pers1', { env })
    restart()
  }, 120_000)

  afterAll(async () => {
    await stopService()
    await svcDb?.close()
    await h?.close()
    if (svcDbName) await dropDatabase(svcDbName)
  }, 120_000)

  it('every route under /personal/cloud/ is behind the gate (route option cloud)', () => {
    const cloudRoutes = h.app.router.routes().filter((r) => r.pattern.startsWith('/personal/cloud/'))
    expect(cloudRoutes.length).toBeGreaterThanOrEqual(CLOUD_FEATURES.length)
    expect(cloudRoutes.filter((r) => !r.opts.cloud).map((r) => r.key), 'cloud routes without the gate').toEqual([])
    expect(h.app.router.routes().filter((r) => r.opts.cloud && !r.pattern.startsWith('/personal/cloud/')).map((r) => r.key)).toEqual([])
  })

  it('not activated: nobody gets in. EVERY route but setup, sign-in and activation answers activation_required', async () => {
    const st = await new Client(h.base).get('/status')
    expect(st.data).toMatchObject({ product: 'personal', edition: 'free', activated: false })
    expect(await personal()).toMatchObject({ personal: true, activated: false, problem: null })
    const anon = new Client(h.base)
    const wrong: string[] = []
    let refused = 0
    for (const r of h.app.router.routes()) {
      const segments = r.pattern.split('/').filter(Boolean)
      if (allowedBeforeActivation(r.method, segments)) continue
      const p = '/' + segments.map((s) => (s.startsWith(':') ? 'x' : s)).join('/')
      // signed in as the administrator, and not signed in at all: refused before the session is even looked at
      for (const c of [h.admin, anon]) {
        const res = await c.req(r.method, p, r.method === 'GET' ? undefined : {})
        if (res.status !== 403 || code(res) !== 'activation_required') wrong.push(`${r.key}: ${res.status} ${code(res) ?? ''}`)
      }
      refused++
    }
    expect(wrong).toEqual([])
    expect(refused).toBeGreaterThan(300)
    // what stays: the session (signed in, but nothing to load)
    expect((await h.admin.get('/auth/session')).status).toBe(200)
    expect(() => cloudEndpoint(h.app.services, 'sync')).toThrow(/not activated/)
  }, 120_000)

  it('activation is refused for wrong input, an unknown key and a licence that is not a Personal licence; nothing is stored', async () => {
    const bad = async (body: unknown, msg: RegExp) => {
      const r = await h.admin.post('/personal/activate', body)
      expect([r.status, code(r)], JSON.stringify(body)).toEqual([400, 'invalid'])
      expect(r.data.error.message).toMatch(msg)
    }
    await bad({}, /not a licence id/)
    await bad({ licenceId: 'nope', installKey: lic.free.key }, /not a licence id/)
    await bad({ licenceId: lic.free.id, installKey: 'secret' }, /not an install key/)
    await bad({ licenceId: lic.free.id, installKey: 'abl_' + 'x'.repeat(43) }, /could not be verified/)
    // the hero licence's key with the free licence's id
    await bad({ licenceId: lic.free.id, installKey: lic.hero.key }, /could not be verified/)
    await bad({ licenceId: lic.suite.id, installKey: lic.suite.key }, /not a PA Studio licence/)
    expect(fs.existsSync(path.join(h.tmp, ACTIVATION_FILE_NAME))).toBe(false)
    expect(await personal()).toMatchObject({ activated: false })
    expect((await h.admin.get('/workspace')).status).toBe(403)
    // somebody who is not signed in cannot activate
    expect((await new Client(h.base).post('/personal/activate', { licenceId: lic.free.id, installKey: lic.free.key })).status).toBe(401)
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM ab.audit WHERE action = 'personal.activation_failed'`))[0]!.n).toBe(3)
  })

  it('Free: activated, the product opens; the install key is stored sealed; no cloud; limits on tables and flows', async () => {
    const a = await activate(lic.free)
    expect(a.status, JSON.stringify(a.data)).toBe(200)
    expect(a.data).toMatchObject({ activated: true, edition: 'free', editionLabel: 'Free', licenceId: lic.free.id, entitlements: ENTITLEMENTS.free, updatesForLife: false, readOnly: false })
    expect((await new Client(h.base).get('/status')).data).toMatchObject({ product: 'personal', edition: 'free', activated: true })
    expect((await h.admin.get('/workspace')).status).toBe(200)
    const stored = fs.readFileSync(path.join(h.tmp, ACTIVATION_FILE_NAME), 'utf8')
    expect(stored).toContain(lic.free.id)
    expect(stored).not.toContain(lic.free.key)

    expect(await cloud()).toEqual(['403 edition_required', '403 edition_required', '403 edition_required'])
    const c = await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'backup', granted: true })
    expect([c.status, code(c)]).toEqual([403, 'edition_required'])
    expect(fs.existsSync(path.join(h.tmp, PERSONAL_FILE_NAME))).toBe(false)
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'backup', granted: false })).status).toBe(200)
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'everything', granted: true })).status).toBe(400)
    // a consent file written by hand opens nothing in Free
    fs.writeFileSync(path.join(h.tmp, PERSONAL_FILE_NAME), JSON.stringify({ v: 1, consent: Object.fromEntries(CLOUD_FEATURES.map((f) => [f, { at: new Date().toISOString(), userId: 'x', version: 1 }])) }))
    await restart().check()
    expect(await cloud()).toEqual(['403 edition_required', '403 edition_required', '403 edition_required'])
    fs.rmSync(path.join(h.tmp, PERSONAL_FILE_NAME))
    await restart().check()

    // tables: up to the limit, then refused; an existing table can still change; deleting one makes room
    // (first-run setup seeds sample tables: they count, and can be deleted like any other)
    const max = ENTITLEMENTS.free.tables!
    const have = ((await h.admin.get('/workspace')).data.tables as { id: string }[]).filter((t) => !isSystemTableId(t.id)).length
    expect(have).toBeLessThan(max - 1)
    expect((await personal()).stamped).toBe(false)
    const ids: string[] = []
    for (let i = have; i < max; i++) {
      const t = await table(i)
      expect(t.status, `${i}: ${JSON.stringify(t.data)}`).toBe(200)
      ids.push(t.data.id)
    }
    const over = await table('over')
    expect([over.status, code(over)]).toEqual([403, 'limit_reached'])
    expect(over.data.error.message).toMatch(new RegExp(`allows ${max} tables`))
    expect((await h.admin.patch(`/tables/${ids[0]}`, { displayName: 'Renamed' })).status).toBe(200)
    expect((await h.admin.post(`/tables/${ids[0]}/columns`, { displayName: 'Note', type: 'text' })).status).toBe(200)
    expect((await h.admin.post(`/data/${ids[0]}/rows`, { values: { Title: 'rows are not limited' } })).status).toBe(200)
    expect((await h.admin.del(`/tables/${ids[1]}`)).status).toBe(200)
    const again = await table('again')
    expect(again.status).toBe(200)
    expect((await table('over2')).status).toBe(403)
    // several at once for the last free place, round after round: one gets it, never two
    const tableCount = async () => ((await h.admin.get('/workspace')).data.tables as { id: string }[]).filter((t) => !isSystemTableId(t.id)).length
    let freed = again.data.id as string
    for (let round = 0; round < 4; round++) {
      expect((await h.admin.del(`/tables/${freed}`)).status).toBe(200)
      const race = await Promise.all(Array.from({ length: 5 }, (_x, i) => table(`Race${round}x${i}`)))
      expect(race.map((r) => r.status).sort(), `tables, round ${round}: ${JSON.stringify(race.map((r) => r.data?.error?.message))}`).toEqual([200, 403, 403, 403, 403])
      expect(await tableCount(), `tables, round ${round}`).toBe(max)
      freed = race.find((r) => r.status === 200)!.data.id
    }

    // flows
    const fmax = ENTITLEMENTS.free.flows!
    const fhave = (await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_flows`))[0]!.n
    for (let i = fhave; i < fmax; i++) {
      const f = await h.admin.post('/flows', FLOW(`Flow ${i}`))
      expect(f.status, `${i}: ${JSON.stringify(f.data)}`).toBe(200)
    }
    const fover = await h.admin.post('/flows', FLOW('One too many'))
    expect([fover.status, code(fover)]).toEqual([403, 'limit_reached'])
    const flowCount = async () => (await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_flows`))[0]!.n
    expect(await flowCount()).toBe(fmax)
    // several at once for the last free place, round after round: one gets it, never two
    for (let round = 0; round < 6; round++) {
      const one = (await h.q<{ id: string }>(`SELECT id FROM env_default.ab_flows ORDER BY created_on DESC, id LIMIT 1`))[0]!.id
      expect((await h.admin.del(`/flows/${one}`)).status).toBe(200)
      const race = await Promise.all(Array.from({ length: 6 }, (_x, i) => h.admin.post('/flows', FLOW(`Race ${round}.${i}`))))
      expect(race.map((r) => r.status).sort(), `flows, round ${round}: ${JSON.stringify(race.map((r) => r.data?.error?.message))}`).toEqual([200, 403, 403, 403, 403, 403])
      expect(await flowCount(), `flows, round ${round}`).toBe(fmax)
    }
  }, 180_000)

  it('a forgotten password: reset with the licence this copy runs on (only on this computer); another licence and a weak password are refused; every sign-in is ended', async () => {
    expect(h.app.router.routes().find((r) => r.key === 'POST /personal/reset-password')?.opts).toMatchObject({ auth: 'none', loopbackOnly: true })
    const anon = new Client(h.base)
    const other = await anon.post('/personal/reset-password', { licenceId: lic.free.id, installKey: lic.hero.key, password: 'a-new-password-9' })
    expect([other.status, code(other)], JSON.stringify(other.data)).toEqual([403, 'denied'])
    expect((await anon.post('/personal/reset-password', { file: { alg: 'ed25519', keyId: 'x', payload: 'e30', signature: 'AA' }, password: 'a-new-password-9' })).status).toBe(403)
    expect((await anon.post('/personal/reset-password', { licenceId: lic.free.id, installKey: lic.free.key, password: 'x' })).status).not.toBe(200)
    expect((await h.admin.get('/personal')).status).toBe(200)
    const ok = await anon.post('/personal/reset-password', { licenceId: lic.free.id, installKey: lic.free.key, password: 'a-new-password-9' })
    expect(ok.status, JSON.stringify(ok.data)).toBe(200)
    expect(ok.data).toEqual({ ok: true, email: 'ada@example.com' })
    // the sign-in from before is ended, the old password is gone, the new one works
    expect((await h.admin.get('/personal')).status).toBe(401)
    expect((await new Client(h.base).post('/auth/login', { email: 'ada@example.com', password: 'admin-password-1' })).status).not.toBe(200)
    expect((await h.admin.post('/auth/login', { email: 'ada@example.com', password: 'a-new-password-9' })).status).toBe(200)
    expect((await h.admin.get('/personal')).data).toMatchObject({ activated: true })
  })

  it('an upgrade to Hero at the licence service applies at the next check: no limits, cloud features each after consent, 2 years of updates', async () => {
    await cli('plan', 'set', lic.free.id, 'personal-hero')
    expect((await h.admin.post('/install/licence/check')).status).toBe(200)
    expect(await personal()).toMatchObject({ activated: true, edition: 'hero', editionLabel: 'Hero', entitlements: ENTITLEMENTS.hero })
    expect((await table('hero')).status).toBe(200)
    expect((await h.admin.post('/flows', FLOW('Hero flow'))).status).toBe(200)
    expect(await cloud()).toEqual(['403 cloud_consent_required', '403 cloud_consent_required', '403 cloud_consent_required'])
    expect(() => cloudEndpoint(h.app.services, 'sync')).toThrow(/until you allow it/)

    const c = await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'sync', granted: true })
    expect(c.status).toBe(200)
    expect(c.data.cloud.find((x: { feature: string }) => x.feature === 'sync').consent).toMatchObject({ version: 1, at: expect.any(String) })
    // flows and backup stay closed: consent is per feature
    expect(await cloud()).toEqual(['403 cloud_consent_required', 200, '403 cloud_consent_required'])
    expect((await h.admin.get('/personal/cloud/sync/status')).data).toEqual({ feature: 'sync', label: 'Cloud sync', endpointConfigured: false })
    // no endpoint in this build: the one way out says so rather than inventing an address
    expect(() => cloudEndpoint(h.app.services, 'sync')).toThrow(/not set up/)
    await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'flows', granted: true })
    expect((await h.admin.get('/personal/cloud/flows/status')).data).toMatchObject({ cloudFlows: ENTITLEMENTS.hero.cloudFlows })

    // back to Free at the service (a refund, say): the limits return, nothing is deleted, cloud closes although consent is stored
    await cli('plan', 'set', lic.free.id, 'personal-free')
    await h.admin.post('/install/licence/check')
    expect(await personal()).toMatchObject({ edition: 'free' })
    expect(await cloud()).toEqual(['403 edition_required', '403 edition_required', '403 edition_required'])
    expect((await table('back')).status).toBe(403)
    expect((await h.admin.get('/workspace')).data.tables.length).toBeGreaterThan(ENTITLEMENTS.free.tables!)
  }, 60_000)

  it('activating another licence: Hero with its update date, then Super Hero with updates for life, the discount and more cloud flows', async () => {
    const a = await activate(lic.hero)
    expect(a.status, JSON.stringify(a.data)).toBe(200)
    expect(a.data).toMatchObject({ edition: 'hero', licenceId: lic.hero.id, updatesForLife: false, entitlements: { marketplaceDiscountPercent: 0, previewRank: 2 } })
    expect(a.data.updatesUntil).toMatch(/^2028-11-21/)
    // consent given earlier is still on this device
    expect(await cloud()).toEqual([200, 200, '403 cloud_consent_required'])

    // a failed attempt with another licence leaves the one in use in place
    const bad = await activate(lic.suite)
    expect(bad.status).toBe(400)
    await licenceFor(h.app.services)!.check()
    expect(await personal()).toMatchObject({ activated: true, edition: 'hero', licenceId: lic.hero.id })

    const s = await activate(lic.superhero)
    expect(s.data).toMatchObject({ edition: 'superhero', editionLabel: 'Super Hero', licenceId: lic.superhero.id, updatesForLife: true, updatesUntil: null, entitlements: { marketplaceDiscountPercent: 10, previewRank: 1 } })
    expect((await h.admin.get('/personal/cloud/flows/status')).data).toMatchObject({ cloudFlows: ENTITLEMENTS.superhero.cloudFlows })
    expect((await new Client(h.base).get('/status')).data).toMatchObject({ edition: 'superhero', activated: true })
    const audit = await h.q<{ details: { edition: string } }>(`SELECT details FROM ab.audit WHERE action = 'personal.activated' ORDER BY id`)
    expect(audit.map((x) => x.details.edition)).toEqual(['free', 'hero', 'superhero'])
  }, 60_000)

  it('the cloud endpoint address: https only, only through cloudEndpoint, only with edition and consent', async () => {
    const withUrl = async (url: string) => {
      env = { ...env, APPBUILDER_CLOUD_URL: url }
      await restart().check()
    }
    await withUrl('https://cloud.example.test/')
    expect(cloudEndpoint(h.app.services, 'sync')).toBe('https://cloud.example.test')
    expect((await h.admin.get('/personal/cloud/sync/status')).data).toMatchObject({ endpointConfigured: true })
    expect(() => cloudEndpoint(h.app.services, 'backup')).toThrow(/until you allow it/)
    for (const bad of ['http://cloud.example.test', 'ftp://x', 'not a url']) {
      await withUrl(bad)
      expect(() => cloudEndpoint(h.app.services, 'sync'), bad).toThrow(/not set up/)
    }
    delete env.APPBUILDER_CLOUD_URL
    await restart().check()
    // the restart read the activation from the workspace: still Super Hero, still the consents
    expect(personalFor(h.app.services)).toMatchObject({ activated: true, edition: 'superhero', consent: { sync: expect.anything(), flows: expect.anything(), backup: null } })
  }, 60_000)

  it('the weekly check: 6 days without the licence service still works; past 7 days read-only (reading and sign-in go on, not locked out); the service back, writable at once', async () => {
    const write = () => h.admin.post('/flows', FLOW(`W ${now}`))
    const client = licenceFor(h.app.services)!
    await client.check()
    const last = Date.parse(client.view().licence!.receivedAt)
    expect(Date.parse(client.view().licence!.validUntil) - last).toBe(PERSONAL_GRACE_MS)
    await stopService()

    now = last + 6 * DAY
    let v = await client.check()
    expect(v.mode).toBe('warning')
    expect(v.readOnlyAt).toBe(new Date(last + PERSONAL_GRACE_MS).toISOString())
    expect((await write()).status).toBe(200)

    now = last + PERSONAL_GRACE_MS + 60_000
    await client.tick()
    readOnlyGateFor(h.app.services).invalidate()
    const w = await write()
    expect([w.status, code(w)]).toEqual([503, LICENCE_READ_ONLY_CODE])
    // still activated: the person's data stays readable and exportable
    const p = await personal()
    expect(p).toMatchObject({ activated: true, edition: 'superhero', readOnly: true })
    expect(p.problem).toMatch(/could not be verified/)
    expect((await h.admin.get('/workspace')).status).toBe(200)
    expect((await h.admin.post('/query', {})).status).not.toBe(503)
    expect((await h.admin.post('/admin/export-data/ticket', {})).status).toBe(200)
    const again = new Client(h.base)
    expect((await again.get('/status')).data).toMatchObject({ activated: true })

    // a restart while offline and lapsed: the same state, from what is stored
    await restart().tick()
    readOnlyGateFor(h.app.services).invalidate()
    expect(personalFor(h.app.services)).toMatchObject({ activated: true, edition: 'superhero' })
    expect((await write()).status).toBe(503)

    // the check that the restart began against the stopped service may still be under way: let it finish first
    await licenceFor(h.app.services)!.check()
    await startService()
    v = await licenceFor(h.app.services)!.check()
    expect(v.mode).toBe('ok')
    readOnlyGateFor(h.app.services).invalidate()
    expect((await write()).status).toBe(200)
    expect(await personal()).toMatchObject({ readOnly: false, problem: null })
  }, 60_000)
})

describe.skipIf(!PG_URL)('Appbuilder Personal: a copy that carries its licence (stamp), one person, one environment (PostgreSQL)', () => {
  let h: KernelHarness
  let svcDbName = ''
  let svcEnv: NodeJS.ProcessEnv = {}
  let svcDb: PgDb
  let server: http.Server | null = null
  let env: NodeJS.ProcessEnv = {}
  let licId = ''
  let stampFile = ''
  let keyDir = ''
  const k = generateLicenceKey(PASS)
  const out: string[] = []
  const cli = async (...argv: string[]) => {
    out.length = 0
    const c = await runLicenceCli(argv, svcEnv, { out: (s) => { out.push(s) }, err: (s) => { out.push(s) } })
    expect(c, out.join('\n')).toBe(0)
    return out.join('\n')
  }
  const personal = async () => (await h.admin.get('/personal')).data
  const restart = async () => {
    startPersonal(h.app.services, { env })
    await startLicence(h.app.services, { env: personalLicenceEnv(h.app.services, env) }).check()
  }

  beforeAll(async () => {
    svcDbName = testDatabaseName('perssvc2')
    await createDatabase(svcDbName)
    const c = pgServer!
    keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-stamp-'))
    fs.writeFileSync(path.join(keyDir, 'licence.key'), k.privatePem)
    svcEnv = {
      APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(c.user)}:${encodeURIComponent(c.password)}@${c.host}:${c.port}/${svcDbName}`,
      APPBUILDER_LICENCE_SIGNING_KEY: path.join(keyDir, 'licence.key'), APPBUILDER_LICENCE_KEY_PASSPHRASE: PASS,
    }
    await cli('migrate')
    svcDb = openDb(svcEnv)
    licId = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Stamped person', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))![1]!
    stampFile = path.join(keyDir, 'personal-licence.json')
    // the file that goes into this person's download
    expect(await cli('key', 'stamp', licId, '--out', stampFile)).toMatch(/Licence stamp for Stamped person/)
    server = await listen(createHandler({ db: svcDb, key: loadSigningKey(k.privatePem, PASS) }), { host: '127.0.0.1', port: 0 })
    env = { APPBUILDER_PRODUCT: 'personal', APPBUILDER_LICENCE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, APPBUILDER_LICENCE_PUBLIC_KEY: k.publicPem, APPBUILDER_PERSONAL_LICENCE_FILE: stampFile }
    h = await startHarness('pers2', { env })
    await licenceFor(h.app.services)!.check()
  }, 120_000)

  afterAll(async () => {
    const s = server
    await new Promise<void>((r) => { if (!s) return r(); s.close(() => r()); s.closeAllConnections() })
    await svcDb?.close()
    await h?.close()
    if (svcDbName) await dropDatabase(svcDbName)
    if (keyDir) fs.rmSync(keyDir, { recursive: true, force: true })
  }, 120_000)

  it('the stamp command only stamps Personal licences, and the file holds a signed payload, not a bare key', async () => {
    const suite = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'A company'))![1]!
    const c = await runLicenceCli(['key', 'stamp', suite, '--out', path.join(keyDir, 'no.json')], svcEnv, { out: () => {}, err: (s) => { out.push(s) } })
    expect(c).not.toBe(0)
    expect(fs.existsSync(path.join(keyDir, 'no.json'))).toBe(false)
    const f = JSON.parse(fs.readFileSync(stampFile, 'utf8'))
    expect(Object.keys(f).sort()).toEqual(['alg', 'keyId', 'payload', 'signature'])
    expect(JSON.parse(Buffer.from(f.payload, 'base64').toString('utf8'))).toMatchObject({ v: 1, product: 'appbuilder-personal', edition: 'hero', licenceId: licId })
  })

  it('activates itself: nothing is typed, nothing is stored in the workspace, and it takes no other licence', async () => {
    expect((await new Client(h.base).get('/status')).data).toMatchObject({ product: 'personal', edition: 'hero', activated: true })
    expect(await personal()).toMatchObject({ activated: true, stamped: true, edition: 'hero', licenceId: licId })
    expect(fs.existsSync(path.join(h.tmp, ACTIVATION_FILE_NAME))).toBe(false)
    expect((await h.admin.get('/workspace')).status).toBe(200)
    const other = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Other', '--kind', 'lifetime', '--plan', 'personal-superhero'))![1]!
    const key = /^(abl_\S+)$/m.exec(await cli('key', 'issue', other))![1]!
    const r = await h.admin.post('/personal/activate', { licenceId: other, installKey: key })
    expect([r.status, code(r)]).toEqual([403, 'denied'])
    expect(r.data.error.message).toMatch(/carries its own licence/)
    expect(await personal()).toMatchObject({ edition: 'hero', licenceId: licId })
    // licence ids in the environment do not replace the stamp either
    env = { ...env, APPBUILDER_LICENCE_ID: other, APPBUILDER_LICENCE_KEY: key }
    await restart()
    expect(await personal()).toMatchObject({ edition: 'hero', licenceId: licId })
    delete env.APPBUILDER_LICENCE_ID
    delete env.APPBUILDER_LICENCE_KEY
    await restart()
  })

  it('never runs above the edition the copy was made for, nor above the licence', async () => {
    await cli('plan', 'set', licId, 'personal-superhero')
    expect((await h.admin.post('/personal/check')).data).toMatchObject({ edition: 'hero', entitlements: ENTITLEMENTS.hero })
    await cli('plan', 'set', licId, 'personal-free')
    expect((await h.admin.post('/personal/check')).data).toMatchObject({ edition: 'free', entitlements: ENTITLEMENTS.free })
    await cli('plan', 'set', licId, 'personal-hero')
    expect((await h.admin.post('/personal/check')).data).toMatchObject({ edition: 'hero' })
  })

  it('one person and one environment: a second sign-in and a second environment are refused by the server', async () => {
    const u = await h.admin.post('/users', { name: 'Second Person', email: 'second@example.com', roleIds: ['role_maker'], password: 'second-password-1' })
    expect([u.status, code(u)], JSON.stringify(u.data)).toEqual([403, 'one_person'])
    expect(u.data.error.message).toMatch(/one person/)
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM ab.users WHERE kind <> 'service'`))[0]!.n).toBe(1)
    const e = await h.admin.post('/environments', { name: 'Second', type: 'sandbox' })
    expect(e.status, JSON.stringify(e.data)).not.toBe(200)
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM ab.environments`))[0]!.n).toBe(1)
  })

  it('one person: EVERY write for several people is refused (users, roles, teams, sharing, invitations, chat, approvals, access lists); own name and password still work', async () => {
    const routes = h.app.router.routes()
    // the lists name routes that exist (a renamed route must not fall out of the gate unnoticed)
    const keys = new Set(routes.map((r) => r.key))
    expect([...MANY_PEOPLE_ROUTES, ...SELF_ONLY_ROUTES].filter((k) => !keys.has(k)), 'listed routes that do not exist').toEqual([])
    expect(MANY_PEOPLE_PREFIXES.filter((p) => !routes.some((r) => manyPeopleRoute(r.method, r.pattern) && (r.pattern === p || r.pattern.startsWith(p + '/')))), 'prefixes without a route').toEqual([])
    const me = (await h.admin.get('/auth/session')).data.user.id as string
    const wrong: string[] = []
    let refused = 0
    for (const r of routes) {
      const kind = manyPeopleRoute(r.method, r.pattern)
      if (!kind) continue
      const p = r.pattern.split('/').filter(Boolean).map((seg) => (seg.startsWith(':') ? 'x' : seg)).join('/')
      const res = await h.admin.req(r.method, '/' + p, {})
      if (res.status === 403 && code(res) === ONE_PERSON_CODE) refused++
      else wrong.push(`${r.key} -> ${res.status} ${code(res) ?? ''}`)
    }
    expect(wrong, 'writes for several people that were not refused').toEqual([])
    expect(refused).toBeGreaterThan(40)
    // for themself: the name; for anybody else: refused
    const own = await h.admin.req('PATCH', `/users/${me}`, { name: 'Test Person' })
    expect(own.status, JSON.stringify(own.data)).toBe(200)
    expect(code(await h.admin.req('PATCH', '/users/user_other', { name: 'X' }))).toBe(ONE_PERSON_CODE)
    // nothing was made
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM ab.users`))[0]!.n).toBe(1)
    // the suite is not touched by the gate
    expect(onePersonRefusal({}, 'POST', '/users', {}, undefined)).toBeNull()
  }, 60_000)

  it('a licence file that was edited or replaced locks the copy; the original opens it again', async () => {
    const good = fs.readFileSync(stampFile, 'utf8')
    const f = JSON.parse(good)
    const p = JSON.parse(Buffer.from(f.payload, 'base64').toString('utf8'))
    const cases: [string, string | null, RegExp][] = [
      ['Hero edited to Super Hero', JSON.stringify({ ...f, payload: Buffer.from(JSON.stringify({ ...p, edition: 'superhero' })).toString('base64') }), /changed after it was issued/],
      ['signed with another key', JSON.stringify(signStamp(p, loadSigningKey(generateLicenceKey(PASS).privatePem, PASS))), /not issued for this version/],
      ['not a stamp', '{"hello":"world"}', /damaged/],
      ['not JSON', 'x', /damaged/],
    ]
    for (const [name, text, msg] of cases) {
      if (text === null) fs.rmSync(stampFile)
      else fs.writeFileSync(stampFile, text)
      await restart()
      const st = personalFor(h.app.services)
      expect(st, name).toMatchObject({ activated: false, stamped: true })
      expect(st.problem, name).toMatch(msg)
      expect((await h.admin.get('/workspace')).status, name).toBe(403)
      // and it still takes no licence by hand
      expect((await h.admin.post('/personal/activate', { licenceId: licId, installKey: p.installKey })).status, name).toBe(403)
    }
    fs.writeFileSync(stampFile, good)
    await restart()
    expect(await personal()).toMatchObject({ activated: true, edition: 'hero', problem: null })
  }, 60_000)

  it('no licence file yet (one download for everybody, D90): the person chooses it, it is checked, kept and survives a restart', async () => {
    const good = fs.readFileSync(stampFile, 'utf8')
    fs.rmSync(stampFile)
    await restart()
    // not a damaged licence: simply none yet, and nothing else opens
    expect(personalFor(h.app.services)).toMatchObject({ activated: false, stamped: false, problem: null })
    expect((await h.admin.get('/workspace')).status).toBe(403)
    // a file that is not a licence, and one that was edited, are refused with the reason; nothing is written
    const f = JSON.parse(good)
    const p = JSON.parse(Buffer.from(f.payload, 'base64').toString('utf8'))
    const bad = await h.admin.post('/personal/licence-file', { file: { hello: 'world' } })
    expect([bad.status, bad.data.error.message]).toEqual([400, expect.stringMatching(/not a licence file/)])
    const edited = await h.admin.post('/personal/licence-file', { file: { ...f, payload: Buffer.from(JSON.stringify({ ...p, edition: 'superhero' })).toString('base64') } })
    expect([edited.status, edited.data.error.message]).toEqual([400, expect.stringMatching(/changed after it was issued/)])
    expect(fs.existsSync(stampFile)).toBe(false)
    // the right file: checked with the licence service, kept where the shell named it
    const ok = await h.admin.post('/personal/licence-file', { file: f })
    expect([ok.status, ok.data.activated, ok.data.edition, ok.data.licenceId]).toEqual([200, true, 'hero', licId])
    expect(JSON.parse(fs.readFileSync(stampFile, 'utf8'))).toEqual(f)
    expect((await h.admin.get('/workspace')).status).toBe(200)
    await restart()
    expect(await personal()).toMatchObject({ activated: true, stamped: true, edition: 'hero', licenceId: licId })
  }, 60_000)

  it('an upgrade is a new licence file: it replaces the old one; a file the licence service refuses changes nothing', async () => {
    const before = fs.readFileSync(stampFile, 'utf8')
    const upFile = path.join(keyDir, 'upgrade.json')
    await cli('plan', 'set', licId, 'personal-superhero')
    await cli('key', 'stamp', licId, '--out', upFile)
    // the new file says Super Hero (the old one said Hero, so the copy stayed at Hero)
    const up = await h.admin.post('/personal/licence-file', { file: JSON.parse(fs.readFileSync(upFile, 'utf8')) })
    expect([up.status, up.data.edition]).toEqual([200, 'superhero'])
    // a file whose install key was revoked: refused by the service, the Super Hero licence stays in use
    const other = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Revoked one', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-free'))![1]!
    const revokedFile = path.join(keyDir, 'revoked.json')
    await cli('key', 'stamp', other, '--out', revokedFile)
    await cli('key', 'revoke', other)
    const refused = await h.admin.post('/personal/licence-file', { file: JSON.parse(fs.readFileSync(revokedFile, 'utf8')) })
    expect(refused.status).toBe(400)
    expect(await personal()).toMatchObject({ activated: true, edition: 'superhero', licenceId: licId })
    expect(JSON.parse(fs.readFileSync(stampFile, 'utf8')).signature).toBe(JSON.parse(fs.readFileSync(upFile, 'utf8')).signature)
    // back to the state the other tests expect
    await cli('plan', 'set', licId, 'personal-hero')
    fs.writeFileSync(stampFile, before)
    await restart()
  }, 60_000)
})
