/**
 * PA Studio, WhatsApp Business (official API): reading one webhook delivery from Meta into plain records
 * (docs/plan/whatsapp-cloud-api.md). Pure: no database, no network; tested with the sample payloads in samples.ts.
 *
 * Meta's envelope: { object: "whatsapp_business_account", entry: [{ id: <WABA id>, changes: [{ field: "messages",
 * value: { messaging_product, metadata: { display_phone_number, phone_number_id }, contacts: [{ profile: { name }, wa_id }],
 * messages: [...], statuses: [...] } }] }] }. Anything else in a delivery (other fields, other numbers of the same app,
 * unknown message types) is counted as ignored, never guessed at.
 */

export interface InboundMessage {
  /** Meta's message id (wamid...) */
  id: string
  /** the customer's WhatsApp number, digits only as Meta sends it (wa_id) */
  from: string
  /** the customer's profile name in WhatsApp (they choose it; it is not proof of who they are) */
  name: string
  /** text, button, interactive, image, document, audio, video, sticker, location, contacts, reaction, unsupported, ... */
  type: string
  /** what the owner reads: the text, a button's text, a caption, or a short description such as "[photo]" */
  text: string
  /** Meta's media id for a photo, document, voice note or video (downloading it is not built) */
  mediaId: string
  /** the message it answers, when the customer replied to a message (context.id) */
  replyTo: string
  at: Date
}

export interface StatusUpdate {
  /** Meta's id of a message we sent */
  id: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  recipient: string
  at: Date
  /** for failed: Meta's code and words */
  error: { code: string; text: string } | null
  /** pricing.category when Meta sends it (marketing, utility, authentication, service), for the owner's cost view */
  category: string
}

export interface ParsedDelivery {
  messages: InboundMessage[]
  statuses: StatusUpdate[]
  ignored: number
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown, max = 4096): string => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '')
const STATUSES = new Set(['sent', 'delivered', 'read', 'failed'])

const MEDIA: Record<string, string> = { image: 'photo', document: 'document', audio: 'voice note', video: 'video', sticker: 'sticker' }

/** the words the owner sees for one message, and the media id when there is one */
export function messageText(m: Record<string, unknown>): { text: string; mediaId: string } {
  const type = str(m.type, 40)
  if (type === 'text' && isObj(m.text)) return { text: str(m.text.body), mediaId: '' }
  if (type === 'button' && isObj(m.button)) return { text: str(m.button.text) || str(m.button.payload), mediaId: '' }
  if (type === 'interactive' && isObj(m.interactive)) {
    const i = m.interactive
    const r = isObj(i.button_reply) ? i.button_reply : isObj(i.list_reply) ? i.list_reply : null
    return { text: r ? str(r.title) : '[reply]', mediaId: '' }
  }
  if (MEDIA[type]) {
    const media = isObj(m[type]) ? (m[type] as Record<string, unknown>) : {}
    const caption = str(media.caption)
    const name = type === 'document' ? str(media.filename, 200) : ''
    const label = `[${MEDIA[type]}${name ? `: ${name}` : ''}]`
    return { text: caption ? `${label} ${caption}` : label, mediaId: str(media.id, 200) }
  }
  if (type === 'location' && isObj(m.location)) {
    const l = m.location
    const where = [str(l.name, 200), str(l.address, 300)].filter(Boolean).join(', ')
    return { text: `[location${where ? `: ${where}` : ''}] ${str(l.latitude, 30)},${str(l.longitude, 30)}`.trim(), mediaId: '' }
  }
  if (type === 'reaction' && isObj(m.reaction)) return { text: `[reaction ${str(m.reaction.emoji, 16) || 'removed'}]`, mediaId: '' }
  if (type === 'contacts') return { text: '[contact card]', mediaId: '' }
  if (type === 'order') return { text: '[order from your catalogue]', mediaId: '' }
  return { text: '[a message WhatsApp does not show here; open WhatsApp on your phone]', mediaId: '' }
}

/**
 * Reads one delivery. Only changes of field "messages" for `phoneNumberId` are taken (an app may have more numbers);
 * at most 1,000 messages and 1,000 statuses a delivery.
 */
export function parseDelivery(body: unknown, phoneNumberId: string): ParsedDelivery {
  const out: ParsedDelivery = { messages: [], statuses: [], ignored: 0 }
  if (!isObj(body) || body.object !== 'whatsapp_business_account') return { ...out, ignored: 1 }
  for (const entry of arr(body.entry).slice(0, 100)) {
    if (!isObj(entry)) continue
    for (const change of arr(entry.changes).slice(0, 100)) {
      if (!isObj(change) || !isObj(change.value) || change.field !== 'messages') { out.ignored++; continue }
      const v = change.value
      if (!isObj(v.metadata) || str(v.metadata.phone_number_id, 40) !== phoneNumberId) { out.ignored++; continue }
      const names = new Map<string, string>()
      for (const c of arr(v.contacts)) if (isObj(c) && isObj(c.profile)) names.set(str(c.wa_id, 20), str(c.profile.name, 100))
      for (const m of arr(v.messages).slice(0, 1000)) {
        if (!isObj(m) || !str(m.id) || !/^\d{6,15}$/.test(str(m.from, 20))) { out.ignored++; continue }
        const at = new Date(Number(m.timestamp) * 1000)
        if (Number.isNaN(at.getTime())) { out.ignored++; continue }
        const t = messageText(m)
        out.messages.push({
          id: str(m.id, 200), from: str(m.from, 20), name: names.get(str(m.from, 20)) ?? '', type: str(m.type, 40) || 'unknown',
          text: t.text, mediaId: t.mediaId, replyTo: isObj(m.context) ? str(m.context.id, 200) : '', at,
        })
      }
      for (const s of arr(v.statuses).slice(0, 1000)) {
        if (!isObj(s) || !str(s.id) || !STATUSES.has(str(s.status))) { out.ignored++; continue }
        const at = new Date(Number(s.timestamp) * 1000)
        if (Number.isNaN(at.getTime())) { out.ignored++; continue }
        const e0 = arr(s.errors)[0]
        out.statuses.push({
          id: str(s.id, 200), status: str(s.status) as StatusUpdate['status'], recipient: str(s.recipient_id, 20), at,
          error: isObj(e0) ? { code: str(e0.code, 20) || 'error', text: (isObj(e0.error_data) ? str(e0.error_data.details, 300) : '') || str(e0.title, 300) || str(e0.message, 300) || 'failed' } : null,
          category: isObj(s.pricing) ? str(s.pricing.category, 30) : '',
        })
      }
    }
  }
  return out
}

/** the order of a sent message's states; a later state never goes back, failed always wins */
const RANK: Record<string, number> = { sending: 0, accepted: 1, sent: 2, delivered: 3, read: 4 }
export function nextStatus(current: string, incoming: string): string {
  if (current === 'failed') return 'failed'
  if (incoming === 'failed') return 'failed'
  return (RANK[incoming] ?? -1) > (RANK[current] ?? -1) ? incoming : current
}
