/**
 * The certificate of the phone listener (Appbuilder Personal P7; docs/plan/personal-spec.md section 5). The phone does
 * not trust it through a certificate authority: it learns the certificate's SHA-256 fingerprint from the pairing code
 * shown on the computer and accepts exactly that certificate (pinning). So the certificate is made here, signed by its
 * own key, and never leaves the workspace.
 *
 * Node can read certificates but not make them, so the few DER structures an X.509 certificate needs are written here
 * (ECDSA P-256 with SHA-256). Checked by parsing the result with Node's own X509Certificate and by a real TLS
 * connection (devices.test.ts).
 */
import { X509Certificate, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import net from 'node:net'

/* ------------------------------------------------------------------ DER */
const len = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}
const tlv = (tag: number, ...content: Buffer[]): Buffer => {
  const body = Buffer.concat(content)
  return Buffer.concat([Buffer.from([tag]), len(body.length), body])
}
const seq = (...c: Buffer[]) => tlv(0x30, ...c)
const set = (...c: Buffer[]) => tlv(0x31, ...c)
/** a non-negative INTEGER from big-endian bytes */
const int = (b: Buffer): Buffer => {
  let v = b
  while (v.length > 1 && v[0] === 0 && !(v[1]! & 0x80)) v = v.subarray(1)
  return tlv(0x02, v[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v)
}
function oid(dotted: string): Buffer {
  const p = dotted.split('.').map(Number)
  const out = [p[0]! * 40 + p[1]!]
  for (const n of p.slice(2)) {
    const part = [n & 0x7f]
    for (let v = n >> 7; v > 0; v >>= 7) part.unshift((v & 0x7f) | 0x80)
    out.push(...part)
  }
  return tlv(0x06, Buffer.from(out))
}
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'))
const bitString = (b: Buffer) => tlv(0x03, Buffer.from([0]), b)
const octets = (b: Buffer) => tlv(0x04, b)
/** UTCTime up to 2049, GeneralizedTime after (RFC 5280) */
function time(d: Date): Buffer {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  const rest = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(p(d.getUTCFullYear() % 100) + rest)) : tlv(0x18, Buffer.from(p(d.getUTCFullYear(), 4) + rest))
}
function ipBytes(ip: string): Buffer | null {
  if (net.isIPv4(ip)) return Buffer.from(ip.split('.').map(Number))
  return null
}

const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'))
export const CERT_NAME = 'Appbuilder Personal on this computer'
export const CERT_YEARS = 10

export interface PhoneCert { certPem: string; keyPem: string; fingerprint: string }

const pem = (label: string, der: Buffer): string => `-----BEGIN ${label}-----\n${der.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`
/** the fingerprint as the pairing code carries it: SHA-256 of the certificate, hex without colons, lower case */
export const fingerprintOf = (certPem: string): string => new X509Certificate(certPem).fingerprint256.replace(/:/g, '').toLowerCase()

/**
 * A new key and its self-signed certificate. addresses: the IPv4 addresses the listener answers on (they go into the
 * certificate, next to "localhost"). The phone pins the fingerprint, so a later change of address needs no new
 * certificate.
 */
export function makePhoneCert(addresses: string[], now = new Date()): PhoneCert {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const name = seq(set(seq(oid('2.5.4.3'), utf8(CERT_NAME))))
  const notAfter = new Date(now)
  notAfter.setUTCFullYear(notAfter.getUTCFullYear() + CERT_YEARS)
  const altNames = [tlv(0x82, Buffer.from('localhost')), ...[...new Set(['127.0.0.1', ...addresses])].map(ipBytes).filter((b): b is Buffer => !!b).map((b) => tlv(0x87, b))]
  const extensions = tlv(0xa3, seq(
    // not a certificate authority
    seq(oid('2.5.29.19'), tlv(0x01, Buffer.from([0xff])), octets(seq())),
    seq(oid('2.5.29.17'), octets(seq(...altNames))),
  ))
  const tbs = seq(
    tlv(0xa0, int(Buffer.from([2]))),
    int(Buffer.concat([Buffer.from([0x01]), randomBytes(15)])),
    ECDSA_SHA256,
    name,
    seq(time(new Date(now.getTime() - 3_600_000)), time(notAfter)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions,
  )
  const signature = sign('sha256', tbs, privateKey)
  const certPem = pem('CERTIFICATE', seq(tbs, ECDSA_SHA256, bitString(signature)))
  return { certPem, keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, fingerprint: fingerprintOf(certPem) }
}

/** is this a usable pair: the certificate parses, is in its time, and belongs to this key */
export function certProblem(c: { certPem: string; keyPem: string }, now = new Date()): string | null {
  try {
    const x = new X509Certificate(c.certPem)
    if (new Date(x.validTo).getTime() < now.getTime() + 30 * 86_400_000) return 'the certificate ends soon'
    if (!x.checkPrivateKey(createPrivateKey(c.keyPem))) return 'the key does not belong to the certificate'
    return null
  } catch {
    return 'the certificate cannot be read'
  }
}
