/**
 * The licence service in PHP (gateway/site/app/licensing.php, decision D90), run under PHP's own web server and
 * checked with the PRODUCT'S code: its licence transport (fetchTransport) and acceptance (acceptAnswer), the licence
 * file check (verifyStamp) and the gateway's own acceptance of an answer for the cloud. Skipped without php.
 */
import { spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { acceptAnswer, fetchTransport } from '../licence/client.ts'
import { newNonce, trustedLicenceKey, type CheckRequest, type TrustedLicenceKey } from '../licence/answer.ts'
import { verifyStamp } from '../personal/stamp.ts'
import { bindingNonce, newDeviceKey, signRequest, type DeviceKey } from './gateway-sign.ts'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('licensing.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const seed = randomBytes(32)
const admin = newDeviceKey()
const adminId = 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24)
/** the public key the build would carry: derived here from the seed exactly as the keygen script does */
const publicPem = (() => {
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed])
  return createPublicKey(createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })).export({ type: 'spki', format: 'pem' }) as string
})()
let trusted: TrustedLicenceKey[]
let gw: TestGateway

async function adminSend(body: unknown, key: DeviceKey = admin, id = adminId): Promise<{ status: number; data: any }> {
  const text = JSON.stringify(body)
  const headers = { ...signRequest(key, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': id, 'Content-Type': 'application/json' }
  const res = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
  return { status: res.status, data: await res.json() }
}

const req = (licenceId: string, installId = 'ins_' + randomBytes(8).toString('hex'), nonce = newNonce()): CheckRequest =>
  ({ v: 1, licenceId, installId, version: '1.0.0', nonce, seats: { full: 1, operator: 0, external: 0 } })

const check = (r: CheckRequest, key: string) => fetchTransport()(gw.base, r, key)

function stampOf(file: unknown) {
  const s = verifyStamp(file, trusted)
  if (!s.ok) throw new Error(`licence file not accepted: ${s.problem}`)
  return s.stamp
}

function sql(statement: string): void {
  const r = spawnSync('php', ['-r', `$p = new PDO('sqlite:' . $argv[1]); $p->exec($argv[2]);`, gw.databaseFile, statement], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stdout + r.stderr)
}

describe.skipIf(!havePhp)('licence service in PHP', () => {
  beforeAll(async () => {
    gw = await startTestGateway([`'licence_signing_seed' => '${seed.toString('base64')}'`, `'admin_public_keys' => ['${admin.publicKey}']`, `'rate_licence_address' => 1000`, `'rate_licence_key' => 1000`], { licencePublicKey: '' })
    trusted = [trustedLicenceKey(publicPem)]
  })
  afterAll(() => gw?.stop())

  it('a licence made by the owner activates with the product: its file is accepted and the check answers active', async () => {
    const made = await adminSend({ cmd: 'create', plan: 'personal-hero', note: 'test' })
    expect(made.status).toBe(200)
    const stamp = stampOf(made.data.licenceFile)
    expect([stamp.edition, stamp.licenceId]).toEqual(['hero', made.data.licence.licenceId])
    const r = req(stamp.licenceId)
    const a = acceptAnswer(await check(r, stamp.installKey), r, trusted)
    expect(a.ok).toBe(true)
    if (!a.ok) return
    expect([a.payload.status, a.payload.plan, a.payload.kind, a.payload.seats]).toEqual(['active', 'personal-hero', 'lifetime', { full: 1, operator: 0, external: 0 }])
    // Hero: two years of updates; valid for the Personal grace of 7 days
    expect(Date.parse(a.payload.maintenanceUntil!) - Date.now()).toBeGreaterThan(729 * 86400_000)
    expect(Date.parse(a.payload.validUntil) - Date.parse(a.payload.issuedAt)).toBe(7 * 86400_000)
  })

  it('an unknown key, a revoked key and a key of another licence all get the same signed refusal', async () => {
    const one = stampOf((await adminSend({ cmd: 'create', plan: 'personal-free' })).data.licenceFile)
    const two = stampOf((await adminSend({ cmd: 'create', plan: 'personal-free' })).data.licenceFile)
    const refusal = async (licenceId: string, key: string) => {
      const r = req(licenceId)
      const a = acceptAnswer(await check(r, key), r, trusted)
      return a.ok ? 'accepted' : a.refused ? 'refused' : a.error
    }
    expect(await refusal(one.licenceId, 'abl_' + randomBytes(32).toString('base64url'))).toBe('refused')
    expect(await refusal(one.licenceId, two.installKey)).toBe('refused')
    expect((await adminSend({ cmd: 'revoke', licenceId: two.licenceId })).data.revoked).toBe(1)
    expect(await refusal(two.licenceId, two.installKey)).toBe('refused')
    expect(await refusal(one.licenceId, one.installKey)).toBe('accepted')
  })

  it('the answer echoes the nonce: a replayed answer is refused by the product', async () => {
    const s = stampOf((await adminSend({ cmd: 'create', plan: 'personal-free' })).data.licenceFile)
    const first = req(s.licenceId)
    const answer = await check(first, s.installKey)
    const later = { ...first, nonce: newNonce() }
    expect(acceptAnswer(answer, later, trusted)).toMatchObject({ ok: false, error: expect.stringContaining('another request') })
  })

  it('suspend, resume, an upgrade and updates for life', async () => {
    const s = stampOf((await adminSend({ cmd: 'create', plan: 'personal-free' })).data.licenceFile)
    const status = async () => { const r = req(s.licenceId, 'ins_aaaaaaaaaaaa0042'); const a = acceptAnswer(await check(r, s.installKey), r, trusted); return a.ok ? a.payload : null }
    expect((await adminSend({ cmd: 'suspend', licenceId: s.licenceId, noticeDays: 3, message: 'Unpaid' })).status).toBe(200)
    const sus = await status()
    expect([sus?.status, sus?.message, sus?.noticeDays]).toEqual(['suspended', 'Unpaid', 3])
    expect(Date.parse(sus!.readOnlyFrom!) - Date.now()).toBeGreaterThan(2.9 * 86400_000)
    await adminSend({ cmd: 'resume', licenceId: s.licenceId })
    expect((await status())?.status).toBe('active')
    await adminSend({ cmd: 'plan', licenceId: s.licenceId, plan: 'personal-superhero' })
    const up = await status()
    expect([up?.plan, up?.maintenanceUntil]).toEqual(['personal-superhero', null])
    expect((await adminSend({ cmd: 'plan', licenceId: s.licenceId, plan: 'standard' })).status).toBe(400)
  })

  it('two installs alternating on one licence: after 7 days the older one is answered "duplicate"', async () => {
    const s = stampOf((await adminSend({ cmd: 'create', plan: 'personal-free' })).data.licenceFile)
    const as = async (install: string) => { const r = req(s.licenceId, install); const a = acceptAnswer(await check(r, s.installKey), r, trusted); return a.ok ? a.payload.status : 'not accepted' }
    expect(await as('ins_aaaaaaaaaaaa0001')).toBe('active')
    expect(await as('ins_aaaaaaaaaaaa0002')).toBe('active')
    sql(`UPDATE lic_installs SET first_seen = first_seen - 1000 WHERE install_id = 'ins_aaaaaaaaaaaa0001'`)
    sql(`UPDATE lic_licences SET duplicate_since = duplicate_since - ${8 * 86400_000} WHERE licence_id = '${s.licenceId}'`)
    expect([await as('ins_aaaaaaaaaaaa0001'), await as('ins_aaaaaaaaaaaa0002')]).toEqual(['duplicate', 'active'])
    expect((await adminSend({ cmd: 'release', licenceId: s.licenceId, installId: 'ins_aaaaaaaaaaaa0001' })).status).toBe(200)
    expect(await as('ins_aaaaaaaaaaaa0002')).toBe('active')
  })

  it('delete: the licence and all kept for it are gone, and its key is refused', async () => {
    const s = stampOf((await adminSend({ cmd: 'create', plan: 'personal-free' })).data.licenceFile)
    const r = req(s.licenceId)
    expect(acceptAnswer(await check(r, s.installKey), r, trusted).ok).toBe(true)
    // a community account and a device of this licence (as the gateway keeps them), to be forgotten with it
    const seed = '$p = new PDO("sqlite:" . $argv[1]); $l = $argv[2]; $p->exec("INSERT INTO pf_accounts (account_id, licence_id, handle, name, headline, status, last_event, created_at, updated_at) VALUES (\'acc_del1\', \'$l\', \'del_test\', \'Del\', \'\', \'active\', 0, 0, 0)"); $p->exec("INSERT INTO gw_devices (device_id, licence_id, kind, name, public_key, created_at, last_seen) VALUES (\'dev_del1\', \'$l\', \'computer\', \'PC\', \'x\', 0, 0)");'
    expect(spawnSync('php', ['-r', seed, gw.databaseFile, s.licenceId], { encoding: 'utf8' }).status).toBe(0)
    expect((await adminSend({ cmd: 'delete', licenceId: s.licenceId })).data.deleted).toBe(true)
    expect((await adminSend({ cmd: 'show', licenceId: s.licenceId })).status).toBe(404)
    const r2 = req(s.licenceId)
    expect(acceptAnswer(await check(r2, s.installKey), r2, trusted)).toMatchObject({ ok: false, refused: true })
    const php = '$p = new PDO("sqlite:" . $argv[1]); foreach (["lic_keys", "lic_installs", "lic_licences", "pf_accounts", "gw_devices"] as $t) { $q = $p->prepare("SELECT COUNT(*) FROM $t WHERE licence_id = ?"); $q->execute([$argv[2]]); echo $q->fetchColumn(); }'
    const left = spawnSync('php', ['-r', php, gw.databaseFile, s.licenceId], { encoding: 'utf8' }).stdout
    expect(left).toBe('00000')
  })

  it('the gateway on the same host takes an answer of its own licence service for the cloud, with no extra setting', async () => {
    const s = stampOf((await adminSend({ cmd: 'create', plan: 'personal-hero' })).data.licenceFile)
    const pc = newDeviceKey()
    const r = req(s.licenceId, 'ins_aaaaaaaaaaaa0077', bindingNonce(pc.publicKey))
    const answer = await check(r, s.installKey)
    const body = JSON.stringify({ answer, publicKey: pc.publicKey, name: 'PC' })
    const res = await fetch(gw.base + '/v1/register', { method: 'POST', headers: { ...signRequest(pc, { audience: gw.audience, method: 'POST', uri: '/v1/register', body }), 'Content-Type': 'application/json' }, body })
    expect([res.status, (await res.json()).licence?.plan]).toEqual([200, 'personal-hero'])
  })

  it('commands need a listed admin key, a valid signature and a fresh nonce', async () => {
    const stranger = newDeviceKey()
    const strangerId = 'adm_' + createHash('sha256').update(stranger.publicKey, 'utf8').digest('hex').slice(0, 24)
    expect((await adminSend({ cmd: 'list' }, stranger, strangerId)).status).toBe(401)
    expect((await adminSend({ cmd: 'list' }, stranger, adminId)).data.error.code).toBe('bad_signature')
    const text = JSON.stringify({ cmd: 'list' })
    const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': adminId }
    const once = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
    const twice = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
    expect([once.status, twice.status]).toEqual([200, 401])
    const listed = (await once.json()).licences
    expect(listed.length).toBeGreaterThanOrEqual(5)
    // the database keeps install keys only as their SHA-256
    const dump = spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); echo json_encode($p->query("SELECT * FROM lic_keys")->fetchAll());', gw.databaseFile], { encoding: 'utf8' }).stdout
    expect(dump).not.toMatch(/abl_/)
  })

  it('malformed requests: 400, and a body over 4 KB: 413', async () => {
    const post = (body: string) => fetch(gw.base + '/v1/licence/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
    expect((await post('{"v":1}')).status).toBe(400)
    expect((await post(JSON.stringify({ ...req('lic_aaaaaaaa0001'), seats: { full: -1, operator: 0, external: 0 } }))).status).toBe(400)
    expect((await post('x'.repeat(5000))).status).toBe(413)
  })
})
