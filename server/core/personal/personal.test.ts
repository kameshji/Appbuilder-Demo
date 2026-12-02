/**
 * Appbuilder Personal, unit level (no database): plans and editions, what each edition allows, the activation lock's
 * allow-list, the cloud gate, consent storage, the creation limit on tables, the weekly validity of a Personal answer.
 *   npx vitest run server/core/personal
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { MetaStore, SqlDb } from '../contracts.ts'
import type { TableDef } from '../../../src/platform/contracts.ts'
import { GRACE_MS, PERSONAL_GRACE_MS, graceFor, isPersonalPlan } from '../licence/answer.ts'
import { withPeopleLimit, withTableLimit } from '../limits.ts'
import { generateLicenceKey, loadSigningKey, signAnswer, trustedLicenceKey, type LicencePayload } from '../licence/answer.ts'
import { STAMP_PRODUCT, readStamp, signStamp, verifyStamp, type LicenceStamp } from './stamp.ts'
import { SYSTEM_TABLES } from '../../../src/platform/system-tables.ts'
import {
  CLOUD_FEATURES, CONSENT_VERSION, EDITIONS, ENTITLEMENTS, PERSONAL_FILE_NAME, allowedBeforeActivation, cloudRefusal, editionOfPlan, personalLocked, personalMode, personalView,
  planOfEdition, readConsent, type PersonalState,
} from './edition.ts'

describe('plans, editions and what each allows', () => {
  it('the licence plan names the edition; anything else is not a Personal licence', () => {
    expect(editionOfPlan('personal-free')).toBe('free')
    expect(editionOfPlan('personal-hero')).toBe('hero')
    expect(editionOfPlan('personal-superhero')).toBe('superhero')
    for (const p of ['standard', 'hero', 'personal-', 'personal-ultra', 'Personal-Hero', '', null, undefined]) expect(editionOfPlan(p), String(p)).toBeNull()
    for (const e of EDITIONS) expect(editionOfPlan(planOfEdition(e))).toBe(e)
  })
  it('Free: limits and no cloud; Hero and Super Hero: no limits, cloud, and they differ only in cloud flows, discount and preview order', () => {
    // the owner's numbers (21 Nov 2026)
    expect(ENTITLEMENTS.free).toMatchObject({ tables: 25, flows: 10, whiteboards: 3, cloud: false, cloudFlows: 0, marketplaceDiscountPercent: 0, previewRank: 3 })
    expect([ENTITLEMENTS.hero.cloudFlows, ENTITLEMENTS.superhero.cloudFlows]).toEqual([8, 40])
    for (const k of ['tables', 'flows', 'whiteboards'] as const) {
      expect(ENTITLEMENTS.free[k], k).toBeGreaterThan(0)
      expect(ENTITLEMENTS.hero[k], k).toBeNull()
      expect(ENTITLEMENTS.superhero[k], k).toBeNull()
    }
    expect(ENTITLEMENTS.hero).toMatchObject({ cloud: true, marketplaceDiscountPercent: 0, previewRank: 2 })
    expect(ENTITLEMENTS.superhero).toMatchObject({ cloud: true, marketplaceDiscountPercent: 10, previewRank: 1 })
    expect(ENTITLEMENTS.hero.cloudFlows).toBeGreaterThan(0)
    expect(ENTITLEMENTS.superhero.cloudFlows).toBeGreaterThan(ENTITLEMENTS.hero.cloudFlows)
  })
  it('a Personal licence answer is valid for a week, a suite answer for 72 hours', () => {
    expect(PERSONAL_GRACE_MS).toBe(7 * 24 * 3600_000)
    for (const e of EDITIONS) expect(graceFor(planOfEdition(e))).toBe(PERSONAL_GRACE_MS)
    for (const p of ['standard', null, undefined, '']) expect(graceFor(p), String(p)).toBe(GRACE_MS)
    expect(isPersonalPlan('personal-hero')).toBe(true)
    expect(isPersonalPlan('standard')).toBe(false)
  })
  it('personalMode reads APPBUILDER_PRODUCT', () => {
    expect(personalMode({ APPBUILDER_PRODUCT: 'personal' })).toBe(true)
    expect(personalMode({ APPBUILDER_PRODUCT: ' Personal ' })).toBe(true)
    expect(personalMode({ APPBUILDER_PRODUCT: 'suite' })).toBe(false)
    expect(personalMode({})).toBe(false)
  })
})

describe('before activation', () => {
  it('only status, setup, signing in and activation work', () => {
    const ok: [string, string][] = [['GET', 'status'], ['POST', 'setup/admin'], ['POST', 'setup/database'], ['POST', 'auth/login'], ['GET', 'auth/session'], ['POST', 'auth/logout'], ['GET', 'personal'], ['POST', 'personal/activate'], ['POST', 'personal/check']]
    for (const [m, p] of ok) expect(allowedBeforeActivation(m, p.split('/')), `${m} ${p}`).toBe(true)
    const no: [string, string][] = [
      ['GET', 'workspace'], ['GET', 'tables'], ['POST', 'query'], ['GET', 'data/x/rows'], ['PUT', 'personal/cloud-consent'], ['GET', 'personal/cloud/sync/status'], ['POST', 'personal'],
      ['GET', 'personal/activate'], ['POST', 'backups'], ['GET', 'install/licence'], ['POST', 'admin/export-data/ticket'], ['POST', 'dashboards/kiosk/query'], ['GET', 'statusx'], ['GET', ''],
    ]
    for (const [m, p] of no) expect(allowedBeforeActivation(m, p.split('/').filter(Boolean)), `${m} ${p}`).toBe(false)
  })
  it('the suite is never locked', () => {
    expect(personalLocked({}, 'GET', ['workspace'])).toBeNull()
  })
})

describe('the cloud gate', () => {
  const state = (o: Partial<PersonalState>): PersonalState => {
    const edition = o.edition ?? 'free'
    return { personal: true, activated: true, checking: false, stamped: false, edition, entitlements: ENTITLEMENTS[edition], licenceId: 'lic_abcdef012345', updatesUntil: null, updatesForLife: false, problem: null, consent: { flows: null, sync: null, backup: null }, ...o }
  }
  const given = { at: '2026-11-21T00:00:00.000Z', userId: 'u1', version: CONSENT_VERSION }
  const all = { flows: given, sync: given, backup: given }

  it('outside Personal: not found; not activated: activation_required; Free: edition_required whatever the consent file says', () => {
    for (const f of CLOUD_FEATURES) {
      expect(cloudRefusal(state({ personal: false }), f)).toMatchObject({ status: 404, code: 'not-found' })
      expect(cloudRefusal(state({ activated: false, edition: 'hero', consent: all }), f)).toMatchObject({ status: 403, code: 'activation_required' })
      expect(cloudRefusal(state({}), f)).toMatchObject({ status: 403, code: 'edition_required' })
      // consent left over from a paid licence opens nothing in Free
      expect(cloudRefusal(state({ consent: all }), f)).toMatchObject({ status: 403, code: 'edition_required' })
    }
  })
  it('Hero and Super Hero: per feature, only with consent', () => {
    for (const edition of ['hero', 'superhero'] as const) {
      for (const f of CLOUD_FEATURES) expect(cloudRefusal(state({ edition }), f), `${edition} ${f}`).toMatchObject({ status: 403, code: 'cloud_consent_required' })
      const s = state({ edition, consent: { flows: null, sync: given, backup: null } })
      expect(cloudRefusal(s, 'sync')).toBeNull()
      expect(cloudRefusal(s, 'flows')).toMatchObject({ code: 'cloud_consent_required' })
      expect(cloudRefusal(s, 'backup')).toMatchObject({ code: 'cloud_consent_required' })
    }
  })
  it('the view: cloud available only when activated on a paid edition; licence details for administrators only', () => {
    expect(personalView(state({}), true).cloud.map((c) => c.available)).toEqual([false, false, false])
    expect(personalView(state({ edition: 'hero' }), true).cloud.map((c) => c.available)).toEqual([true, true, true])
    expect(personalView(state({ edition: 'superhero', activated: false }), true).cloud.map((c) => c.available)).toEqual([false, false, false])
    expect(personalView(state({}), true).licenceId).toBe('lic_abcdef012345')
    expect(personalView(state({}), false)).not.toHaveProperty('licenceId')
    expect(personalView(state({ personal: false }), true)).not.toHaveProperty('licenceId')
    expect(personalView(state({ edition: 'superhero' }), false)).toMatchObject({ editionLabel: 'Super Hero', entitlements: { marketplaceDiscountPercent: 10 } })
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

/** the database of the limit wrappers: a transaction that takes the creation lock (limits.ts) */
function fakeDb() {
  const locks: unknown[] = []
  const db = { query: async (_sql: string, params?: unknown[]) => { locks.push(params?.[0]); return [] }, tx: async <T>(fn: (d: SqlDb) => Promise<T>) => fn(db) } as unknown as SqlDb
  return { db, locks }
}

describe('the limit on tables', () => {
  const sys = SYSTEM_TABLES[0]!.id
  function fake(limit: () => number | null) {
    const rows: TableDef[] = []
    const meta = { tables: { list: async () => rows.slice(), upsert: async (t: TableDef) => { const i = rows.findIndex((x) => x.id === t.id); if (i >= 0) rows[i] = t; else rows.push(t) } } } as unknown as MetaStore
    const { db, locks } = fakeDb()
    return { meta: withTableLimit(meta, limit, db), rows, locks }
  }
  const t = (id: string) => ({ id, name: id }) as TableDef

  it('refuses a new table beyond the limit; existing tables can still change; system tables never count', async () => {
    const { meta, rows, locks } = fake(() => 2)
    await meta.tables.upsert(t(sys))
    expect(locks).toEqual([])
    await meta.tables.upsert(t('t1'))
    // a new table is counted and stored behind the creation lock of its environment
    expect(locks).toEqual(['ab.limit:env_default:tables'])
    await meta.tables.upsert(t('t2'))
    await expect(meta.tables.upsert(t('t3'))).rejects.toMatchObject({ status: 403, code: 'limit_reached', message: expect.stringMatching(/allows 2 tables/) })
    await meta.tables.upsert({ ...t('t1'), name: 'renamed' } as TableDef)
    // the core data model can always be installed or repaired
    await meta.tables.upsert(t(SYSTEM_TABLES[1]!.id))
    expect(rows.map((r) => r.id)).toEqual([sys, 't1', 't2', SYSTEM_TABLES[1]!.id])
    expect(rows[1]!.name).toBe('renamed')
    expect(locks).toHaveLength(3) // t1, t2, the refused t3: changes and system tables take no lock
  })
  it('no limit: nothing is counted or refused; the limit is read at each call (an upgrade applies at once)', async () => {
    let max: number | null = 1
    const { meta, rows } = fake(() => max)
    await meta.tables.upsert(t('t1'))
    await expect(meta.tables.upsert(t('t2'))).rejects.toMatchObject({ code: 'limit_reached' })
    max = null
    for (const id of ['t2', 't3', 't4']) await meta.tables.upsert(t(id))
    expect(rows.length).toBe(4)
    // back on Free with more tables than the limit: nothing is taken away, nothing new is added
    max = 1
    await meta.tables.upsert({ ...t('t4'), name: 'still editable' } as TableDef)
    await expect(meta.tables.upsert(t('t5'))).rejects.toMatchObject({ code: 'limit_reached' })
  })
})

describe('the licence stamped into a copy', () => {
  const PASS = 'test-passphrase-only'
  const k = generateLicenceKey(PASS)
  const signing = loadSigningKey(k.privatePem, PASS)
  const trusted = [trustedLicenceKey(k.publicPem)]
  const stamp = (o: Partial<LicenceStamp> = {}): LicenceStamp => ({ v: 1, product: STAMP_PRODUCT, edition: 'hero', licenceId: 'lic_abcdef012345', installKey: 'abl_' + 'a'.repeat(43), issuedAt: '2026-11-21T00:00:00.000Z', ...o })

  it('verifies a file signed by a trusted key, also after it was stored as text', () => {
    expect(verifyStamp(JSON.parse(JSON.stringify(signStamp(stamp(), signing))), trusted)).toEqual({ ok: true, stamp: stamp() })
  })
  it('refuses an edited edition, another key, a forged key id and a changed signature', () => {
    const f = signStamp(stamp({ edition: 'free' }), signing)
    const forged = { ...f, payload: Buffer.from(JSON.stringify(stamp({ edition: 'superhero' }))).toString('base64') }
    expect(verifyStamp(forged, trusted)).toEqual({ ok: false, problem: 'bad-signature' })
    const other = generateLicenceKey(PASS)
    const theirs = signStamp(stamp({ edition: 'superhero' }), loadSigningKey(other.privatePem, PASS))
    expect(verifyStamp(theirs, trusted)).toEqual({ ok: false, problem: 'untrusted-key' })
    expect(verifyStamp({ ...theirs, keyId: f.keyId }, trusted)).toEqual({ ok: false, problem: 'bad-signature' })
    expect(verifyStamp({ ...f, signature: Buffer.alloc(64).toString('base64') }, trusted)).toEqual({ ok: false, problem: 'bad-signature' })
    // no trusted key in the build (the repository's key list is empty): nothing verifies
    expect(verifyStamp(f, [])).toEqual({ ok: false, problem: 'untrusted-key' })
  })
  it('refuses a suite licence answer signed by the same key, and payloads of the wrong shape', () => {
    const suite: LicencePayload = {
      v: 1, licenceId: 'lic_abcdef012345', installId: 'ins_0123456789ab', status: 'active', plan: 'personal-superhero', kind: 'lifetime', seats: { full: 1, operator: 0, external: 0 },
      paidUntil: null, maintenanceUntil: null, noticeDays: 0, readOnlyFrom: null, message: '', issuedAt: '2026-11-21T00:00:00.000Z', validUntil: '2026-11-24T00:00:00.000Z', serverTime: '2026-11-21T00:00:00.000Z', nonce: 'aaaaaaaaaaaaaaaaaaaa',
    }
    expect(verifyStamp(signAnswer(suite, signing), trusted)).toEqual({ ok: false, problem: 'other-product' })
    const bad = (o: Record<string, unknown>) => verifyStamp(signStamp({ ...stamp(), ...o } as unknown as LicenceStamp, signing), trusted)
    for (const o of [{ v: 2 }, { edition: 'ultra' }, { licenceId: 'x' }, { installKey: 'short' }, { issuedAt: 'never' }]) expect(bad(o), JSON.stringify(o)).toEqual({ ok: false, problem: 'bad-payload' })
    for (const f of [null, 'text', 42, [], {}, { alg: 'ed25519' }, { alg: 'ed25519', keyId: trusted[0]!.id, payload: 'x'.repeat(20_000), signature: 'c' }]) expect(verifyStamp(f, trusted).ok).toBe(false)
  })
  it('no file named: no stamp (development); a named file that is missing or broken is a problem, never "no stamp"', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-stamp-'))
    try {
      expect(readStamp(undefined, trusted)).toBeNull()
      expect(readStamp('', trusted)).toBeNull()
      const file = path.join(dir, 'personal-licence.json')
      expect(readStamp(file, trusted)).toEqual({ ok: false, problem: 'unreadable' })
      fs.writeFileSync(file, '{broken')
      expect(readStamp(file, trusted)).toEqual({ ok: false, problem: 'malformed' })
      fs.writeFileSync(file, JSON.stringify(signStamp(stamp(), signing)))
      expect(readStamp(file, trusted)).toMatchObject({ ok: true, stamp: { edition: 'hero' } })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('one person', () => {
  it('a second person is refused; service accounts of flows are not people', async () => {
    const rows: { id: string; kind?: string }[] = []
    const meta = withPeopleLimit({ users: { list: async () => rows.slice(), insert: async (u: { id: string; kind?: string }) => { rows.push(u) } } } as unknown as MetaStore, () => 1, fakeDb().db)
    const user = (id: string, kind?: 'service') => ({ id, name: id, email: `${id}@example.test`, roleIds: [], passwordHash: null, ...(kind ? { kind } : {}) }) as Parameters<MetaStore['users']['insert']>[0]
    await meta.users.insert(user('svc1', 'service'))
    await meta.users.insert(user('me'))
    await expect(meta.users.insert(user('you'))).rejects.toMatchObject({ status: 403, code: 'limit_reached', message: expect.stringMatching(/one person/) })
    await meta.users.insert(user('svc2', 'service'))
    expect(rows.map((r) => r.id)).toEqual(['svc1', 'me', 'svc2'])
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
