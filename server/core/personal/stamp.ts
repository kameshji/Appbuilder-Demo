/**
 * The licence stamped into a copy of Appbuilder Personal (owner decision, 21 Nov 2026; docs/plan/personal-spec.md 3.2).
 *
 * Each download is made for one licence: the same code, plus this one file. It carries the licence id, the install key
 * and the edition the copy was made for, signed with the licence key pair (the Ed25519 keys of licence/keys.ts). The
 * person types nothing: the copy activates itself with the licence service, and cannot be given another licence
 * (edition.ts refuses manual activation in a stamped copy). An upgrade is a new download with a new stamp.
 *
 *   file     { alg: 'ed25519', keyId, payload: <base64 of the UTF-8 JSON of LicenceStamp>, signature: <base64> }
 *
 * The signature keeps the file from being edited (Free into Super Hero). It does not replace the licence service: the
 * weekly online check still decides, and the edition in use is never higher than either says. Nothing on the user's
 * own computer can make a bypass impossible; the services we run (licence service, gateway, marketplace) are where a
 * licence is really enforced.
 *
 * The install key in the file is the licence holder's own secret, as it was when they typed it.
 */
import { sign, verify } from 'node:crypto'
import fs from 'node:fs'
import { INSTALL_KEY_RE, LICENCE_ID_RE, type SignedAnswer, type SigningKey, type TrustedLicenceKey } from '../licence/answer.ts'

export const STAMP_PRODUCT = 'appbuilder-personal'
export const STAMP_VERSION = 1
export const STAMP_FILE_NAME = 'personal-licence.json'

export type StampEdition = 'free' | 'hero' | 'superhero'
const STAMP_EDITIONS: readonly string[] = ['free', 'hero', 'superhero']

export interface LicenceStamp {
  v: 1
  product: typeof STAMP_PRODUCT
  edition: StampEdition
  licenceId: string
  installKey: string
  issuedAt: string
}

export type StampFile = SignedAnswer

export function signStamp(p: LicenceStamp, k: SigningKey): StampFile {
  const bytes = Buffer.from(JSON.stringify(p), 'utf8')
  return { alg: 'ed25519', keyId: k.keyId, payload: bytes.toString('base64'), signature: sign(null, bytes, k.key).toString('base64') }
}

export type StampProblem = 'unreadable' | 'malformed' | 'untrusted-key' | 'bad-signature' | 'bad-payload' | 'other-product'

export const STAMP_PROBLEM_TEXT: Record<StampProblem, string> = {
  unreadable: 'The licence in this copy cannot be read. Download your copy again.',
  malformed: 'The licence in this copy is damaged. Download your copy again.',
  'untrusted-key': 'The licence in this copy was not issued for this version. Download your copy again.',
  'bad-signature': 'The licence in this copy was changed after it was issued. Download your copy again.',
  'bad-payload': 'The licence in this copy is of a kind this version does not understand. Download your copy again.',
  'other-product': 'The licence in this copy is for another product.',
}

export type StampResult = { ok: true; stamp: LicenceStamp } | { ok: false; problem: StampProblem }

const MAX_BYTES = 16_384

/** verifies a parsed stamp file against the trusted licence keys; never throws */
export function verifyStamp(file: unknown, trusted: readonly TrustedLicenceKey[]): StampResult {
  if (!file || typeof file !== 'object') return { ok: false, problem: 'malformed' }
  const s = file as Partial<StampFile>
  if (s.alg !== 'ed25519' || typeof s.keyId !== 'string' || typeof s.payload !== 'string' || typeof s.signature !== 'string') return { ok: false, problem: 'malformed' }
  if (s.payload.length > MAX_BYTES || s.signature.length > 200) return { ok: false, problem: 'malformed' }
  const k = trusted.find((t) => t.id === s.keyId)
  if (!k) return { ok: false, problem: 'untrusted-key' }
  const bytes = Buffer.from(s.payload, 'base64')
  let good = false
  try {
    good = verify(null, bytes, k.key, Buffer.from(s.signature, 'base64'))
  } catch {
    good = false
  }
  if (!good) return { ok: false, problem: 'bad-signature' }
  let raw: unknown
  try {
    raw = JSON.parse(bytes.toString('utf8'))
  } catch {
    return { ok: false, problem: 'bad-payload' }
  }
  if (!raw || typeof raw !== 'object') return { ok: false, problem: 'bad-payload' }
  const o = raw as Record<string, unknown>
  // the product first: a licence answer of the suite signed by the same key is not a stamp
  if (o.product !== STAMP_PRODUCT) return { ok: false, problem: 'other-product' }
  if (o.v !== STAMP_VERSION) return { ok: false, problem: 'bad-payload' }
  if (typeof o.edition !== 'string' || !STAMP_EDITIONS.includes(o.edition)) return { ok: false, problem: 'bad-payload' }
  if (typeof o.licenceId !== 'string' || !LICENCE_ID_RE.test(o.licenceId)) return { ok: false, problem: 'bad-payload' }
  if (typeof o.installKey !== 'string' || !INSTALL_KEY_RE.test(o.installKey)) return { ok: false, problem: 'bad-payload' }
  if (typeof o.issuedAt !== 'string' || Number.isNaN(Date.parse(o.issuedAt))) return { ok: false, problem: 'bad-payload' }
  return { ok: true, stamp: { v: 1, product: STAMP_PRODUCT, edition: o.edition as StampEdition, licenceId: o.licenceId, installKey: o.installKey, issuedAt: o.issuedAt } }
}

/** null: this copy has no stamp file (a development build); otherwise the verified stamp or what is wrong with it */
export function readStamp(file: string | null | undefined, trusted: readonly TrustedLicenceKey[]): StampResult | null {
  if (!file) return null
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    // a copy that names a stamp file must have one: a missing file is not "no stamp"
    return { ok: false, problem: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'unreadable' : 'unreadable' }
  }
  if (text.length > MAX_BYTES * 2) return { ok: false, problem: 'malformed' }
  try {
    return verifyStamp(JSON.parse(text), trusted)
  } catch {
    return { ok: false, problem: 'malformed' }
  }
}
