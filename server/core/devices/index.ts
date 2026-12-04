/**
 * Phones of Appbuilder Personal (docs/plan/personal-spec.md sections 5 and 12, package P7; docs/dev/personal.md).
 * A phone is paired with this computer and then USES the workspace: the published apps, tasks, notes, the clipboard,
 * the assistant. It never builds: no Studio, no data model, no automation design, no settings (the owner's rule,
 * 21 Nov 2026). The rule is enforced here on the server, for the session of a phone, whatever the phone's page shows.
 *
 * Pairing (the computer is the hub):
 *   1. the person switches phone access on and asks for a code on the computer        POST /devices/pairing
 *      (8 digits, valid 2 minutes, usable once, 5 wrong tries end it)
 *   2. the phone sends the code and its name                                           POST /devices/pair
 *   3. the computer shows the phone's name; the person confirms or refuses there      POST /devices/pending/:id
 *   4. the phone collects its device token, once                                      POST /devices/claim
 *   5. with the token the phone opens a session whenever it needs one                 POST /devices/session
 * A device is removed on the computer (DELETE /devices/:id): its token and its session end at once, and the person's
 * offline epoch is raised, so what the phone kept for offline use cannot be opened with any key given out again.
 *
 * A phone's session is the person's own, limited (phoneLimits, deviceRefusal): the Operator pass of the suite (no
 * maker route, no design route, nothing flagged pass: 'full') and no administrator route.
 *
 * The phone listener (listener.ts) is a second, HTTPS, door for phones on the home network. Through it only paired
 * phones get in: every route that needs a sign-in needs a phone's session there, the password sign-in and the setup
 * are closed, and the few routes open without a sign-in are the ones in PHONE_OPEN (phoneGate). When the person chose
 * "Home Wi-Fi and Tailscale" (PUT /devices/reach), the same door, with the same certificate and gate, also listens on
 * this computer's Tailscale address (docs/plan/personal-tailscale.md).
 *
 * What is kept: <workspace>/devices.json (names, hashes of tokens; no token, no key). Personal only.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import { HttpError } from '../contracts.ts'
import type { Ctx, RouteOptions, Router, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { createSession } from '../auth.ts'
import { requestSession } from '../identity/index.ts'
import { qrSvg } from '../identity/qr.ts'
import { firewall } from './firewall.ts'
import { personalFor } from '../personal/edition.ts'
import { raiseOfflineEpoch } from '../offline.ts'
import { LinkBook, cleanKinds, type LinkSide } from './link.ts'

export const DEVICES_FILE_NAME = 'devices.json'
export const CODE_TTL_MS = 2 * 60_000
export const CODE_TRIES = 5
export const PENDING_TTL_MS = 5 * 60_000
export const MAX_DEVICES = 5
export const NAME_MAX = 40
export const PHONE_MESSAGE = 'On the phone you use your apps, tasks, notes, clipboard and assistant. Building and settings are done on the computer.'

export interface Device { id: string; name: string; userId: string; tokenHash: string; sessionHash: string; createdOn: string; lastSeenOn: string }
/** tailscale: the person chose "Home Wi-Fi and Tailscale" on the Phone page (docs/plan/personal-tailscale.md); off by default */
interface DevicesFile { v: 1; phoneAccess: boolean; port: number; tailscale: boolean; devices: Device[] }
/** what the phone listener tells this module about itself (set by server/main.ts) */
export interface ListenerControl {
  start(): Promise<void>
  stop(): Promise<void>
  info(): { url: string; fingerprint: string } | null
  allowedHosts(): string[]
  /** this computer's Tailscale address now (null: none), and where the Tailscale door listens (null: it does not) */
  tailscale(): { address: string | null; url: string | null }
  /** opens or closes the Tailscale door to match the setting and the address found now; never throws */
  refreshTailscale(): Promise<void>
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
export const cleanDeviceName = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX) : '')

/* ------------------------------------------------------------------ the file */

export function readDevicesFile(workspaceDir: string): DevicesFile {
  const empty: DevicesFile = { v: 1, phoneAccess: false, port: 0, tailscale: false, devices: [] }
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(path.join(workspaceDir, DEVICES_FILE_NAME), 'utf8'))
  } catch {
    return empty
  }
  if (!raw || typeof raw !== 'object') return empty
  const o = raw as Record<string, unknown>
  const devices: Device[] = []
  for (const d of Array.isArray(o.devices) ? o.devices : []) {
    const x = d as Record<string, unknown>
    if (!x || typeof x.id !== 'string' || !/^dev_[a-z0-9]{6,40}$/.test(x.id) || typeof x.tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(x.tokenHash) || typeof x.userId !== 'string' || !cleanDeviceName(x.name)) continue
    if (devices.some((y) => y.id === x.id) || devices.length >= MAX_DEVICES) continue
    devices.push({ id: x.id, name: cleanDeviceName(x.name), userId: x.userId, tokenHash: x.tokenHash, sessionHash: typeof x.sessionHash === 'string' ? x.sessionHash : '', createdOn: String(x.createdOn ?? ''), lastSeenOn: String(x.lastSeenOn ?? '') })
  }
  const port = typeof o.port === 'number' && Number.isInteger(o.port) && o.port > 1023 && o.port < 65536 ? o.port : 0
  return { v: 1, phoneAccess: o.phoneAccess === true, port, tailscale: o.tailscale === true, devices }
}
function writeDevicesFile(workspaceDir: string, f: DevicesFile): void {
  const file = path.join(workspaceDir, DEVICES_FILE_NAME)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}

/* ------------------------------------------------------------------ the state of one server */

interface Pending { secretHash: string; name: string; at: number; status: 'waiting' | 'confirmed' | 'refused'; userId: string }
interface State {
  file: DevicesFile
  dir: string
  code: { hash: string; expires: number; tries: number } | null
  pending: Map<string, Pending>
  listener: ListenerControl | null
  seen: Map<string, number>
  /** sessions the computer itself opened to apply what a phone sent through the cloud (cloud/index.ts): hash -> device id */
  internal: Map<string, string>
  removed: ((d: Device) => void | Promise<void>)[]
}
const states = new WeakMap<object, State>()
function stateOf(services: CoreServices): State {
  let s = states.get(services)
  if (!s) {
    const dir = services.config.workspaceDir
    s = { file: readDevicesFile(dir), dir, code: null, pending: new Map(), listener: null, seen: new Map(), internal: new Map(), removed: [] }
    states.set(services, s)
  }
  return s
}
const save = (s: State): void => writeDevicesFile(s.dir, s.file)

/** server/main.ts: the phone listener of this server, so switching phone access on and off starts and stops it */
export function setPhoneListener(services: CoreServices, l: ListenerControl | null): void {
  stateOf(services).listener = l
}
/** the names a request through the phone listener may carry in its Host header (none while it is not running) */
export const phoneHosts = (services: object): string[] => states.get(services)?.listener?.allowedHosts() ?? []
/** is phone access switched on, on which port did the listener last answer (0: none yet), and may phones come in through Tailscale too */
export const phoneAccess = (services: CoreServices): { on: boolean; port: number; tailscale: boolean } => {
  const f = stateOf(services).file
  return { on: f.phoneAccess, port: f.port, tailscale: f.tailscale }
}
export function rememberPhonePort(services: CoreServices, port: number): void {
  const s = stateOf(services)
  if (s.file.port === port) return
  s.file.port = port
  save(s)
}

/* ------------------------------------------------------------------ a phone's session is limited */

/** requests that came in through the phone listener (listener.ts marks them) */
const phoneRequests = new WeakSet<IncomingMessage>()
export const markPhoneRequest = (req: IncomingMessage): void => { phoneRequests.add(req) }
export const isPhoneRequest = (req: IncomingMessage): boolean => phoneRequests.has(req)

/**
 * The session resolver with phones: a session opened with a device token is the person's own, limited to using the
 * workspace. Must wrap the resolver BEFORE the pass wrapper (licence/seats.ts withPasses keeps a pass that is set).
 */
export function withDevices<A extends [Ctx, ...unknown[]]>(services: CoreServices, resolve: (...a: A) => Promise<UserContext | null>): (...a: A) => Promise<UserContext | null> {
  return async (...a: A) => {
    const u = await resolve(...a)
    if (!u) return u
    const hash = requestSession(a[0].req)?.idHash
    if (!hash) return u
    const s = stateOf(services)
    const viaCloud = s.internal.get(hash)
    const d = s.file.devices.find((x) => (x.sessionHash && x.sessionHash === hash) || (viaCloud !== undefined && x.id === viaCloud))
    if (!d) {
      // a session opened for a phone that has been removed since is nobody's session
      if (viaCloud !== undefined) return null
      return u
    }
    const now = Date.now()
    if (now - (s.seen.get(d.id) ?? 0) > 60_000) {
      s.seen.set(d.id, now)
      d.lastSeenOn = new Date(now).toISOString()
      try { save(s) } catch { /* the next request tries again */ }
    }
    return phoneLimits(u, d.id)
  }
}
/** the paired phones (cloud/index.ts: whose mail may be applied, and as whom) */
export const pairedDevices = (services: CoreServices): readonly Pick<Device, 'id' | 'name' | 'userId'>[] => stateOf(services).file.devices.map((d) => ({ id: d.id, name: d.name, userId: d.userId }))
/**
 * A session the computer itself opens for one paired phone, to apply what that phone sent through the cloud by the
 * same routes and with the same limits as the phone at home (cloud/index.ts). The caller made the session row; here
 * it only becomes a phone's session. false: no such phone.
 */
export function openInternalDeviceSession(services: CoreServices, deviceId: string, sessionHash: string): boolean {
  const s = stateOf(services)
  if (!s.file.devices.some((d) => d.id === deviceId)) return false
  s.internal.set(sessionHash, deviceId)
  return true
}
export function closeInternalDeviceSession(services: CoreServices, sessionHash: string): void {
  stateOf(services).internal.delete(sessionHash)
}
/** called after a phone was removed on the computer (the cloud forgets it too) */
export function onDeviceRemoved(services: CoreServices, fn: (d: Device) => void | Promise<void>): void {
  stateOf(services).removed.push(fn)
}

/** is this the session of a paired phone? (the phone door's realtime socket: listener.ts) */
export const isDeviceSession = (services: CoreServices, sessionHash: string): boolean => !!sessionHash && stateOf(services).file.devices.some((d) => d.sessionHash === sessionHash)

/** the person's context as a phone has it: no building (Operator pass, not a maker), marked as a device */
export function phoneLimits(u: UserContext, deviceId: string): UserContext {
  u.pass = 'operator'
  u.device = deviceId
  u.privileges = { ...u.privileges, isMaker: false }
  const session = u.session.bind(u)
  u.session = () => {
    const s = session()
    return { ...s, device: true, privileges: { ...s.privileges, isMaker: false, isAdmin: false } }
  }
  return u
}
/** router.ts, for a signed-in phone: what a phone may not do, whatever the person's own rights are; null = allowed */
export function deviceRefusal(opts: RouteOptions, method: string, user: UserContext): HttpError | null {
  if (!user.device) return null
  if (opts.auth === 'admin' || opts.auth === 'maker' || opts.pass === 'full' || (opts.design && method !== 'GET')) return new HttpError(403, 'denied', PHONE_MESSAGE)
  return null
}

/** routes a phone reaches through the phone listener without a session: the client's first questions, and pairing */
export const PHONE_OPEN: ReadonlySet<string> = new Set(['GET /status', 'GET /auth/session', 'POST /auth/logout', 'POST /devices/pair', 'POST /devices/claim', 'POST /devices/session'])
/**
 * router.ts, for a request that came through the phone listener, after the route is known and the session resolved:
 * only paired phones get in. null = go on.
 */
export function phoneGate(req: IncomingMessage, routeKey: string, opts: RouteOptions, user: UserContext | undefined): HttpError | null {
  if (!isPhoneRequest(req)) return null
  if (opts.auth === 'none') return PHONE_OPEN.has(routeKey) ? null : new HttpError(404, 'not-found', 'Unknown API route.')
  return user?.device ? null : new HttpError(401, 'unauthenticated', 'Pair this phone with the computer first.')
}

/* ------------------------------------------------------------------ routes */

/** Windows Firewall for the phone door (firewall.ts); the tests put in one that runs no PowerShell */
let fw = firewall()
export function setFirewallForTests(f: ReturnType<typeof firewall>): void { fw = f }

export function deviceRoutes(router: Router, services: CoreServices): void {
  const st = (): State => {
    // Personal only: in the suite these routes do not exist
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    return stateOf(services)
  }
  const body = (ctx: Ctx): Record<string, unknown> => {
    const b = ctx.body
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(422, 'invalid', 'Request body must be a JSON object.')
    return b as Record<string, unknown>
  }
  const on = (s: State): void => {
    if (!s.file.phoneAccess) throw new HttpError(403, 'denied', 'Phone access is switched off on the computer.')
  }
  const sweep = (s: State, now = Date.now()): void => {
    if (s.code && s.code.expires <= now) s.code = null
    for (const [id, p] of s.pending) if (now - p.at > PENDING_TTL_MS) s.pending.delete(id)
  }
  /** Tailscale for the page: the setting, the address found now, and where its door listens (only while access is on) */
  const tailscaleView = (s: State) => {
    const t = s.listener?.tailscale() ?? { address: null, url: null }
    return { on: s.file.tailscale, address: t.address, url: s.file.phoneAccess && s.file.tailscale ? t.url : null }
  }
  const view = (s: State) => {
    sweep(s)
    return {
      phoneAccess: s.file.phoneAccess,
      listening: s.file.phoneAccess ? (s.listener?.info() ?? null) : null,
      tailscale: tailscaleView(s),
      devices: s.file.devices.map((d) => ({ id: d.id, name: d.name, createdOn: d.createdOn, lastSeenOn: d.lastSeenOn || null })),
      pending: [...s.pending.entries()].filter(([, p]) => p.status === 'waiting').map(([id, p]) => ({ id, name: p.name })),
      codeValidUntil: s.code ? new Date(s.code.expires).toISOString() : null,
      limit: MAX_DEVICES,
    }
  }
  /** ends a device's session at once */
  const endSession = async (d: Device): Promise<void> => {
    if (d.sessionHash) await services.meta.sessions.remove(d.sessionHash).catch(() => {})
    d.sessionHash = ''
  }
  // wrong codes and tokens are counted per server: guessing 8 digits is not an option
  let failures: number[] = []
  const throttled = (now = Date.now()): boolean => {
    failures = failures.filter((t) => now - t < 60_000)
    return failures.length >= 20
  }

  router.add('GET', '/devices', async () => view(st()), { auth: 'user', pass: 'full' })

  // does Windows Firewall let phones reach the door? (read-only; 'unknown' off Windows or with the door shut)
  const doorHost = (s: State): string => {
    const url = s.file.phoneAccess ? s.listener?.info()?.url : undefined
    return url ? new URL(url).hostname : ''
  }
  /** the Tailscale door's address, '' when it is not open */
  const tailscaleHost = (s: State): string => {
    const url = tailscaleView(s).url
    return url ? new URL(url).hostname : ''
  }
  /** the check of the home door, and of the Tailscale door when it is open (the same rule; a public network stays shut) */
  const checkDoors = async (s: State) => {
    const host = doorHost(s)
    const ts = tailscaleHost(s)
    return { ...(host ? await fw.check(host) : { state: 'unknown' as const, network: '' }), ...(ts ? { tailscale: await fw.check(ts) } : {}) }
  }
  router.add('GET', '/devices/firewall', async () => checkDoors(st()), { auth: 'user', pass: 'full' })
  // on the person's click: Windows asks first (UAC); then the program may take connections on private networks
  router.add('POST', '/devices/firewall', async (ctx) => {
    const s = st()
    on(s)
    const done = await fw.allow()
    await services.meta.audit({ userId: ctx.user!.user.id, action: done ? 'personal.firewall.allowed' : 'personal.firewall.not_allowed', details: {} }).catch(() => {})
    return { done, ...(await checkDoors(s)) }
  }, { auth: 'user', pass: 'full' })

  router.add('PUT', '/devices/access', async (ctx) => {
    const s = st()
    const want = body(ctx).on
    if (typeof want !== 'boolean') throw new HttpError(422, 'invalid', 'on is true or false.', 'on')
    s.file.phoneAccess = want
    if (!want) {
      s.code = null
      s.pending.clear()
      for (const d of s.file.devices) await endSession(d)
    }
    save(s)
    try {
      if (want) await s.listener?.start()
      else await s.listener?.stop()
    } catch (e) {
      s.file.phoneAccess = false
      save(s)
      throw new HttpError(503, 'unavailable', `Phone access could not be switched on: ${e instanceof Error ? e.message : 'the listener did not start'}`)
    }
    await services.meta.audit({ userId: ctx.user!.user.id, action: want ? 'personal.phone_access.on' : 'personal.phone_access.off', details: {} }).catch(() => {})
    return view(s)
  }, { auth: 'user', pass: 'full' })

  // where phones come in: home Wi-Fi only (the default), or home Wi-Fi and Tailscale (docs/plan/personal-tailscale.md)
  router.add('PUT', '/devices/reach', async (ctx) => {
    const s = st()
    const want = body(ctx).tailscale
    if (typeof want !== 'boolean') throw new HttpError(422, 'invalid', 'tailscale is true or false.', 'tailscale')
    if (want && !s.file.tailscale && !s.listener?.tailscale().address) throw new HttpError(422, 'invalid', 'Tailscale is not connected on this computer. Open Tailscale, sign in, and try again.', 'tailscale')
    s.file.tailscale = want
    save(s)
    await s.listener?.refreshTailscale()
    await services.meta.audit({ userId: ctx.user!.user.id, action: want ? 'personal.phone_reach.tailscale_on' : 'personal.phone_reach.tailscale_off', details: {} }).catch(() => {})
    return view(s)
  }, { auth: 'user', pass: 'full' })

  router.add('POST', '/devices/pairing', async () => {
    const s = st()
    on(s)
    if (s.file.devices.length >= MAX_DEVICES) throw new HttpError(422, 'invalid', `At most ${MAX_DEVICES} phones can be paired. Remove one first.`)
    // Tailscale chosen: look once more (connected a moment ago?), so the code carries its address when there is one
    if (s.file.tailscale) await s.listener?.refreshTailscale()
    const code = String(randomInt(0, 100_000_000)).padStart(8, '0')
    s.code = { hash: sha(code), expires: Date.now() + CODE_TTL_MS, tries: 0 }
    const l = s.listener?.info() ?? null
    const tsUrl = tailscaleView(s).url
    const url = tsUrl ?? l?.url ?? ''
    // what the phone app reads from the QR code: where the computer is, which certificate to accept, the code
    const payload = JSON.stringify({ v: 1, app: 'appbuilder-personal', url, fp: l?.fingerprint ?? '', code })
    return { code, validUntil: new Date(s.code.expires).toISOString(), url, via: tsUrl ? 'tailscale' : 'home', fingerprint: l?.fingerprint ?? '', qrSvg: qrSvg(payload, { label: 'Pairing code for the phone app' }), qrText: payload }
  }, { auth: 'user', pass: 'full' })

  router.add('POST', '/devices/pair', async (ctx) => {
    const s = st()
    on(s)
    sweep(s)
    const b = body(ctx)
    const name = cleanDeviceName(b.name)
    if (!name) throw new HttpError(422, 'invalid', 'Give this phone a name.', 'name')
    const refused = new HttpError(403, 'denied', 'This code is wrong or no longer valid. Ask for a new one on the computer.')
    if (throttled() || !s.code || typeof b.code !== 'string') {
      failures.push(Date.now())
      throw refused
    }
    if (!same(sha(b.code.replace(/\s/g, '')), s.code.hash)) {
      failures.push(Date.now())
      // a few wrong tries end the code: a new one must be asked for on the computer
      if (++s.code.tries >= CODE_TRIES) s.code = null
      throw refused
    }
    // usable once
    s.code = null
    if (s.file.devices.length + [...s.pending.values()].filter((p) => p.status !== 'refused').length >= MAX_DEVICES) throw new HttpError(422, 'invalid', `At most ${MAX_DEVICES} phones can be paired.`)
    const pairingId = `pair_${randomBytes(9).toString('hex')}`
    const secret = randomBytes(24).toString('base64url')
    s.pending.set(pairingId, { secretHash: sha(secret), name, at: Date.now(), status: 'waiting', userId: '' })
    return { pairingId, secret, name }
  }, { auth: 'none' })

  router.add('POST', '/devices/pending/:id', async (ctx) => {
    const s = st()
    sweep(s)
    const p = s.pending.get(ctx.params.id)
    if (!p || p.status !== 'waiting') throw new HttpError(404, 'not-found', 'This phone is not waiting any more.')
    const confirm = body(ctx).confirm
    if (typeof confirm !== 'boolean') throw new HttpError(422, 'invalid', 'confirm is true or false.', 'confirm')
    p.status = confirm ? 'confirmed' : 'refused'
    p.userId = ctx.user!.user.id
    await services.meta.audit({ userId: ctx.user!.user.id, action: confirm ? 'personal.phone.confirmed' : 'personal.phone.refused', details: { name: p.name } }).catch(() => {})
    return view(s)
  }, { auth: 'user', pass: 'full' })

  router.add('POST', '/devices/claim', async (ctx) => {
    const s = st()
    on(s)
    sweep(s)
    const b = body(ctx)
    const p = typeof b.pairingId === 'string' ? s.pending.get(b.pairingId) : undefined
    if (throttled() || !p || typeof b.secret !== 'string' || !same(sha(b.secret), p.secretHash)) {
      failures.push(Date.now())
      throw new HttpError(403, 'denied', 'This pairing is not known. Start again with a new code.')
    }
    if (p.status === 'waiting') return { status: 'waiting' }
    s.pending.delete(b.pairingId as string)
    if (p.status === 'refused') throw new HttpError(403, 'denied', 'Pairing was refused on the computer.')
    if (s.file.devices.length >= MAX_DEVICES) throw new HttpError(422, 'invalid', `At most ${MAX_DEVICES} phones can be paired.`)
    const token = `abd_${randomBytes(32).toString('base64url')}`
    const now = new Date().toISOString()
    const d: Device = { id: `dev_${randomBytes(8).toString('hex')}`, name: p.name, userId: p.userId, tokenHash: sha(token), sessionHash: '', createdOn: now, lastSeenOn: '' }
    s.file.devices.push(d)
    save(s)
    // the token is given exactly once; only its hash is kept here
    return { status: 'paired', deviceId: d.id, token, name: d.name }
  }, { auth: 'none' })

  router.add('POST', '/devices/session', async (ctx) => {
    const s = st()
    on(s)
    const b = body(ctx)
    const d = typeof b.deviceId === 'string' ? s.file.devices.find((x) => x.id === b.deviceId) : undefined
    if (throttled() || !d || typeof b.token !== 'string' || !same(sha(b.token), d.tokenHash)) {
      failures.push(Date.now())
      throw new HttpError(401, 'unauthenticated', 'This phone is not paired with the computer (any more). Pair it again.')
    }
    const user = await services.meta.users.get(d.userId)
    if (!user || user.status === 'disabled') throw new HttpError(401, 'unauthenticated', 'This phone is not paired with the computer (any more). Pair it again.')
    await endSession(d)
    await createSession(services, ctx, d.userId)
    d.sessionHash = requestSession(ctx.req)?.idHash ?? ''
    d.lastSeenOn = new Date().toISOString()
    save(s)
    return { ok: true, deviceId: d.id, name: d.name }
  }, { auth: 'none' })

  router.add('DELETE', '/devices/:id', async (ctx) => {
    const s = st()
    const d = s.file.devices.find((x) => x.id === ctx.params.id)
    if (!d) throw new HttpError(404, 'not-found', 'This phone is not paired.')
    await endSession(d)
    s.file.devices = s.file.devices.filter((x) => x !== d)
    save(s)
    for (const [hash, id] of s.internal) if (id === d.id) s.internal.delete(hash)
    linkBook(services).endForDevice(d.id, 'removed')
    for (const fn of s.removed) await Promise.resolve().then(() => fn(d)).catch(() => {})
    // what the phone kept for offline use (entries that wait, rows, drafts) was sealed with a key of the person's
    // current epoch: a new epoch means no key the server gives out again opens it. This also empties the offline
    // stores of the person's other devices; they fill again at their next use.
    if (services.state.db) await raiseOfflineEpoch(services.state.db, d.userId, ctx.user!.user.id).catch(() => {})
    await services.meta.audit({ userId: ctx.user!.user.id, action: 'personal.phone.removed', details: { name: d.name } }).catch(() => {})
    return view(s)
  }, { auth: 'user', pass: 'full' })

  /* -------------------------------------------------- the phone as camera, microphone, speaker, location (link.ts) */

  const book = linkBook(services)
  /** which side asks: a phone's session is the phone side, the person's own session the computer side */
  const side = (ctx: Ctx): { side: LinkSide; who: { userId: string; deviceId?: string } } => {
    const u = ctx.user!
    return u.device ? { side: 'phone', who: { userId: u.user.id, deviceId: u.device } } : { side: 'computer', who: { userId: u.user.id } }
  }
  const phoneOnly = (ctx: Ctx): string => {
    if (!ctx.user?.device) throw new HttpError(403, 'denied', 'Only a paired phone does this.')
    return ctx.user.device
  }

  // the computer asks a paired phone to share; the code and QR code are shown on the computer only
  router.add('POST', '/devices/links', async (ctx) => {
    const s = st()
    on(s)
    const b = body(ctx)
    const d = typeof b.deviceId === 'string' ? s.file.devices.find((x) => x.id === b.deviceId && x.userId === ctx.user!.user.id) : undefined
    if (!d) throw new HttpError(404, 'not-found', 'This phone is not paired.')
    const kinds = cleanKinds(b.kinds)
    if (!kinds) throw new HttpError(422, 'invalid', 'Choose what the phone shares: camera, microphone, speaker or location.', 'kinds')
    const { link, code } = book.create(ctx.user!.user.id, d, kinds)
    const door = tailscaleView(s).url ?? s.listener?.info()?.url ?? ''
    // what the phone's camera app opens: the phone's own page, with the code filled in (it still asks to allow)
    const url = door ? `${door}/?link=${code}#u-phonesync` : ''
    await services.meta.audit({ userId: ctx.user!.user.id, action: 'personal.phone_link.asked', details: { name: d.name, kinds } }).catch(() => {})
    return { link, code, url, qrSvg: url ? qrSvg(url, { label: 'Link code for the phone' }) : '' }
  }, { auth: 'user', pass: 'full' })

  router.add('GET', '/devices/links', async (ctx) => {
    st()
    return { links: book.list(ctx.user!.user.id) }
  }, { auth: 'user', pass: 'full' })

  // the phone: is the computer asking (who, for what; never the code), and the link that runs now
  router.add('GET', '/devices/link', async (ctx) => {
    st()
    const id = phoneOnly(ctx)
    return { waiting: book.waitingFor(id), active: book.activeFor(id) }
  }, { auth: 'user' })

  router.add('POST', '/devices/link/accept', async (ctx) => {
    st()
    const id = phoneOnly(ctx)
    const link = book.accept(id, body(ctx).code)
    await services.meta.audit({ userId: ctx.user!.user.id, action: 'personal.phone_link.allowed', details: { name: link.deviceName, kinds: link.kinds } }).catch(() => {})
    return { link }
  }, { auth: 'user' })

  router.add('POST', '/devices/links/:id/signal', async (ctx) => {
    st()
    const { side: sd, who } = side(ctx)
    return book.post(ctx.params.id, sd, who, ctx.body)
  }, { auth: 'user' })

  router.add('GET', '/devices/links/:id/signal', async (ctx) => {
    st()
    const { side: sd, who } = side(ctx)
    const after = Number(ctx.query.get('after') ?? 0)
    const wait = Number(ctx.query.get('wait') ?? 0)
    return book.read(ctx.params.id, sd, who, Number.isFinite(after) ? after : 0, Number.isFinite(wait) ? wait : 0)
  }, { auth: 'user' })

  router.add('DELETE', '/devices/links/:id', async (ctx) => {
    st()
    const { side: sd, who } = side(ctx)
    const link = book.endBy(ctx.params.id, sd, who)
    await services.meta.audit({ userId: ctx.user!.user.id, action: 'personal.phone_link.ended', details: { name: link.deviceName, by: sd } }).catch(() => {})
    return { link }
  }, { auth: 'user' })
}

/** the links of a server (link.ts), one book per server */
const books = new WeakMap<object, LinkBook>()
export function linkBook(services: object): LinkBook {
  let b = books.get(services)
  if (!b) books.set(services, (b = new LinkBook()))
  return b
}
