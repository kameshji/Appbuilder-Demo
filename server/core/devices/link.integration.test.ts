/**
 * The phone link (link.ts) through the real routes: the computer on its own session, a paired phone through the
 * phone door (HTTPS on 127.0.0.1 with the pinned certificate), against the test PostgreSQL:
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/devices/link.integration.test.ts
 * Asking and allowing with the code; who may read and write a link; signals pass, candidates off the local network
 * do not; either side ends it; removing the phone ends it.
 */
import https from 'node:https'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { Client, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { createPhoneListener } from './listener.ts'
import { LINK_CODE_TRIES } from './link.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/devices link integration] ${SKIP_PG}\n`)

interface Answer { status: number; data: any; cookie: string } // eslint-disable-line @typescript-eslint/no-explicit-any
function phoneRequest(url: string, fingerprint: string, o: { method?: string; path: string; body?: unknown; cookie?: string }): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body)
    const req = https.request({
      host: u.hostname, port: u.port, path: '/api/v1' + o.path, method: o.method ?? 'GET', agent: false, rejectUnauthorized: false,
      headers: { 'X-Appbuilder': '1', ...(o.cookie ? { Cookie: o.cookie } : {}), ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}) },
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
        if (got !== fingerprint) req.destroy(new Error('another certificate'))
      })
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}
const host = (addr: string, typ = 'host') => `candidate:1 1 udp 2122260223 ${addr} 50000 typ ${typ} generation 0`

describe.skipIf(!PG_URL)('the phone link (PostgreSQL, the phone door on 127.0.0.1)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let door: ReturnType<typeof createPhoneListener>
  let url = ''
  let fp = ''
  const phone = (o: Parameters<typeof phoneRequest>[2]) => phoneRequest(url, fp, o)
  async function pair(name: string): Promise<{ deviceId: string; cookie: string }> {
    const c = await h.admin.post('/devices/pairing')
    const asked = await phone({ method: 'POST', path: '/devices/pair', body: { code: c.data.code, name } })
    await h.admin.post(`/devices/pending/${asked.data.pairingId}`, { confirm: true })
    const got = await phone({ method: 'POST', path: '/devices/claim', body: { pairingId: asked.data.pairingId, secret: asked.data.secret } })
    const s = await phone({ method: 'POST', path: '/devices/session', body: { deviceId: got.data.deviceId, token: got.data.token } })
    expect(s.status, JSON.stringify(s.data)).toBe(200)
    return { deviceId: got.data.deviceId, cookie: s.cookie }
  }
  let a: { deviceId: string; cookie: string }
  let b: { deviceId: string; cookie: string }

  beforeAll(async () => {
    p = await startPersonalHarness('lnk1', 'free')
    h = p.h
    door = createPhoneListener(h.app.services, (req, res) => {
      h.app.handle(req, res).then((handled) => { if (!handled) { res.writeHead(404); res.end('static') } }, () => { res.writeHead(500); res.end() })
    }, { APPBUILDER_PHONE_BIND: '127.0.0.1' }, undefined, { tailscale: () => null })
    const r = await h.admin.req('PUT', '/devices/access', { on: true })
    url = r.data.listening.url
    fp = r.data.listening.fingerprint
    a = await pair('Pixel')
    b = await pair('Tablet')
  }, 120_000)
  afterAll(async () => {
    await door?.stop()
    await p?.close()
  }, 120_000)

  it('the computer asks; the code and a QR code to the phone\'s own page come back, and only to the computer', async () => {
    expect((await h.admin.post('/devices/links', { deviceId: 'dev_nope', kinds: ['camera'] })).status).toBe(404)
    expect((await h.admin.post('/devices/links', { deviceId: a.deviceId, kinds: ['files'] })).status).toBe(422)
    // a phone cannot ask another phone, nor list the computer's links
    expect((await phone({ method: 'POST', path: '/devices/links', cookie: a.cookie, body: { deviceId: b.deviceId, kinds: ['camera'] } })).status).toBe(403)
    expect((await phone({ path: '/devices/links', cookie: a.cookie })).status).toBe(403)
    // nobody without a session, through either door
    expect((await new Client(h.base).post('/devices/links', { deviceId: a.deviceId, kinds: ['camera'] })).status).toBe(401)
    expect((await phone({ path: '/devices/link' })).status).toBe(401)

    const r = await h.admin.post('/devices/links', { deviceId: a.deviceId, kinds: ['camera', 'microphone', 'speaker', 'location'] })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data.code).toMatch(/^\d{6}$/)
    expect(r.data.url).toBe(`${url}/?link=${r.data.code}#u-phonesync`)
    expect(r.data.qrSvg).toMatch(/^<svg/)
    expect(r.data.link).toMatchObject({ status: 'waiting', deviceId: a.deviceId, deviceName: 'Pixel' })
    // the phone sees who asks and for what, never the code; the other phone sees nothing
    const seen = await phone({ path: '/devices/link', cookie: a.cookie })
    expect(seen.status).toBe(200)
    expect(seen.data.waiting).toMatchObject({ id: r.data.link.id, kinds: ['camera', 'microphone', 'speaker', 'location'] })
    expect(JSON.stringify(seen.data)).not.toContain(r.data.code)
    expect((await phone({ path: '/devices/link', cookie: b.cookie })).data).toEqual({ waiting: null, active: null })
    // the computer side of the route is for phones only
    expect((await h.admin.get('/devices/link')).status).toBe(403)
    await h.admin.req('DELETE', `/devices/links/${r.data.link.id}`)
  })

  it('wrong codes are counted; the right code from the right phone links it; signals pass between the two sides only', async () => {
    const r = await h.admin.post('/devices/links', { deviceId: a.deviceId, kinds: ['camera', 'location'] })
    const id = r.data.link.id as string
    const wrong = r.data.code === '000000' ? '000001' : '000000'
    expect((await phone({ method: 'POST', path: '/devices/link/accept', cookie: a.cookie, body: { code: wrong } })).status).toBe(422)
    // the other phone cannot take it with the right code
    expect((await phone({ method: 'POST', path: '/devices/link/accept', cookie: b.cookie, body: { code: r.data.code } })).status).toBe(404)
    const ok = await phone({ method: 'POST', path: '/devices/link/accept', cookie: a.cookie, body: { code: r.data.code } })
    expect(ok.status, JSON.stringify(ok.data)).toBe(200)
    expect(ok.data.link.status).toBe('active')

    // the computer waits for the phone's hello (a long poll that returns as soon as it comes)
    const waiting = h.admin.get(`/devices/links/${id}/signal?after=0&wait=5000`)
    await new Promise((res) => setTimeout(res, 150))
    expect((await phone({ method: 'POST', path: `/devices/links/${id}/signal`, cookie: a.cookie, body: { type: 'hello' } })).data).toEqual({ passed: true })
    const got = await waiting
    expect(got.data.messages.map((m: { type: string }) => m.type)).toEqual(['hello'])
    // the offer reaches the phone with its candidate lines off the local network taken out
    const sdp = ['v=0', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=' + host('192.168.1.7'), 'a=' + host('198.51.100.4', 'srflx'), ''].join('\r\n')
    await h.admin.post(`/devices/links/${id}/signal`, { type: 'offer', sdp })
    expect((await h.admin.post(`/devices/links/${id}/signal`, { type: 'candidate', candidate: { candidate: host('8.8.4.4'), sdpMid: '0', sdpMLineIndex: 0 } })).data).toEqual({ passed: false })
    const atPhone = await phone({ path: `/devices/links/${id}/signal?after=0&wait=0`, cookie: a.cookie })
    expect(atPhone.data.messages).toHaveLength(1)
    expect(atPhone.data.messages[0].sdp).toContain('192.168.1.7')
    expect(atPhone.data.messages[0].sdp).not.toContain('198.51.100.4')
    // nobody else reads or writes this link: not the other phone, not a phone through the computer's side
    expect((await phone({ path: `/devices/links/${id}/signal?after=0`, cookie: b.cookie })).status).toBe(404)
    expect((await phone({ method: 'POST', path: `/devices/links/${id}/signal`, cookie: b.cookie, body: { type: 'hello' } })).status).toBe(404)
    expect((await phone({ method: 'DELETE', path: `/devices/links/${id}`, cookie: b.cookie })).status).toBe(404)

    // the phone stops: the computer learns it at once
    const end = h.admin.get(`/devices/links/${id}/signal?after=${got.data.messages[0].n}&wait=5000`)
    await new Promise((res) => setTimeout(res, 150))
    expect((await phone({ method: 'DELETE', path: `/devices/links/${id}`, cookie: a.cookie })).data.link).toMatchObject({ status: 'ended', endedBy: 'phone' })
    expect((await end).data.link).toMatchObject({ status: 'ended', endedBy: 'phone' })
    expect((await h.admin.post(`/devices/links/${id}/signal`, { type: 'hello' })).status).toBe(409)
  })

  it('too many wrong codes end the link; a removed phone\'s link ends at once', async () => {
    const r = await h.admin.post('/devices/links', { deviceId: b.deviceId, kinds: ['location'] })
    const wrong = r.data.code === '000000' ? '000001' : '000000'
    for (let i = 1; i < LINK_CODE_TRIES; i++) expect((await phone({ method: 'POST', path: '/devices/link/accept', cookie: b.cookie, body: { code: wrong } })).status).toBe(422)
    expect((await phone({ method: 'POST', path: '/devices/link/accept', cookie: b.cookie, body: { code: wrong } })).status).toBe(403)
    expect((await phone({ method: 'POST', path: '/devices/link/accept', cookie: b.cookie, body: { code: r.data.code } })).status).toBe(404)

    const again = await h.admin.post('/devices/links', { deviceId: b.deviceId, kinds: ['location'] })
    await phone({ method: 'POST', path: '/devices/link/accept', cookie: b.cookie, body: { code: again.data.code } })
    expect((await h.admin.get('/devices/links')).data.links.map((l: { id: string }) => l.id)).toEqual([again.data.link.id])
    await h.admin.req('DELETE', `/devices/${b.deviceId}`)
    expect((await h.admin.get('/devices/links')).data.links).toEqual([])
  })
})
