/**
 * Appbuilder Personal, cloud gateway part G2: sealing what travels through the gateway's mailbox
 * (gateway/site/app/mail.php; docs/plan/personal-gateway-spec.md section 5.3).
 *
 * The computer and one phone share a 32-byte key that the computer made for that phone and handed over at pairing, at
 * home. The gateway never gets it. A piece of mail is AES-256-GCM over the JSON of its content, and the seal also
 * covers who sent it, to whom, and its number: the gateway (or anyone who can change what it stores) cannot read a
 * piece, change it, hand it to another device, or put it at another place in the order without the receiver noticing.
 *
 * Format: base64url of  version byte 1 | 12 random bytes | ciphertext | 16-byte tag.
 * AES-256-GCM exists in Node, in Android and in a web page without a library, which is why it was chosen.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export const SYNC_KEY_BYTES = 32
/** a new key for one phone (base64url); to be stored sealed on the computer and in the phone's keystore */
export const newSyncKey = (): string => randomBytes(SYNC_KEY_BYTES).toString('base64url')

export interface Envelope {
  /** the sending device's id at the gateway */
  from: string
  /** the receiving device's id */
  to: string
  /** the number of this piece from this sender to this receiver: 1, 2, 3, ... */
  seq: number
}

const keyBytes = (key: string): Buffer => {
  const k = Buffer.from(key, 'base64url')
  if (k.length !== SYNC_KEY_BYTES || k.toString('base64url') !== key) throw new Error('A sync key is 32 bytes, base64url.')
  return k
}
const bound = (e: Envelope): Buffer => {
  if (!Number.isSafeInteger(e.seq) || e.seq < 1) throw new Error('The number of a piece of mail is a whole number from 1.')
  return Buffer.from(`appbuilder-mail-v1\n${e.from}\n${e.to}\n${e.seq}`, 'utf8')
}

export function sealMail(key: string, e: Envelope, content: unknown): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', keyBytes(key), iv)
  c.setAAD(bound(e))
  const body = Buffer.concat([c.update(Buffer.from(JSON.stringify(content), 'utf8')), c.final()])
  return Buffer.concat([Buffer.from([1]), iv, body, c.getAuthTag()]).toString('base64url')
}

export class MailNotOpened extends Error {
  constructor() {
    super('This piece of mail could not be opened: it was not sealed with this key for this sender, receiver and number.')
  }
}

/** the content, or MailNotOpened (wrong key, changed, moved to another sender, receiver or number) */
export function openMail<T = unknown>(key: string, e: Envelope, sealed: string): T {
  const raw = Buffer.from(sealed, 'base64url')
  if (raw.length < 1 + 12 + 16 || raw[0] !== 1) throw new MailNotOpened()
  try {
    const d = createDecipheriv('aes-256-gcm', keyBytes(key), raw.subarray(1, 13))
    d.setAAD(bound(e))
    d.setAuthTag(raw.subarray(raw.length - 16))
    const plain = Buffer.concat([d.update(raw.subarray(13, raw.length - 16)), d.final()])
    return JSON.parse(plain.toString('utf8')) as T
  } catch {
    throw new MailNotOpened()
  }
}
