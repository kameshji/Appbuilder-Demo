/**
 * The phone link's rules without a server (link.ts): the code, who may read and write a link, the local-network rule
 * for network candidates, and when a link ends. The routes are checked in link.integration.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { HttpError } from '../contracts.ts'
import {
  INBOX_MAX, LINK_CODE_TRIES, LINK_CODE_TTL_MS, LINK_IDLE_MS, LINK_MAX_MS, LinkBook, cleanKinds, cleanSignal, lanCandidate, lanSdp, privateAddress,
} from './link.ts'

const status = (f: () => unknown): number | undefined => {
  try { f() } catch (e) { return (e as HttpError).status }
  return undefined
}
const host = (addr: string, typ = 'host') => `candidate:842163049 1 udp 1677729535 ${addr} 50000 typ ${typ} generation 0 ufrag abcd network-cost 999`
const me = { userId: 'u1' }
const phone = { userId: 'u1', deviceId: 'dev_a' }

function book(start = 1_000_000) {
  let t = start
  const b = new LinkBook({ now: () => t, code: () => '123456' })
  return { b, tick: (ms: number) => { t += ms } }
}

describe('the local-network rule', () => {
  it('private, link-local, loopback, Tailscale and mDNS addresses are local; public ones are not', () => {
    for (const a of ['10.1.2.3', '192.168.1.20', '172.16.0.1', '172.31.255.255', '169.254.3.4', '127.0.0.1', '100.64.0.1', '100.127.9.9', 'fe80::1', 'fd7a:115c:a1e0::1', 'FC00::2', '::1', '3f1c2b4a-1111-2222-3333-444455556666.local']) expect(privateAddress(a), a).toBe(true)
    for (const a of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '100.128.0.1', '100.63.0.1', '192.169.1.1', '2001:4860::8888', '999.1.1.1', 'example.com', 'evil.local.example', '']) expect(privateAddress(a), a).toBe(false)
  })
  it('only host candidates on a local address pass; reflexive and relayed ones never do', () => {
    expect(lanCandidate(host('192.168.1.20'))).toBe(true)
    expect(lanCandidate('a=' + host('192.168.1.20'))).toBe(true)
    expect(lanCandidate(host('abc-def.local'))).toBe(true)
    expect(lanCandidate(host('8.8.8.8'))).toBe(false)
    expect(lanCandidate(host('192.168.1.20', 'srflx'))).toBe(false)
    expect(lanCandidate(host('10.0.0.1', 'relay'))).toBe(false)
    expect(lanCandidate('candidate:1 1 udp 1 192.168.1.2 5000')).toBe(false)
    expect(lanCandidate('nonsense')).toBe(false)
    expect(lanCandidate('')).toBe(true)
  })
  it('an SDP loses its candidate lines that are not local, and keeps everything else', () => {
    const sdp = ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=' + host('192.168.1.5'), 'a=' + host('203.0.113.9', 'srflx'), 'a=fingerprint:sha-256 AA:BB', ''].join('\r\n')
    const out = lanSdp(sdp)
    expect(out).toContain('192.168.1.5')
    expect(out).not.toContain('203.0.113.9')
    expect(out).toContain('a=fingerprint:sha-256 AA:BB')
  })
  it('signals are cleaned: known types only, size-limited, candidates off the local network dropped', () => {
    expect(cleanSignal({ type: 'hello', extra: 1 })).toEqual({ type: 'hello' })
    expect(cleanSignal({ type: 'offer', sdp: 'v=0\r\n' })).toEqual({ type: 'offer', sdp: 'v=0\r\n' })
    expect(cleanSignal({ type: 'offer', sdp: 'nope' })).toBeNull()
    expect(cleanSignal({ type: 'answer', sdp: 'v=0' + 'x'.repeat(70_000) })).toBeNull()
    expect(cleanSignal({ type: 'candidate', candidate: { candidate: host('10.0.0.2'), sdpMid: '0', sdpMLineIndex: 0 } })).toEqual({ type: 'candidate', candidate: { candidate: host('10.0.0.2'), sdpMid: '0', sdpMLineIndex: 0 } })
    expect(cleanSignal({ type: 'candidate', candidate: { candidate: host('1.2.3.4'), sdpMid: '0', sdpMLineIndex: 0 } })).toBeNull()
    expect(cleanSignal({ type: 'candidate', candidate: { candidate: host('10.0.0.2'), sdpMid: 5, sdpMLineIndex: -1 } })).toEqual({ type: 'candidate', candidate: { candidate: host('10.0.0.2'), sdpMid: null, sdpMLineIndex: null } })
    for (const v of [null, [], 'x', { type: 'script' }, { type: 'candidate' }]) expect(cleanSignal(v)).toBeNull()
  })
  it('the kinds asked for: known ones only, in order, at least one', () => {
    expect(cleanKinds(['location', 'camera', 'camera'])).toEqual(['camera', 'location'])
    expect(cleanKinds(['camera', 'files'])).toBeNull()
    expect(cleanKinds([])).toBeNull()
    expect(cleanKinds('camera')).toBeNull()
  })
})

describe('a link from asking to ending', () => {
  it('waits for the code from that phone only; the code is given out once and never shown in a view', () => {
    const { b } = book()
    const { link, code } = b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera', 'location'])
    expect(code).toBe('123456')
    expect(JSON.stringify(link)).not.toContain('123456')
    expect(link).toMatchObject({ status: 'waiting', deviceName: 'Pixel', kinds: ['camera', 'location'] })
    expect(b.waitingFor('dev_a')?.id).toBe(link.id)
    expect(b.waitingFor('dev_b')).toBeNull()
    // another phone of the person cannot take it, even with the right code
    expect(status(() => b.accept('dev_b', '123456'))).toBe(404)
    // signals before the phone allowed it are refused
    expect(status(() => b.post(link.id, 'computer', me, { type: 'hello' }))).toBe(409)
    expect(b.accept('dev_a', ' 123 456 ').status).toBe('active')
    expect(b.activeFor('dev_a')?.id).toBe(link.id)
  })
  it('wrong codes count; the fifth ends the link', () => {
    const { b } = book()
    const { link } = b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera'])
    for (let i = 1; i < LINK_CODE_TRIES; i++) expect(status(() => b.accept('dev_a', '000000'))).toBe(422)
    expect(status(() => b.accept('dev_a', '000000'))).toBe(403)
    expect(b.get(link.id, 'computer', me)).toMatchObject({ status: 'ended', endedBy: 'tries' })
    expect(status(() => b.accept('dev_a', '123456'))).toBe(404)
  })
  it('the code runs out after two minutes', () => {
    const { b, tick } = book()
    const { link } = b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera'])
    tick(LINK_CODE_TTL_MS + 1)
    expect(status(() => b.accept('dev_a', '123456'))).toBe(404)
    expect(b.get(link.id, 'computer', me).endedBy).toBe('expired')
  })
  it('a new link for the same phone ends the earlier one', () => {
    const { b } = book()
    const first = b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera']).link
    b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['location'])
    expect(b.get(first.id, 'computer', me).endedBy).toBe('replaced')
    expect(b.list('u1')).toHaveLength(1)
  })
  it('only the two sides of a link read and write it; anyone else learns nothing about it', () => {
    const { b } = book()
    const { link } = b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera'])
    b.accept('dev_a', '123456')
    expect(status(() => b.get(link.id, 'phone', { userId: 'u1', deviceId: 'dev_b' }))).toBe(404)
    expect(status(() => b.get(link.id, 'computer', { userId: 'u2' }))).toBe(404)
    // a phone's session is never the computer side, even for the same person
    expect(status(() => b.get(link.id, 'computer', phone))).toBe(404)
    expect(status(() => b.get('lnk_nope', 'computer', me))).toBe(404)
  })
  it('signals go to the other side only, in order, and are dropped once read', async () => {
    const { b } = book()
    const { link } = b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera'])
    b.accept('dev_a', '123456')
    expect(b.post(link.id, 'computer', me, { type: 'offer', sdp: 'v=0\r\n' })).toEqual({ passed: true })
    expect(b.post(link.id, 'computer', me, { type: 'candidate', candidate: { candidate: host('8.8.8.8'), sdpMid: '0', sdpMLineIndex: 0 } })).toEqual({ passed: false })
    expect((await b.read(link.id, 'computer', me, 0, 0)).messages).toEqual([])
    const got = await b.read(link.id, 'phone', phone, 0, 0)
    expect(got.messages.map((m) => m.type)).toEqual(['offer'])
    expect((await b.read(link.id, 'phone', phone, got.messages[0]!.n, 0)).messages).toEqual([])
  })
  it('a long poll wakes as soon as a signal arrives, and when the link ends', async () => {
    const { b } = book()
    const { link } = b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera'])
    b.accept('dev_a', '123456')
    const waiting = b.read(link.id, 'phone', phone, 0, 10_000)
    b.post(link.id, 'computer', me, { type: 'hello' })
    expect((await waiting).messages.map((m) => m.type)).toEqual(['hello'])
    const second = b.read(link.id, 'computer', me, 0, 10_000)
    b.endBy(link.id, 'phone', phone)
    expect((await second).link).toMatchObject({ status: 'ended', endedBy: 'phone' })
    expect(status(() => b.post(link.id, 'computer', me, { type: 'hello' }))).toBe(409)
  })
  it('bye ends the link; the mailbox has a limit', () => {
    const { b } = book()
    const { link } = b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera'])
    b.accept('dev_a', '123456')
    for (let i = 0; i < INBOX_MAX; i++) b.post(link.id, 'phone', phone, { type: 'hello' })
    expect(status(() => b.post(link.id, 'phone', phone, { type: 'hello' }))).toBe(429)
    b.post(link.id, 'computer', me, { type: 'bye' })
    expect(b.get(link.id, 'phone', phone)).toMatchObject({ status: 'ended', endedBy: 'computer' })
  })
  it('ends when neither side asks for 90 seconds, after 8 hours, or when the phone is removed', async () => {
    const a = book()
    const l1 = a.b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera']).link
    a.b.accept('dev_a', '123456')
    a.tick(LINK_IDLE_MS - 1000)
    await a.b.read(l1.id, 'phone', phone, 0, 0)
    a.tick(LINK_IDLE_MS - 1000)
    expect(a.b.get(l1.id, 'computer', me).status).toBe('active')
    a.tick(2000)
    expect(a.b.get(l1.id, 'computer', me).endedBy).toBe('idle')

    const c = book()
    const l2 = c.b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera']).link
    c.b.accept('dev_a', '123456')
    for (let t = 0; t < LINK_MAX_MS; t += 60_000) { c.tick(60_000); await c.b.read(l2.id, 'phone', phone, 0, 0) }
    c.tick(60_000)
    expect(c.b.get(l2.id, 'computer', me).endedBy).toBe('expired')

    const d = book()
    const l3 = d.b.create('u1', { id: 'dev_a', name: 'Pixel' }, ['camera']).link
    d.b.accept('dev_a', '123456')
    d.b.endForDevice('dev_a', 'removed')
    expect(d.b.get(l3.id, 'computer', me).endedBy).toBe('removed')
  })
})
