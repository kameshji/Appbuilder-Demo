/**
 * PA Studio, the community on the phone (C7 part 2): the sealing is written twice, here (seal.ts) and in the Android
 * app (phone/android: CommunitySeal.java). Both must read what the other writes.
 *  - phone/android/app/src/test/resources/community-vectors.json holds things sealed by seal.ts with the keys to open
 *    them. The Android tests open them. This test checks that the file still opens with seal.ts (so a change of the
 *    format here is noticed), and writes the file anew with PHONE_VECTORS_WRITE=1.
 *  - phone/android/app/build/community-from-java.json, when the Android tests have run, holds things sealed by the
 *    Java code. This test opens them with seal.ts. Without that file the check is skipped and says so.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { deviceIdOf, newDeviceKey } from '../cloud/gateway-sign.ts'
import { boxKeyIsOf, boxKeyIsWhole, newBoxKey, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey } from './seal.ts'

const root = path.resolve(import.meta.dirname, '..', '..', '..')
const FILE = path.join(root, 'phone', 'android', 'app', 'src', 'test', 'resources', 'community-vectors.json')
const FROM_JAVA = path.join(root, 'phone', 'android', 'app', 'build', 'community-from-java.json')
const CONV = 'cnv_0123456789abcdef01234567'

interface Vectors {
  note: string
  device: { id: string; publicKey: string }
  box: { publicKey: string; privateKey: string; signature: string }
  conversation: string
  key: { epoch: number; value: string; sealedForBox: string }
  messages: { sender: string; epoch: number; clientId: string; sealed: string; content: unknown }[]
}

function make(): Vectors {
  const device = newDeviceKey()
  const id = deviceIdOf(device.publicKey)
  const box = newBoxKey()
  const key = newConversationKey()
  const contents: unknown[] = [{ t: 'Hello from the computer' }, { t: 'Ünïcödé, emoji 🙂 and a "quote"\nand a second line' }, { t: 'Task: Send the list', task: { title: 'Send the list', details: 'For March', due: '2027-01-15T00:00:00.000Z' } }]
  return {
    note: 'Made by server/core/community/phone-vectors.test.ts with PHONE_VECTORS_WRITE=1. Test values only: these keys protect nothing.',
    device: { id, publicKey: device.publicKey },
    box: { publicKey: box.publicKey, privateKey: box.privateKey, signature: signBoxKey(device, box.publicKey) },
    conversation: CONV,
    key: { epoch: 3, value: key.toString('base64url'), sealedForBox: sealKey(key, box.publicKey, { conversation: CONV, epoch: 3, device: id }) },
    messages: contents.map((content, i) => {
      const p = { conversation: CONV, sender: `acc_${String(i).padStart(24, '0')}`, epoch: 3, clientId: `client-id-number-${i}` }
      return { ...p, sealed: sealMessage(key, p, content), content }
    }),
  }
}

describe('the sealing on the computer and on the phone read each other', () => {
  it('the vectors the Android tests open are still what seal.ts makes and opens', () => {
    if (process.env.PHONE_VECTORS_WRITE === '1') {
      fs.mkdirSync(path.dirname(FILE), { recursive: true })
      fs.writeFileSync(FILE, JSON.stringify(make(), null, 2) + '\n')
    }
    const v = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Vectors
    expect(boxKeyIsWhole(v.box)).toBe(true)
    expect(boxKeyIsOf(v.device, v.box.publicKey, v.box.signature)).toBe(true)
    const key = openKey(v.box, v.key.sealedForBox, { conversation: v.conversation, epoch: v.key.epoch, device: v.device.id })
    expect(key.toString('base64url')).toBe(v.key.value)
    for (const m of v.messages) expect(openMessage(key, { conversation: v.conversation, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.sealed)).toEqual(m.content)
    expect(v.messages).toHaveLength(3)
  })

  it.skipIf(!fs.existsSync(FROM_JAVA))('what the Android code sealed opens here (run the Android unit tests first)', () => {
    // { device: { id, publicKey }, box: { publicKey, signature }, forBox: { publicKey, privateKey }, conversation, key: { epoch, value, sealedForBox }, messages: [...] }
    const j = JSON.parse(fs.readFileSync(FROM_JAVA, 'utf8')) as Omit<Vectors, 'box' | 'note'> & { box: { publicKey: string; signature: string }; forBox: { publicKey: string; privateKey: string } }
    // the phone's own box key carries the phone's signature
    expect(boxKeyIsOf(j.device, j.box.publicKey, j.box.signature)).toBe(true)
    // a conversation key the phone sealed for a box key of the computer's kind
    const key = openKey(j.forBox, j.key.sealedForBox, { conversation: j.conversation, epoch: j.key.epoch, device: j.device.id })
    expect(key.toString('base64url')).toBe(j.key.value)
    expect(j.messages.length).toBeGreaterThan(0)
    for (const m of j.messages) expect(openMessage(key, { conversation: j.conversation, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.sealed)).toEqual(m.content)
  })
})
