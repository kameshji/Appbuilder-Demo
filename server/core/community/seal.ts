/**
 * PA Studio, the community: sealing what the gateway carries and must not read (docs/plan/personal-community-spec.md
 * section 5.4; the gateway's side is gateway/site/app/conversation.php, which only stores what is made here).
 *
 * Three things, all from what Node, Android and a web page have without a library (ECDH P-256, HKDF-SHA-256,
 * AES-256-GCM, and the Ed25519 device key that exists already):
 *
 *  1. The box key. A device's key for encryption only (ECDH P-256). Its public half is signed with the device's
 *     identity key over the device id, so another device can check that this box key belongs to that device.
 *  2. Handing over a conversation key. The 32-byte key of a conversation is sealed for ONE device: a throw-away ECDH
 *     key pair, the shared secret through HKDF into a wrapping key, AES-256-GCM. The seal also covers which
 *     conversation, which epoch and which device it is for, so it cannot be put somewhere else.
 *       format: base64url of  1 | 65 bytes throw-away public key | 12 random bytes | 32 bytes sealed | 16-byte tag
 *  3. A message. AES-256-GCM with the conversation key over the JSON of its content. The seal also covers the
 *     conversation, the sender's account, the epoch and the message's own id: a message cannot be changed, moved to
 *     another conversation, or passed off as somebody else's.
 *       format: base64url of  1 | 12 random bytes | sealed content | 16-byte tag
 *
 * Not covered by the seal: the order and the times (the gateway numbers the messages), and who has which devices (the
 * gateway says so). See the note in conversation.php.
 */
import { createCipheriv, createDecipheriv, createECDH, createPrivateKey, createPublicKey, hkdfSync, randomBytes, sign, verify } from 'node:crypto'
import { deviceIdOf, type DeviceKey } from '../cloud/gateway-sign.ts'

const CURVE = 'prime256v1'
export const CONVERSATION_KEY_BYTES = 32

export interface BoxKey {
  /** the public half: 65 bytes (uncompressed point), base64url */
  publicKey: string
  /** the private half, base64url: to be stored sealed, never sent */
  privateKey: string
}

export class NotOpened extends Error {
  constructor(what: string) {
    super(`${what} could not be opened: it was not sealed for this device, this conversation and this place.`)
  }
}

export function newBoxKey(): BoxKey {
  const e = createECDH(CURVE)
  e.generateKeys()
  return { publicKey: e.getPublicKey().toString('base64url'), privateKey: e.getPrivateKey().toString('base64url') }
}

/** does the private half belong to the public half (a stored key that was damaged or mixed up) */
export function boxKeyIsWhole(k: BoxKey): boolean {
  try {
    const e = createECDH(CURVE)
    e.setPrivateKey(Buffer.from(k.privateKey, 'base64url'))
    return e.getPublicKey().toString('base64url') === k.publicKey
  } catch {
    return false
  }
}

/** what the signature of a box key covers (conversation.php: pc_box_text) */
export const boxKeyText = (deviceId: string, boxPublicKey: string): string => `pf-box-v1\n${deviceId}\n${boxPublicKey}`

/** the device says: this box key is mine */
export function signBoxKey(device: DeviceKey, boxPublicKey: string): string {
  const key = createPrivateKey({ key: Buffer.from(device.privateKey, 'base64url'), format: 'der', type: 'pkcs8' })
  return sign(null, Buffer.from(boxKeyText(deviceIdOf(device.publicKey), boxPublicKey), 'utf8'), key).toString('base64url')
}

/** is this box key signed by the device with this identity key, and is that the device with this id */
export function boxKeyIsOf(device: { id: string; publicKey: string }, boxPublicKey: string, signature: string): boolean {
  try {
    if (deviceIdOf(device.publicKey) !== device.id) return false
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: device.publicKey }, format: 'jwk' })
    return verify(null, Buffer.from(boxKeyText(device.id, boxPublicKey), 'utf8'), key, Buffer.from(signature, 'base64url'))
  } catch {
    return false
  }
}

/* ------------------------------------------------------------------ the conversation key, for one device */

export const newConversationKey = (): Buffer => randomBytes(CONVERSATION_KEY_BYTES)

export interface KeyPlace { conversation: string; epoch: number; device: string }
const keyInfo = (p: KeyPlace): Buffer => Buffer.from(`pf-key-v1\n${p.conversation}\n${p.epoch}\n${p.device}`, 'utf8')
const wrappingKey = (shared: Buffer, throwAway: Buffer, receiver: Buffer, p: KeyPlace): Buffer => Buffer.from(hkdfSync('sha256', shared, Buffer.concat([throwAway, receiver]), keyInfo(p), 32))

/** the conversation key sealed for the device with this box key */
export function sealKey(key: Buffer, receiverBoxKey: string, p: KeyPlace): string {
  if (key.length !== CONVERSATION_KEY_BYTES) throw new Error('A conversation key is 32 bytes.')
  const receiver = Buffer.from(receiverBoxKey, 'base64url')
  const e = createECDH(CURVE)
  const throwAway = e.generateKeys()
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', wrappingKey(e.computeSecret(receiver), throwAway, receiver, p), iv)
  c.setAAD(keyInfo(p))
  const sealed = Buffer.concat([c.update(key), c.final()])
  return Buffer.concat([Buffer.from([1]), throwAway, iv, sealed, c.getAuthTag()]).toString('base64url')
}

/** the conversation key, or NotOpened (another device, another conversation or epoch, changed) */
export function openKey(box: BoxKey, sealed: string, p: KeyPlace): Buffer {
  const raw = Buffer.from(sealed, 'base64url')
  if (raw.length !== 1 + 65 + 12 + CONVERSATION_KEY_BYTES + 16 || raw[0] !== 1) throw new NotOpened('The conversation key')
  try {
    const e = createECDH(CURVE)
    e.setPrivateKey(Buffer.from(box.privateKey, 'base64url'))
    const throwAway = raw.subarray(1, 66)
    const d = createDecipheriv('aes-256-gcm', wrappingKey(e.computeSecret(throwAway), throwAway, Buffer.from(box.publicKey, 'base64url'), p), raw.subarray(66, 78))
    d.setAAD(keyInfo(p))
    d.setAuthTag(raw.subarray(raw.length - 16))
    return Buffer.concat([d.update(raw.subarray(78, raw.length - 16)), d.final()])
  } catch {
    throw new NotOpened('The conversation key')
  }
}

/* ------------------------------------------------------------------ a message */

export interface MessagePlace { conversation: string; sender: string; epoch: number; clientId: string }
const messageInfo = (p: MessagePlace): Buffer => Buffer.from(`pf-msg-v1\n${p.conversation}\n${p.sender}\n${p.epoch}\n${p.clientId}`, 'utf8')

/** a message's own id: what makes sending it twice harmless */
export const newClientId = (): string => randomBytes(15).toString('base64url')

export function sealMessage(key: Buffer, p: MessagePlace, content: unknown): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(messageInfo(p))
  const sealed = Buffer.concat([c.update(Buffer.from(JSON.stringify(content), 'utf8')), c.final()])
  return Buffer.concat([Buffer.from([1]), iv, sealed, c.getAuthTag()]).toString('base64url')
}

/** the content, or NotOpened (another key, changed, another conversation, sender, epoch or id) */
export function openMessage<T = unknown>(key: Buffer, p: MessagePlace, sealed: string): T {
  const raw = Buffer.from(sealed, 'base64url')
  if (raw.length < 1 + 12 + 16 || raw[0] !== 1) throw new NotOpened('This message')
  try {
    const d = createDecipheriv('aes-256-gcm', key, raw.subarray(1, 13))
    d.setAAD(messageInfo(p))
    d.setAuthTag(raw.subarray(raw.length - 16))
    return JSON.parse(Buffer.concat([d.update(raw.subarray(13, raw.length - 16)), d.final()]).toString('utf8')) as T
  } catch {
    throw new NotOpened('This message')
  }
}
