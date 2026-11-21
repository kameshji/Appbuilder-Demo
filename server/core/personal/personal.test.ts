/**
 * Appbuilder Personal, unit level (no database): the licence file, the device id, consent storage and the cloud gate.
 *   npx vitest run server/core/personal
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { generateLicenceKey, loadSigningKey, signAnswer, trustedLicenceKey, type LicencePayload } from '../licence/answer.ts'
import { deviceId, deviceIdFrom, machineId } from './device.ts'
import { CLOUD_FEATURES, CONSENT_VERSION, PERSONAL_FILE_NAME, cloudRefusal, personalMode, personalView, readConsent, type PersonalState } from './edition.ts'
import { DEVICE_ID_RE, PERSONAL_PRODUCT, signPersonalLicence, verifyPersonalLicence, type PersonalLicence } from './licence-file.ts'

const PASS = 'test-passphrase-only'
const k = generateLicenceKey(PASS)
const signing = loadSigningKey(k.privatePem, PASS)
const trusted = [trustedLicenceKey(k.publicPem)]
const DEV = deviceIdFrom('machine-a')
const lic = (o: Partial<PersonalLicence> = {}): PersonalLicence => ({
  v: 1, product: PERSONAL_PRODUCT, edition: 'superhero', licenceId: 'lic_abcdef012345', deviceId: DEV, issuedAt: '2026-11-21T00:00:00.000Z', marketplaceDiscountPercent: 10, ...o,
})

describe('device id', () => {
  it('is a stable hash of the machine identifier, never the identifier itself', () => {
    expect(deviceIdFrom('ABC-123')).toMatch(DEVICE_ID_RE)
    expect(deviceIdFrom('ABC-123')).toBe(deviceIdFrom(' abc-123 '))
    expect(deviceIdFrom('ABC-123')).not.toBe(deviceIdFrom('ABC-124'))
    expect(deviceIdFrom('ABC-123')).not.toContain('abc-123')
  })
  it('this computer: an id of the right shape, the same on every call (null only when the system gives no identifier)', () => {
    const id = deviceId()
    if (machineId() === null) expect(id).toBeNull()
    else expect(id).toMatch(DEVICE_ID_RE)
    expect(deviceId()).toBe(id)
    // Windows always has a MachineGuid: a null here would leave every Windows install unable to activate
    if (process.platform === 'win32') expect(id).not.toBeNull()
  })
})

describe('licence file', () => {
  it('verifies a file signed by a trusted key for this device', () => {
    const r = verifyPersonalLicence(signPersonalLicence(lic(), signing), trusted, DEV)
    expect(r).toMatchObject({ ok: true, licence: { edition: 'superhero', marketplaceDiscountPercent: 10, licenceId: 'lic_abcdef012345' } })
    // through a JSON round trip, as stored on disk
    const stored = JSON.parse(JSON.stringify(signPersonalLicence(lic({ edition: 'hero', marketplaceDiscountPercent: 0 }), signing)))
    expect(verifyPersonalLicence(stored, trusted, DEV)).toMatchObject({ ok: true, licence: { edition: 'hero' } })
  })
  it('refuses another device, an untrusted key, a changed payload and a changed signature', () => {
    const f = signPersonalLicence(lic(), signing)
    expect(verifyPersonalLicence(f, trusted, deviceIdFrom('machine-b'))).toEqual({ ok: false, problem: 'other-device' })
    const other = generateLicenceKey(PASS)
    expect(verifyPersonalLicence(f, [trustedLicenceKey(other.publicPem)], DEV)).toEqual({ ok: false, problem: 'untrusted-key' })
    expect(verifyPersonalLicence(f, [], DEV)).toEqual({ ok: false, problem: 'untrusted-key' })
    // Hero file edited to say Super Hero
    const hero = signPersonalLicence(lic({ edition: 'hero' }), signing)
    const forged = { ...hero, payload: Buffer.from(JSON.stringify(lic({ edition: 'superhero' }))).toString('base64') }
    expect(verifyPersonalLicence(forged, trusted, DEV)).toEqual({ ok: false, problem: 'bad-signature' })
    expect(verifyPersonalLicence({ ...f, signature: Buffer.alloc(64).toString('base64') }, trusted, DEV)).toEqual({ ok: false, problem: 'bad-signature' })
    // signed by the attacker's own key but naming the trusted key id
    const theirs = signPersonalLicence(lic(), loadSigningKey(other.privatePem, PASS))
    expect(verifyPersonalLicence({ ...theirs, keyId: f.keyId }, trusted, DEV)).toEqual({ ok: false, problem: 'bad-signature' })
  })
  it('refuses a suite licence answer signed by the same key, and payloads of the wrong shape', () => {
    const suite: LicencePayload = {
      v: 1, licenceId: 'lic_abcdef012345', installId: 'ins_0123456789ab', status: 'active', plan: 'superhero', kind: 'lifetime', seats: { full: 1, operator: 0, external: 0 },
      paidUntil: null, maintenanceUntil: null, noticeDays: 0, readOnlyFrom: null, message: '', issuedAt: '2026-11-21T00:00:00.000Z', validUntil: '2026-11-24T00:00:00.000Z', serverTime: '2026-11-21T00:00:00.000Z', nonce: 'aaaaaaaaaaaaaaaaaaaa',
    }
    expect(verifyPersonalLicence(signAnswer(suite, signing), trusted, DEV)).toEqual({ ok: false, problem: 'other-product' })
    const bad = (o: Record<string, unknown>) => verifyPersonalLicence(signPersonalLicence({ ...lic(), ...o } as unknown as PersonalLicence, signing), trusted, DEV)
    expect(bad({ product: 'appbuilder' })).toEqual({ ok: false, problem: 'other-product' })
    for (const o of [{ v: 2 }, { edition: 'ultra' }, { licenceId: 'x' }, { deviceId: 'dev_short' }, { issuedAt: 'never' }, { marketplaceDiscountPercent: 101 }, { marketplaceDiscountPercent: -1 }, { marketplaceDiscountPercent: 9.5 }, { marketplaceDiscountPercent: '10' }]) {
      expect(bad(o), JSON.stringify(o)).toEqual({ ok: false, problem: 'bad-payload' })
    }
    for (const f of [null, 'text', 42, [], {}, { alg: 'ed25519' }, { alg: 'rsa', keyId: 'a', payload: 'b', signature: 'c' }, { alg: 'ed25519', keyId: trusted[0]!.id, payload: 'x'.repeat(20_000), signature: 'c' }]) {
      expect(verifyPersonalLicence(f, trusted, DEV).ok, JSON.stringify(f)?.slice(0, 40)).toBe(false)
    }
  })
})

describe('the cloud gate', () => {
  const state = (o: Partial<PersonalState>): PersonalState => ({ personal: true, edition: 'hero', activated: false, licence: null, problem: null, deviceId: DEV, consent: { flows: null, sync: null, backup: null }, ...o })
  const given = { at: '2026-11-21T00:00:00.000Z', userId: 'u1', version: CONSENT_VERSION }

  it('outside Personal: not found; Hero: edition_required whatever the consent file says; Super Hero: per feature, only with consent', () => {
    for (const f of CLOUD_FEATURES) {
      expect(cloudRefusal(state({ personal: false }), f)).toMatchObject({ status: 404, code: 'not-found' })
      expect(cloudRefusal(state({}), f)).toMatchObject({ status: 403, code: 'edition_required' })
      // consent left over from a Super Hero licence does not open anything in Hero
      expect(cloudRefusal(state({ consent: { flows: given, sync: given, backup: given } }), f)).toMatchObject({ status: 403, code: 'edition_required' })
      expect(cloudRefusal(state({ edition: 'superhero' }), f)).toMatchObject({ status: 403, code: 'cloud_consent_required' })
    }
    const s = state({ edition: 'superhero', consent: { flows: null, sync: given, backup: null } })
    expect(cloudRefusal(s, 'sync')).toBeNull()
    expect(cloudRefusal(s, 'flows')).toMatchObject({ code: 'cloud_consent_required' })
    expect(cloudRefusal(s, 'backup')).toMatchObject({ code: 'cloud_consent_required' })
  })
  it('the view marks cloud features available only in Super Hero and shows the device id to administrators only', () => {
    expect(personalView(state({}), true).cloud.map((c) => c.available)).toEqual([false, false, false])
    expect(personalView(state({ edition: 'superhero' }), true).cloud.map((c) => c.available)).toEqual([true, true, true])
    expect(personalView(state({}), true).deviceId).toBe(DEV)
    expect(personalView(state({}), false)).not.toHaveProperty('deviceId')
    expect(personalView(state({ personal: false }), true)).not.toHaveProperty('deviceId')
  })
  it('personalMode reads APPBUILDER_PRODUCT', () => {
    expect(personalMode({ APPBUILDER_PRODUCT: 'personal' })).toBe(true)
    expect(personalMode({ APPBUILDER_PRODUCT: ' Personal ' })).toBe(true)
    expect(personalMode({ APPBUILDER_PRODUCT: 'suite' })).toBe(false)
    expect(personalMode({})).toBe(false)
  })
})

describe('consent storage', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-personal-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (v: unknown) => fs.writeFileSync(path.join(dir, PERSONAL_FILE_NAME), typeof v === 'string' ? v : JSON.stringify(v))

  it('no file, a broken file and wrong shapes mean no consent', () => {
    expect(readConsent(dir)).toEqual({ flows: null, sync: null, backup: null })
    for (const v of ['{not json', 'null', '[]', { consent: 'yes' }, { consent: { flows: true, sync: 'yes', backup: { at: 'x', userId: 'u', version: CONSENT_VERSION } } }, { consent: { flows: { at: '2026-11-21T00:00:00.000Z', version: CONSENT_VERSION } } }]) {
      write(v)
      expect(readConsent(dir), JSON.stringify(v)).toEqual({ flows: null, sync: null, backup: null })
    }
  })
  it('consent for an older consent text does not count', () => {
    write({ consent: { flows: { at: '2026-11-21T00:00:00.000Z', userId: 'u1', version: CONSENT_VERSION - 1 }, sync: { at: '2026-11-21T00:00:00.000Z', userId: 'u1', version: CONSENT_VERSION } } })
    expect(readConsent(dir)).toEqual({ flows: null, sync: { at: '2026-11-21T00:00:00.000Z', userId: 'u1', version: CONSENT_VERSION }, backup: null })
  })
})

describe('one way out to the cloud', () => {
  it('APPBUILDER_CLOUD_URL is read only in server/core/personal/edition.ts', () => {
    const root = path.resolve(import.meta.dirname, '../..')
    const hits: string[] = []
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) {
          if (e.name !== 'node_modules') walk(p)
        } else if (/\.(ts|mjs)$/.test(e.name) && !/\.test\.ts$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('APPBUILDER_CLOUD_URL')) hits.push(path.relative(root, p).replace(/\\/g, '/'))
      }
    }
    walk(root)
    expect(hits).toEqual(['core/personal/edition.ts'])
  })
})
