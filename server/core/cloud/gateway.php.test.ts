/**
 * Cloud gateway part G1: the PHP gateway (gateway/site) and the product's signing code (gateway-sign.ts) run against
 * each other. The gateway runs under PHP's own web server with a throw-away SQLite file; licence answers are signed
 * with the product's real signing code (licence/answer.ts) and a key made for this run.
 *
 * Needs `php` (8.1 or newer, with sodium and pdo_sqlite) on the PATH; without it the tests are skipped, loudly.
 * Not covered here: MariaDB (the host's database), Apache's .htaccess rules.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { keyIdOf } from '../update/release.ts'
import { signAnswer, type LicencePayload, type LicenceStatus, type SignedAnswer, type SigningKey } from '../licence/answer.ts'
import { bindingNonce, deviceIdOf, deviceKeyIsWhole, newDeviceKey, signRequest, type DeviceKey } from './gateway-sign.ts'

const root = path.resolve(import.meta.dirname, '..', '..', '..')
const site = path.join(root, 'gateway', 'site')
const probe = spawnSync('php', ['-r', 'echo (PHP_VERSION_ID >= 80100 && function_exists("sodium_crypto_sign_verify_detached") && in_array("sqlite", PDO::getAvailableDrivers(), true)) ? "ok" : "no";'], { encoding: 'utf8' })
const havePhp = probe.status === 0 && probe.stdout.trim() === 'ok'
if (!havePhp) console.warn('gateway.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const AUDIENCE = 'https://gateway.test'
let base = ''
let php: ChildProcess | null = null
let dir = ''
let licenceKey: SigningKey
let otherKey: SigningKey

const makeKey = (): { signing: SigningKey; pem: string } => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { signing: { key: privateKey, keyId: keyIdOf(publicKey) }, pem: publicKey.export({ type: 'spki', format: 'pem' }) as string }
}

interface AnswerOptions { licenceId?: string; installId?: string; plan?: string | null; status?: LicenceStatus; issuedAgoMs?: number; validForMs?: number; nonce?: string; key?: SigningKey }
function answerFor(device: DeviceKey, o: AnswerOptions = {}): SignedAnswer {
  const issued = Date.now() - (o.issuedAgoMs ?? 0)
  const p: LicencePayload = {
    v: 1, licenceId: o.licenceId ?? 'lic_aaaaaaaa0001', installId: o.installId ?? 'ins_aaaaaaaaaaaa0001', status: o.status ?? 'active',
    plan: o.plan === undefined ? 'personal-hero' : o.plan, kind: 'lifetime', seats: { full: 1, operator: 0, external: 0 }, paidUntil: null, maintenanceUntil: null,
    noticeDays: 0, readOnlyFrom: null, message: '', issuedAt: new Date(issued).toISOString(), validUntil: new Date(issued + (o.validForMs ?? 7 * 86400_000)).toISOString(),
    serverTime: new Date(issued).toISOString(), nonce: o.nonce ?? bindingNonce(device.publicKey),
  }
  return signAnswer(p, o.key ?? licenceKey)
}

interface Sent { status: number; data: any }
async function send(device: DeviceKey | null, method: 'GET' | 'POST' | 'DELETE', uri: string, json?: unknown, tweak: { headers?: Record<string, string>; nowMs?: number; audience?: string; sendBody?: string } = {}): Promise<Sent> {
  const body = json === undefined ? '' : JSON.stringify(json)
  const headers: Record<string, string> = device ? signRequest(device, { audience: tweak.audience ?? AUDIENCE, method, uri, body, nowMs: tweak.nowMs }) : {}
  if (body) headers['Content-Type'] = 'application/json'
  Object.assign(headers, tweak.headers ?? {})
  const res = await fetch(base + uri, { method, headers, body: method === 'GET' ? undefined : (tweak.sendBody ?? body) || undefined })
  const text = await res.text()
  let data: any = null
  try { data = JSON.parse(text) } catch { data = { raw: text.slice(0, 300) } }
  return { status: res.status, data }
}
const code = (s: Sent): string => `${s.status} ${s.data?.error?.code ?? 'ok'}`
const register = (device: DeviceKey, o: AnswerOptions = {}, name = 'My computer') => send(device, 'POST', '/v1/register', { answer: answerFor(device, o), publicKey: device.publicKey, name })

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const s = net.createServer()
  s.once('error', reject)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)) })
})

describe.skipIf(!havePhp)('the cloud gateway (PHP) and the product\'s signing code', () => {
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-gateway-'))
    const a = makeKey()
    const b = makeKey()
    licenceKey = a.signing
    otherKey = b.signing
    const config = path.join(dir, 'config.php')
    fs.writeFileSync(config, `<?php return ${[
      `'audience' => '${AUDIENCE}'`, `'db_dsn' => 'sqlite:${path.join(dir, 'gateway.sqlite').replace(/\\/g, '/')}'`, `'db_user' => null`, `'db_password' => null`,
      `'licence_public_keys' => [${JSON.stringify(a.pem)}]`, `'plans' => ['personal-hero' => ['cloudFlows' => 8], 'personal-superhero' => ['cloudFlows' => 40]]`,
      `'max_phones' => 2`, `'rate_device' => 1000`, `'rate_address' => 40`, `'platform_plans' => []`,
    ].join(', ').replace(/^/, '[').replace(/$/, ']')};\n`)
    const port = await freePort()
    base = `http://127.0.0.1:${port}`
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', site, path.join(site, 'index.php')], { env: { ...process.env, APPBUILDER_GATEWAY_CONFIG: config }, stdio: 'ignore', windowsHide: true })
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(base + '/v1/health')).ok) return } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error('The PHP test server did not start.')
  }, 30_000)

  afterAll(() => {
    php?.kill()
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* the server may still hold the file for a moment */ }
  })

  it('answers health without a signature and says nothing about itself', async () => {
    const h = await send(null, 'GET', '/v1/health')
    expect(h.status).toBe(200)
    // only whether it answers licence checks; no version, no settings
    expect(Object.keys(h.data).sort()).toEqual(['app', 'licences', 'ok', 'time', 'v'])
    expect(h.data.licences).toBe(false)
    // the host check asks whether an Authorization header reaches PHP
    const b = await (await fetch(base + '/v1/health', { headers: { Authorization: 'Bearer abl_x' } })).json()
    expect(b.bearerArrives).toBe(true)
  })

  it('a device key is whole, and its id and nonce are what the gateway computes', async () => {
    const k = newDeviceKey()
    expect(deviceKeyIsWhole(k)).toBe(true)
    expect(deviceKeyIsWhole({ publicKey: newDeviceKey().publicKey, privateKey: k.privateKey })).toBe(false)
    expect(deviceIdOf(k.publicKey)).toMatch(/^dev_[0-9a-f]{24}$/)
    expect(bindingNonce(k.publicKey)).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const r = await register(k, { licenceId: 'lic_idcheck00001', installId: 'ins_idcheck000000001' })
    expect(code(r)).toBe('200 ok')
    expect(r.data.deviceId).toBe(deviceIdOf(k.publicKey))
  })

  it('registers a computer with a Hero licence; refuses Free, an ended licence, and answers it cannot trust', async () => {
    const pc = newDeviceKey()
    const lic = { licenceId: 'lic_register0001', installId: 'ins_register00000001' }
    expect(code(await register(pc, { ...lic, plan: 'personal-free' }))).toBe('403 edition_required')
    expect(code(await register(pc, { ...lic, plan: null }))).toBe('403 edition_required')
    expect(code(await register(pc, { ...lic, plan: 'team' }))).toBe('403 edition_required')
    for (const status of ['payment', 'suspended', 'cancelled', 'duplicate', 'refused'] as const) expect(code(await register(pc, { ...lic, status }))).toBe('403 licence_not_active')
    // signed by a key the gateway does not trust; made for another device; old; already past its time; altered
    expect(code(await register(pc, { ...lic, key: otherKey }))).toBe('403 licence_refused')
    expect(code(await register(pc, { ...lic, nonce: bindingNonce(newDeviceKey().publicKey) }))).toBe('403 licence_refused')
    expect(code(await register(pc, { ...lic, issuedAgoMs: 16 * 60_000 }))).toBe('403 licence_refused')
    expect(code(await register(pc, { ...lic, issuedAgoMs: 60_000, validForMs: 30_000 }))).toBe('403 licence_refused')
    const good = answerFor(pc, lic)
    const altered = { ...good, payload: Buffer.from(Buffer.from(good.payload, 'base64').toString('utf8').replace('personal-hero', 'personal-superhero'), 'utf8').toString('base64') }
    expect(code(await send(pc, 'POST', '/v1/register', { answer: altered, publicKey: pc.publicKey }))).toBe('403 licence_refused')
    // somebody else's key in the body, signed with one's own
    expect(code(await send(pc, 'POST', '/v1/register', { answer: good, publicKey: newDeviceKey().publicKey }))).toBe('401 bad_signature')
    // nothing of that registered anything
    expect(code(await send(pc, 'GET', '/v1/account'))).toBe('401 bad_signature')

    const r = await register(pc, lic)
    expect(code(r)).toBe('200 ok')
    expect(r.data.licence).toMatchObject({ licenceId: lic.licenceId, plan: 'personal-hero', status: 'active' })
    expect(r.data.limits).toEqual({ cloudFlows: 8, phones: 2 })
    const acc = await send(pc, 'GET', '/v1/account')
    expect(acc.data.device).toEqual({ id: deviceIdOf(pc.publicKey), kind: 'computer', name: 'My computer' })
    expect(acc.data.devices.map((d: any) => d.kind)).toEqual(['computer'])
  })

  it('accepts a signed request once, in its time, for this gateway, with the body that was signed', async () => {
    const pc = newDeviceKey()
    expect(code(await register(pc, { licenceId: 'lic_signing00001', installId: 'ins_signing000000001' }))).toBe('200 ok')
    const headers = signRequest(pc, { audience: AUDIENCE, method: 'GET', uri: '/v1/account', body: '' })
    const once = await fetch(base + '/v1/account', { headers })
    const twice = await fetch(base + '/v1/account', { headers })
    expect([once.status, twice.status, (await twice.json()).error.code]).toEqual([200, 401, 'replayed'])
    expect(code(await send(pc, 'GET', '/v1/account', undefined, { nowMs: Date.now() - 6 * 60_000 }))).toBe('401 clock')
    expect(code(await send(pc, 'GET', '/v1/account', undefined, { nowMs: Date.now() + 6 * 60_000 }))).toBe('401 clock')
    expect(code(await send(pc, 'GET', '/v1/account', undefined, { audience: 'https://another-gateway.test' }))).toBe('401 bad_signature')
    // signed for one path, sent to another; signed for one body, sent with another; another device's id
    const forAccount = signRequest(pc, { audience: AUDIENCE, method: 'GET', uri: '/v1/account', body: '' })
    expect((await fetch(base + '/v1/account?x=1', { headers: forAccount })).status).toBe(401)
    expect(code(await send(pc, 'POST', '/v1/devices', { publicKey: newDeviceKey().publicKey, name: 'A' }, { sendBody: JSON.stringify({ publicKey: newDeviceKey().publicKey, name: 'B' }) }))).toBe('401 bad_signature')
    expect(code(await send(pc, 'GET', '/v1/account', undefined, { headers: { 'X-Ab-Device': deviceIdOf(newDeviceKey().publicKey) } }))).toBe('401 bad_signature')
    expect(code(await send(newDeviceKey(), 'GET', '/v1/account'))).toBe('401 bad_signature')
    expect(code(await send(null, 'GET', '/v1/account'))).toBe('401 unsigned')
    expect(code(await send(pc, 'GET', '/v1/nothing'))).toBe('404 not_found')
  })

  it('the computer adds and removes phones; a phone is a device of its own and can do less', async () => {
    const pc = newDeviceKey()
    const phone = newDeviceKey()
    expect(code(await register(pc, { licenceId: 'lic_phones000001', installId: 'ins_phones0000000001' }))).toBe('200 ok')
    expect(code(await send(phone, 'GET', '/v1/account'))).toBe('401 bad_signature')
    const added = await send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: '  Asha\'s\u0000 phone  ' })
    expect([added.status, added.data]).toEqual([201, { deviceId: deviceIdOf(phone.publicKey), name: 'Asha\'s phone' }])
    expect((await send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Renamed' })).status).toBe(200)
    const asPhone = await send(phone, 'GET', '/v1/account')
    expect(asPhone.data.device).toEqual({ id: deviceIdOf(phone.publicKey), kind: 'phone', name: 'Renamed' })
    expect(asPhone.data.devices).toBeUndefined()
    expect(code(await send(phone, 'POST', '/v1/devices', { publicKey: newDeviceKey().publicKey, name: 'X' }))).toBe('403 computer_only')
    expect(code(await send(phone, 'DELETE', '/v1/account'))).toBe('403 computer_only')
    expect(code(await send(phone, 'DELETE', `/v1/devices/${deviceIdOf(pc.publicKey)}`))).toBe('403 computer_only')
    expect(code(await send(pc, 'POST', '/v1/devices', { publicKey: 'not a key', name: 'X' }))).toBe('400 bad_request')
    expect((await send(pc, 'POST', '/v1/devices', { publicKey: newDeviceKey().publicKey, name: 'Second' })).status).toBe(201)
    expect(code(await send(pc, 'POST', '/v1/devices', { publicKey: newDeviceKey().publicKey, name: 'Third' }))).toBe('409 too_many_phones')
    // the computer cannot be removed as a phone; another licence's computer cannot remove this phone
    expect(code(await send(pc, 'DELETE', `/v1/devices/${deviceIdOf(pc.publicKey)}`))).toBe('404 not_found')
    const stranger = newDeviceKey()
    expect(code(await register(stranger, { licenceId: 'lic_stranger0001', installId: 'ins_stranger00000001' }))).toBe('200 ok')
    expect(code(await send(stranger, 'DELETE', `/v1/devices/${deviceIdOf(phone.publicKey)}`))).toBe('404 not_found')
    expect(code(await send(stranger, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Taken' }))).toBe('409 device_in_use')
    expect(code(await send(pc, 'DELETE', `/v1/devices/${deviceIdOf(phone.publicKey)}`))).toBe('200 ok')
    expect(code(await send(phone, 'GET', '/v1/account'))).toBe('401 bad_signature')
    expect((await send(pc, 'GET', '/v1/account')).data.devices.map((d: any) => d.name)).toEqual(['My computer', 'Second'])
  })

  it('follows the licence: a newer answer changes the plan, an ended one ends the use, an old one changes nothing', async () => {
    const pc = newDeviceKey()
    const phone = newDeviceKey()
    const lic = { licenceId: 'lic_follow000001', installId: 'ins_follow0000000001' }
    expect(code(await register(pc, { ...lic, issuedAgoMs: 60_000 }))).toBe('200 ok')
    expect((await send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })).status).toBe(201)
    expect(code(await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, issuedAgoMs: 120_000, plan: 'personal-superhero' }) }))).toBe('409 stale_answer')
    expect(code(await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, licenceId: 'lic_someoneelse1' }) }))).toBe('403 other_licence')
    expect(code(await send(phone, 'POST', '/v1/licence', { answer: answerFor(phone, lic) }))).toBe('403 computer_only')
    const up = await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, issuedAgoMs: 30_000, plan: 'personal-superhero' }) })
    expect([up.status, up.data.limits.cloudFlows, up.data.licence.plan]).toEqual([200, 40, 'personal-superhero'])
    // cancelled at the licence service: the next answer says so, and that ends it for the computer and its phones
    expect(code(await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, issuedAgoMs: 10_000, status: 'cancelled' }) }))).toBe('200 ok')
    expect(code(await send(pc, 'GET', '/v1/account'))).toBe('403 licence_not_active')
    expect(code(await send(phone, 'GET', '/v1/account'))).toBe('403 licence_not_active')
    expect(code(await send(pc, 'POST', '/v1/devices', { publicKey: newDeviceKey().publicKey, name: 'X' }))).toBe('403 licence_not_active')
    // downgraded to Free: also the end of the cloud; active again: in use again
    expect(code(await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, issuedAgoMs: 5_000, plan: 'personal-free' }) }))).toBe('200 ok')
    expect(code(await send(pc, 'GET', '/v1/account'))).toBe('403 licence_not_active')
    expect(code(await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, lic) }))).toBe('200 ok')
    expect(code(await send(phone, 'GET', '/v1/account'))).toBe('200 ok')
  })

  it('an answer that ran out must be renewed by the computer before anything else works', async () => {
    const pc = newDeviceKey()
    const lic = { licenceId: 'lic_runsout00001', installId: 'ins_runsout000000001' }
    expect(code(await register(pc, { ...lic, issuedAgoMs: 1000, validForMs: 2500 }))).toBe('200 ok')
    await new Promise((r) => setTimeout(r, 1800))
    expect(code(await send(pc, 'GET', '/v1/account'))).toBe('403 licence_check_needed')
    expect(code(await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, lic) }))).toBe('200 ok')
    expect(code(await send(pc, 'GET', '/v1/account'))).toBe('200 ok')
  })

  it('one install per licence: a newer install takes over, an older answer does not; the same install may change its key', async () => {
    const first = newDeviceKey()
    const phone = newDeviceKey()
    const lic = 'lic_oneinstall01'
    expect(code(await register(first, { licenceId: lic, installId: 'ins_first00000000001', issuedAgoMs: 60_000 }))).toBe('200 ok')
    expect((await send(first, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })).status).toBe(201)
    const second = newDeviceKey()
    expect(code(await register(second, { licenceId: lic, installId: 'ins_second0000000001', issuedAgoMs: 120_000 }))).toBe('409 install_replaced')
    expect(code(await send(first, 'GET', '/v1/account'))).toBe('200 ok')
    expect(code(await register(second, { licenceId: lic, installId: 'ins_second0000000001' }))).toBe('200 ok')
    expect(code(await send(first, 'GET', '/v1/account'))).toBe('401 bad_signature')
    expect(code(await send(phone, 'GET', '/v1/account'))).toBe('401 bad_signature')
    // the same install set up again with a new key: the old key is out, its phones stay
    expect((await send(second, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })).status).toBe(201)
    const again = newDeviceKey()
    expect(code(await register(again, { licenceId: lic, installId: 'ins_second0000000001' }))).toBe('200 ok')
    expect(code(await send(second, 'GET', '/v1/account'))).toBe('401 bad_signature')
    expect((await send(again, 'GET', '/v1/account')).data.devices.map((d: any) => d.kind).sort()).toEqual(['computer', 'phone'])
    // a key that belongs to one licence cannot be registered for another
    expect(code(await register(again, { licenceId: 'lic_otherlicence', installId: 'ins_other00000000001' }))).toBe('409 device_in_use')
  })

  it('deleting the account removes the licence, its devices and its log lines; it works for an ended licence too', async () => {
    const pc = newDeviceKey()
    const phone = newDeviceKey()
    const lic = { licenceId: 'lic_delete000001', installId: 'ins_delete0000000001' }
    expect(code(await register(pc, { ...lic, issuedAgoMs: 20_000 }))).toBe('200 ok')
    expect((await send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })).status).toBe(201)
    expect(code(await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, status: 'cancelled' }) }))).toBe('200 ok')
    expect(await send(pc, 'DELETE', '/v1/account')).toEqual({ status: 200, data: { deleted: true } })
    expect(code(await send(pc, 'GET', '/v1/account'))).toBe('401 bad_signature')
    expect(code(await send(phone, 'GET', '/v1/account'))).toBe('401 bad_signature')
    const file = fs.readFileSync(path.join(dir, 'gateway.sqlite')).toString('latin1')
    for (const gone of [lic.licenceId, lic.installId, deviceIdOf(pc.publicKey), deviceIdOf(phone.publicKey), pc.publicKey]) expect(file.includes(gone), gone).toBe(false)
  })

  it('refuses a request that is too large, and slows down an address that keeps being refused', async () => {
    const pc = newDeviceKey()
    expect(code(await register(pc, { licenceId: 'lic_limits000001', installId: 'ins_limits0000000001' }))).toBe('200 ok')
    expect(code(await send(pc, 'POST', '/v1/devices', { publicKey: newDeviceKey().publicKey, name: 'x'.repeat(1_100_000) }))).toBe('413 too_large')
    const seen = new Set<string>()
    for (let i = 0; i < 60; i++) seen.add(code(await send(null, 'GET', '/v1/account')))
    expect([...seen].sort()).toEqual(['401 unsigned', '429 rate_limited'])
    // also a properly signed request from that address waits now; health does not
    expect(code(await send(pc, 'GET', '/v1/account'))).toBe('429 rate_limited')
    expect((await send(null, 'GET', '/v1/health')).status).toBe(200)
  })
})
