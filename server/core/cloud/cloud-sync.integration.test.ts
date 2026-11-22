/**
 * Cloud sync on the computer (cloud/index.ts): a real Personal install (sandbox PostgreSQL, the real licence service
 * in process) against the real PHP gateway (SQLite, PHP's own web server), with the phone played by this test using
 * the same client and sealing a phone app will use.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/cloud/cloud-sync
 * Needs php on the PATH as well; skipped, loudly, without either.
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { Client, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { createPhoneListener } from '../devices/listener.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { gatewayClient, type GatewayClient } from './gateway-client.ts'
import { deviceIdOf, newDeviceKey, type DeviceKey } from './gateway-sign.ts'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'
import { CLOUD_SYNC_FILE_NAME, parseCloudWrite, startCloudSync, type CloudOutcome, type CloudWrite } from './index.ts'
import { openMail, sealMail } from './mail-seal.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/cloud sync integration] ${SKIP_PG}\n`)
if (!havePhp) console.warn('cloud-sync.integration.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

describe('an entry as a phone sends it', () => {
  it('is taken only in its exact shape', () => {
    const good = { v: 1, kind: 'write', key: 'k-12345678', op: 'create', table: 'Jobs', body: { values: { Title: 'x' } } }
    expect(parseCloudWrite(good)).toEqual(good)
    expect(parseCloudWrite({ ...good, op: 'update', rowId: 'r1', environmentId: 'env_1' })).toMatchObject({ op: 'update', rowId: 'r1', environmentId: 'env_1' })
    for (const bad of [null, 'x', { ...good, v: 2 }, { ...good, kind: 'outcome' }, { ...good, key: 'short' }, { ...good, key: 'has space 123' }, { ...good, op: 'delete' }, { ...good, op: 'update' }, { ...good, table: '' },
      { ...good, body: null }, { ...good, body: [] }, { ...good, environmentId: '../x' }]) expect(parseCloudWrite(bad), JSON.stringify(bad)).toBeNull()
    // nothing but the known fields survives: a path or a method cannot be smuggled in
    expect(parseCloudWrite({ ...good, path: '/api/v1/tables', method: 'DELETE' })).toEqual(good)
  })
})

// every test goes through PHP's web server and the database: under load (a full suite next to a packaging run) one
// took longer than vitest's 5 seconds
describe.skipIf(!PG_URL || !havePhp)('cloud sync: a phone away from home, the gateway, and the computer', { timeout: 30_000 }, () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  let door: ReturnType<typeof createPhoneListener>
  type Row = { id: string; Title: string; Qty: number | null; Note: string | null; modifiedOn: string }
  const rows = async (): Promise<Row[]> => (await h.admin.post('/query', { plan: { version: 2, table: 'Jobs' } })).data.rows
  const stateFile = () => path.join(h.tmp, CLOUD_SYNC_FILE_NAME)

  /** a phone: paired at home (its session on the computer), with its own key for the cloud */
  interface Phone { home: Client; deviceId: string; key: DeviceKey; cloud: GatewayClient; computer: string; me: string; sync: string; seq: number; got: number }
  async function pairPhone(name: string): Promise<{ home: Client; deviceId: string }> {
    const home = new Client(h.base)
    const c = await h.admin.post('/devices/pairing')
    const asked = await home.post('/devices/pair', { code: c.data.code, name })
    expect(asked.status, JSON.stringify(asked.data)).toBe(200)
    await h.admin.post(`/devices/pending/${asked.data.pairingId}`, { confirm: true })
    const got = await home.post('/devices/claim', { pairingId: asked.data.pairingId, secret: asked.data.secret })
    const s = await home.post('/devices/session', { deviceId: got.data.deviceId, token: got.data.token })
    expect(s.status, JSON.stringify(s.data)).toBe(200)
    return { home, deviceId: got.data.deviceId }
  }
  async function enrol(name: string): Promise<Phone> {
    const { home, deviceId } = await pairPhone(name)
    const key = newDeviceKey()
    const r = await home.post('/personal/cloud/sync/phone', { publicKey: key.publicKey })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data).toMatchObject({ gateway: gw.audience, device: deviceIdOf(key.publicKey) })
    return { home, deviceId, key, cloud: gatewayClient({ endpoint: r.data.gateway, key, fetch: gw.fetch }), computer: r.data.computer, me: r.data.device, sync: r.data.syncKey, seq: 0, got: 0 }
  }
  /** away from home: the phone seals an entry and puts it into the computer's mailbox */
  async function sendEntry(ph: Phone, w: Omit<CloudWrite, 'v' | 'kind'>, o: { sync?: string } = {}): Promise<void> {
    const seq = ++ph.seq
    await ph.cloud.mailSend(ph.computer, seq, sealMail(o.sync ?? ph.sync, { from: ph.me, to: ph.computer, seq }, { v: 1, kind: 'write', ...w }))
  }
  /** the phone collects the computer's answers and confirms them */
  async function outcomes(ph: Phone): Promise<CloudOutcome[]> {
    const w = await ph.cloud.mailWaiting()
    const out = w.mail.filter((m) => m.seq > ph.got).map((m) => openMail<CloudOutcome>(ph.sync, { from: ph.computer, to: ph.me, seq: m.seq }, m.body))
    if (w.mail.length) { ph.got = w.mail[w.mail.length - 1]!.seq; await ph.cloud.mailAck(ph.computer, ph.got) }
    return out
  }
  const collect = async () => (await h.admin.post('/personal/cloud/sync/collect')).data as { applied: number; outcomesSent: number; skipped: number; error: string | null }

  beforeAll(async () => {
    p = await startPersonalHarness('cloud1', 'hero', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([], { licencePublicKey: p.licencePublicKey })
    startCloudSync(h.app.services, { fetch: gw.fetch, localOrigin: h.base, pollMs: 0 })
    door = createPhoneListener(h.app.services, (req, res) => { h.app.handle(req, res).then((ok) => { if (!ok) { res.writeHead(404); res.end() } }, () => { res.writeHead(500); res.end() }) }, { APPBUILDER_PHONE_BIND: '127.0.0.1' })
    expect((await h.admin.req('PUT', '/devices/access', { on: true })).status).toBe(200)
    const t = await h.admin.post('/tables', { displayName: 'Jobs', name: 'Jobs', columns: [{ displayName: 'Title', name: 'Title', type: 'text', required: true }, { displayName: 'Qty', name: 'Qty', type: 'number' }, { displayName: 'Note', name: 'Note', type: 'text' }] })
    expect(t.status, JSON.stringify(t.data)).toBe(200)
  }, 180_000)
  afterAll(async () => {
    await door?.stop()
    gw?.stop()
    await p?.close()
  }, 120_000)

  it('does nothing in the cloud before consent; a phone cannot be enrolled, and the gateway is never asked', async () => {
    const { home } = await pairPhone('Early phone')
    const r = await home.post('/personal/cloud/sync/phone', { publicKey: newDeviceKey().publicKey })
    expect([r.status, r.data.error.code]).toEqual([403, 'cloud_consent_required'])
    expect((await h.admin.post('/personal/cloud/sync/collect')).status).toBe(403)
    expect(fs.existsSync(stateFile())).toBe(false)
    expect(fs.existsSync(gw.databaseFile) ? fs.readFileSync(gw.databaseFile).toString('latin1').includes(p.licenceId) : false).toBe(false)
  })

  let phone: Phone
  it('after consent a paired phone is enrolled at home: the computer registers itself and hands the phone its sync key', async () => {
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'sync', granted: true })).status).toBe(200)
    // only a paired phone may ask, and only with a key
    expect((await h.admin.post('/personal/cloud/sync/phone', { publicKey: newDeviceKey().publicKey })).status).toBe(403)
    const { home } = await pairPhone('Keyless phone')
    expect((await home.post('/personal/cloud/sync/phone', { publicKey: 'not a key' })).status).toBe(400)
    phone = await enrol('Asha\'s phone')
    expect(phone.sync).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // collecting is the computer's business
    expect((await phone.home.post('/personal/cloud/sync/collect')).status).toBe(403)
    const view = (await h.admin.get('/personal/cloud/sync')).data
    expect(view.registered).toBe(true)
    expect(view.phones).toEqual([{ id: phone.deviceId, name: 'Asha\'s phone', entriesApplied: 0, outcomesWaiting: 0 }])
    // at the gateway: this licence, a computer and one phone
    const acc = await phone.cloud.account()
    expect(acc.device).toMatchObject({ kind: 'phone', name: 'Asha\'s phone' })
    expect(acc.licence).toMatchObject({ licenceId: p.licenceId, plan: 'personal-hero' })
    // what the computer keeps: no key readable in the file; the gateway got neither the sync key
    const kept = fs.readFileSync(stateFile(), 'utf8')
    expect(kept.includes(phone.sync)).toBe(false)
    expect(JSON.parse(kept).key.privateSealed).not.toMatch(/^MC4CAQAwBQYDK2Vw/)
    expect(fs.readFileSync(gw.databaseFile).toString('latin1').includes(phone.sync)).toBe(false)
  })

  it('an entry made away from home reaches the computer exactly once, and the phone gets the row back', async () => {
    await sendEntry(phone, { key: 'entry-create-0001', op: 'create', table: 'Jobs', body: { values: { Title: 'From the road', Qty: 3 } } })
    expect((await rows()).filter((r) => r.Title === 'From the road')).toHaveLength(0)
    expect(await collect()).toMatchObject({ applied: 1, outcomesSent: 1, error: null })
    const made = (await rows()).filter((r) => r.Title === 'From the road')
    expect(made).toHaveLength(1)
    const [o] = await outcomes(phone)
    expect(o).toMatchObject({ v: 1, kind: 'outcome', key: 'entry-create-0001', ok: true, status: 200 })
    expect((o!.data as { row: Row }).row).toMatchObject({ id: made[0]!.id, Title: 'From the road', Qty: 3 })
    // collecting again applies nothing
    expect(await collect()).toMatchObject({ applied: 0, outcomesSent: 0, error: null })
    // the session the computer opened for the phone is closed again
    expect((await h.q('SELECT * FROM "ab"."sessions"')).filter((r) => Object.values(r).includes('Appbuilder cloud sync'))).toEqual([])
    // the phone did not get the answer and sends the entry again under a new number: the same key, so no second row
    await sendEntry(phone, { key: 'entry-create-0001', op: 'create', table: 'Jobs', body: { values: { Title: 'From the road', Qty: 3 } } })
    expect(await collect()).toMatchObject({ applied: 1, error: null })
    expect((await rows()).filter((r) => r.Title === 'From the road')).toHaveLength(1)
    expect(((await outcomes(phone))[0]!.data as { row: Row }).row.id).toBe(made[0]!.id)
    // the same entry was also sent at home meanwhile (the phone came back): still one row
    const direct = await fetch(`${h.base}/api/v1/data/Jobs/rows`, { method: 'POST', headers: { 'X-Appbuilder': '1', Cookie: phone.home.cookie, 'Content-Type': 'application/json', 'Idempotency-Key': 'entry-create-0001' }, body: JSON.stringify({ values: { Title: 'From the road', Qty: 3 } }) })
    expect(direct.status).toBe(200)
    expect((await rows()).filter((r) => r.Title === 'From the road')).toHaveLength(1)
  })

  it('changes follow the rules of a phone at home: other columns merge, the same column is a conflict that comes back with the row', async () => {
    const seen = (await h.admin.post('/data/Jobs/rows', { values: { Title: 'Pump', Qty: 1, Note: 'old' } })).data.row as Row
    await h.admin.patch(`/data/Jobs/rows/${seen.id}`, { changes: { Note: 'changed on the computer' } })
    await sendEntry(phone, { key: 'entry-update-0001', op: 'update', table: 'Jobs', rowId: seen.id, body: { changes: { Qty: 5 }, ifModifiedOn: seen.modifiedOn, base: { Qty: 1 } } })
    expect(await collect()).toMatchObject({ applied: 1, error: null })
    expect((await rows()).find((r) => r.id === seen.id)).toMatchObject({ Qty: 5, Note: 'changed on the computer' })
    expect((await outcomes(phone))[0]).toMatchObject({ key: 'entry-update-0001', ok: true, status: 200 })

    const now = (await rows()).find((r) => r.id === seen.id)!
    await h.admin.patch(`/data/Jobs/rows/${seen.id}`, { changes: { Qty: 9 } })
    await sendEntry(phone, { key: 'entry-update-0002', op: 'update', table: 'Jobs', rowId: seen.id, body: { changes: { Qty: 7 }, ifModifiedOn: now.modifiedOn, base: { Qty: 5 } } })
    expect(await collect()).toMatchObject({ applied: 1, error: null })
    expect((await rows()).find((r) => r.id === seen.id)!.Qty).toBe(9)
    const [conflict] = await outcomes(phone)
    expect(conflict).toMatchObject({ key: 'entry-update-0002', ok: false, status: 409 })
    expect(conflict!.data).toMatchObject({ error: { code: 'conflict' }, current: { Qty: 9 } })
  })

  it('answers what it cannot apply instead of stopping: an unknown table, a missing required value, an entry it cannot read', async () => {
    await sendEntry(phone, { key: 'entry-bad-000001', op: 'create', table: 'NoSuchTable', body: { values: { Title: 'x' } } })
    await sendEntry(phone, { key: 'entry-bad-000002', op: 'create', table: 'Jobs', body: { values: { Qty: 1 } } })
    // sealed with a key that is not this phone's
    await sendEntry(phone, { key: 'entry-bad-000003', op: 'create', table: 'Jobs', body: { values: { Title: 'never' } } }, { sync: Buffer.alloc(32, 7).toString('base64url') })
    await sendEntry(phone, { key: 'entry-good-00001', op: 'create', table: 'Jobs', body: { values: { Title: 'After the bad ones' } } })
    const c = await collect()
    expect(c).toMatchObject({ applied: 3, skipped: 1, outcomesSent: 4, error: null })
    const got = await outcomes(phone)
    expect(got.map((o) => [o.key, o.ok, o.status])).toEqual([['entry-bad-000001', false, 404], ['entry-bad-000002', false, 422], ['', false, 0], ['entry-good-00001', true, 200]])
    expect((got[2]!.data as { error: { code: string } }).error.code).toBe('unreadable')
    expect((await rows()).map((r) => r.Title)).toContain('After the bad ones')
    expect((await rows()).map((r) => r.Title)).not.toContain('never')
  })

  it('keeps going through an outage: nothing is lost while the cloud cannot be reached', async () => {
    await sendEntry(phone, { key: 'entry-outage-001', op: 'create', table: 'Jobs', body: { values: { Title: 'During the outage' } } })
    startCloudSync(h.app.services, { fetch: (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch })
    expect(await collect()).toMatchObject({ applied: 0, error: 'The cloud could not be reached.' })
    expect((await h.admin.get('/personal/cloud/sync')).data.last).toMatchObject({ error: 'The cloud could not be reached.' })
    startCloudSync(h.app.services, { fetch: gw.fetch })
    expect(await collect()).toMatchObject({ applied: 1, error: null })
    expect((await rows()).filter((r) => r.Title === 'During the outage')).toHaveLength(1)
    expect((await outcomes(phone)).map((o) => o.key)).toEqual(['entry-outage-001'])
  })

  it('a phone removed on the computer is out of the cloud too, and what it still sends is not applied', async () => {
    const second = await enrol('Second phone')
    await sendEntry(second, { key: 'entry-removed-001', op: 'create', table: 'Jobs', body: { values: { Title: 'From a removed phone' } } })
    expect((await h.admin.del(`/devices/${second.deviceId}`)).status).toBe(200)
    await expect(second.cloud.account()).rejects.toMatchObject({ status: 401, code: 'bad_signature' })
    expect(await collect()).toMatchObject({ applied: 0, error: null })
    expect((await rows()).map((r) => r.Title)).not.toContain('From a removed phone')
    expect((await h.admin.get('/personal/cloud/sync')).data.phones.map((x: { name: string }) => x.name)).toEqual(['Asha\'s phone'])
    // the first phone is untouched
    await sendEntry(phone, { key: 'entry-still-0001', op: 'create', table: 'Jobs', body: { values: { Title: 'Still works' } } })
    expect(await collect()).toMatchObject({ applied: 1, error: null })
  })

  it('withdrawing consent deletes what the cloud holds and what the computer kept for it', async () => {
    await sendEntry(phone, { key: 'entry-never-0001', op: 'create', table: 'Jobs', body: { values: { Title: 'Sent before the withdrawal' } } })
    expect(fs.readFileSync(gw.databaseFile).toString('latin1').includes(p.licenceId)).toBe(true)
    expect((await h.admin.req('PUT', '/personal/cloud-consent', { feature: 'sync', granted: false })).status).toBe(200)
    const file = fs.readFileSync(gw.databaseFile).toString('latin1')
    for (const gone of [p.licenceId, phone.me, phone.computer]) expect(file.includes(gone), gone).toBe(false)
    await expect(phone.cloud.account()).rejects.toMatchObject({ status: 401 })
    expect(JSON.parse(fs.readFileSync(stateFile(), 'utf8'))).toMatchObject({ key: null, registered: null, phones: {}, deleteAt: null })
    expect((await h.admin.post('/personal/cloud/sync/collect')).status).toBe(403)
    expect((await rows()).map((r) => r.Title)).not.toContain('Sent before the withdrawal')
  })
})
