/**
 * The Appbuilder Personal licence file (docs/plan/personal-spec.md 3.3; docs/dev/personal.md).
 *
 * A Personal install is activated once and then runs offline: the licence service returns this file, signed with the
 * licence key pair (the same Ed25519 keys as the suite's licence answers, licence/keys.ts) and bound to the device.
 * The install verifies it with the public keys shipped in the build, with no network.
 *
 *   file     { alg: 'ed25519', keyId, payload: <base64 of the UTF-8 JSON of PersonalLicence>, signature: <base64> }
 *
 * The signature is over the exact payload bytes. Anything that does not verify, names another product or another
 * device leaves the install at the Hero edition (edition.ts): this module never upgrades on doubt.
 */
import { sign, verify } from 'node:crypto'
import { LICENCE_ID_RE, type SignedAnswer, type SigningKey, type TrustedLicenceKey } from '../licence/answer.ts'

export const PERSONAL_PRODUCT = 'appbuilder-personal'
export const PERSONAL_LICENCE_VERSION = 1
export const DEVICE_ID_RE = /^dev_[a-f0-9]{32}$/

export type Edition = 'hero' | 'superhero'
export const EDITIONS: readonly Edition[] = ['hero', 'superhero']
export const EDITION_LABEL: Record<Edition, string> = { hero: 'Hero', superhero: 'Super Hero' }

export interface PersonalLicence {
  v: 1
  product: typeof PERSONAL_PRODUCT
  edition: Edition
  licenceId: string
  /** the device this file was issued for (device.ts) */
  deviceId: string
  issuedAt: string
  /** templates marketplace discount shown on the device; the marketplace service computes the real price itself */
  marketplaceDiscountPercent: number
}

export type PersonalLicenceFile = SignedAnswer

export function signPersonalLicence(p: PersonalLicence, k: SigningKey): PersonalLicenceFile {
  const bytes = Buffer.from(JSON.stringify(p), 'utf8')
  return { alg: 'ed25519', keyId: k.keyId, payload: bytes.toString('base64'), signature: sign(null, bytes, k.key).toString('base64') }
}

export type PersonalLicenceProblem = 'malformed' | 'untrusted-key' | 'bad-signature' | 'bad-payload' | 'other-product' | 'other-device'

export const PROBLEM_TEXT: Record<PersonalLicenceProblem, string> = {
  malformed: 'The licence file is not an Appbuilder Personal licence file.',
  'untrusted-key': 'The licence file is signed with a key this build does not trust.',
  'bad-signature': 'The licence file was changed after it was signed.',
  'bad-payload': 'The licence file has a content this version does not understand.',
  'other-product': 'The licence file is for another product.',
  'other-device': 'The licence file was issued for another device. Activate this device to get its own file.',
}

export type PersonalLicenceResult =
  | { ok: true; licence: PersonalLicence; keyId: string }
  | { ok: false; problem: PersonalLicenceProblem }

const MAX_FILE_BYTES = 16_384

/** verifies a parsed licence file against the trusted keys and this device; never throws */
export function verifyPersonalLicence(file: unknown, trusted: readonly TrustedLicenceKey[], deviceId: string): PersonalLicenceResult {
  if (!file || typeof file !== 'object') return { ok: false, problem: 'malformed' }
  const s = file as Partial<PersonalLicenceFile>
  if (s.alg !== 'ed25519' || typeof s.keyId !== 'string' || typeof s.payload !== 'string' || typeof s.signature !== 'string') return { ok: false, problem: 'malformed' }
  if (s.payload.length > MAX_FILE_BYTES || s.signature.length > 200) return { ok: false, problem: 'malformed' }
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
  // the product first: a suite licence answer signed by the same key is not a Personal licence
  if (o.product !== PERSONAL_PRODUCT) return { ok: false, problem: typeof o.product === 'string' || o.product === undefined ? 'other-product' : 'bad-payload' }
  if (o.v !== PERSONAL_LICENCE_VERSION) return { ok: false, problem: 'bad-payload' }
  if (o.edition !== 'hero' && o.edition !== 'superhero') return { ok: false, problem: 'bad-payload' }
  if (typeof o.licenceId !== 'string' || !LICENCE_ID_RE.test(o.licenceId)) return { ok: false, problem: 'bad-payload' }
  if (typeof o.deviceId !== 'string' || !DEVICE_ID_RE.test(o.deviceId)) return { ok: false, problem: 'bad-payload' }
  if (typeof o.issuedAt !== 'string' || Number.isNaN(Date.parse(o.issuedAt))) return { ok: false, problem: 'bad-payload' }
  const d = o.marketplaceDiscountPercent
  if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 100) return { ok: false, problem: 'bad-payload' }
  if (o.deviceId !== deviceId) return { ok: false, problem: 'other-device' }
  return {
    ok: true, keyId: k.id,
    licence: { v: 1, product: PERSONAL_PRODUCT, edition: o.edition, licenceId: o.licenceId, deviceId: o.deviceId, issuedAt: o.issuedAt, marketplaceDiscountPercent: d },
  }
}

/** a licence file's text as stored or uploaded; null when it is not JSON or too large */
export function parseLicenceFileText(text: string): unknown {
  if (text.length > MAX_FILE_BYTES * 2) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
