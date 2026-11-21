/**
 * Appbuilder Personal in a real install, against the sandbox PostgreSQL (docs/plan/personal-spec.md, package P1,
 * exit checks 3 to 5):
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/personal
 * The suite is unchanged without APPBUILDER_PRODUCT; in Personal the edition is Hero until a licence file verifies;
 * every cloud route is refused on the server in Hero, and in Super Hero until consent is given for that feature.
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { Client, startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { generateLicenceKey, loadSigningKey } from '../licence/answer.ts'
import { deviceIdFrom } from './device.ts'
import { CLOUD_FEATURES, LICENCE_FILE_NAME, PERSONAL_FILE_NAME, cloudEndpoint, personalFor, startPersonal } from './edition.ts'
import { PERSONAL_PRODUCT, signPersonalLicence, type PersonalLicence } from './licence-file.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/personal integration] ${SKIP_PG}\n`)

const PASS = 'test-passphrase-only'
const k = generateLicenceKey(PASS)
const signing = loadSigningKey(k.privatePem, PASS)
const DEV = deviceIdFrom('test-machine')
const lic = (o: Partial<PersonalLicence> = {}): PersonalLicence => ({
  v: 1, product: PERSONAL_PRODUCT, edition: 'superhero', licenceId: 'lic_abcdef012345', deviceId: DEV, issuedAt: '2026-11-21T00:00:00.000Z', marketplaceDiscountPercent: 10, ...o,
})
const CLOUD_PATHS = CLOUD_FEATURES.map((f) => `/personal/cloud/${f}/status`)
const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code

describe.skipIf(!PG_URL)('the suite (no APPBUILDER_PRODUCT) is unchanged', () => {
  let h: KernelHarness
  beforeAll(async () => {
    h = await startHarness('pers0')
  }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)

  it('status names no product; cloud routes and the Personal write routes do not exist', async () => {
    const st = await h.admin.get('/status')
    expect(st.data).not.toHaveProperty('product')
    expect(st.data).not.toHaveProperty('edition')
    expect((await h.admin.get('/personal')).data).toMatchObject({ personal: false, activated: false })
    for (const p of CLOUD_PATHS) {
      const r = await h.admin.get(p)
      expect([r.status, code(r)], p).toEqual([404, 'not-found'])
      // also for somebody who is not signed in: the route does not exist here
      expect((await new Client(h.base).get(p)).status, p).toBe(404)
    }
    expect((await h.admin.post('/personal/licence', signPersonalLicence(lic(), signing))).status).toBe(404)
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'sync', granted: true })).status).toBe(404)
    expect(fs.existsSync(path.join(h.tmp, LICENCE_FILE_NAME))).toBe(false)
    expect(() => cloudEndpoint(h.app.services, 'sync')).toThrow(/Unknown API route/)
  })
})

describe.skipIf(!PG_URL)('Appbuilder Personal: edition and the cloud gate (PostgreSQL)', () => {
  let h: KernelHarness
  const env: NodeJS.ProcessEnv = { APPBUILDER_PRODUCT: 'personal', APPBUILDER_LICENCE_PUBLIC_KEY: k.publicPem }
  const cloud = async (c: Client = h.admin) => Promise.all(CLOUD_PATHS.map(async (p) => { const r = await c.get(p); return r.status === 200 ? 200 : `${r.status} ${code(r)}` }))
  const edition = async () => (await h.admin.get('/personal')).data

  beforeAll(async () => {
    h = await startHarness('pers1', { env })
    // the harness started with this computer's device id: the tests use a fixed one
    startPersonal(h.app.services, { env, deviceId: DEV })
  }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)

  it('every route under /personal/cloud/ is behind the gate (route option cloud)', () => {
    const cloudRoutes = h.app.router.routes().filter((r) => r.pattern.startsWith('/personal/cloud/'))
    expect(cloudRoutes.length).toBeGreaterThanOrEqual(CLOUD_FEATURES.length)
    expect(cloudRoutes.filter((r) => !r.opts.cloud).map((r) => r.key), 'cloud routes without the gate').toEqual([])
    // and the gate is used nowhere else by accident
    expect(h.app.router.routes().filter((r) => r.opts.cloud && !r.pattern.startsWith('/personal/cloud/')).map((r) => r.key)).toEqual([])
  })

  it('not activated: Hero; status says so before sign-in; every cloud route is refused with edition_required', async () => {
    const st = await new Client(h.base).get('/status')
    expect(st.data).toMatchObject({ product: 'personal', edition: 'hero' })
    expect(await edition()).toMatchObject({ personal: true, edition: 'hero', editionLabel: 'Hero', activated: false, problem: null, marketplaceDiscountPercent: 0, deviceId: DEV })
    expect((await edition()).cloud.map((c: { available: boolean }) => c.available)).toEqual([false, false, false])
    expect(await cloud()).toEqual(['403 edition_required', '403 edition_required', '403 edition_required'])
    // not signed in: asked to sign in, nothing about the edition
    expect(await cloud(new Client(h.base))).toEqual(['401 unauthenticated', '401 unauthenticated', '401 unauthenticated'])
    for (const f of CLOUD_FEATURES) expect(() => cloudEndpoint(h.app.services, f)).toThrow(/Super Hero edition/)
  })

  it('Hero cannot consent to a cloud feature (server side), and can always withdraw', async () => {
    const r = await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'backup', granted: true })
    expect([r.status, code(r)]).toEqual([403, 'edition_required'])
    expect(fs.existsSync(path.join(h.tmp, PERSONAL_FILE_NAME))).toBe(false)
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'backup', granted: false })).status).toBe(200)
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'everything', granted: true })).status).toBe(400)
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'backup', granted: 'yes' })).status).toBe(400)
    // a consent file written by hand opens nothing in Hero
    fs.writeFileSync(path.join(h.tmp, PERSONAL_FILE_NAME), JSON.stringify({ v: 1, consent: Object.fromEntries(CLOUD_FEATURES.map((f) => [f, { at: new Date().toISOString(), userId: 'x', version: 1 }])) }))
    startPersonal(h.app.services, { env, deviceId: DEV })
    expect(await cloud()).toEqual(['403 edition_required', '403 edition_required', '403 edition_required'])
    fs.rmSync(path.join(h.tmp, PERSONAL_FILE_NAME))
    startPersonal(h.app.services, { env, deviceId: DEV })
  })

  it('a licence file that does not verify is refused and changes nothing', async () => {
    const other = generateLicenceKey(PASS)
    const good = signPersonalLicence(lic(), signing)
    const cases: [string, unknown, RegExp][] = [
      ['another device', signPersonalLicence(lic({ deviceId: deviceIdFrom('another-machine') }), signing), /another device/],
      ['an untrusted key', signPersonalLicence(lic(), loadSigningKey(other.privatePem, PASS)), /does not trust/],
      ['a changed payload', { ...signPersonalLicence(lic({ edition: 'hero' }), signing), payload: good.payload }, /changed after it was signed/],
      ['another product', signPersonalLicence({ ...lic(), product: 'appbuilder' } as unknown as PersonalLicence, signing), /another product/],
      ['not a licence file', { hello: 'world' }, /not an Appbuilder Personal licence file/],
    ]
    for (const [name, body, msg] of cases) {
      const r = await h.admin.post('/personal/licence', body)
      expect([r.status, code(r)], name).toEqual([400, 'invalid'])
      expect(r.data.error.message, name).toMatch(msg)
    }
    expect(fs.existsSync(path.join(h.tmp, LICENCE_FILE_NAME))).toBe(false)
    expect(await edition()).toMatchObject({ edition: 'hero', activated: false })
    expect(await cloud()).toEqual(['403 edition_required', '403 edition_required', '403 edition_required'])
  })

  it('a file placed in the workspace by hand is checked the same way at start', async () => {
    const file = path.join(h.tmp, LICENCE_FILE_NAME)
    fs.writeFileSync(file, JSON.stringify(signPersonalLicence(lic({ deviceId: deviceIdFrom('another-machine') }), signing)))
    expect(startPersonal(h.app.services, { env, deviceId: DEV })).toMatchObject({ edition: 'hero', activated: false, problem: expect.stringMatching(/another device/) })
    fs.writeFileSync(file, '{broken')
    expect(startPersonal(h.app.services, { env, deviceId: DEV })).toMatchObject({ edition: 'hero', activated: false, problem: expect.stringMatching(/not an Appbuilder Personal licence file/) })
    // a computer without a machine identifier never verifies a file
    fs.writeFileSync(file, JSON.stringify(signPersonalLicence(lic(), signing)))
    expect(startPersonal(h.app.services, { env, deviceId: null })).toMatchObject({ edition: 'hero', activated: false })
    // no trusted key in the build (the repository's key list is empty): nothing verifies
    expect(startPersonal(h.app.services, { env: { APPBUILDER_PRODUCT: 'personal' }, deviceId: DEV })).toMatchObject({ edition: 'hero', activated: false, problem: expect.stringMatching(/does not trust/) })
    fs.rmSync(file)
    expect(startPersonal(h.app.services, { env, deviceId: DEV })).toMatchObject({ edition: 'hero', activated: false, problem: null })
  })

  it('an activated Hero licence is still Hero: no cloud', async () => {
    const r = await h.admin.post('/personal/licence', signPersonalLicence(lic({ edition: 'hero', marketplaceDiscountPercent: 0 }), signing))
    expect(r.status).toBe(200)
    expect(r.data).toMatchObject({ edition: 'hero', activated: true, licenceId: 'lic_abcdef012345', marketplaceDiscountPercent: 0 })
    expect(await cloud()).toEqual(['403 edition_required', '403 edition_required', '403 edition_required'])
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'sync', granted: true })).status).toBe(403)
  })

  it('Super Hero: each cloud feature is refused until consent for that feature, works with it, stops when withdrawn', async () => {
    const r = await h.admin.post('/personal/licence', signPersonalLicence(lic(), signing))
    expect(r.data).toMatchObject({ edition: 'superhero', editionLabel: 'Super Hero', activated: true, marketplaceDiscountPercent: 10 })
    expect((await new Client(h.base).get('/status')).data).toMatchObject({ product: 'personal', edition: 'superhero' })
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
    const audit = await h.q<{ action: string; details: unknown }>(`SELECT action, details FROM ab.audit WHERE action LIKE 'personal.%' ORDER BY id`)
    expect(audit.map((a) => a.action)).toEqual(['personal.cloud_consent', 'personal.licence_installed', 'personal.licence_installed', 'personal.cloud_consent'])

    // the consent and the licence survive a restart (both are files in the workspace)
    expect(startPersonal(h.app.services, { env, deviceId: DEV })).toMatchObject({ edition: 'superhero', activated: true })
    expect(await cloud()).toEqual(['403 cloud_consent_required', 200, '403 cloud_consent_required'])
    // the same workspace folder on another computer: Hero, nothing cloud, although the consent file is there
    expect(startPersonal(h.app.services, { env, deviceId: deviceIdFrom('copied-to') })).toMatchObject({ edition: 'hero', activated: false, problem: expect.stringMatching(/another device/) })
    expect(await cloud()).toEqual(['403 edition_required', '403 edition_required', '403 edition_required'])
    startPersonal(h.app.services, { env, deviceId: DEV })

    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'sync', granted: false })).status).toBe(200)
    expect(await cloud()).toEqual(['403 cloud_consent_required', '403 cloud_consent_required', '403 cloud_consent_required'])
  })

  it('the cloud endpoint address: https only, only through cloudEndpoint, only with edition and consent', async () => {
    await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'backup', granted: true })
    const withUrl = (url: string) => startPersonal(h.app.services, { env: { ...env, APPBUILDER_CLOUD_URL: url }, deviceId: DEV })
    withUrl('https://cloud.example.test/')
    expect(cloudEndpoint(h.app.services, 'backup')).toBe('https://cloud.example.test')
    expect((await h.admin.get('/personal/cloud/backup/status')).data).toMatchObject({ endpointConfigured: true })
    expect(() => cloudEndpoint(h.app.services, 'sync')).toThrow(/until you allow it/)
    for (const bad of ['http://cloud.example.test', 'ftp://x', 'not a url']) {
      withUrl(bad)
      expect(() => cloudEndpoint(h.app.services, 'backup'), bad).toThrow(/not set up/)
    }
    startPersonal(h.app.services, { env, deviceId: DEV })
    expect(personalFor(h.app.services).consent.backup).not.toBeNull()
  })
})
