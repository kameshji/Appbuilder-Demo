/**
 * Appbuilder Personal, cloud gateway part G1: how a device proves itself to the gateway (gateway/site/app/bootstrap.php;
 * docs/plan/personal-gateway-spec.md section 4). The PHP side and this file must agree byte for byte; the test
 * gateway.integration.test.ts runs them against each other.
 *
 *  - A device has an Ed25519 key pair. The public half (32 bytes, base64url) is registered at the gateway; the device
 *    id is made from it. The private half never leaves the device.
 *  - Every request is signed over: appbuilder-gateway-v1 / the gateway's address / METHOD / path with query / time in
 *    seconds / a nonce / SHA-256 of the body. No password and no token travels.
 *  - A licence answer handed to the gateway must come from a licence check whose nonce names the device key
 *    (bindingNonce): an answer that somebody else got hold of cannot register another device.
 *
 * Nothing here talks to the network or reads the cloud address: callers get the address from cloudEndpoint()
 * (personal/edition.ts), which is the gate for edition and consent.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'

export interface DeviceKey {
  /** the public key: 32 bytes, base64url (what the gateway stores) */
  publicKey: string
  /** the private key, PKCS#8 DER as base64url: to be stored sealed, never sent */
  privateKey: string
}

export function newDeviceKey(): DeviceKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: (publicKey.export({ format: 'jwk' }) as { x: string }).x,
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url'),
  }
}

const privateOf = (k: DeviceKey): KeyObject => createPrivateKey({ key: Buffer.from(k.privateKey, 'base64url'), format: 'der', type: 'pkcs8' })

/** does the private half belong to the public half (a stored key that was damaged or mixed up) */
export function deviceKeyIsWhole(k: DeviceKey): boolean {
  try {
    return (createPublicKey(privateOf(k)).export({ format: 'jwk' }) as { x: string }).x === k.publicKey
  } catch {
    return false
  }
}

export const deviceIdOf = (publicKey: string): string => 'dev_' + createHash('sha256').update(publicKey, 'utf8').digest('hex').slice(0, 24)

/** the nonce of the licence check whose answer this device hands to the gateway (fits the licence service's NONCE_RE) */
export const bindingNonce = (publicKey: string): string => createHash('sha256').update('appbuilder-gateway-device\n' + publicKey, 'utf8').digest('base64url')

export interface SignInput {
  /** the gateway's address as the product has it (https, no trailing slash) */
  audience: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** the path with its query, exactly as sent, e.g. /v1/account */
  uri: string
  /** the body exactly as sent ('' for none) */
  body: string | Uint8Array
  nowMs?: number
  nonce?: string
}

export const signedText = (audience: string, method: string, uri: string, time: string, nonce: string, body: string | Uint8Array): string =>
  ['appbuilder-gateway-v1', audience, method, uri, time, nonce, createHash('sha256').update(body).digest('hex')].join('\n')

/** the four headers of a signed request */
export function signRequest(key: DeviceKey, i: SignInput): Record<string, string> {
  if (!i.uri.startsWith('/')) throw new Error('The path of a gateway request starts with /.')
  const time = String(Math.floor((i.nowMs ?? Date.now()) / 1000))
  const nonce = i.nonce ?? randomBytes(18).toString('base64url')
  const signature = sign(null, Buffer.from(signedText(i.audience, i.method, i.uri, time, nonce, i.body), 'utf8'), privateOf(key)).toString('base64url')
  return { 'X-Ab-Device': deviceIdOf(key.publicKey), 'X-Ab-Time': time, 'X-Ab-Nonce': nonce, 'X-Ab-Signature': signature }
}
