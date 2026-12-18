/**
 * PA Studio, WhatsApp Business (official API): settings, incoming messages, conversations per customer, and sending
 * with the owner's approval (docs/plan/whatsapp-cloud-api.md; routes in index.ts).
 *
 * Two ways to reach Meta (the record "pa.config" in the suite's ab_whatsapp_settings says which):
 * - "provider", the normal one: Pothipath is Meta's Tech Provider. The owner connects their own number with Meta's
 *   Embedded Signup (a page of the gateway); the App secret and the owner's Meta token stay on the gateway
 *   (provider.ts, gateway/site/app/whatsapp.php). Meta's webhook reaches the gateway, which checks Meta's signature
 *   and queues the changes for this licence; pullInbox() collects them. Sending goes through the gateway.
 * - "developer", hidden: the ids, token, app secret and verify token of Meta's test number pasted into Settings, sealed
 *   with the workspace key (services.secrets, AES-256-GCM), never sent to the page, never logged; Meta's deliveries
 *   come to this server's own hook (ingest: the signature checked on the exact bytes, each signature taken once).
 *
 * Either way, each delivery goes through the suite's own handler (STOP / START keywords, the 24-hour window marks) and
 * the messages are kept here with their text, matched to a customer of the books by phone number.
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
import { log, rowUid } from '../util.ts'
import { API_VERSION } from '../whatsapp/graph.ts'
import { PhoneError, graphNumber, normalizePhone, validCountryCode } from '../whatsapp/phone.ts'
import { T, getOptIn, getSetting, putSetting, recordOptIn, WINDOW_MS } from '../whatsapp/store.ts'
import { processDelivery, verifyMetaSignature } from '../whatsapp/webhook.ts'
import type { ConnectionRecord } from '../contracts.ts'
import { PA_API_VERSION, cloudFor, connectionFor, placeholders, type WaCloud, type WaConfig, type WaSecret, type WaTemplate } from './client.ts'
import { ACCOUNT_EVENTS_TO_CHECK, deliveryOf, gatewayCloud, gatewayFor, outboundOf, type WaGatewayAccount } from './provider.ts'
import { nextStatus, parseDelivery } from './parse.ts'

export const CONFIG_KEY = 'pa.config'
export const DRAFT_MS = 5 * 60_000
export const TEXT_MAX = 4096
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const invalid = (message: string, field?: string) => new HttpError(422, 'invalid', message, field)

export type WaMode = 'provider' | 'developer'
interface Stored extends WaConfig {
  on: boolean
  sealed: string
  displayNumber: string
  verifiedName: string
  changedOn: string
  /** absent in records written before the Tech Provider design: those were pasted, so "developer" */
  mode?: WaMode
  /** provider: the connection as the gateway last told it */
  account?: WaGatewayAccount & { checkedOn: string }
  /** provider: who connected the number, when (the owner's own act; the page told them messages pass through Pothipath) */
  connectedBy?: string
  connectedOn?: string
}
/** the connection the page may see (provider) */
export interface WaAccountView { status: WaGatewayAccount['status']; phoneNumberId: string; displayNumber: string; verifiedName: string; quality: string; messagingLimit: string; checkedOn: string }

/** what the page may see: no token, no app secret, no verify token */
export interface WaView {
  mode: WaMode
  configured: boolean
  on: boolean
  /** provider: the connected number and its state, or null */
  account: WaAccountView | null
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
const modeOf = (s: Stored | null): WaMode => (s ? s.mode ?? (s.sealed ? 'developer' : 'provider') : 'provider')
const ready = (s: Stored | null, k: WaSecret) => {
  if (!s) return false
  if (modeOf(s) === 'provider') return s.account?.status === 'connected' && !!s.account.phoneNumberId
  return !!s.phoneNumberId && !!s.businessAccountId && !!k.accessToken && !!k.appSecret
}
const accountView = (s: Stored | null): WaAccountView | null => (s?.account && s.account.status !== 'none'
  ? { status: s.account.status, phoneNumberId: s.account.phoneNumberId ?? '', displayNumber: s.account.displayNumber ?? '', verifiedName: s.account.verifiedName ?? '', quality: s.account.quality ?? '', messagingLimit: s.account.messagingLimit ?? '', checkedOn: s.account.checkedOn }
  : null)

export function viewOf(s: Stored | null, k: WaSecret): WaView {
  return {
    mode: modeOf(s), configured: ready(s, k), on: !!s?.on && ready(s, k), account: accountView(s),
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
  const mode: WaMode = b.mode === 'developer' || b.mode === 'provider' ? b.mode : modeOf(cur)
  if (mode === 'developer' && cur?.account && cur.account.status !== 'none') throw new HttpError(409, 'conflict', 'A number is connected through PA Studio\'s cloud. Disconnect it before using the developer connection.')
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
    ...(cur ?? {}), mode,
    phoneNumberId, businessAccountId, defaultCountryCode, apiVersion,
    on: b.on === undefined ? !!cur?.on : b.on === true,
    sealed: k.accessToken || k.appSecret || k.verifyToken ? services.secrets.encrypt(JSON.stringify(k)) : '',
    displayNumber: phoneNumberId === cur?.phoneNumberId ? cur?.displayNumber ?? '' : '',
    verifiedName: phoneNumberId === cur?.phoneNumberId ? cur?.verifiedName ?? '' : '',
    changedOn: new Date().toISOString(),
  }
  if (next.on && !ready(next, k)) throw invalid(mode === 'provider' ? 'Connect your WhatsApp Business number first.' : 'Enter the phone number ID, the WhatsApp Business Account ID, the access token and the app secret before switching it on.', 'on')
  await putSetting(db, CONFIG_KEY, next)
  return viewOf(next, k)
}

/** the word Meta's handshake must bring (empty until set) */
export async function verifyTokenFor(services: CoreServices, db: SqlDb): Promise<string> {
  return secretOf(services, await stored(db)).verifyToken
}

/** removes the settings and the sealed secrets (the conversations stay until the owner deletes them) */
export async function forget(services: CoreServices, db: SqlDb): Promise<void> {
  const s = await stored(db)
  // a number connected through the gateway is disconnected there first (the gateway forgets its token)
  if (s && modeOf(s) === 'provider' && s.account && s.account.status !== 'none') await gatewayFor(services).disconnect().catch(gatewayRefusal)
  clearTemplateCache()
  await db.exec(`DELETE FROM ${T('ab_whatsapp_settings')} WHERE k = $1`, [CONFIG_KEY])
}

/** the working connection, whichever way it reaches Meta */
interface Live { s: Stored; k: WaSecret; mode: WaMode; cc: string; phoneNumberId: string; accountId: string; cloud(): WaCloud; conn: ConnectionRecord }
async function live(services: CoreServices, db: SqlDb, needOn = true): Promise<Live> {
  const s = await stored(db)
  const k = secretOf(services, s)
  if (!s || !ready(s, k)) throw new HttpError(409, 'conflict', 'WhatsApp Business is not connected. Open Settings, WhatsApp Business.')
  if (needOn && !s.on) throw new HttpError(409, 'conflict', 'WhatsApp Business is switched off in Settings, WhatsApp Business.')
  const mode = modeOf(s)
  const cc = s.defaultCountryCode || '91'
  if (mode === 'provider') {
    const cfg: WaConfig = { phoneNumberId: s.account!.phoneNumberId!, businessAccountId: s.account!.wabaId ?? '', defaultCountryCode: cc, apiVersion: PA_API_VERSION }
    return { s, k, mode, cc, phoneNumberId: cfg.phoneNumberId, accountId: cfg.businessAccountId, cloud: () => gatewayCloud(gatewayFor(services)), conn: connectionFor(cfg, { accessToken: '', appSecret: '', verifyToken: '' }) }
  }
  return { s, k, mode, cc, phoneNumberId: s.phoneNumberId, accountId: s.businessAccountId, cloud: () => cloudFor(s, k), conn: connectionFor(s, k) }
}

const outbound = (e: unknown): never => {
  if (e instanceof OutboundError) throw new HttpError(e.code === 'rate_limited' ? 429 : 422, e.code === 'rate_limited' ? 'rate_limited' : 'invalid', e.message)
  throw e
}

/** asks Meta for the number's name and quality (a check that the token and ids work); keeps the display number */
export async function testConnection(services: CoreServices, db: SqlDb): Promise<{ displayNumber: string; verifiedName: string; quality: string }> {
  const { s, cloud } = await live(services, db, false)
  const n = await cloud().number().catch(outbound)
  await putSetting(db, CONFIG_KEY, { ...s, displayNumber: n.displayNumber, verifiedName: n.verifiedName })
  return n
}

let templateCache: { key: string; at: number; list: WaTemplate[] } | null = null
/** the account's templates (approved first); cached 5 minutes, `fresh` asks Meta again */
export async function templates(services: CoreServices, db: SqlDb, fresh = false): Promise<WaTemplate[]> {
  const L = await live(services, db, false)
  const key = `${L.mode}:${L.accountId}:${sha(L.k.accessToken).slice(0, 12)}`
  if (!fresh && templateCache?.key === key && Date.now() - templateCache.at < 5 * 60_000) return templateCache.list
  const list = (await L.cloud().templates().catch(outbound)).sort((a, b) => Number(b.status === 'APPROVED') - Number(a.status === 'APPROVED') || a.name.localeCompare(b.name))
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
  const L = await live(services, db)
  // through the gateway, Meta's deliveries reach the gateway, never this hook
  if (L.mode !== 'developer') throw new HttpError(409, 'conflict', 'This number is connected through PA Studio\'s cloud; Meta does not send here.')
  if (!verifyMetaSignature(L.k.appSecret, signature, raw)) throw new HttpError(401, 'unauthenticated', 'The signature does not match.')
  const fresh = await db.query(`INSERT INTO ${T('ab_whatsapp_hook_seen')} (sig_hash, connection_id, seen_on) VALUES ($1, 'pa-whatsapp', now()) ON CONFLICT DO NOTHING RETURNING sig_hash`, [sha(String(signature).toLowerCase())])
  if (!fresh.length) return { accepted: true, duplicate: true, messages: 0, statuses: 0, ignored: 0, optedOut: 0 }
  let body: unknown
  try {
    body = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid', 'The body is not valid JSON.')
  }
  return { accepted: true, ...(await apply(services, db, L, body, env)) }
}

/** one delivery whose origin is checked (Meta's signature here, or the gateway's): kept, matched, statuses moved on */
async function apply(services: CoreServices, db: SqlDb, L: Live, body: unknown, env = 'default'): Promise<Omit<IngestOutcome, 'accepted'>> {
  // the suite's handler: STOP / START keywords, the window marks, its message log without text
  const suite = await processDelivery(services, env, L.conn, body)
  const p = parseDelivery(body, L.phoneNumberId)
  let messages = 0
  for (const m of p.messages) {
    let phone: string
    try { phone = normalizePhone(`+${m.from}`, undefined) } catch { continue }
    const party = await partyFor(db, phone, L.cc)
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
  return { messages, statuses, ignored: p.ignored, optedOut: suite.optedOut }
}

/* ------------------------------------------------------------------ through the gateway (provider) */

const providerOnly = async (db: SqlDb): Promise<Stored> => {
  const s = await stored(db)
  if (s && modeOf(s) === 'developer') throw new HttpError(409, 'conflict', 'The developer connection is in use. Remove it first (Settings, WhatsApp Business, developer options).')
  return s ?? { phoneNumberId: '', businessAccountId: '', defaultCountryCode: '91', apiVersion: PA_API_VERSION, on: false, sealed: '', displayNumber: '', verifiedName: '', changedOn: '', mode: 'provider' }
}
const gatewayRefusal = (e: unknown): never => {
  if (e instanceof HttpError) throw e
  const o = outboundOf(e)
  if (o instanceof OutboundError) throw new HttpError(o.code === 'rate_limited' ? 429 : 422, o.code === 'rate_limited' ? 'rate_limited' : 'invalid', o.message)
  throw o
}
async function keepAccount(db: SqlDb, s: Stored, a: WaGatewayAccount, extra: Partial<Stored> = {}): Promise<Stored> {
  const was = s.account?.status
  const next: Stored = { ...s, ...extra, mode: 'provider', account: { ...a, checkedOn: new Date().toISOString() }, changedOn: new Date().toISOString() }
  // newly connected: on; gone: off
  if (a.status === 'connected' && was !== 'connected') next.on = true
  if (a.status !== 'connected') next.on = false
  next.displayNumber = a.displayNumber ?? ''
  next.verifiedName = a.verifiedName ?? ''
  await putSetting(db, CONFIG_KEY, next)
  return next
}

/** step one of connecting: the gateway's Embedded Signup page for this licence (opened in the owner's browser) */
export async function connectStart(services: CoreServices, db: SqlDb, userId: string): Promise<{ url: string }> {
  const s = await providerOnly(db)
  const r = await gatewayFor(services).connect().catch(gatewayRefusal)
  await putSetting(db, CONFIG_KEY, { ...s, mode: 'provider', connectedBy: userId, connectedOn: new Date().toISOString() })
  return { url: r.url }
}
/** the connection as the gateway knows it now (`refresh` also asks Meta for quality and messaging limit) */
export async function refreshAccount(services: CoreServices, db: SqlDb, refresh = true): Promise<WaView> {
  const s = await providerOnly(db)
  const a = await gatewayFor(services).account(refresh).catch(gatewayRefusal)
  const next = await keepAccount(db, s, a)
  if (a.status !== 'connected') clearTemplateCache()
  return viewOf(next, secretOf(services, next))
}
/** step two: the number is registered for the Cloud API with the owner's 6-digit PIN (sent on, never kept) */
export async function registerPin(services: CoreServices, db: SqlDb, pin: unknown): Promise<WaView> {
  const s = await providerOnly(db)
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) throw invalid('The PIN is 6 digits.', 'pin')
  const a = await gatewayFor(services).register(pin).catch(gatewayRefusal)
  const next = await keepAccount(db, s, a)
  return viewOf(next, secretOf(services, next))
}
/** the number is disconnected from PA Studio (the gateway forgets the token); the conversations here stay */
export async function disconnect(services: CoreServices, db: SqlDb): Promise<WaView> {
  const s = await providerOnly(db)
  await gatewayFor(services).disconnect().catch(gatewayRefusal)
  const next = await keepAccount(db, s, { status: 'none' }, { connectedBy: undefined, connectedOn: undefined })
  clearTemplateCache()
  return viewOf(next, secretOf(services, next))
}

export interface PullOutcome { items: number; messages: number; statuses: number; optedOut: number; accountChecked: boolean }
let pulling: Promise<PullOutcome> | null = null
/**
 * Collects what the gateway queued for this licence (Meta's webhook changes, already checked there), keeps it, and
 * confirms it so the gateway drops it. Nothing happens unless a number is connected through the gateway.
 */
export function pullInbox(services: CoreServices, db: SqlDb): Promise<PullOutcome> {
  // two callers at once (the timer and the page) make one pull
  pulling ??= (async () => {
    const out: PullOutcome = { items: 0, messages: 0, statuses: 0, optedOut: 0, accountChecked: false }
    const s = await stored(db)
    if (!s || modeOf(s) !== 'provider' || !s.account || (s.account.status !== 'connected' && s.account.status !== 'needs_pin')) return out
    const gw = gatewayFor(services)
    let check = false
    for (let page = 0; page < 10; page++) {
      const r = await gw.inbox()
      if (!r.items.length) break
      const L = s.account.status === 'connected' ? await live(services, db, false) : null
      for (const item of r.items) {
        out.items++
        if (item.field === 'messages' && L) {
          const x = await apply(services, db, L, deliveryOf(item))
          out.messages += x.messages
          out.statuses += x.statuses
          out.optedOut += x.optedOut
        } else if (item.field === 'account_update') {
          const ev = item.value && typeof item.value === 'object' ? String((item.value as { event?: unknown }).event ?? '') : ''
          if (ACCOUNT_EVENTS_TO_CHECK.has(ev)) check = true
        }
      }
      await gw.ack(Math.max(...r.items.map((i) => i.seq)))
      if (!r.more) break
    }
    if (check) {
      await keepAccount(db, (await stored(db))!, await gw.account(false))
      out.accountChecked = true
    }
    return out
  })().finally(() => { pulling = null })
  return pulling
}

let timer: ReturnType<typeof setInterval> | null = null
let lastProblem = ''
/** collects every `ms` while PA Studio runs (server/main.ts); a quiet no-op until a number is connected */
export function startWaPull(services: CoreServices, ms = 30_000): void {
  if (timer) clearInterval(timer)
  timer = setInterval(() => {
    const db = services.state.db
    if (!db) return
    void pullInbox(services, db).then((r) => {
      lastProblem = ''
      if (r.optedOut) log('info', `whatsapp (PA Studio): ${r.optedOut} customer(s) sent STOP`)
    }, (e) => {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg !== lastProblem) log('warn', `whatsapp (PA Studio): messages could not be collected from the cloud: ${msg}`)
      lastProblem = msg
    })
  }, ms)
  timer.unref?.()
}
export function stopWaPull(): void {
  if (timer) clearInterval(timer)
  timer = null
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
  const L = await live(services, db)
  sweep(now)
  const to = phoneOf(b.to, L.cc)
  const optIn = (await getOptIn(db, to))?.status ?? null
  const last = await lastInboundAt(db, to)
  const windowOpen = !!last && now - last < WINDOW_MS
  const party = await partyFor(db, to, L.cc)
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
  const L = await live(services, db)
  const optIn = (await getOptIn(db, d.to))?.status ?? null
  const last = await lastInboundAt(db, d.to)
  const why = sendRule({ kind: d.kind, windowOpen: !!last && now - last < WINDOW_MS, optIn, templateStatus: 'APPROVED' })
  if (why) throw new HttpError(409, 'denied', why)
  const cloud = L.cloud()
  const id = `pwm_${rowUid().replace(/-/g, '').slice(-20)}`
  const party = await partyFor(db, d.to, L.cc)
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
