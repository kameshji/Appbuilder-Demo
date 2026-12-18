/**
 * PA Studio, WhatsApp Business (official API): settings, incoming messages, conversations per customer, and sending
 * with the owner's approval (docs/plan/whatsapp-cloud-api.md; routes in index.ts).
 *
 * Settings: the ids in the suite's ab_whatsapp_settings under "pa.config"; the access token, app secret and verify
 * token in the same record, sealed with the workspace key (services.secrets, AES-256-GCM), never sent to the page,
 * never logged. Off until the owner has entered them and switched it on.
 *
 * Incoming (ingest): Meta's signature is checked on the exact bytes (X-Hub-Signature-256, HMAC-SHA256 with the app
 * secret), each signature is taken once (replay marks of the suite), then the suite's own handler runs (STOP / START
 * keywords, the 24-hour window marks) and the messages are kept here with their text, matched to a customer of the books
 * by phone number.
 *
 * Sending: two steps. prepare() checks everything and keeps a draft for 5 minutes; the page shows the owner the number,
 * the exact text and what it may cost, and only confirm(draft id) sends. Free text only inside the 24-hour window (the
 * customer wrote in the last 24 hours); outside it only an approved template, and only to a number with a recorded
 * opt-in. A number that sent STOP gets nothing. Nothing else in PA Studio (assistant, flows, the phone) calls confirm().
 */
import { createHash, randomBytes } from 'node:crypto'
import type { CoreServices } from '../services.ts'
import type { SqlDb } from '../contracts.ts'
import { HttpError } from '../contracts.ts'
import { OutboundError } from '../actions/outbound.ts'
import { rowUid } from '../util.ts'
import { API_VERSION } from '../whatsapp/graph.ts'
import { PhoneError, graphNumber, normalizePhone, validCountryCode } from '../whatsapp/phone.ts'
import { T, getOptIn, getSetting, putSetting, recordOptIn, WINDOW_MS } from '../whatsapp/store.ts'
import { processDelivery, verifyMetaSignature } from '../whatsapp/webhook.ts'
import { PA_API_VERSION, cloudFor, connectionFor, placeholders, type WaConfig, type WaSecret, type WaTemplate } from './client.ts'
import { nextStatus, parseDelivery } from './parse.ts'

export const CONFIG_KEY = 'pa.config'
export const DRAFT_MS = 5 * 60_000
export const TEXT_MAX = 4096
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const invalid = (message: string, field?: string) => new HttpError(422, 'invalid', message, field)

interface Stored extends WaConfig { on: boolean; sealed: string; displayNumber: string; verifiedName: string; changedOn: string }

/** what the page may see: no token, no app secret, no verify token */
export interface WaView {
  configured: boolean
  on: boolean
  phoneNumberId: string
  businessAccountId: string
  defaultCountryCode: string
  apiVersion: string
  hasToken: boolean
  hasAppSecret: boolean
  hasVerifyToken: boolean
  displayNumber: string
  verifiedName: string
  /** where Meta sends messages, on this server (reached through a relay or a tunnel; see the design note) */
  hookPath: string
}

async function stored(db: SqlDb): Promise<Stored | null> {
  const v = await getSetting<Stored>(db, CONFIG_KEY)
  return isObj(v) ? v : null
}
function secretOf(services: CoreServices, s: Stored | null): WaSecret {
  if (!s?.sealed) return { accessToken: '', appSecret: '', verifyToken: '' }
  try {
    const o = JSON.parse(services.secrets.decrypt(s.sealed)) as Partial<WaSecret>
    return { accessToken: String(o.accessToken ?? ''), appSecret: String(o.appSecret ?? ''), verifyToken: String(o.verifyToken ?? '') }
  } catch {
    throw new HttpError(422, 'invalid', 'The stored WhatsApp token cannot be read (the workspace\'s secret key changed). Enter the token and app secret again in Settings, WhatsApp Business.')
  }
}
const ready = (s: Stored | null, k: WaSecret) => !!s && !!s.phoneNumberId && !!s.businessAccountId && !!k.accessToken && !!k.appSecret

export function viewOf(s: Stored | null, k: WaSecret): WaView {
  return {
    configured: ready(s, k), on: !!s?.on && ready(s, k),
    phoneNumberId: s?.phoneNumberId ?? '', businessAccountId: s?.businessAccountId ?? '', defaultCountryCode: s?.defaultCountryCode || '91', apiVersion: s?.apiVersion || PA_API_VERSION,
    hasToken: !!k.accessToken, hasAppSecret: !!k.appSecret, hasVerifyToken: !!k.verifyToken,
    displayNumber: s?.displayNumber ?? '', verifiedName: s?.verifiedName ?? '', hookPath: '/api/v1/personal/whatsapp/hook',
  }
}

export async function readView(services: CoreServices, db: SqlDb): Promise<WaView> {
  const s = await stored(db)
  return viewOf(s, secretOf(services, s))
}

const ID = /^\d{5,25}$/
/**
 * Saves the settings. The three secrets are replaced only when given (an empty field keeps the stored one), so the page
 * never needs to hold them. `on` needs everything in place.
 */
export async function saveConfig(services: CoreServices, db: SqlDb, b: Record<string, unknown>): Promise<WaView> {
  const cur = await stored(db)
  const old = secretOf(services, cur)
  const text = (k: string, max = 400) => (typeof b[k] === 'string' ? (b[k] as string).trim().slice(0, max) : undefined)
  const phoneNumberId = text('phoneNumberId', 40) ?? cur?.phoneNumberId ?? ''
  const businessAccountId = text('businessAccountId', 40) ?? cur?.businessAccountId ?? ''
  const defaultCountryCode = text('defaultCountryCode', 4) ?? cur?.defaultCountryCode ?? '91'
  const apiVersion = text('apiVersion', 8) || cur?.apiVersion || PA_API_VERSION
  if (phoneNumberId && !ID.test(phoneNumberId)) throw invalid('The phone number ID is the long number Meta shows under API Setup (digits only), not the phone number itself.', 'phoneNumberId')
  if (businessAccountId && !ID.test(businessAccountId)) throw invalid('The WhatsApp Business Account ID is digits only (Meta shows it under API Setup).', 'businessAccountId')
  if (!validCountryCode(defaultCountryCode)) throw invalid('The country code is 1 to 3 digits, for example 91.', 'defaultCountryCode')
  if (!API_VERSION.test(apiVersion)) throw invalid('The API version looks like v21.0.', 'apiVersion')
  const k: WaSecret = {
    accessToken: text('accessToken', 1000) || old.accessToken,
    appSecret: text('appSecret', 200) || old.appSecret,
    verifyToken: text('verifyToken', 200) || old.verifyToken,
  }
  if (k.accessToken && !/^[A-Za-z0-9_\-.|]{20,1000}$/.test(k.accessToken)) throw invalid('This does not look like a Meta access token (it is one long line of letters and digits, usually starting with EAA).', 'accessToken')
  if (k.appSecret && !/^[0-9a-f]{32}$/i.test(k.appSecret)) throw invalid('The app secret is 32 letters and digits (Meta app, App settings, Basic, App secret).', 'appSecret')
  if (k.verifyToken && !/^[A-Za-z0-9_-]{12,200}$/.test(k.verifyToken)) throw invalid('The verify token is a word you choose: 12 or more letters, digits, - or _.', 'verifyToken')
  const next: Stored = {
    phoneNumberId, businessAccountId, defaultCountryCode, apiVersion,
    on: b.on === undefined ? !!cur?.on : b.on === true,
    sealed: k.accessToken || k.appSecret || k.verifyToken ? services.secrets.encrypt(JSON.stringify(k)) : '',
    displayNumber: phoneNumberId === cur?.phoneNumberId ? cur?.displayNumber ?? '' : '',
    verifiedName: phoneNumberId === cur?.phoneNumberId ? cur?.verifiedName ?? '' : '',
    changedOn: new Date().toISOString(),
  }
  if (next.on && !ready(next, k)) throw invalid('Enter the phone number ID, the WhatsApp Business Account ID, the access token and the app secret before switching it on.', 'on')
  await putSetting(db, CONFIG_KEY, next)
  return viewOf(next, k)
}

/** the word Meta's handshake must bring (empty until set) */
export async function verifyTokenFor(services: CoreServices, db: SqlDb): Promise<string> {
  return secretOf(services, await stored(db)).verifyToken
}

/** removes the settings and the sealed secrets (the conversations stay until the owner deletes them) */
export async function forget(db: SqlDb): Promise<void> {
  await db.exec(`DELETE FROM ${T('ab_whatsapp_settings')} WHERE k = $1`, [CONFIG_KEY])
}

async function live(services: CoreServices, db: SqlDb, needOn = true): Promise<{ s: Stored; k: WaSecret }> {
  const s = await stored(db)
  const k = secretOf(services, s)
  if (!s || !ready(s, k)) throw new HttpError(409, 'conflict', 'WhatsApp Business (official API) is not set up. Open Settings, WhatsApp Business.')
  if (needOn && !s.on) throw new HttpError(409, 'conflict', 'WhatsApp Business (official API) is switched off in Settings, WhatsApp Business.')
  return { s, k }
}

const outbound = (e: unknown): never => {
  if (e instanceof OutboundError) throw new HttpError(e.code === 'rate_limited' ? 429 : 422, e.code === 'rate_limited' ? 'rate_limited' : 'invalid', e.message)
  throw e
}

/** asks Meta for the number's name and quality (a check that the token and ids work); keeps the display number */
export async function testConnection(services: CoreServices, db: SqlDb): Promise<{ displayNumber: string; verifiedName: string; quality: string }> {
  const { s, k } = await live(services, db, false)
  const n = await cloudFor(s, k).number().catch(outbound)
  await putSetting(db, CONFIG_KEY, { ...s, displayNumber: n.displayNumber, verifiedName: n.verifiedName })
  return n
}

let templateCache: { key: string; at: number; list: WaTemplate[] } | null = null
/** the account's templates (approved first); cached 5 minutes, `fresh` asks Meta again */
export async function templates(services: CoreServices, db: SqlDb, fresh = false): Promise<WaTemplate[]> {
  const { s, k } = await live(services, db, false)
  const key = `${s.businessAccountId}:${sha(k.accessToken).slice(0, 12)}`
  if (!fresh && templateCache?.key === key && Date.now() - templateCache.at < 5 * 60_000) return templateCache.list
  const list = (await cloudFor(s, k).templates().catch(outbound)).sort((a, b) => Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') || a.name.localeCompare(b.name))
  templateCache = { key, at: Date.now(), list }
  return list
}
export const clearTemplateCache = () => { templateCache = null }

/* ------------------------------------------------------------------ incoming */

/** the customers of the books whose phone number is this number */
async function partyFor(db: SqlDb, phone: string, cc: string): Promise<{ id: string; name: string } | null> {
  const rows = await db.query<{ id: string; name: string; phone: string }>(`SELECT id, name, phone FROM ${T('ab_gst_parties')} WHERE phone <> '' AND active ORDER BY role = 'supplier', id`).catch(() => [])
  for (const r of rows) {
    try {
      if (normalizePhone(r.phone, cc) === phone) return { id: r.id, name: r.name }
    } catch { /* a number that does not normalise matches nothing */ }
  }
  return null
}

export interface IngestOutcome { accepted: boolean; duplicate?: boolean; messages: number; statuses: number; ignored: number; optedOut: number }

/**
 * One delivery from Meta, as the bytes arrived (from the webhook route, or later from a relay). Throws 401 for a
 * missing or wrong signature, 409 when switched off.
 */
export async function ingest(services: CoreServices, db: SqlDb, raw: Buffer, signature: string | undefined, env = 'default'): Promise<IngestOutcome> {
  const { s, k } = await live(services, db)
  if (!verifyMetaSignature(k.appSecret, signature, raw)) throw new HttpError(401, 'unauthenticated', 'The signature does not match.')
  const fresh = await db.query(`INSERT INTO ${T('ab_whatsapp_hook_seen')} (sig_hash, connection_id, seen_on) VALUES ($1, 'pa-whatsapp', now()) ON CONFLICT DO NOTHING RETURNING sig_hash`, [sha(String(signature).toLowerCase())])
  if (!fresh.length) return { accepted: true, duplicate: true, messages: 0, statuses: 0, ignored: 0, optedOut: 0 }
  let body: unknown
  try {
    body = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid', 'The body is not valid JSON.')
  }
  // the suite's handler: STOP / START keywords, the window marks, its message log without text
  const suite = await processDelivery(services, env, connectionFor(s, k), body)
  const p = parseDelivery(body, s.phoneNumberId)
  let messages = 0
  for (const m of p.messages) {
    let phone: string
    try { phone = normalizePhone(`+${m.from}`, undefined) } catch { continue }
    const party = await partyFor(db, phone, s.defaultCountryCode)
    const r = await db.query(
      `INSERT INTO ${T('ab_pa_wa_messages')} (id, direction, phone, name, party_id, kind, body, media_id, status, provider_id, reply_to, at)
       VALUES ($1, 'in', $2, $3, $4, $5, $6, $7, 'received', $8, $9, $10) ON CONFLICT (provider_id) WHERE provider_id IS NOT NULL DO NOTHING RETURNING id`,
      [`pwm_${rowUid().replace(/-/g, '').slice(-20)}`, phone, m.name, party?.id ?? null, m.type, m.text, m.mediaId, m.id, m.replyTo || null, m.at],
    )
    messages += r.length
  }
  let statuses = 0
  for (const x of p.statuses) {
    const row = (await db.query<{ id: string; status: string }>(`SELECT id, status FROM ${T('ab_pa_wa_messages')} WHERE provider_id = $1 AND direction = 'out'`, [x.id]))[0]
    if (!row) continue
    const st = nextStatus(row.status, x.status)
    await db.exec(`UPDATE ${T('ab_pa_wa_messages')} SET status = $2, error = COALESCE($3, error), category = COALESCE(NULLIF($4, ''), category), modified_on = now() WHERE id = $1`, [row.id, st, x.error ? `${x.error.text} (Meta error ${x.error.code})`.slice(0, 500) : null, x.category])
    statuses++
  }
  return { accepted: true, messages, statuses, ignored: p.ignored, optedOut: suite.optedOut }
}

/* ------------------------------------------------------------------ conversations */

export interface Thread {
  phone: string
  name: string
  partyId: string | null
  partyName: string | null
  lastText: string
  lastDirection: 'in' | 'out'
  lastAt: string
  unread: number
  /** until when free text may be sent (24 hours after the customer's last message), or null */
  windowUntil: string | null
  optIn: 'opted_in' | 'opted_out' | null
}

export async function threads(db: SqlDb, now = Date.now()): Promise<Thread[]> {
  const rows = await db.query<Record<string, unknown>>(`
    WITH last AS (SELECT DISTINCT ON (phone) phone, body, direction, at FROM ${T('ab_pa_wa_messages')} ORDER BY phone, at DESC),
         agg AS (SELECT phone, count(*) FILTER (WHERE direction = 'in' AND NOT seen)::int AS unread, max(at) FILTER (WHERE direction = 'in') AS last_in,
                        (array_agg(name ORDER BY at DESC) FILTER (WHERE direction = 'in' AND name <> ''))[1] AS name,
                        (array_agg(party_id ORDER BY at DESC) FILTER (WHERE party_id IS NOT NULL))[1] AS party_id
                 FROM ${T('ab_pa_wa_messages')} GROUP BY phone)
    SELECT l.phone, l.body, l.direction, l.at, a.unread, a.last_in, a.name, a.party_id, p.name AS party_name, o.status AS opt
    FROM last l JOIN agg a USING (phone)
    LEFT JOIN ${T('ab_gst_parties')} p ON p.id = a.party_id
    LEFT JOIN ${T('ab_whatsapp_optins')} o ON o.phone = l.phone
    ORDER BY l.at DESC LIMIT 500`)
  return rows.map((r) => {
    const lastIn = r.last_in ? new Date(r.last_in as string).getTime() : 0
    return {
      phone: String(r.phone), name: String(r.name ?? ''), partyId: (r.party_id as string) ?? null, partyName: (r.party_name as string) ?? null,
      lastText: String(r.body ?? '').slice(0, 140), lastDirection: r.direction === 'out' ? 'out' : 'in', lastAt: new Date(r.at as string).toISOString(),
      unread: Number(r.unread ?? 0), windowUntil: lastIn && now - lastIn < WINDOW_MS ? new Date(lastIn + WINDOW_MS).toISOString() : null,
      optIn: r.opt === 'opted_in' || r.opt === 'opted_out' ? r.opt : null,
    }
  })
}

export interface Message { id: string; direction: 'in' | 'out'; kind: string; text: string; template: string | null; status: string; error: string | null; at: string; hasMedia: boolean }
export async function conversation(db: SqlDb, phone: string): Promise<Message[]> {
  const rows = await db.query<Record<string, unknown>>(`SELECT * FROM (SELECT * FROM ${T('ab_pa_wa_messages')} WHERE phone = $1 ORDER BY at DESC LIMIT 300) x ORDER BY at`, [phone])
  return rows.map((r) => ({
    id: String(r.id), direction: r.direction === 'out' ? 'out' : 'in', kind: String(r.kind), text: String(r.body ?? ''), template: (r.template as string) ?? null,
    status: String(r.status), error: (r.error as string) ?? null, at: new Date(r.at as string).toISOString(), hasMedia: !!r.media_id,
  }))
}
export async function markSeen(db: SqlDb, phone: string): Promise<void> {
  await db.exec(`UPDATE ${T('ab_pa_wa_messages')} SET seen = true WHERE phone = $1 AND direction = 'in' AND NOT seen`, [phone])
}
export async function deleteConversation(db: SqlDb, phone: string): Promise<number> {
  return (await db.exec(`DELETE FROM ${T('ab_pa_wa_messages')} WHERE phone = $1`, [phone])).affectedRows
}
/** customers matched later (a phone number added to a customer after they wrote) */
export async function rematch(db: SqlDb, cc: string): Promise<void> {
  const open = await db.query<{ phone: string }>(`SELECT DISTINCT phone FROM ${T('ab_pa_wa_messages')} WHERE party_id IS NULL LIMIT 200`)
  for (const o of open) {
    const p = await partyFor(db, o.phone, cc)
    if (p) await db.exec(`UPDATE ${T('ab_pa_wa_messages')} SET party_id = $2 WHERE phone = $1 AND party_id IS NULL`, [o.phone, p.id])
  }
}
export async function unreadCount(db: SqlDb): Promise<number> {
  return Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${T('ab_pa_wa_messages')} WHERE direction = 'in' AND NOT seen`))[0]?.n ?? 0)
}

/* ------------------------------------------------------------------ opt-in */

/** the owner records that a customer agreed to get messages on WhatsApp (needed for templates), or that they said no */
export async function recordConsent(services: CoreServices, db: SqlDb, userId: string, b: Record<string, unknown>): Promise<{ phone: string; status: string }> {
  const s = await stored(db)
  const phone = phoneOf(b.phone, s?.defaultCountryCode || '91')
  const status = b.status === 'opted_out' ? 'opted_out' : 'opted_in'
  const r = await recordOptIn(db, { phone, status, source: 'administrator', by: userId, evidence: String(b.evidence ?? ''), connectionId: 'pa-whatsapp' })
  return { phone: r.phone, status: r.status }
}

/* ------------------------------------------------------------------ sending */

function phoneOf(v: unknown, cc: string): string {
  try {
    return normalizePhone(v, cc)
  } catch (e) {
    throw invalid(e instanceof PhoneError ? e.message : 'The phone number is not valid.', 'to')
  }
}

export interface Draft {
  id: string
  to: string
  kind: 'text' | 'template'
  /** exactly what the customer will read (for a template: its body with the values filled in) */
  preview: string
  text?: string
  template?: { name: string; language: string; category: string; body: string[] }
  /** plain words on what Meta may charge; never a price promise */
  cost: string
  customer: string | null
  expiresAt: string
}
interface HeldDraft extends Draft { userId: string; hash: string; at: number }
const drafts = new Map<string, HeldDraft>()
const sweep = (now: number) => { for (const [id, d] of drafts) if (now - d.at > DRAFT_MS) drafts.delete(id) }

export async function lastInboundAt(db: SqlDb, phone: string): Promise<number> {
  const r = await db.query<{ at: string | null }>(`SELECT max(at) AS at FROM ${T('ab_pa_wa_messages')} WHERE phone = $1 AND direction = 'in'`, [phone])
  return r[0]?.at ? new Date(r[0].at).getTime() : 0
}

/** the rule, apart from the database: may this message go to this number now? a reason when not */
export function sendRule(o: { kind: 'text' | 'template'; windowOpen: boolean; optIn: 'opted_in' | 'opted_out' | null; templateStatus?: string }): string | null {
  if (o.optIn === 'opted_out') return 'This customer asked not to get WhatsApp messages from you (they sent STOP or you recorded a no). Nothing can be sent.'
  if (o.kind === 'text') return o.windowOpen ? null : 'The customer has not written to you in the last 24 hours, so WhatsApp allows only an approved template now. Pick a template.'
  if (o.templateStatus !== 'APPROVED') return 'This template is not approved by Meta (yet). Only approved templates can be sent.'
  if (o.optIn !== 'opted_in' && !o.windowOpen) return 'WhatsApp asks businesses to message only people who agreed to it. Record that this customer agreed (Settings of the conversation) before sending a template.'
  return null
}

/**
 * Plain words on what Meta may charge (Meta's pricing page, as read on 18 Dec 2026): since 1 Oct 2026 replies inside the
 * 24-hour window are charged after 1,000 free a month per number, and utility templates are charged inside the window too.
 * Never a price: the rates are Meta's and change.
 */
export function costNote(kind: 'text' | 'template', category: string): string {
  if (kind === 'text') return 'A reply inside the 24-hour window. Meta gives 1,000 such replies a month free per number; after that each is charged.'
  const c = category.toLowerCase() || 'template'
  return `A ${c} template. Meta charges each delivered ${c} message to your WhatsApp Business account at its rate for India.`
}

/** step one: everything checked, nothing sent; the draft is kept 5 minutes for this person only */
export async function prepare(services: CoreServices, db: SqlDb, userId: string, b: Record<string, unknown>, now = Date.now()): Promise<Draft> {
  const { s } = await live(services, db)
  sweep(now)
  const to = phoneOf(b.to, s.defaultCountryCode)
  const optIn = (await getOptIn(db, to))?.status ?? null
  const last = await lastInboundAt(db, to)
  const windowOpen = !!last && now - last < WINDOW_MS
  const party = await partyFor(db, to, s.defaultCountryCode)
  let d: Omit<Draft, 'id' | 'expiresAt'>
  if (typeof b.template === 'string' && b.template) {
    const language = typeof b.language === 'string' && b.language ? b.language : 'en'
    const list = await templates(services, db)
    const t = list.find((x) => x.name === b.template && x.language === language)
    if (!t) throw invalid('This template is not in your WhatsApp Business account in that language. Refresh the list.', 'template')
    const why = sendRule({ kind: 'template', windowOpen, optIn, templateStatus: t.status })
    if (why) throw new HttpError(409, 'denied', why)
    const values = (Array.isArray(b.params) ? b.params : []).map((v) => String(v ?? '').trim())
    if (values.length !== placeholders(t.body)) throw invalid(`This template needs ${placeholders(t.body)} value(s); ${values.length} given.`, 'params')
    if (values.some((v) => !v || v.length > 1024 || /[\n\t]| {5,}/.test(v))) throw invalid('Each value is filled in, on one line, at most 1,024 characters.', 'params')
    const preview = t.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => values[Number(n) - 1] ?? `{{${n}}}`)
    d = { to, kind: 'template', preview, template: { name: t.name, language: t.language, category: t.category, body: values }, cost: costNote('template', t.category), customer: party?.name ?? null }
  } else {
    const text = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').trim() : ''
    if (!text) throw invalid('Write the message.', 'text')
    if (text.length > TEXT_MAX) throw invalid(`A WhatsApp message is at most ${TEXT_MAX} characters.`, 'text')
    const why = sendRule({ kind: 'text', windowOpen, optIn })
    if (why) throw new HttpError(409, 'denied', why)
    d = { to, kind: 'text', preview: text, text, cost: costNote('text', ''), customer: party?.name ?? null }
  }
  const id = `wad_${randomBytes(12).toString('hex')}`
  const held: HeldDraft = { ...d, id, expiresAt: new Date(now + DRAFT_MS).toISOString(), userId, at: now, hash: sha(JSON.stringify([d.to, d.kind, d.text, d.template])) }
  drafts.set(id, held)
  const { userId: _u, hash: _h, at: _a, ...view } = held
  return view
}

/**
 * step two, after the owner pressed Send on exactly this draft: the rules again (the window may have closed, STOP may
 * have arrived), then the one call to Meta, then the message in the conversation. A draft is used once.
 */
export async function confirm(services: CoreServices, db: SqlDb, userId: string, draftId: string, now = Date.now()): Promise<Message> {
  sweep(now)
  const d = drafts.get(draftId)
  if (!d || d.userId !== userId) throw new HttpError(410, 'conflict', 'This message waited too long for your approval. Prepare it again.')
  drafts.delete(draftId)
  const { s, k } = await live(services, db)
  const optIn = (await getOptIn(db, d.to))?.status ?? null
  const last = await lastInboundAt(db, d.to)
  const why = sendRule({ kind: d.kind, windowOpen: !!last && now - last < WINDOW_MS, optIn, templateStatus: 'APPROVED' })
  if (why) throw new HttpError(409, 'denied', why)
  const cloud = cloudFor(s, k)
  const id = `pwm_${rowUid().replace(/-/g, '').slice(-20)}`
  const party = await partyFor(db, d.to, s.defaultCountryCode)
  const insert = async (status: string, providerId: string | null, error: string | null) => {
    await db.exec(
      `INSERT INTO ${T('ab_pa_wa_messages')} (id, direction, phone, party_id, kind, body, template, status, error, provider_id, seen, sent_by, at, category)
       VALUES ($1, 'out', $2, $3, $4, $5, $6, $7, $8, $9, true, $10, $11, $12)`,
      [id, d.to, party?.id ?? null, d.kind, d.preview, d.template?.name ?? null, status, error, providerId, userId, new Date(now), d.template?.category?.toLowerCase() ?? null],
    )
  }
  try {
    const sent = d.kind === 'text' ? await cloud.sendText(graphNumber(d.to), d.text!) : await cloud.sendTemplate(graphNumber(d.to), d.template!)
    await insert('accepted', sent.id, null)
  } catch (e) {
    const msg = e instanceof OutboundError ? e.message : 'The message could not be sent.'
    await insert('failed', null, msg.slice(0, 500))
    outbound(e)
  }
  return (await conversation(db, d.to)).find((m) => m.id === id)!
}

/** tests only */
export const draftsForTests = () => drafts
