/**
 * Webhook payloads for the tests of PA Studio's WhatsApp Business (official API). No real account was used.
 *
 * INCOMING_TEXT is Meta's own sample, copied verbatim from the messages webhook reference
 * (https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages.md, read on
 * 18 Dec 2026), including the newer user_id / from_user_id fields. The others follow the structure those reference
 * pages describe (statuses[] with id, status, timestamp, recipient_id, pricing and errors[] on failure; image with id
 * and caption; button with text and payload; interactive with button_reply), with values made up here. Numbers are
 * Meta's example numbers or +91 00000 0000x test numbers.
 */
export const SAMPLE_PHONE_NUMBER_ID = '106540352242922'

export const INCOMING_TEXT = {"object":"whatsapp_business_account","entry":[{"id":"102290129340398","changes":[{"value":{"messaging_product":"whatsapp","metadata":{"display_phone_number":"15550783881","phone_number_id":"106540352242922"},"contacts":[{"profile":{"name":"Sheena Nelson"},"wa_id":"16505551234","user_id":"US.13491208655302741918"}],"messages":[{"from":"16505551234","from_user_id":"US.13491208655302741918","id":"wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=","timestamp":"1749416383","type":"text","text":{"body":"Does it come in another color?"}}]},"field":"messages"}]}]}

const envelope = (value: Record<string, unknown>, phoneNumberId = SAMPLE_PHONE_NUMBER_ID) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '102290129340398', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550783881', phone_number_id: phoneNumberId }, ...value } }] }],
})

export const INCOMING_IMAGE = envelope({
  contacts: [{ profile: { name: 'Ramesh' }, wa_id: '910000000002' }],
  messages: [{ from: '910000000002', id: 'wamid.IMAGE0001', timestamp: '1765958400', type: 'image', image: { caption: 'Payment done', mime_type: 'image/jpeg', sha256: 'x', id: '1234567890' } }],
})

export const INCOMING_BUTTON_AND_REPLY = envelope({
  contacts: [{ profile: { name: 'Ramesh' }, wa_id: '910000000002' }],
  messages: [
    { from: '910000000002', id: 'wamid.BUTTON0001', timestamp: '1765958460', type: 'button', button: { text: 'Paid', payload: 'PAID' }, context: { from: '15550783881', id: 'wamid.OUT0001' } },
    { from: '910000000002', id: 'wamid.LIST0001', timestamp: '1765958470', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'b1', title: 'Call me' } } },
    { from: '910000000002', id: 'wamid.ODD0001', timestamp: '1765958480', type: 'unsupported', errors: [{ code: 131051, title: 'Message type unknown' }] },
  ],
})

export const STATUS_DELIVERED = envelope({
  statuses: [{ id: 'wamid.OUT0001', status: 'delivered', timestamp: '1765958500', recipient_id: '910000000002', pricing: { billable: true, pricing_model: 'PMP', category: 'utility', type: 'regular' } }],
})

export const STATUS_FAILED = envelope({
  statuses: [{ id: 'wamid.OUT0002', status: 'failed', timestamp: '1765958600', recipient_id: '910000000003', errors: [{ code: 131026, title: 'Message undeliverable', message: 'Message undeliverable', error_data: { details: 'Message Undeliverable.' } }] }],
})

/** the same app's other number: not ours */
export const OTHER_NUMBER = envelope({ messages: [{ from: '910000000002', id: 'wamid.OTHER', timestamp: '1765958400', type: 'text', text: { body: 'hi' } }] }, '999999999999999')
