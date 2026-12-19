/**
 * Phones of Appbuilder Personal (package P7), in a real install against the sandbox PostgreSQL, with the phone
 * listener of this test on 127.0.0.1 (never on the network of the computer that runs the tests):
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/devices
 * The certificate; pairing (code, confirmation on the computer, the token once); the phone door lets only paired phones
 * in; a phone uses the workspace and is refused on EVERY route that builds or administers; removing a phone ends it.
 * Works with Tailscale: 127.0.0.2 stands in for this computer's Tailscale address (no real Tailscale network is used).
 */
import { X509Certificate, generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { Client, startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import type { RouteOptions, UserContext } from '../contracts.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { certProblem, fingerprintOf, makePhoneCert } from './cert.ts'
import { CODE_TRIES, DEVICES_FILE_NAME, MAX_DEVICES, PHONE_MESSAGE, PHONE_OPEN, cleanDeviceName, deviceRefusal, markPhoneRequest, phoneGate, readDevicesFile, setFirewallForTests } from './index.ts'
import { CERT_FILE, KEY_FILE, createPhoneListener, lanAddress, tailscaleAddress } from './listener.ts'
import { firewall, type PowerShell } from './firewall.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/devices integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code

/** what a phone app does: an HTTPS request that accepts exactly the certificate with this fingerprint, and no other */
interface PhoneAnswer { status: number; data: any; cookie: string } // eslint-disable-line @typescript-eslint/no-explicit-any
function phoneRequest(url: string, fingerprint: string, o: { method?: string; path: string; body?: unknown; cookie?: string; host?: string } ): Promise<PhoneAnswer> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body)
    const req = https.request({
      host: u.hostname, port: u.port, path: '/api/v1' + o.path, method: o.method ?? 'GET', agent: false,
      // the certificate is not checked against any authority: only against the fingerprint below
      rejectUnauthorized: false,
      headers: { 'X-Appbuilder': '1', ...(o.host ? { Host: o.host } : {}), ...(o.cookie ? { Cookie: o.cookie } : {}), ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}) },
    }, (res) => {
      let text = ''
      res.on('data', (d) => { text += d })
      res.on('end', () => {
        let data: unknown = text
        try { data = JSON.parse(text) } catch { /* not JSON */ }
        const set = (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]!).find((c) => c.startsWith('ab_session=')) ?? ''
        resolve({ status: res.statusCode ?? 0, data, cookie: set && set !== 'ab_session=' ? set : '' })
      })
    })
    req.on('socket', (socket) => {
      socket.on('secureConnect', () => {
        const got = (socket as import('node:tls').TLSSocket).getPeerX509Certificate()?.fingerprint256.replace(/:/g, '').toLowerCase()
        if (got !== fingerprint) req.destroy(new Error('another certificate: refused by the phone'))
      })
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

describe('the certificate of the phone listener', () => {
  it('is a certificate Node itself accepts as well-formed: its own issuer, not an authority, for this computer\'s addresses, ten years', () => {
    const now = new Date('2026-11-21T10:00:00Z')
    const c = makePhoneCert(['192.168.1.20', '10.0.0.7', 'not-an-ip'], now)
    const x = new X509Certificate(c.certPem)
    expect(x.subject).toBe('CN=Appbuilder Personal on this computer')
    expect(x.issuer).toBe(x.subject)
    expect(x.ca).toBe(false)
    expect(x.verify(x.publicKey)).toBe(true)
    expect(x.subjectAltName).toBe('DNS:localhost, IP Address:127.0.0.1, IP Address:192.168.1.20, IP Address:10.0.0.7')
    expect(new Date(x.validFrom).toISOString()).toBe('2026-11-21T09:00:00.000Z')
    expect(new Date(x.validTo).toISOString()).toBe('2036-11-21T10:00:00.000Z')
    expect(c.fingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(fingerprintOf(c.certPem)).toBe(c.fingerprint)
    expect(c.keyPem).toMatch(/BEGIN PRIVATE KEY/)
    expect(certProblem(c, now)).toBeNull()
    // every certificate is its own: another key, another serial number, another fingerprint
    const d = makePhoneCert(['192.168.1.20'], now)
    expect(d.fingerprint).not.toBe(c.fingerprint)
    expect(new X509Certificate(d.certPem).serialNumber).not.toBe(x.serialNumber)
    // far in the future the date format changes (2050): still a certificate
    expect(new Date(new X509Certificate(makePhoneCert([], new Date('2045-01-01T00:00:00Z')).certPem).validTo).getUTCFullYear()).toBe(2055)
  })
  it('a pair that does not belong together, is damaged, or ends soon is not used', () => {
    const now = new Date('2026-11-21T10:00:00Z')
    const c = makePhoneCert([], now)
    const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    expect(certProblem({ certPem: c.certPem, keyPem: other }, now)).toMatch(/does not belong/)
    expect(certProblem({ certPem: 'nonsense', keyPem: c.keyPem }, now)).toMatch(/cannot be read/)
    expect(certProblem(c, new Date('2036-11-01T00:00:00Z'))).toMatch(/ends soon/)
  })
  it('the address on the home network: the first private IPv4 address, never a public or internal one', () => {
    const i = (address: string, internal = false, family = 'IPv4') => ({ address, internal, family, netmask: '', mac: '', cidr: null }) as unknown as os.NetworkInterfaceInfo
    expect(lanAddress({ lo: [i('127.0.0.1', true)], eth: [i('fe80::1', false, 'IPv6'), i('8.8.8.8'), i('192.168.1.20')], wifi: [i('10.0.0.5')] })).toBe('192.168.1.20')
    expect(lanAddress({ eth: [i('172.20.4.4')] })).toBe('172.20.4.4')
    // a computer with a VPN client and virtual switches (as found on the first real run): the home network wins, whatever the order
    const real = { 'CloudflareWARP': [i('172.16.0.2')], 'vEthernet (Default Switch)': [i('172.24.48.1')], 'Ethernet': [i('192.168.1.9')], 'Wi-Fi 2': [i('192.168.1.5')], 'Loopback Pseudo-Interface 1': [i('127.0.0.1', true)] }
    expect(lanAddress(real)).toBe('192.168.1.9')
    expect(lanAddress(Object.fromEntries(Object.entries(real).reverse()))).toBe('192.168.1.5')
    expect(lanAddress({ 'CloudflareWARP': [i('172.16.0.2')], 'Wi-Fi': [i('10.0.0.7')] })).toBe('10.0.0.7')
    expect(lanAddress({ 'Tailscale': [i('192.168.99.1')], 'Ethernet': [i('172.20.4.4')] })).toBe('172.20.4.4')
    // only such an adapter has a private address: better that than nothing (the person sees the address on the Phone page)
    expect(lanAddress({ 'vEthernet (WSL)': [i('172.24.48.1')] })).toBe('172.24.48.1')
    expect(lanAddress({ eth: [i('172.32.0.1'), i('8.8.8.8')], lo: [i('127.0.0.1', true)] })).toBeNull()
    expect(lanAddress({})).toBeNull()
  })
  it('the Tailscale address: an IPv4 address in 100.64.0.0/10 on an adapter named Tailscale, and nothing else', () => {
    const i = (address: string, internal = false, family = 'IPv4') => ({ address, internal, family, netmask: '', mac: '', cidr: null }) as unknown as os.NetworkInterfaceInfo
    const home = { 'Ethernet': [i('192.168.1.9')], 'Loopback Pseudo-Interface 1': [i('127.0.0.1', true)] }
    expect(tailscaleAddress({ ...home, 'Tailscale': [i('fd7a:115c:a1e0::1', false, 'IPv6'), i('100.101.102.103')] })).toBe('100.101.102.103')
    expect(tailscaleAddress({ ...home, 'tailscale0': [i('100.64.0.1')] })).toBe('100.64.0.1')
    expect(tailscaleAddress({ ...home, 'Tailscale': [i('100.127.255.254')] })).toBe('100.127.255.254')
    // outside 100.64.0.0/10 (100.0-63 and 100.128-255 are ordinary public addresses)
    expect(tailscaleAddress({ 'Tailscale': [i('100.63.255.255'), i('100.128.0.1')] })).toBeNull()
    // the range on an adapter of another program (a carrier, another VPN) is not Tailscale's
    expect(tailscaleAddress({ 'Ethernet': [i('100.70.1.2')], 'ZeroTier One': [i('100.80.1.2')] })).toBeNull()
    // a Tailscale adapter that is not connected (no address of its range), an internal one, nonsense
    expect(tailscaleAddress({ 'Tailscale': [i('169.254.83.107')] })).toBeNull()
    expect(tailscaleAddress({ 'Tailscale': [i('100.100.1.1', true)] })).toBeNull()
    expect(tailscaleAddress({ 'Tailscale': [i('100.64.0.999')] })).toBeNull()
    expect(tailscaleAddress({})).toBeNull()
    // the home address is chosen as before: a Tailscale adapter never becomes the home door
    expect(lanAddress({ ...home, 'Tailscale': [i('100.101.102.103')] })).toBe('192.168.1.9')
  })
})

describe('what is kept about phones, and the two rules of the router', () => {
  it('a damaged or tampered devices file never gives a half device', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-devices-'))
    try {
      expect(readDevicesFile(dir)).toEqual({ v: 1, phoneAccess: false, port: 0, tailscale: false, devices: [] })
      fs.writeFileSync(path.join(dir, DEVICES_FILE_NAME), 'not json')
      expect(readDevicesFile(dir).devices).toEqual([])
      const good = { id: 'dev_0123456789abcdef', name: ' My   phone ', userId: 'u1', tokenHash: 'a'.repeat(64), sessionHash: 'x', createdOn: '2026-11-21T10:00:00.000Z', lastSeenOn: '' }
      fs.writeFileSync(path.join(dir, DEVICES_FILE_NAME), JSON.stringify({ phoneAccess: 'yes', port: 80, devices: [good, { ...good }, { ...good, id: '../x' }, { ...good, id: 'dev_bbbbbbbb', tokenHash: 'short' }, { ...good, id: 'dev_cccccccc', name: '' }, null, 'x', { ...good, id: 'dev_dddddddd', userId: 5 }] }))
      const f = readDevicesFile(dir)
      expect(f.phoneAccess).toBe(false)
      expect(f.port).toBe(0)
      expect(f.devices).toEqual([{ ...good, name: 'My phone' }])
      fs.writeFileSync(path.join(dir, DEVICES_FILE_NAME), JSON.stringify({ phoneAccess: true, port: 54321, devices: Array.from({ length: 9 }, (_x, n) => ({ ...good, id: `dev_number${n}` })) }))
      expect(readDevicesFile(dir)).toMatchObject({ phoneAccess: true, port: 54321 })
      expect(readDevicesFile(dir).devices).toHaveLength(MAX_DEVICES)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    expect(cleanDeviceName('  Asha\'s\u0000 \n phone  ')).toBe('Asha\'s phone')
    expect(cleanDeviceName('x'.repeat(100))).toHaveLength(40)
    for (const v of [null, undefined, 5, {}, '   ']) expect(cleanDeviceName(v)).toBe('')
  })
  it('a phone is refused on every kind of route that builds or administers, and on nothing else', () => {
    const phone = { device: 'dev_1' } as UserContext
    const person = {} as UserContext
    const refused = (opts: RouteOptions, method: string, u = phone) => deviceRefusal(opts, method, u)
    for (const [opts, method] of [[{ auth: 'admin' }, 'GET'], [{ auth: 'maker' }, 'GET'], [{ auth: 'user', pass: 'full' }, 'GET'], [{ auth: 'user', design: true }, 'POST'], [{ auth: 'user', design: true }, 'DELETE']] as [RouteOptions, string][]) {
      expect(refused(opts, method), JSON.stringify(opts)).toMatchObject({ status: 403, code: 'denied', message: PHONE_MESSAGE })
      expect(refused(opts, method, person), JSON.stringify(opts)).toBeNull()
    }
    // using: reading (also the design of an app, which running it needs) and ordinary writes
    for (const [opts, method] of [[{ auth: 'user' }, 'GET'], [{ auth: 'user' }, 'POST'], [{ auth: 'user', design: true }, 'GET'], [{ auth: 'none' }, 'POST']] as [RouteOptions, string][]) expect(refused(opts, method), JSON.stringify(opts)).toBeNull()
  })
  it('the phone door: without a session only the pairing routes and the first questions; with one, only a phone', () => {
    const through = {} as import('node:http').IncomingMessage
    markPhoneRequest(through)
    const other = {} as import('node:http').IncomingMessage
    expect([...PHONE_OPEN].sort()).toEqual(['GET /auth/session', 'GET /status', 'POST /auth/logout', 'POST /devices/claim', 'POST /devices/pair', 'POST /devices/session'])
    for (const key of PHONE_OPEN) expect(phoneGate(through, key, { auth: 'none' }, undefined), key).toBeNull()
    for (const key of ['POST /auth/login', 'POST /setup/admin', 'POST /setup/database', 'POST /auth/password/forgot', 'POST /personal/activate']) {
      expect(phoneGate(through, key, { auth: 'none' }, undefined), key).toMatchObject({ status: 404 })
      // the main door is not touched by this rule
      expect(phoneGate(other, key, { auth: 'none' }, undefined), key).toBeNull()
    }
    expect(phoneGate(through, 'GET /workspace', { auth: 'user' }, {} as UserContext)).toMatchObject({ status: 401 })
    expect(phoneGate(through, 'GET /workspace', { auth: 'user' }, undefined)).toMatchObject({ status: 401 })
    expect(phoneGate(through, 'GET /workspace', { auth: 'user' }, { device: 'dev_1' } as UserContext)).toBeNull()
    expect(phoneGate(other, 'GET /workspace', { auth: 'user' }, {} as UserContext)).toBeNull()
  })
})

describe.skipIf(!PG_URL)('the suite has no phones', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('dev0') }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)
  it('every device route answers 404', async () => {
    const routes = h.app.router.routes().filter((r) => r.pattern.startsWith('/devices'))
    expect(routes.map((r) => r.key).sort()).toEqual([
      'DELETE /devices/:id', 'DELETE /devices/links/:id', 'GET /devices', 'GET /devices/firewall', 'GET /devices/link', 'GET /devices/links', 'GET /devices/links/:id/signal',
      'POST /devices/claim', 'POST /devices/firewall', 'POST /devices/link/accept', 'POST /devices/links', 'POST /devices/links/:id/signal', 'POST /devices/pair', 'POST /devices/pairing',
      'POST /devices/pending/:id', 'POST /devices/session', 'PUT /devices/access', 'PUT /devices/reach',
    ])
    for (const r of routes) {
      const res = await h.admin.req(r.method, r.pattern.replace(':id', 'x'), r.method === 'GET' ? undefined : { on: true, tailscale: true, code: '1', name: 'x' })
      expect([res.status, code(res)], r.key).toEqual([404, 'not-found'])
    }
  })
})

describe.skipIf(!PG_URL)('phones in Appbuilder Personal (PostgreSQL, the phone listener on 127.0.0.1)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let door: ReturnType<typeof createPhoneListener>
  let url = ''
  let fp = ''
  /** this computer's "Tailscale address" as the door of this test finds it (null: none) */
  let tsAddress: string | null = null
  const phone = (o: Parameters<typeof phoneRequest>[2]) => phoneRequest(url, fp, o)
  /** the whole pairing: code on the computer, the phone sends it, the computer confirms, the phone collects its token */
  async function pair(name: string): Promise<{ deviceId: string; token: string; cookie: string }> {
    const c = await h.admin.post('/devices/pairing')
    const asked = await phone({ method: 'POST', path: '/devices/pair', body: { code: c.data.code, name } })
    expect(asked.status, JSON.stringify(asked.data)).toBe(200)
    await h.admin.post(`/devices/pending/${asked.data.pairingId}`, { confirm: true })
    const got = await phone({ method: 'POST', path: '/devices/claim', body: { pairingId: asked.data.pairingId, secret: asked.data.secret } })
    expect(got.data.status).toBe('paired')
    const s = await phone({ method: 'POST', path: '/devices/session', body: { deviceId: got.data.deviceId, token: got.data.token } })
    expect(s.status, JSON.stringify(s.data)).toBe(200)
    return { deviceId: got.data.deviceId, token: got.data.token, cookie: s.cookie }
  }

  beforeAll(async () => {
    p = await startPersonalHarness('dev1', 'free')
    h = p.h
    // the door of this test: on this computer only
    door = createPhoneListener(h.app.services, (req, res) => {
      h.app.handle(req, res).then((handled) => { if (!handled) { res.writeHead(404); res.end('static') } }, () => { res.writeHead(500); res.end() })
    }, { APPBUILDER_PHONE_BIND: '127.0.0.1' }, undefined, { tailscale: () => tsAddress })
  }, 120_000)
  afterAll(async () => {
    await door?.stop()
    await p?.close()
  }, 120_000)

  it('phone access is off at first: nothing listens and nobody can pair', async () => {
    expect((await h.admin.get('/devices')).data).toEqual({ phoneAccess: false, listening: null, tailscale: { on: false, address: null, url: null }, devices: [], pending: [], codeValidUntil: null, limit: MAX_DEVICES })
    expect((await h.admin.post('/devices/pairing')).status).toBe(403)
    const anon = new Client(h.base)
    expect([(await anon.post('/devices/pair', { code: '12345678', name: 'x' })).status, (await anon.post('/devices/claim', { pairingId: 'x', secret: 'y' })).status, (await anon.post('/devices/session', { deviceId: 'x', token: 'y' })).status]).toEqual([403, 403, 403])
    expect([(await anon.get('/devices')).status, (await anon.req('PUT', '/devices/access', { on: true })).status]).toEqual([401, 401])
    expect(door.info()).toBeNull()
  })

  it('switched on: an HTTPS door with a certificate of this workspace, whose key is stored sealed', async () => {
    expect((await h.admin.req('PUT', '/devices/access', { on: 'yes' })).status).toBe(422)
    const r = await h.admin.req('PUT', '/devices/access', { on: true })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    url = r.data.listening.url
    fp = r.data.listening.fingerprint
    expect(url).toMatch(/^https:\/\/127\.0\.0\.1:\d+$/)
    const certPem = fs.readFileSync(path.join(h.tmp, CERT_FILE), 'utf8')
    expect(fingerprintOf(certPem)).toBe(fp)
    const keyFile = fs.readFileSync(path.join(h.tmp, KEY_FILE), 'utf8')
    expect(keyFile).toMatch(/"keySealed":"v1:/)
    expect(keyFile + certPem).not.toMatch(/PRIVATE KEY/)
    const status = await phone({ path: '/status' })
    expect(status.status).toBe(200)
    expect(status.data).toMatchObject({ app: 'appbuilder', product: 'personal' })
    // a phone that expects another certificate does not talk to this computer
    await expect(phoneRequest(url, 'f'.repeat(64), { path: '/status' })).rejects.toThrow(/another certificate/)
    // switching off and on again keeps the certificate and the address: paired phones keep recognising the computer
    await h.admin.req('PUT', '/devices/access', { on: false })
    await expect(phone({ path: '/status' })).rejects.toThrow()
    const again = await h.admin.req('PUT', '/devices/access', { on: true })
    expect(again.data.listening).toEqual({ url, fingerprint: fp })
  })

  it('through the phone door nobody gets in without pairing: no password sign-in, no setup, not the computer\'s own session, no other host name', async () => {
    for (const [method, path, body] of [['POST', '/auth/login', { email: 'ada@example.test', password: 'x' }], ['POST', '/setup/admin', {}], ['POST', '/auth/password/forgot', { email: 'a@b.c' }]] as const) {
      const r = await phone({ method, path, body })
      expect([r.status, r.data?.error?.code], `${method} ${path}`).toEqual([404, 'not-found'])
    }
    for (const path of ['/workspace', '/clipboard', '/assistant', '/devices', '/notes', '/personal']) expect((await phone({ path })).status, path).toBe(401)
    // the session of the person at the computer is not a phone's session
    const own = await phone({ path: '/clipboard', cookie: h.admin.cookie })
    expect([own.status, own.data.error.message]).toEqual([401, 'Pair this phone with the computer first.'])
    expect((await phone({ path: '/auth/session' })).status).toBe(401)
    expect((await phone({ path: '/status', host: 'evil.example' })).status).toBe(403)
    // and the main door does not answer to the phone door's rules or names
    expect((await h.admin.get('/clipboard')).status).toBe(200)
  })

  it('pairing: a wrong, used or expired code is refused; a few wrong tries end the code; the person confirms on the computer; the token is given once', async () => {
    const c1 = (await h.admin.post('/devices/pairing')).data
    expect(c1.code).toMatch(/^\d{8}$/)
    expect(c1).toMatchObject({ url, fingerprint: fp })
    expect(c1.qrSvg).toMatch(/^<svg/)
    expect(new Date(c1.validUntil).getTime() - Date.now()).toBeGreaterThan(100_000)
    const wrong = c1.code === '00000000' ? '11111111' : '00000000'
    const bad = await phone({ method: 'POST', path: '/devices/pair', body: { code: wrong, name: 'Phone' } })
    expect([bad.status, bad.data.error.message]).toEqual([403, expect.stringMatching(/wrong or no longer valid/)])
    expect((await phone({ method: 'POST', path: '/devices/pair', body: { code: c1.code, name: '  ' } })).status).toBe(422)
    for (let i = 1; i < CODE_TRIES; i++) await phone({ method: 'POST', path: '/devices/pair', body: { code: wrong, name: 'Phone' } })
    // the right code no longer works after that many wrong tries
    expect((await phone({ method: 'POST', path: '/devices/pair', body: { code: c1.code, name: 'Phone' } })).status).toBe(403)
    // an expired code
    const c2 = (await h.admin.post('/devices/pairing')).data
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 121_000)
    const expired = await phone({ method: 'POST', path: '/devices/pair', body: { code: c2.code, name: 'Phone' } })
    later.mockRestore()
    expect(expired.status).toBe(403)
    // a good one: the phone waits until the person answers on the computer
    const c3 = (await h.admin.post('/devices/pairing')).data
    const asked = await phone({ method: 'POST', path: '/devices/pair', body: { code: ` ${c3.code.slice(0, 4)} ${c3.code.slice(4)} `, name: '  Asha\'s   phone ' } })
    expect(asked.status, JSON.stringify(asked.data)).toBe(200)
    expect(asked.data.name).toBe('Asha\'s phone')
    expect((await phone({ method: 'POST', path: '/devices/pair', body: { code: c3.code, name: 'Second try' } })).status).toBe(403)
    expect((await h.admin.get('/devices')).data).toMatchObject({ pending: [{ id: asked.data.pairingId, name: 'Asha\'s phone' }], devices: [], codeValidUntil: null })
    const claim = () => phone({ method: 'POST', path: '/devices/claim', body: { pairingId: asked.data.pairingId, secret: asked.data.secret } })
    expect((await claim()).data).toEqual({ status: 'waiting' })
    expect((await phone({ method: 'POST', path: '/devices/claim', body: { pairingId: asked.data.pairingId, secret: 'guess' } })).status).toBe(403)
    // refused on the computer: the phone gets nothing
    expect((await h.admin.post(`/devices/pending/${asked.data.pairingId}`, { confirm: false })).status).toBe(200)
    expect((await claim()).status).toBe(403)
    expect((await h.admin.get('/devices')).data).toMatchObject({ pending: [], devices: [] })
    // again, confirmed
    const c4 = (await h.admin.post('/devices/pairing')).data
    const asked2 = await phone({ method: 'POST', path: '/devices/pair', body: { code: c4.code, name: 'Asha\'s phone' } })
    expect((await h.admin.post(`/devices/pending/${asked2.data.pairingId}`, { confirm: 'ok' })).status).toBe(422)
    expect((await h.admin.post(`/devices/pending/${asked2.data.pairingId}`, { confirm: true })).status).toBe(200)
    expect((await h.admin.post(`/devices/pending/${asked2.data.pairingId}`, { confirm: true })).status).toBe(404)
    const got = await phone({ method: 'POST', path: '/devices/claim', body: { pairingId: asked2.data.pairingId, secret: asked2.data.secret } })
    expect(got.data).toMatchObject({ status: 'paired', name: 'Asha\'s phone', deviceId: expect.stringMatching(/^dev_/), token: expect.stringMatching(/^abd_/) })
    expect((await phone({ method: 'POST', path: '/devices/claim', body: { pairingId: asked2.data.pairingId, secret: asked2.data.secret } })).status).toBe(403)
    const list = (await h.admin.get('/devices')).data
    expect(list.devices).toEqual([{ id: got.data.deviceId, name: 'Asha\'s phone', createdOn: expect.any(String), lastSeenOn: null }])
    // what is kept holds no token, no secret and no code
    const kept = fs.readFileSync(path.join(h.tmp, DEVICES_FILE_NAME), 'utf8')
    for (const secret of [got.data.token, asked2.data.secret, c4.code]) expect(kept).not.toContain(secret)
    // a wrong token opens nothing
    expect((await phone({ method: 'POST', path: '/devices/session', body: { deviceId: got.data.deviceId, token: 'abd_wrong' } })).status).toBe(401)
    expect((await phone({ method: 'POST', path: '/devices/session', body: { deviceId: 'dev_unknown', token: got.data.token } })).status).toBe(401)
    expect((await h.admin.del(`/devices/${got.data.deviceId}`)).status).toBe(200)
  }, 60_000)

  it('a paired phone uses the workspace: its session is the person\'s own, marked as a phone, without building or administering', async () => {
    const d = await pair('Work phone')
    const session = await phone({ path: '/auth/session', cookie: d.cookie })
    expect(session.status).toBe(200)
    expect(session.data).toMatchObject({ device: true, privileges: { isMaker: false, isAdmin: false }, user: { email: expect.any(String) } })
    // the same person at the computer keeps everything
    const pc = (await h.admin.get('/auth/session')).data
    expect(pc.privileges).toMatchObject({ isMaker: true, isAdmin: true })
    expect(pc).not.toHaveProperty('device')
    expect(pc.user.id).toBe(session.data.user.id)
    // using: clipboard, notes, tasks and data through the ordinary routes, the assistant's chat
    const t = await h.admin.post('/tables', { displayName: 'Readings', columns: [{ displayName: 'What', type: 'text' }, { displayName: 'Value', type: 'number' }] })
    expect(t.status).toBe(200)
    const clip = await phone({ method: 'POST', path: '/clipboard/text', body: { text: 'typed on the phone' }, cookie: d.cookie })
    expect(clip.status, JSON.stringify(clip.data)).toBe(200)
    expect((await h.admin.get('/clipboard')).data.clips[0].text).toBe('typed on the phone')
    const row = await phone({ method: 'POST', path: '/data/Readings/rows', body: { values: { What: 'Meter', Value: 4711 } }, cookie: d.cookie })
    expect(row.status, JSON.stringify(row.data)).toBe(200)
    const task = await phone({ method: 'POST', path: '/data/Activities/rows', body: { values: { Type: 'Task', Subject: 'Bought on the way' } }, cookie: d.cookie })
    expect(task.status, JSON.stringify(task.data)).toBe(200)
    for (const path of ['/workspace', '/notes', '/clipboard', '/assistant', '/assistant/chats', '/whiteboards']) expect((await phone({ path, cookie: d.cookie })).status, path).toBe(200)
    // the home-screen widgets: the apps (names only) and the open tasks
    const made = await h.admin.post('/apps', { name: 'Widget shop', width: 1920, height: 1080 })
    expect(made.status, JSON.stringify(made.data)).toBe(200)
    const apps = await phone({ path: '/apps', cookie: d.cookie })
    expect(apps.status).toBe(200)
    expect(apps.data.apps).toContainEqual({ id: made.data.id, name: 'Widget shop' })
    expect(Object.keys(apps.data.apps[0]).sort()).toEqual(['id', 'name'])
    expect((await phone({ path: '/collab/my-tasks?status=open', cookie: d.cookie })).status).toBe(200)
    // a tap on a task in the Today widget: done; a task with open steps is refused (the widget opens it in the app)
    const stepped = await phone({ method: 'POST', path: '/data/Activities/rows', body: { values: { Type: 'Task', Subject: 'Big order', Description: '- [x] quote\n- [ ] deliver' } }, cookie: d.cookie })
    const left = await phone({ method: 'POST', path: `/collab/tasks/${stepped.data.row.id}/done`, body: {}, cookie: d.cookie })
    expect([left.status, left.data?.error?.code]).toEqual([409, 'steps-left'])
    const done = await phone({ method: 'POST', path: `/collab/tasks/${task.data.row.id}/done`, body: {}, cookie: d.cookie })
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    const open = (await phone({ path: '/collab/my-tasks?status=open', cookie: d.cookie })).data.items.map((x: { Subject: string }) => x.Subject)
    expect(open).toContain('Big order')
    expect(open).not.toContain('Bought on the way')
    expect((await phone({ method: 'POST', path: '/collab/tasks/nope/done', body: {}, cookie: d.cookie })).status).toBe(404)
    expect((await phone({ method: 'POST', path: '/assistant/chats', body: {}, cookie: d.cookie })).status).toBe(200)
    expect((await phone({ method: 'POST', path: '/assistant/knowledge/search', body: { query: 'meter' }, cookie: d.cookie })).status).toBe(200)
    // the community (C7): a phone reads and answers; joining, the profile, Circles and sharing stay on the computer
    expect((await phone({ path: '/personal/community', cookie: d.cookie })).data).toMatchObject({ joined: false })
    for (const [path, body] of [['/personal/community/join', { handle: 'from_phone', name: 'From Phone' }], ['/personal/community/profile', { name: 'X Y' }], ['/personal/community/circles', { name: 'A Circle' }], ['/personal/community/listings', { templateId: 'x' }], ['/personal/community/photo', { image: null }]] as const) {
      const r = await phone({ method: 'POST', path, body, cookie: d.cookie })
      expect([r.status, r.data?.error?.code], path).toEqual([403, 'denied'])
    }
    // what a phone may ask gets past this rule (and is then refused only because nobody has joined yet)
    expect((await phone({ path: '/personal/community/tasks', cookie: d.cookie })).data?.error?.code).toBe('community_not_joined')
    expect((await h.admin.post('/personal/community/circles', { name: 'A Circle' })).data?.error?.code).toBe('community_not_joined')
    const seen = (await h.admin.get('/devices')).data.devices[0]
    expect(seen).toMatchObject({ id: d.deviceId, name: 'Work phone' })
    expect(Date.now() - new Date(seen.lastSeenOn).getTime()).toBeLessThan(60_000)
  }, 60_000)

  it('a phone is refused on every route of the server that builds or administers (each one asked), and the person at the computer is not', async () => {
    const d = (await h.admin.get('/devices')).data.devices[0]
    // a fresh session for the paired phone of the test before
    const kept = JSON.parse(fs.readFileSync(path.join(h.tmp, DEVICES_FILE_NAME), 'utf8')).devices[0]
    expect(kept.id).toBe(d.id)
    const again = await pair('Second phone')
    const routes = h.app.router.routes()
    const building = routes.filter((r) => r.opts.auth === 'admin' || r.opts.auth === 'maker' || r.opts.pass === 'full' || (r.opts.design && r.method !== 'GET'))
    // the list is the server's own; these are the things the owner named
    const keys = building.map((r) => r.key)
    for (const must of ['POST /tables', 'PUT /devices/reach', 'PUT /assistant/settings', 'POST /assistant/skills', 'POST /assistant/knowledge/rebuild', 'PUT /devices/access', 'POST /devices/pairing', 'DELETE /devices/:id', 'POST /devices/firewall', 'PUT /personal/cloud-consent']) expect(keys, must).toContain(must)
    expect(keys.some((k) => /^(POST|PUT|PATCH|DELETE) \/apps/.test(k)), 'apps').toBe(true)
    expect(keys.some((k) => /^(POST|PUT|PATCH|DELETE) \/flows/.test(k)), 'flows').toBe(true)
    expect(building.length).toBeGreaterThan(100)
    const wrong: string[] = []
    for (const r of building) {
      // raw routes take any body; none of these may reach its handler, so the body does not matter
      const res = await phone({ method: r.method, path: r.pattern.replace(/:[a-zA-Z]+/g, 'x'), body: r.method === 'GET' ? undefined : {}, cookie: again.cookie })
      if (res.status !== 403 || res.data?.error?.code !== 'denied') wrong.push(`${r.key} -> ${res.status} ${res.data?.error?.code ?? ''}`)
    }
    expect(wrong).toEqual([])
    const one = await phone({ method: 'POST', path: '/tables', body: { displayName: 'From the phone', columns: [{ displayName: 'A', type: 'text' }] }, cookie: again.cookie })
    expect(one.data.error.message).toBe(PHONE_MESSAGE)
    expect(JSON.stringify((await h.admin.get('/workspace')).data)).not.toContain('From the phone')
    // the person at the computer builds as before
    expect((await h.admin.req('PUT', '/assistant/settings', { budgets: { maxSteps: 11 } })).status).toBe(200)
    expect((await h.admin.post('/tables', { displayName: 'From the computer', columns: [{ displayName: 'A', type: 'text' }] })).status).toBe(200)
    expect(JSON.stringify((await h.admin.get('/workspace')).data)).toContain('From the computer')
    // a phone's session works through the main door as well, with the same limits (the limit is the session's, not the door's)
    const viaMain = new Client(h.base)
    viaMain.cookie = again.cookie
    expect((await viaMain.get('/clipboard')).status).toBe(200)
    expect([(await viaMain.post('/tables', { displayName: 'X', columns: [] })).status, (await viaMain.req('PUT', '/devices/access', { on: false })).status]).toEqual([403, 403])
  }, 120_000)

  it('a new session replaces the old one; removing a phone ends its session and its token at once; switching access off ends everything', async () => {
    const d = await pair('Third phone')
    expect((await phone({ path: '/clipboard', cookie: d.cookie })).status).toBe(200)
    const s2 = await phone({ method: 'POST', path: '/devices/session', body: { deviceId: d.deviceId, token: d.token } })
    expect((await phone({ path: '/clipboard', cookie: d.cookie })).status).toBe(401)
    expect((await phone({ path: '/clipboard', cookie: s2.cookie })).status).toBe(200)
    expect((await h.admin.del('/devices/dev_nope')).status).toBe(404)
    // what the phone kept for offline use is sealed with a key the computer derives; after the removal that key is never given out again
    const keyBefore = (await phone({ method: 'POST', path: '/offline/key', body: { deviceId: 'phone-store-01' }, cookie: s2.cookie })).data
    expect(keyBefore.key).toMatch(/^[\w-]{40,}$/)
    expect((await h.admin.post('/offline/key', { deviceId: 'phone-store-01' })).data).toEqual(keyBefore)
    expect((await h.admin.del(`/devices/${d.deviceId}`)).status).toBe(200)
    const keyAfter = (await h.admin.post('/offline/key', { deviceId: 'phone-store-01' })).data
    expect(keyAfter.epoch).toBe(keyBefore.epoch + 1)
    expect(keyAfter.key).not.toBe(keyBefore.key)
    expect((await phone({ path: '/clipboard', cookie: s2.cookie })).status).toBe(401)
    expect((await phone({ method: 'POST', path: '/devices/session', body: { deviceId: d.deviceId, token: d.token } })).status).toBe(401)
    // at most five phones
    const have = (await h.admin.get('/devices')).data.devices.length
    for (let i = have; i < MAX_DEVICES; i++) await pair(`Phone ${i}`)
    expect((await h.admin.post('/devices/pairing')).status).toBe(422)
    const last = await pair.call(null, 'never').catch((e: unknown) => String(e))
    expect(String(last)).toMatch(/Error|expected/)
    // off: every phone is out, the door is shut
    const others = (await h.admin.get('/devices')).data.devices
    expect(others).toHaveLength(MAX_DEVICES)
    const off = await h.admin.req('PUT', '/devices/access', { on: false })
    expect(off.data).toMatchObject({ phoneAccess: false, listening: null })
    await expect(phone({ path: '/status' })).rejects.toThrow()
    // the phones stay paired (their names are listed), but nothing of theirs works until access is on again
    expect(off.data.devices).toHaveLength(MAX_DEVICES)
    const sessions = JSON.parse(fs.readFileSync(path.join(h.tmp, DEVICES_FILE_NAME), 'utf8')).devices.map((x: { sessionHash: string }) => x.sessionHash)
    expect(sessions.every((x: string) => x === '')).toBe(true)
  }, 120_000)
  it('works with Tailscale: off is exactly the home door; on, a second door with the same certificate and gate, a home pairing keeps working, Tailscale going away never shuts the home door', async () => {
    const devices = async () => (await h.admin.get('/devices')).data
    const port = Number(new URL(url).port)
    const tsUrl = `https://127.0.0.2:${port}`
    const atTs = (o: Parameters<typeof phoneRequest>[2]) => phoneRequest(tsUrl, fp, o)
    // room for two phones and one more code (the test before paired five)
    for (const d of (await devices()).devices.slice(0, 3)) await h.admin.del(`/devices/${d.id}`)
    // no Tailscale address: the choice cannot be switched on
    tsAddress = null
    const none = await h.admin.req('PUT', '/devices/reach', { tailscale: true })
    expect([none.status, none.data.error.message]).toEqual([422, expect.stringMatching(/Tailscale is not connected/)])
    expect((await h.admin.req('PUT', '/devices/reach', { tailscale: 'yes' })).status).toBe(422)
    // a Tailscale address, the setting off (the default): the door is the home door alone, as before
    tsAddress = '127.0.0.2'
    const on = await h.admin.req('PUT', '/devices/access', { on: true })
    expect(on.data).toMatchObject({ listening: { url, fingerprint: fp }, tailscale: { on: false, address: '127.0.0.2', url: null } })
    expect(door.allowedHosts()).toEqual(['127.0.0.1', 'localhost'])
    await expect(atTs({ path: '/status' })).rejects.toThrow()
    const homeCode = (await h.admin.post('/devices/pairing')).data
    expect(homeCode).toMatchObject({ url, via: 'home' })
    expect(JSON.parse(homeCode.qrText).url).toBe(url)
    // a phone paired at home
    const home = await pair('Home phone')
    // switched on: a second door on the Tailscale address, same port, same certificate; the home door is not touched
    const chosen = await h.admin.req('PUT', '/devices/reach', { tailscale: true })
    expect(chosen.status, JSON.stringify(chosen.data)).toBe(200)
    expect(chosen.data).toMatchObject({ listening: { url, fingerprint: fp }, tailscale: { on: true, address: '127.0.0.2', url: tsUrl } })
    expect(door.allowedHosts()).toEqual(['127.0.0.1', '127.0.0.2', 'localhost'])
    expect(readDevicesFile(h.tmp).tailscale).toBe(true)
    expect((await atTs({ path: '/status' })).status).toBe(200)
    await expect(phoneRequest(tsUrl, 'f'.repeat(64), { path: '/status' })).rejects.toThrow(/another certificate/)
    // the phone paired at home keeps its home address and keeps working
    expect((await phone({ path: '/clipboard', cookie: home.cookie })).status).toBe(200)
    // the same gate on the Tailscale door: nobody gets in without pairing, no other host name
    expect((await atTs({ path: '/clipboard' })).status).toBe(401)
    expect((await atTs({ method: 'POST', path: '/auth/login', body: { email: 'ada@example.test', password: 'x' } })).status).toBe(404)
    expect((await atTs({ path: '/clipboard', cookie: h.admin.cookie })).status).toBe(401)
    expect((await atTs({ path: '/status', host: 'evil.example' })).status).toBe(403)
    expect((await atTs({ path: '/status', host: `127.0.0.2:${port}` })).status).toBe(200)
    // a new pairing carries the Tailscale address (QR code and the address shown) and the same certificate
    const tsCode = (await h.admin.post('/devices/pairing')).data
    expect(tsCode).toMatchObject({ url: tsUrl, via: 'tailscale', fingerprint: fp })
    expect(JSON.parse(tsCode.qrText)).toMatchObject({ url: tsUrl, fp })
    const asked = await atTs({ method: 'POST', path: '/devices/pair', body: { code: tsCode.code, name: 'Away phone' } })
    expect(asked.status, JSON.stringify(asked.data)).toBe(200)
    await h.admin.post(`/devices/pending/${asked.data.pairingId}`, { confirm: true })
    const got = await atTs({ method: 'POST', path: '/devices/claim', body: { pairingId: asked.data.pairingId, secret: asked.data.secret } })
    const away = await atTs({ method: 'POST', path: '/devices/session', body: { deviceId: got.data.deviceId, token: got.data.token } })
    expect((await atTs({ path: '/clipboard', cookie: away.cookie })).status).toBe(200)
    // a phone through Tailscale is a phone like any other: it does not build
    expect((await atTs({ method: 'POST', path: '/tables', body: { displayName: 'X', columns: [] }, cookie: away.cookie })).status).toBe(403)
    // the firewall is checked for both doors with the same rule
    const asked4: string[] = []
    const run: PowerShell = async (script) => {
      asked4.push(/IPAddress '([0-9.]+)'/.exec(script)?.[1] ?? '')
      return { code: 0, out: JSON.stringify({ block: [], allow: ['Private'], category: script.includes("'127.0.0.2'") ? 'Public' : 'Private' }) }
    }
    setFirewallForTests(firewall({ platform: 'win32', program: 'C:/x.exe', run }))
    try {
      expect((await h.admin.get('/devices/firewall')).data).toEqual({ state: 'ok', network: 'Private', tailscale: { state: 'public', network: 'Public' } })
      expect(asked4).toEqual(['127.0.0.1', '127.0.0.2'])
    } finally {
      setFirewallForTests(firewall({ platform: 'test-none' }))
    }
    // Tailscale goes away: its door closes at the next look, the home door stays open, the page is told
    tsAddress = null
    await door.refreshTailscale()
    await expect(atTs({ path: '/status' })).rejects.toThrow()
    expect((await phone({ path: '/clipboard', cookie: home.cookie })).status).toBe(200)
    expect(door.allowedHosts()).toEqual(['127.0.0.1', 'localhost'])
    expect((await devices()).tailscale).toEqual({ on: true, address: null, url: null })
    // a code asked now carries the home address (the page says which)
    expect((await h.admin.post('/devices/pairing')).data).toMatchObject({ url, via: 'home' })
    // switched off and on again while Tailscale is away: the home door starts as before
    await h.admin.req('PUT', '/devices/access', { on: false })
    const again = await h.admin.req('PUT', '/devices/access', { on: true })
    expect(again.status, JSON.stringify(again.data)).toBe(200)
    expect(again.data).toMatchObject({ listening: { url, fingerprint: fp }, tailscale: { on: true, address: null, url: null } })
    // Tailscale back: the door opens again on the same address and port; the away phone comes back with its token
    tsAddress = '127.0.0.2'
    await door.refreshTailscale()
    expect((await devices()).tailscale).toEqual({ on: true, address: '127.0.0.2', url: tsUrl })
    const back = await atTs({ method: 'POST', path: '/devices/session', body: { deviceId: got.data.deviceId, token: got.data.token } })
    expect((await atTs({ path: '/clipboard', cookie: back.cookie })).status).toBe(200)
    // back to home Wi-Fi only: the Tailscale door closes, the home door stays
    const homeOnly = await h.admin.req('PUT', '/devices/reach', { tailscale: false })
    expect(homeOnly.data).toMatchObject({ listening: { url, fingerprint: fp }, tailscale: { on: false, address: '127.0.0.2', url: null } })
    await expect(atTs({ path: '/status' })).rejects.toThrow()
    expect(door.allowedHosts()).toEqual(['127.0.0.1', 'localhost'])
    expect((await phone({ path: '/status' })).status).toBe(200)
    expect(readDevicesFile(h.tmp).tailscale).toBe(false)
    // the door shut: nothing listens on either address
    await h.admin.req('PUT', '/devices/access', { on: false })
    expect(door.allowedHosts()).toEqual([])
  }, 120_000)
})
