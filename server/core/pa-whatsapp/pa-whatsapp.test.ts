/**
 * PA Studio, WhatsApp Business (official API), without a database or a network: reading Meta's deliveries (samples.ts,
 * one of them Meta's own verbatim), the signature, the send rule and its words, Meta's answers.
 */
import { describe, expect, it } from 'vitest'
import { signMeta, verifyMetaSignature } from '../whatsapp/webhook.ts'
import { nextStatus, parseDelivery } from './parse.ts'
import { costNote, sendRule } from './service.ts'
import { connectionFor, placeholders, sentOf, templatesOf } from './client.ts'
import { INCOMING_BUTTON_AND_REPLY, INCOMING_IMAGE, INCOMING_TEXT, OTHER_NUMBER, SAMPLE_PHONE_NUMBER_ID, STATUS_DELIVERED, STATUS_FAILED } from './samples.ts'

describe('reading a delivery', () => {
  it("reads Meta's own sample: who wrote, the name, the text, when", () => {
    const p = parseDelivery(INCOMING_TEXT, SAMPLE_PHONE_NUMBER_ID)
    expect(p.ignored).toBe(0)
    expect(p.messages).toEqual([{
      id: 'wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=', from: '16505551234', name: 'Sheena Nelson', type: 'text',
      text: 'Does it come in another color?', mediaId: '', replyTo: '', at: new Date(1749416383 * 1000),
    }])
  })
  it('a photo shows its caption and keeps the media id; buttons, replies and unknown types read plainly', () => {
    expect(parseDelivery(INCOMING_IMAGE, SAMPLE_PHONE_NUMBER_ID).messages[0]).toMatchObject({ type: 'image', text: '[photo] Payment done', mediaId: '1234567890', name: 'Ramesh' })
    const m = parseDelivery(INCOMING_BUTTON_AND_REPLY, SAMPLE_PHONE_NUMBER_ID).messages
    expect(m.map((x) => x.text)).toEqual(['Paid', 'Call me', '[a message WhatsApp does not show here; open WhatsApp on your phone]'])
    expect(m[0].replyTo).toBe('wamid.OUT0001')
  })
  it('statuses: delivered with its pricing category, failed with the reason', () => {
    expect(parseDelivery(STATUS_DELIVERED, SAMPLE_PHONE_NUMBER_ID).statuses[0]).toMatchObject({ id: 'wamid.OUT0001', status: 'delivered', category: 'utility', error: null })
    expect(parseDelivery(STATUS_FAILED, SAMPLE_PHONE_NUMBER_ID).statuses[0]).toMatchObject({ status: 'failed', error: { code: '131026', text: 'Message Undeliverable.' } })
  })
  it("another number of the same app, other objects and junk are ignored, never guessed at", () => {
    expect(parseDelivery(OTHER_NUMBER, SAMPLE_PHONE_NUMBER_ID)).toEqual({ messages: [], statuses: [], ignored: 1 })
    expect(parseDelivery({ object: 'page', entry: [] }, SAMPLE_PHONE_NUMBER_ID).ignored).toBe(1)
    expect(parseDelivery('nonsense', SAMPLE_PHONE_NUMBER_ID).messages).toEqual([])
    const noFrom = JSON.parse(JSON.stringify(INCOMING_TEXT))
    delete noFrom.entry[0].changes[0].value.messages[0].from // Meta: some senders may come without a wa_id
    expect(parseDelivery(noFrom, SAMPLE_PHONE_NUMBER_ID)).toMatchObject({ messages: [], ignored: 1 })
  })
  it('a sent message only moves forward; failed always wins', () => {
    expect(nextStatus('accepted', 'delivered')).toBe('delivered')
    expect(nextStatus('read', 'delivered')).toBe('read')
    expect(nextStatus('read', 'failed')).toBe('failed')
    expect(nextStatus('failed', 'read')).toBe('failed')
  })
})

describe("Meta's signature", () => {
  const secret = '0123456789abcdef0123456789abcdef'
  const raw = Buffer.from(JSON.stringify(INCOMING_TEXT))
  it('is checked on the exact bytes with the app secret', () => {
    expect(verifyMetaSignature(secret, signMeta(secret, raw), raw)).toBe(true)
    expect(verifyMetaSignature(secret, signMeta(secret, raw), Buffer.from(raw.toString().replace('color', 'colour')))).toBe(false)
    expect(verifyMetaSignature(secret, signMeta('another-secret-another-secret-00', raw), raw)).toBe(false)
    expect(verifyMetaSignature(secret, undefined, raw)).toBe(false)
    expect(verifyMetaSignature('', signMeta(secret, raw), raw)).toBe(false)
  })
})

describe('the send rule', () => {
  it('free text only inside the 24-hour window', () => {
    expect(sendRule({ kind: 'text', windowOpen: true, optIn: null })).toBeNull()
    expect(sendRule({ kind: 'text', windowOpen: false, optIn: 'opted_in' })).toMatch(/24 hours/)
  })
  it('a template must be approved, and outside the window needs a recorded opt-in', () => {
    expect(sendRule({ kind: 'template', windowOpen: false, optIn: 'opted_in', templateStatus: 'APPROVED' })).toBeNull()
    expect(sendRule({ kind: 'template', windowOpen: true, optIn: null, templateStatus: 'APPROVED' })).toBeNull()
    expect(sendRule({ kind: 'template', windowOpen: false, optIn: null, templateStatus: 'APPROVED' })).toMatch(/agreed/)
    expect(sendRule({ kind: 'template', windowOpen: false, optIn: 'opted_in', templateStatus: 'PENDING' })).toMatch(/not approved/)
  })
  it('STOP wins over everything', () => {
    expect(sendRule({ kind: 'text', windowOpen: true, optIn: 'opted_out' })).toMatch(/asked not to/)
    expect(sendRule({ kind: 'template', windowOpen: true, optIn: 'opted_out', templateStatus: 'APPROVED' })).toMatch(/asked not to/)
  })
  it('the cost words never promise a price', () => {
    expect(costNote('text', '')).toMatch(/1,000/)
    expect(costNote('template', 'MARKETING')).toMatch(/marketing template\. Meta charges/)
    expect(costNote('template', 'UTILITY')).not.toMatch(/₹|\d+\.\d/)
  })
})

describe("Meta's answers", () => {
  it('a send answer gives the message id; without one it is an error', () => {
    expect(sentOf({ messaging_product: 'whatsapp', contacts: [{ input: '+910000000002', wa_id: '910000000002' }], messages: [{ id: 'wamid.X' }] })).toEqual({ id: 'wamid.X', waId: '910000000002' })
    expect(() => sentOf({})).toThrow(/without a message id/)
  })
  it('templates: name, language, status, category, body and its places', () => {
    const t = templatesOf({ data: [{ name: 'payment_reminder', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello {{1}}, {{2}} is due. Pay to {{3}}. Thanks {{1}}' }] }, { language: 'hi' }] })
    expect(t).toEqual([{ name: 'payment_reminder', language: 'en', status: 'APPROVED', category: 'UTILITY', body: 'Hello {{1}}, {{2}} is due. Pay to {{3}}. Thanks {{1}}', params: 3 }])
    expect(placeholders('no places')).toBe(0)
  })
  it('the in-memory connection carries the secrets only in its secret part', () => {
    const c = connectionFor({ phoneNumberId: '1', businessAccountId: '2', defaultCountryCode: '91', apiVersion: '' }, { accessToken: 'EAAtoken', appSecret: 'a', verifyToken: 'v' })
    expect(JSON.stringify(c.settings)).not.toMatch(/EAAtoken/)
    expect(c.settings.apiVersion).toMatch(/^v\d+\.\d+$/)
  })
})
