/**
 * Appbuilder Personal: cloud sync on the computer (docs/plan/personal-gateway-spec.md, sections 4 and 5).
 *
 * What it does, only in the Hero and Super Hero editions and only after consent for "Cloud sync" (every use of the
 * cloud address goes through cloudEndpoint(), personal/edition.ts):
 *
 *  - The computer registers itself at the gateway: it makes a device key, asks the licence service for an answer whose
 *    nonce names that key, and hands both in. The private key is kept sealed in <workspace>/cloud-sync.json.
 *  - A paired phone, while it is at home, asks the computer to enrol it (POST /personal/cloud/sync/phone with the
 *    phone's own public key). The computer adds the phone at the gateway and gives the phone a sync key made for it.
 *    That key never goes to the gateway.
 *  - On a timer the computer collects its mail. Each piece is an entry a phone made away from home. The computer
 *    opens it and applies it THROUGH ITS OWN API, with a short session that is that phone's (devices/index.ts): the
 *    same routes, the same limits, the same exactly-once key and the same conflict rules as when the phone is at home.
 *    The outcome (applied, conflict with the row as it is now, refused with the reason) goes back as mail.
 *  - Removing a phone on the computer removes it at the gateway; withdrawing consent deletes the account there.
 *
 * Exactly once: the gateway hands mail out in order and again until confirmed. The computer keeps, per phone, the
 * highest number it has applied and the outcomes still to be sent, in the file, and writes the file BEFORE it confirms.
 * If it stops between applying and writing, the entry is applied again with the same key, and the data routes answer
 * with what they answered the first time (offline.ts).
 *
 * Routes (all behind the cloud gate, feature "sync"):
 *   GET  /personal/cloud/sync            the state: registered, phones enrolled, the last collection
 *   POST /personal/cloud/sync/phone      a paired phone only: { publicKey } -> what the phone needs for the cloud
 *   POST /personal/cloud/sync/collect    collect the mail now
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../contracts.ts'
import type { Router } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { hashToken } from '../auth.ts'
import { newSessionPublicId } from '../identity/index.ts'
import { closeInternalDeviceSession, onDeviceRemoved, openInternalDeviceSession, pairedDevices } from '../devices/index.ts'
import { licenceFor } from '../licence/index.ts'
import { cloudEndpoint, cloudRouteRefusal, onCloudConsent, personalFor } from '../personal/edition.ts'
import { errText, log } from '../util.ts'
import { gatewayClient, GatewayError, type GatewayClient } from './gateway-client.ts'
import { bindingNonce, deviceIdOf, deviceKeyIsWhole, newDeviceKey, type DeviceKey } from './gateway-sign.ts'
import { MailNotOpened, newSyncKey, openMail, sealMail } from './mail-seal.ts'

export const CLOUD_SYNC_FILE_NAME = 'cloud-sync.json'
export const DEFAULT_POLL_MS = 20_000
/** an outcome larger than this travels without the row (the phone asks the computer for it when it is home) */
const OUTCOME_DATA_MAX = 100_000
const KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/

/* ------------------------------------------------------------------ what a phone sends, and what it gets back */

/** an entry made on a phone, as it lies sealed in the mailbox */
export interface CloudWrite {
  v: 1
  kind: 'write'
  /** the exactly-once key the phone made for this entry (the same one it would send at home) */
  key: string
  op: 'create' | 'update'
  table: string
  rowId?: string
  environmentId?: string
  /** the body of the data route: create { values, form? }; update { changes, ifModifiedOn?, base?, form? } */
  body: Record<string, unknown>
}
/** the computer's answer to one entry */
export interface CloudOutcome {
  v: 1
  kind: 'outcome'
  key: string
  ok: boolean
  /** the status the data route answered with (0: the entry could not be read) */
  status: number
  /** the route's answer: the row, or { error, current } */
  data: unknown
}

export function parseCloudWrite(v: unknown): CloudWrite | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (o.v !== 1 || o.kind !== 'write' || typeof o.key !== 'string' || !KEY_RE.test(o.key)) return null
  if (o.op !== 'create' && o.op !== 'update') return null
  if (typeof o.table !== 'string' || !o.table || o.table.length > 200) return null
  if (o.op === 'update' && (typeof o.rowId !== 'string' || !o.rowId || o.rowId.length > 200)) return null
  if (o.environmentId !== undefined && (typeof o.environmentId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(o.environmentId))) return null
  if (!o.body || typeof o.body !== 'object' || Array.isArray(o.body)) return null
  return { v: 1, kind: 'write', key: o.key, op: o.op, table: o.table, ...(o.op === 'update' ? { rowId: o.rowId as string } : {}), ...(o.environmentId ? { environmentId: o.environmentId as string } : {}), body: o.body as Record<string, unknown> }
}

/* ------------------------------------------------------------------ the file */

interface PhoneState {
  /** the phone's id at the gateway (made from its public key) */
  gatewayId: string
  publicKey: string
  /** the sync key shared with this phone, sealed with the workspace's secret key */
  syncSealed: string
  /** the highest number of this phone's mail that was applied */
  appliedSeq: number
  /** the highest number given to an outcome for this phone */
  sentSeq: number
  /** outcomes sealed and numbered, not yet taken by the gateway */
  outbox: { seq: number; body: string }[]
}
interface CloudFile {
  v: 1
  key: { publicKey: string; privateSealed: string } | null
  /** where and as what the computer is registered */
  registered: { endpoint: string; licenceId: string } | null
  /** paired phones that were enrolled, by their id on this computer (devices.json) */
  phones: Record<string, PhoneState>
  /** phones to remove at the gateway (the gateway could not be reached when they were removed here) */
  removals: string[]
  /** consent was withdrawn: the account at this address is still to be deleted */
  deleteAt: string | null
}
const emptyFile = (): CloudFile => ({ v: 1, key: null, registered: null, phones: {}, removals: [], deleteAt: null })

function readFile(dir: string): CloudFile {
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, CLOUD_SYNC_FILE_NAME), 'utf8'))
  } catch {
    return emptyFile()
  }
  if (!raw || typeof raw !== 'object' || (raw as { v?: unknown }).v !== 1) return emptyFile()
  const o = raw as Partial<CloudFile>
  const f = emptyFile()
  if (o.key && typeof o.key.publicKey === 'string' && typeof o.key.privateSealed === 'string') f.key = { publicKey: o.key.publicKey, privateSealed: o.key.privateSealed }
  if (o.registered && typeof o.registered.endpoint === 'string' && typeof o.registered.licenceId === 'string') f.registered = { endpoint: o.registered.endpoint, licenceId: o.registered.licenceId }
  for (const [id, p] of Object.entries(o.phones ?? {})) {
    if (!p || typeof p.gatewayId !== 'string' || typeof p.publicKey !== 'string' || typeof p.syncSealed !== 'string') continue
    const n = (x: unknown) => (Number.isSafeInteger(x) && (x as number) >= 0 ? (x as number) : 0)
    f.phones[id] = {
      gatewayId: p.gatewayId, publicKey: p.publicKey, syncSealed: p.syncSealed, appliedSeq: n(p.appliedSeq), sentSeq: n(p.sentSeq),
      outbox: (Array.isArray(p.outbox) ? p.outbox : []).filter((x) => x && Number.isSafeInteger(x.seq) && typeof x.body === 'string').map((x) => ({ seq: x.seq, body: x.body })),
    }
  }
  f.removals = (Array.isArray(o.removals) ? o.removals : []).filter((x): x is string => typeof x === 'string')
  f.deleteAt = typeof o.deleteAt === 'string' ? o.deleteAt : null
  return f
}
function writeFile(dir: string, f: CloudFile): void {
  const file = path.join(dir, CLOUD_SYNC_FILE_NAME)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}

/* ------------------------------------------------------------------ the state of one server */

export interface CloudOptions {
  /** tests: the gateway behind another address */
  fetch?: typeof fetch
  /** where this server's own API answers (http://127.0.0.1:port); set by server/main.ts once it listens */
  localOrigin?: string
  /** how often the mail is collected; 0: only when asked */
  pollMs?: number
}
interface Collection { at: string; applied: number; outcomesSent: number; error: string | null }
interface State {
  file: CloudFile
  dir: string
  o: CloudOptions
  timer: ReturnType<typeof setInterval> | null
  busy: Promise<unknown> | null
  last: Collection | null
}
const states = new WeakMap<object, State>()
function stateOf(services: CoreServices): State {
  let s = states.get(services)
  if (!s) {
    const dir = services.config.workspaceDir
    s = { file: readFile(dir), dir, o: {}, timer: null, busy: null, last: null }
    states.set(services, s)
  }
  return s
}
const save = (s: State): void => writeFile(s.dir, s.file)

function deviceKeyOf(services: CoreServices, s: State): DeviceKey | null {
  if (!s.file.key) return null
  try {
    const k = { publicKey: s.file.key.publicKey, privateKey: services.secrets.decrypt(s.file.key.privateSealed) }
    return deviceKeyIsWhole(k) ? k : null
  } catch {
    return null
  }
}
const clientAt = (s: State, endpoint: string, key: DeviceKey): GatewayClient => gatewayClient({ endpoint, key, fetch: s.o.fetch })

/** one licence answer made for this device key (the gateway accepts no other) */
async function answerFor(services: CoreServices, key: DeviceKey) {
  const lic = licenceFor(services)
  if (!lic) throw new HttpError(503, 'cloud_unavailable', 'The licence could not be checked, so the cloud cannot be used now.')
  try {
    return await lic.answerFor(bindingNonce(key.publicKey))
  } catch (e) {
    throw new HttpError(503, 'cloud_unavailable', `The licence could not be checked, so the cloud cannot be used now (${errText(e).slice(0, 160)}).`)
  }
}

export const asHttp = (e: unknown): never => {
  if (e instanceof HttpError) throw e
  if (e instanceof GatewayError) throw new HttpError(e.status === 0 ? 503 : 502, 'cloud_unavailable', e.status === 0 ? 'The cloud could not be reached. Try again when this computer is online.' : `The cloud refused: ${e.message}`)
  throw e
}

/**
 * The gateway client of this computer, registered. Throws the gate's refusal (edition, consent, no address) before
 * anything is sent.
 */
function registered(services: CoreServices): Promise<GatewayDevice> {
  return gatewayDevice(services, cloudEndpoint(services, 'sync'))
}

export interface GatewayDevice { client: GatewayClient; key: DeviceKey; endpoint: string }
const registering = new WeakMap<object, Promise<GatewayDevice>>()
/**
 * This computer as a device of the gateway at `endpoint`: ONE key for everything it does there (cloud sync, the
 * community). The caller got the address from its own gate (cloudEndpoint, communityEndpoint).
 */
export async function gatewayDevice(services: CoreServices, endpoint: string): Promise<GatewayDevice> {
  // two callers at the first use make one registration, not two keys
  while (registering.has(services)) await registering.get(services)!.catch(() => {})
  const run = registerDevice(services, endpoint)
  registering.set(services, run)
  try {
    return await run
  } finally {
    registering.delete(services)
  }
}

/** the gateway no longer knows this computer (its row was cleaned up): the next gatewayDevice() registers again */
export function forgetGatewayRegistration(services: CoreServices): void {
  const s = stateOf(services)
  if (!s.file.registered) return
  s.file.registered = null
  save(s)
}

async function registerDevice(services: CoreServices, endpoint: string): Promise<GatewayDevice> {
  const s = stateOf(services)
  const licenceId = personalFor(services).licenceId ?? ''
  let key = deviceKeyOf(services, s)
  if (key && s.file.registered && s.file.registered.endpoint === endpoint && s.file.registered.licenceId === licenceId) return { client: clientAt(s, endpoint, key), key, endpoint }
  // first time, another licence, another gateway, or a key that cannot be read any more: register (with a new key
  // unless the old one is whole); what was known about phones belongs to the old registration
  if (!key) {
    key = newDeviceKey()
    s.file.key = { publicKey: key.publicKey, privateSealed: services.secrets.encrypt(key.privateKey) }
    s.file.phones = {}
  }
  if (s.file.registered) s.file.phones = {}
  s.file.registered = null
  save(s)
  const { answer } = await answerFor(services, key)
  const client = clientAt(s, endpoint, key)
  await client.register(answer, 'Computer')
  s.file.registered = { endpoint, licenceId }
  s.file.deleteAt = null
  save(s)
  log('info', 'PA Studio: this computer is registered at the cloud')
  return { client, key, endpoint }
}

/** runs a gateway call; when the gateway wants a newer licence answer, hands one in and tries once more */
export async function withLicence<T>(services: CoreServices, r: { client: GatewayClient; key: DeviceKey }, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (!(e instanceof GatewayError) || (e.code !== 'licence_check_needed' && e.code !== 'licence_not_active')) throw e
    const { answer } = await answerFor(services, r.key)
    await r.client.licence(answer)
    return fn()
  }
}

/* ------------------------------------------------------------------ applying a phone's entry */

interface Applied { status: number; data: unknown }

/** a short session that is the phone's, for this computer's own API */
async function openPhoneSession(services: CoreServices, deviceId: string, userId: string): Promise<{ cookie: string; close(): Promise<void> } | null> {
  const token = randomBytes(32).toString('base64url')
  const idHash = hashToken(token)
  if (!openInternalDeviceSession(services, deviceId, idHash)) return null
  const expiresOn = new Date(Date.now() + 5 * 60_000)
  await services.meta.sessions.insert({ idHash, userId, expiresOn, userAgent: 'Appbuilder cloud sync', ip: '127.0.0.1', publicId: newSessionPublicId(), absoluteExpiresOn: expiresOn, mfa: false, restricted: null })
  return {
    cookie: `ab_session=${token}`,
    async close() {
      closeInternalDeviceSession(services, idHash)
      await services.meta.sessions.remove(idHash).catch(() => {})
    },
  }
}

async function applyWrite(origin: string, cookie: string, w: CloudWrite): Promise<Applied> {
  const t = encodeURIComponent(w.table)
  const url = w.op === 'create' ? `${origin}/api/v1/data/${t}/rows` : `${origin}/api/v1/data/${t}/rows/${encodeURIComponent(w.rowId!)}`
  const headers: Record<string, string> = { 'X-Appbuilder': '1', 'Idempotency-Key': w.key, 'Content-Type': 'application/json', Cookie: cookie }
  if (w.environmentId) headers['X-Appbuilder-Environment'] = w.environmentId
  // this computer's own API on its loopback address; nothing else is ever asked here
  const res = await fetch(url, { method: w.op === 'create' ? 'POST' : 'PATCH', headers, body: JSON.stringify(w.body), redirect: 'error', signal: AbortSignal.timeout(60_000) })
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    data = null
  }
  return { status: res.status, data }
}

export interface CollectResult { applied: number; outcomesSent: number; skipped: number }

async function collectOnce(services: CoreServices): Promise<CollectResult> {
  const s = stateOf(services)
  const out: CollectResult = { applied: 0, outcomesSent: 0, skipped: 0 }
  await pending(services)
  // nothing can arrive while no phone is enrolled: the gateway is not asked at all
  if (cloudRouteRefusal(services, 'sync') || !Object.keys(s.file.phones).length) return out
  const origin = s.o.localOrigin
  if (!origin) throw new Error('this server does not know its own address yet')
  const r = await registered(services)
  const me = deviceIdOf(r.key.publicKey)
  const devices = pairedDevices(services)

  const flush = async (): Promise<void> => {
    for (const p of Object.values(s.file.phones)) {
      while (p.outbox.length) {
        const next = p.outbox[0]!
        try {
          await withLicence(services, r, () => r.client.mailSend(p.gatewayId, next.seq, next.body))
        } catch (e) {
          // the gateway no longer knows this phone or these numbers (it was removed and added there): nothing to deliver to
          if (e instanceof GatewayError && (e.code === 'out_of_order' || e.code === 'no_such_device')) { p.outbox = []; save(s); break }
          throw e
        }
        p.outbox.shift()
        out.outcomesSent++
        save(s)
      }
    }
  }
  await flush()

  for (let round = 0; round < 20; round++) {
    const waiting = await withLicence(services, r, () => r.client.mailWaiting())
    const byGateway = new Map(Object.entries(s.file.phones).map(([id, p]) => [p.gatewayId, { id, p }]))
    // mail the gateway dropped after its keeping time: the numbers are gone; confirm so it is not reported again
    for (const d of waiting.dropped) {
      const known = byGateway.get(d.from)
      if (known && d.upTo > known.p.appliedSeq) { known.p.appliedSeq = d.upTo; save(s) }
      await r.client.mailAck(d.from, d.upTo).catch(() => {})
    }
    if (!waiting.mail.length) break
    const sessions = new Map<string, Awaited<ReturnType<typeof openPhoneSession>>>()
    const ackUpTo = new Map<string, number>()
    try {
      for (const m of waiting.mail) {
        const known = byGateway.get(m.from)
        const device = known ? devices.find((d) => d.id === known.id) : undefined
        // mail from a device this computer does not know (any more): confirmed away, never applied
        if (!known || !device) { ackUpTo.set(m.from, m.seq); out.skipped++; continue }
        const p = known.p
        if (m.seq <= p.appliedSeq) { ackUpTo.set(m.from, Math.max(ackUpTo.get(m.from) ?? 0, m.seq)); continue }
        let sync: string
        try {
          sync = services.secrets.decrypt(p.syncSealed)
        } catch {
          out.skipped++
          continue
        }
        let outcome: CloudOutcome
        let write: CloudWrite | null = null
        let key = ''
        try {
          const opened = openMail<unknown>(sync, { from: m.from, to: me, seq: m.seq }, m.body)
          key = typeof (opened as { key?: unknown })?.key === 'string' && KEY_RE.test((opened as { key: string }).key) ? (opened as { key: string }).key : ''
          write = parseCloudWrite(opened)
        } catch (e) {
          if (!(e instanceof MailNotOpened)) throw e
        }
        if (!write) {
          outcome = { v: 1, kind: 'outcome', key, ok: false, status: 0, data: { error: { code: 'unreadable', message: 'The computer could not read this entry.' }, seq: m.seq } }
          out.skipped++
        } else {
          if (!sessions.has(known.id)) sessions.set(known.id, await openPhoneSession(services, device.id, device.userId))
          const session = sessions.get(known.id)
          if (!session) { out.skipped++; continue }
          const a = await applyWrite(origin, session.cookie, write)
          // "still being processed" (the same key is running right now): leave it for the next collection
          if (a.status === 409 && (a.data as { error?: { field?: string } } | null)?.error?.field === 'Idempotency-Key') break
          // the session was not accepted: this computer's fault, not the entry's; try again later
          if (a.status === 401) throw new Error('the session opened for the phone was not accepted')
          const data = JSON.stringify(a.data ?? null).length > OUTCOME_DATA_MAX ? { tooLarge: true } : a.data
          outcome = { v: 1, kind: 'outcome', key: write.key, ok: a.status >= 200 && a.status < 300, status: a.status, data }
          out.applied++
        }
        // applied and its outcome queued are written together, before anything is confirmed to the gateway
        const seq = p.sentSeq + 1
        p.outbox.push({ seq, body: sealMail(sync, { from: me, to: m.from, seq }, outcome) })
        p.sentSeq = seq
        p.appliedSeq = m.seq
        save(s)
        ackUpTo.set(m.from, m.seq)
      }
    } finally {
      for (const session of sessions.values()) await session?.close()
    }
    await flush()
    for (const [from, upTo] of ackUpTo) await r.client.mailAck(from, upTo)
    if (!waiting.more) break
  }
  return out
}

/** what could not be done at the gateway when it was asked for: removals of phones, the deletion after withdrawal */
async function pending(services: CoreServices): Promise<void> {
  const s = stateOf(services)
  const key = deviceKeyOf(services, s)
  if (s.file.deleteAt) {
    if (key) {
      try {
        await clientAt(s, s.file.deleteAt, key).deleteAccount()
      } catch (e) {
        // unknown there (already gone): done. Anything else: try again at the next collection
        if (!(e instanceof GatewayError) || e.code !== 'bad_signature') throw e
      }
    }
    s.file = emptyFile()
    save(s)
    log('info', 'PA Studio: what the cloud held for this computer is deleted')
    return
  }
  if (s.file.removals.length && key && s.file.registered) {
    const client = clientAt(s, s.file.registered.endpoint, key)
    for (const id of [...s.file.removals]) {
      try {
        await client.removePhone(id)
      } catch (e) {
        if (!(e instanceof GatewayError) || e.status === 0 || e.status >= 500) throw e
      }
      s.file.removals = s.file.removals.filter((x) => x !== id)
      save(s)
    }
  }
}

/** one collection at a time; never throws (the timer) */
export async function collectCloudMail(services: CoreServices): Promise<CollectResult & { error: string | null }> {
  const s = stateOf(services)
  while (s.busy) await s.busy.catch(() => {})
  const run = (async () => {
    try {
      const r = await collectOnce(services)
      s.last = { at: new Date().toISOString(), applied: r.applied, outcomesSent: r.outcomesSent, error: null }
      return { ...r, error: null }
    } catch (e) {
      const error = e instanceof GatewayError ? (e.status === 0 ? 'The cloud could not be reached.' : `The cloud refused: ${e.message}`) : errText(e).slice(0, 300)
      s.last = { at: new Date().toISOString(), applied: 0, outcomesSent: 0, error }
      return { applied: 0, outcomesSent: 0, skipped: 0, error }
    }
  })()
  s.busy = run
  try {
    return await run
  } finally {
    if (s.busy === run) s.busy = null
  }
}

/** server/main.ts and tests: where this server answers, and the timer */
export function startCloudSync(services: CoreServices, o: CloudOptions = {}): void {
  const s = stateOf(services)
  s.o = { ...s.o, ...o }
  if (s.timer) clearInterval(s.timer)
  s.timer = null
  const ms = s.o.pollMs ?? DEFAULT_POLL_MS
  if (ms > 0 && personalFor(services).personal) {
    s.timer = setInterval(() => { void collectCloudMail(services) }, ms)
    s.timer.unref?.()
  }
}
export function stopCloudSync(services: CoreServices): void {
  const s = states.get(services)
  if (s?.timer) clearInterval(s.timer)
  if (s) s.timer = null
}

/* ------------------------------------------------------------------ routes */

export function cloudSyncRoutes(router: Router, services: CoreServices): void {
  // a phone removed on the computer is removed at the gateway (with its mail); its key is forgotten here at once
  onDeviceRemoved(services, async (d) => {
    const s = stateOf(services)
    const p = s.file.phones[d.id]
    if (!p) return
    delete s.file.phones[d.id]
    s.file.removals.push(p.gatewayId)
    save(s)
    await pending(services).catch(() => { /* the next collection tries again */ })
  })
  // consent for cloud sync withdrawn: everything the gateway holds for this licence is deleted, and the keys here
  onCloudConsent(services, async (feature, granted) => {
    if (feature !== 'sync' || granted) return
    const s = stateOf(services)
    if (!s.file.registered) { s.file = emptyFile(); save(s); return }
    s.file.deleteAt = s.file.registered.endpoint
    s.file.phones = {}
    s.file.removals = []
    save(s)
    await pending(services).catch(() => { /* the timer tries again */ })
  })

  router.add('GET', '/personal/cloud/sync', async () => {
    const s = stateOf(services)
    const names = new Map(pairedDevices(services).map((d) => [d.id, d.name]))
    return {
      registered: !!s.file.registered,
      phones: Object.entries(s.file.phones).filter(([id]) => names.has(id)).map(([id, p]) => ({ id, name: names.get(id), entriesApplied: p.appliedSeq, outcomesWaiting: p.outbox.length })),
      last: s.last,
    }
  }, { auth: 'user', noEnvironment: true, cloud: 'sync' })

  router.add('POST', '/personal/cloud/sync/phone', async (ctx) => {
    const deviceId = ctx.user!.device
    if (!deviceId) throw new HttpError(403, 'denied', 'Only a paired phone can ask for this.')
    const publicKey = (ctx.body as { publicKey?: unknown } | null)?.publicKey
    if (typeof publicKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(publicKey) || Buffer.from(publicKey, 'base64url').length !== 32) throw new HttpError(400, 'invalid', 'The phone\'s key is missing.', 'publicKey')
    const device = pairedDevices(services).find((d) => d.id === deviceId)
    if (!device) throw new HttpError(403, 'denied', 'This phone is not paired.')
    const s = stateOf(services)
    try {
      const r = await registered(services)
      const gatewayId = deviceIdOf(publicKey)
      // a phone that enrols again starts anew: the gateway forgets its old mail and numbers, the computer makes a new key
      const old = s.file.phones[deviceId]
      for (const id of new Set([old?.gatewayId, gatewayId])) {
        if (!id) continue
        await withLicence(services, r, () => r.client.removePhone(id)).catch((e) => { if (!(e instanceof GatewayError) || e.status !== 404) throw e })
      }
      await withLicence(services, r, () => r.client.addPhone(publicKey, device.name))
      const syncKey = newSyncKey()
      s.file.phones[deviceId] = { gatewayId, publicKey, syncSealed: services.secrets.encrypt(syncKey), appliedSeq: 0, sentSeq: 0, outbox: [] }
      save(s)
      await services.meta.audit({ userId: ctx.user!.user.id, action: 'personal.cloud.phone_enrolled', details: { name: device.name } }).catch(() => {})
      // the sync key goes to the phone here, over the pinned connection at home, and nowhere else
      return { gateway: r.endpoint, computer: deviceIdOf(r.key.publicKey), device: gatewayId, syncKey }
    } catch (e) {
      return asHttp(e)
    }
  }, { auth: 'user', noEnvironment: true, cloud: 'sync' })

  // on the computer only (a phone has nothing to collect here). Not a `pass: 'full'` route: outside Personal a cloud
  // route does not exist (404), and the suite's guard wants every Full-pass route to answer 403 there.
  router.add('POST', '/personal/cloud/sync/collect', async (ctx) => {
    if (ctx.user!.device) throw new HttpError(403, 'denied', 'This is done on the computer.')
    return collectCloudMail(services)
  }, { auth: 'user', noEnvironment: true, cloud: 'sync' })
}
