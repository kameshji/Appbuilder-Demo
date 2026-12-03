/**
 * PA Studio, a TEST gateway with a certificate, for checks on this computer only. DEVELOPER TOOL.
 *
 * The phone app reaches the gateway over https with a certificate from an authority (GatewayHttp.java), and the
 * computer takes an https address only (server/core/personal/edition.ts). The live gateway has such a certificate; a
 * gateway started on this computer for a check has none. This file gives it one:
 *
 *  - `makeTestAuthority`: a certificate authority made now, for one run, and a server certificate it signed for the
 *    names given. Made with Node alone (no openssl). The authority's private key is never written anywhere: it lives
 *    in this function and is dropped when it returns, so nothing else can ever be signed by this authority. Both
 *    certificates end after two days.
 *  - `startHttpsFront`: a small https server on 127.0.0.1 that passes every request on, unchanged, to the PHP gateway
 *    (plain http on 127.0.0.1, as server/core/cloud/gateway-testkit.ts starts it) and notes which devices asked.
 *
 * Who trusts the authority is decided elsewhere and only for tests: Node by NODE_EXTRA_CA_CERTS of the test copy, the
 * phone app by a DEBUG build made for the check (phone/android/app/build.gradle, -PabTestGatewayRes). A release build
 * of the app, and PA Studio as people run it, never see this authority.
 */
import { X509Certificate, createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

/* ------------------------------------------------------------------ certificates (DER, written by hand) */

const len = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]))
const tlv = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]) }
const seq = (...p) => tlv(0x30, ...p)
const set = (...p) => tlv(0x31, ...p)
const int = (buf) => tlv(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf)
const octets = (buf) => tlv(0x04, buf)
const bits = (buf, unused = 0) => tlv(0x03, Buffer.from([unused]), buf)
const yes = tlv(0x01, Buffer.from([0xff]))
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'))
/** UTCTime: YYMMDDHHMMSSZ */
const time = (d) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z', 'ascii'))
function oid(text) {
  const a = text.split('.').map(Number)
  const out = [a[0] * 40 + a[1]]
  for (const v of a.slice(2)) {
    const part = [v & 127]
    for (let x = Math.floor(v / 128); x > 0; x = Math.floor(x / 128)) part.unshift((x & 127) | 128)
    out.push(...part)
  }
  return tlv(0x06, Buffer.from(out))
}
const name = (commonName) => seq(set(seq(oid('2.5.4.3'), utf8(commonName))))
const extension = (id, critical, value) => seq(oid(id), ...(critical ? [yes] : []), octets(value))
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'))
const pem = (der) => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`
const serial = () => { const b = randomBytes(16); b[0] = (b[0] & 0x7f) | 0x40; return b }
/** the id of a key as certificates name it: SHA-1 over the key's bits */
const keyId = (spki) => createHash('sha1').update(spki.subarray(spki.length - 65)).digest()

function certificate({ subject, issuer, subjectKey, signingKey, issuerKey, from, until, extensions }) {
  const spki = subjectKey.export({ type: 'spki', format: 'der' })
  const authority = issuerKey.export({ type: 'spki', format: 'der' })
  const tbs = seq(
    tlv(0xa0, int(Buffer.from([2]))), int(serial()), ECDSA_SHA256, name(issuer), seq(time(from), time(until)), name(subject), spki,
    tlv(0xa3, seq(...extensions, extension('2.5.29.14', false, octets(keyId(spki))), extension('2.5.29.35', false, seq(tlv(0x80, keyId(authority)))))),
  )
  return seq(tbs, ECDSA_SHA256, bits(sign('sha256', tbs, signingKey)))
}

/**
 * A certificate authority for ONE run and a server certificate it signed.
 * `addresses`: IP addresses (v4) the server is reached at; `hosts`: DNS names.
 * Returns { caPem, certPem, keyPem, fingerprint }: keyPem is the SERVER's key (kept in memory by the caller); the
 * authority's key is not returned.
 */
export function makeTestAuthority({ addresses = ['127.0.0.1'], hosts = [], label = 'PA Studio TEST authority (one check on this computer)' } = {}) {
  for (const a of addresses) if (!net.isIPv4(a)) throw new Error(`Not an IPv4 address: ${a}`)
  const ca = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const server = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const from = new Date(Date.now() - 3600_000)
  const until = new Date(Date.now() + 2 * 86400_000)
  const caDer = certificate({
    subject: label, issuer: label, subjectKey: ca.publicKey, signingKey: ca.privateKey, issuerKey: ca.publicKey, from, until,
    // an authority that signs server certificates and nothing below itself: CA, path length 0; keyCertSign and cRLSign
    extensions: [extension('2.5.29.19', true, seq(yes, int(Buffer.from([0])))), extension('2.5.29.15', true, bits(Buffer.from([0x06]), 1))],
  })
  const names = seq(...addresses.map((a) => tlv(0x87, Buffer.from(a.split('.').map(Number)))), ...hosts.map((h) => tlv(0x82, Buffer.from(h, 'ascii'))))
  const certDer = certificate({
    subject: 'PA Studio TEST gateway', issuer: label, subjectKey: server.publicKey, signingKey: ca.privateKey, issuerKey: ca.publicKey, from, until,
    // a server certificate: not an authority; digitalSignature; server authentication; the names it is for
    extensions: [extension('2.5.29.19', true, seq()), extension('2.5.29.15', true, bits(Buffer.from([0x80]), 7)), extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))), extension('2.5.29.17', false, names)],
  })
  // checked with Node's own reading of certificates before anybody relies on it
  const caCert = new X509Certificate(caDer)
  const cert = new X509Certificate(certDer)
  if (!caCert.ca || cert.ca || !cert.checkIssued(caCert) || !cert.verify(caCert.publicKey) || !caCert.verify(caCert.publicKey)) throw new Error('The test certificates made here are not what they should be.')
  for (const a of addresses) if (!cert.checkIP(a)) throw new Error(`The test certificate does not name ${a}.`)
  return { caPem: pem(caDer), certPem: pem(certDer), keyPem: server.privateKey.export({ type: 'pkcs8', format: 'pem' }), fingerprint: caCert.fingerprint256, until: until.toISOString() }
}

/* ------------------------------------------------------------------ https in front of the PHP gateway */

/**
 * An https server on 127.0.0.1 (a free port unless one is given) that passes every request to `target`
 * (http://127.0.0.1:port of the PHP gateway). `seen` lists what came in: { method, path, device, ticket, status };
 * `refusedByClient()` counts the connections a client broke off while the certificate was being shown (it did not
 * trust it), before any request.
 */
export async function startHttpsFront({ target, certPem, keyPem, caPem, port = 0 }) {
  const to = new URL(target)
  if (to.protocol !== 'http:' || to.hostname !== '127.0.0.1') throw new Error('The test gateway behind the certificate is on 127.0.0.1.')
  const seen = []
  let brokenOff = 0
  const server = https.createServer({ cert: certPem + caPem, key: keyPem, minVersion: 'TLSv1.2' }, (req, res) => {
    const note = { method: req.method, path: req.url, device: String(req.headers['x-ab-device'] ?? ''), ticket: !!req.headers['x-ab-ticket'], status: 0 }
    seen.push(note)
    const headers = { ...req.headers, host: to.host }
    delete headers.connection
    const out = http.request({ host: to.hostname, port: to.port, method: req.method, path: req.url, headers }, (back) => {
      note.status = back.statusCode ?? 0
      const h = { ...back.headers }
      delete h.connection
      res.writeHead(back.statusCode ?? 502, h)
      back.pipe(res)
    })
    out.on('error', () => { note.status = 502; if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' }); res.end('{"error":{"code":"unavailable","message":"The test gateway did not answer."}}') })
    req.pipe(out)
  })
  server.on('tlsClientError', () => { brokenOff++ })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  const listening = server.address().port
  if (listening === 5174 || listening === 5433) { server.close(); throw new Error('Ports 5174 and 5433 are not for tests.') }
  return {
    port: listening,
    url: `https://127.0.0.1:${listening}`,
    seen,
    refusedByClient: () => brokenOff,
    stop: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections() }),
  }
}

/** one https request that trusts exactly `caPem` (or, with caPem undefined, what Node trusts): { status, body } or { error } */
export function httpsGet(url, caPem) {
  return new Promise((resolve) => {
    const req = https.get(url, { ...(caPem ? { ca: caPem } : {}), agent: false, timeout: 10_000 }, (res) => {
      let body = ''
      res.on('data', (d) => { body += d })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', (e) => resolve({ error: e.code || e.message }))
  })
}
