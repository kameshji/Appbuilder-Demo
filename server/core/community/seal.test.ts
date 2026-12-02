import { describe, expect, it } from 'vitest'
import { deviceIdOf, newDeviceKey } from '../cloud/gateway-sign.ts'
import { NotOpened, boxKeyIsOf, boxKeyIsWhole, newBoxKey, newClientId, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey } from './seal.ts'

describe('sealing for the community', () => {
  it('a box key is 65 bytes, belongs to its private half, and is signed by its device and no other', () => {
    const device = newDeviceKey()
    const box = newBoxKey()
    expect(Buffer.from(box.publicKey, 'base64url')).toHaveLength(65)
    expect(box.publicKey).toMatch(/^B[A-Za-z0-9_-]{86}$/)
    expect(boxKeyIsWhole(box)).toBe(true)
    expect(boxKeyIsWhole({ publicKey: newBoxKey().publicKey, privateKey: box.privateKey })).toBe(false)
    const id = deviceIdOf(device.publicKey)
    const signature = signBoxKey(device, box.publicKey)
    expect(boxKeyIsOf({ id, publicKey: device.publicKey }, box.publicKey, signature)).toBe(true)
    // another box key, another device's signature, a device id that is not that key's
    expect(boxKeyIsOf({ id, publicKey: device.publicKey }, newBoxKey().publicKey, signature)).toBe(false)
    const other = newDeviceKey()
    expect(boxKeyIsOf({ id, publicKey: device.publicKey }, box.publicKey, signBoxKey(other, box.publicKey))).toBe(false)
    expect(boxKeyIsOf({ id: deviceIdOf(other.publicKey), publicKey: device.publicKey }, box.publicKey, signature)).toBe(false)
    expect(boxKeyIsOf({ id, publicKey: 'not a key' }, box.publicKey, signature)).toBe(false)
  })

  it('a conversation key sealed for a device opens only there, for that conversation and epoch, unchanged', () => {
    const box = newBoxKey()
    const key = newConversationKey()
    const place = { conversation: 'cnv_' + 'a'.repeat(24), epoch: 1, device: 'dev_' + 'b'.repeat(24) }
    const sealed = sealKey(key, box.publicKey, place)
    expect(sealed).toMatch(/^[A-Za-z0-9_-]{168}$/)
    expect(sealed).not.toContain(key.toString('base64url').slice(0, 20))
    expect(openKey(box, sealed, place).equals(key)).toBe(true)
    // sealed twice is not the same bytes
    expect(sealKey(key, box.publicKey, place)).not.toBe(sealed)
    expect(() => openKey(newBoxKey(), sealed, place)).toThrow(NotOpened)
    expect(() => openKey(box, sealed, { ...place, epoch: 2 })).toThrow(NotOpened)
    expect(() => openKey(box, sealed, { ...place, conversation: 'cnv_' + 'c'.repeat(24) })).toThrow(NotOpened)
    expect(() => openKey(box, sealed, { ...place, device: 'dev_' + 'c'.repeat(24) })).toThrow(NotOpened)
    const raw = Buffer.from(sealed, 'base64url')
    raw[90] = raw[90]! ^ 1
    expect(() => openKey(box, raw.toString('base64url'), place)).toThrow(NotOpened)
    expect(() => openKey(box, 'short', place)).toThrow(NotOpened)
  })

  it('a message opens only with the conversation key, in its conversation, from its sender, with its id, unchanged', () => {
    const key = newConversationKey()
    const place = { conversation: 'cnv_' + 'a'.repeat(24), sender: 'acc_' + 'b'.repeat(24), epoch: 1, clientId: newClientId() }
    expect(place.clientId).toMatch(/^[A-Za-z0-9_-]{20}$/)
    const sealed = sealMessage(key, place, { t: 'The stock app is ready. Namaste.' })
    expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('stock app')
    expect(openMessage(key, place, sealed)).toEqual({ t: 'The stock app is ready. Namaste.' })
    expect(sealMessage(key, place, { t: 'x' })).not.toBe(sealMessage(key, place, { t: 'x' }))
    expect(() => openMessage(newConversationKey(), place, sealed)).toThrow(NotOpened)
    for (const other of [{ conversation: 'cnv_' + 'c'.repeat(24) }, { sender: 'acc_' + 'c'.repeat(24) }, { epoch: 2 }, { clientId: newClientId() }]) {
      expect(() => openMessage(key, { ...place, ...other }, sealed), JSON.stringify(other)).toThrow(NotOpened)
    }
    const raw = Buffer.from(sealed, 'base64url')
    raw[raw.length - 20] = raw[raw.length - 20]! ^ 1
    expect(() => openMessage(key, place, raw.toString('base64url'))).toThrow(NotOpened)
    expect(() => openMessage(key, place, '')).toThrow(NotOpened)
  })
})
