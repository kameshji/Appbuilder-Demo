/**
 * PA Studio, the community on the computer (docs/plan/personal-community-spec.md, package C1): the person's platform
 * account at the gateway (gateway/site/app/platform.php), and the pending flag.
 *
 * - Joining is the person's choice (their consent is recorded, personal/edition.ts) and works in every edition. What
 *   goes to the gateway is the account (handle, name, headline). Nothing of the workspace goes there.
 * - The computer is a device of the gateway with the ONE key it has for it (cloud/index.ts: gatewayDevice); no password
 *   and no second key. The address comes from communityEndpoint() only.
 * - While joined, a timer asks the pulse ("anything pending for this device?") with a short ticket. Only when the
 *   answer is yes the events are fetched, kept here (the newest ones) and confirmed as taken.
 * - Leaving deletes the account at the gateway and what is kept here.
 *
 * Kept in <workspace>/community.json: the account as last seen, the number of the last event taken, the newest events.
 *
 * Routes (Personal only; 404 in the suite):
 *   GET    /personal/community            the state for the page
 *   POST   /personal/community/join       { handle, name, headline? }   (the person agrees by calling it)
 *   POST   /personal/community/profile    { name?, headline? }
 *   POST   /personal/community/check      ask the gateway now
 *   DELETE /personal/community            leave: delete the account
 */
import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../contracts.ts'
import type { Router } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { asHttp, forgetGatewayRegistration, gatewayDevice, withLicence, type GatewayDevice } from '../cloud/index.ts'
import { GatewayError, type PlatformAccount, type PlatformEvent } from '../cloud/gateway-client.ts'
import { communityAvailable, communityConsent, communityEndpoint, personalFor, setCommunityConsent } from '../personal/edition.ts'
import { errText, log } from '../util.ts'

export const COMMUNITY_FILE_NAME = 'community.json'
export const DEFAULT_PULSE_MS = 30_000
const EVENTS_KEPT = 50
/** a ticket is asked for anew this long before it ends */
const TICKET_MARGIN_MS = 30_000

export interface CommunityAccount { id: string; handle: string; name: string; headline: string; status: string }
interface CommunityFile { v: 1; account: CommunityAccount | null; seen: number; events: PlatformEvent[] }
const emptyFile = (): CommunityFile => ({ v: 1, account: null, seen: 0, events: [] })

function readFile(dir: string): CommunityFile {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, COMMUNITY_FILE_NAME), 'utf8')) as Partial<CommunityFile>
    if (!o || o.v !== 1) return emptyFile()
    const a = o.account
    const text = (x: unknown) => (typeof x === 'string' ? x : '')
    return {
      v: 1,
      account: a && typeof a.id === 'string' && typeof a.handle === 'string' ? { id: a.id, handle: a.handle, name: text(a.name), headline: text(a.headline), status: text(a.status) || 'active' } : null,
      seen: Number.isSafeInteger(o.seen) && o.seen! >= 0 ? o.seen! : 0,
      events: (Array.isArray(o.events) ? o.events : []).filter((e) => e && Number.isSafeInteger(e.seq) && typeof e.kind === 'string' && typeof e.ref === 'string' && typeof e.at === 'string').slice(-EVENTS_KEPT),
    }
  } catch {
    return emptyFile()
  }
}
function writeFile(dir: string, f: CommunityFile): void {
  const file = path.join(dir, COMMUNITY_FILE_NAME)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}

export interface CommunityOptions {
  /** how often the pulse is asked; 0: only when asked */
  pulseMs?: number
}
interface State {
  file: CommunityFile
  dir: string
  timer: ReturnType<typeof setInterval> | null
  pulseMs: number
  ticket: { value: string; until: number } | null
  /** the gateway's answer to the last pulse */
  pending: boolean
  last: { at: string; error: string | null } | null
  busy: Promise<unknown> | null
}
const states = new WeakMap<object, State>()
function stateOf(services: CoreServices): State {
  let s = states.get(services)
  if (!s) {
    const dir = services.config.workspaceDir
    s = { file: readFile(dir), dir, timer: null, pulseMs: DEFAULT_PULSE_MS, ticket: null, pending: false, last: null, busy: null }
    states.set(services, s)
  }
  return s
}
const save = (s: State): void => writeFile(s.dir, s.file)
const kept = (a: PlatformAccount): CommunityAccount => ({ id: a.id, handle: a.handle, name: a.name, headline: a.headline, status: a.status })

/* ------------------------------------------------------------------ talking to the gateway */

/** what the gateway said, as this server's own error (the person reads the message) */
function asOurs(e: unknown): never {
  if (e instanceof GatewayError) {
    if (e.code === 'bad_handle') throw new HttpError(400, 'invalid', e.message, 'handle')
    if (e.code === 'handle_taken') throw new HttpError(409, 'conflict', e.message, 'handle')
    if (e.code === 'bad_request') throw new HttpError(400, 'invalid', e.message)
    if (e.code === 'account_suspended') throw new HttpError(403, 'denied', 'Your account is suspended. Write to support to learn why.')
    if (e.status === 0) throw new HttpError(503, 'cloud_unavailable', 'The community could not be reached. Try again when this computer is online.')
  }
  return asHttp(e)
}

/**
 * One call as this computer. The gateway forgets a device it has not seen for a long time: then the computer registers
 * again (the account belongs to the licence, so nothing is lost) and the call is made once more.
 */
async function asDevice<T>(services: CoreServices, fn: (d: GatewayDevice) => Promise<T>): Promise<T> {
  const endpoint = communityEndpoint(services)
  const once = async () => { const d = await gatewayDevice(services, endpoint); return withLicence(services, d, () => fn(d)) }
  try {
    return await once()
  } catch (e) {
    if (!(e instanceof GatewayError) || e.code !== 'bad_signature') throw e
    forgetGatewayRegistration(services)
    stateOf(services).ticket = null
    return once()
  }
}

async function ticketOf(services: CoreServices, s: State): Promise<string> {
  if (s.ticket && s.ticket.until - TICKET_MARGIN_MS > Date.now()) return s.ticket.value
  const t = await asDevice(services, (d) => d.client.pfTicket())
  s.ticket = { value: t.ticket, until: Date.now() + t.ttlMs }
  return t.ticket
}

/** the pulse, and the events when something is pending. Returns how many events were taken. */
async function checkOnce(services: CoreServices): Promise<number> {
  const s = stateOf(services)
  if (!communityConsent(services) || !s.file.account) return 0
  const endpoint = communityEndpoint(services)
  const withTicket = async <T>(fn: (ticket: string, d: GatewayDevice) => Promise<T>): Promise<T> => {
    const d = await gatewayDevice(services, endpoint)
    try {
      return await fn(await ticketOf(services, s), d)
    } catch (e) {
      // ended early (the gateway's clock, a new registration): one new ticket, once
      if (!(e instanceof GatewayError) || e.code !== 'ticket_invalid') throw e
      s.ticket = null
      return fn(await ticketOf(services, s), d)
    }
  }
  const pulse = await withTicket((t, d) => d.client.pfPulse(t))
  s.pending = pulse.lastEvent > s.file.seen
  if (!s.pending) {
    // this computer has everything; the gateway may not know it yet (a confirmation that got lost)
    if (pulse.pending) await asDevice(services, (d) => d.client.pfSeen(s.file.seen))
    return 0
  }
  let taken = 0
  for (let more = true; more;) {
    const page = await withTicket((t, d) => d.client.pfEvents(t, s.file.seen))
    for (const e of page.events) {
      if (e.seq <= s.file.seen) continue
      s.file.events.push({ seq: e.seq, kind: e.kind, ref: e.ref, at: e.at })
      s.file.seen = e.seq
      taken++
    }
    // events that were cleaned up at the gateway before this computer came back: nothing to fetch, move on
    if (!page.events.length) s.file.seen = Math.max(s.file.seen, page.lastEvent)
    more = page.more && page.events.length > 0
  }
  s.file.events = s.file.events.slice(-EVENTS_KEPT)
  // written BEFORE it is confirmed: an event is never confirmed and then lost
  save(s)
  await asDevice(services, (d) => d.client.pfSeen(s.file.seen))
  s.pending = false
  return taken
}

/** one check at a time; never throws (the timer) */
export async function checkCommunity(services: CoreServices): Promise<{ taken: number; error: string | null }> {
  const s = stateOf(services)
  while (s.busy) await s.busy.catch(() => {})
  const run = (async () => {
    try {
      const taken = await checkOnce(services)
      s.last = { at: new Date().toISOString(), error: null }
      return { taken, error: null }
    } catch (e) {
      const error = e instanceof GatewayError ? (e.status === 0 ? 'The community could not be reached.' : `The community refused: ${e.message}`) : e instanceof HttpError ? e.message : errText(e).slice(0, 300)
      s.last = { at: new Date().toISOString(), error }
      return { taken: 0, error }
    }
  })()
  s.busy = run
  try {
    return await run
  } finally {
    if (s.busy === run) s.busy = null
  }
}

function setTimer(services: CoreServices): void {
  const s = stateOf(services)
  if (s.timer) clearInterval(s.timer)
  s.timer = null
  if (s.pulseMs > 0 && personalFor(services).personal && communityConsent(services) && s.file.account) {
    s.timer = setInterval(() => { void checkCommunity(services) }, s.pulseMs)
    s.timer.unref?.()
  }
}

/** server/main.ts and tests: the timer */
export function startCommunity(services: CoreServices, o: CommunityOptions = {}): void {
  const s = stateOf(services)
  if (o.pulseMs !== undefined) s.pulseMs = o.pulseMs
  setTimer(services)
}
export function stopCommunity(services: CoreServices): void {
  const s = states.get(services)
  if (s?.timer) clearInterval(s.timer)
  if (s) s.timer = null
}

/* ------------------------------------------------------------------ routes */

export interface CommunityView {
  /** this build has an address for the community */
  available: boolean
  /** the person joined (consent recorded) and has an account */
  joined: boolean
  account: CommunityAccount | null
  /** something is waiting at the gateway that this computer has not taken yet */
  pending: boolean
  /** the newest events, newest first */
  events: PlatformEvent[]
  lastCheck: { at: string; error: string | null } | null
}

export function communityRoutes(router: Router, services: CoreServices): void {
  const personal = (): void => { if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.') }
  const view = (): CommunityView => {
    const s = stateOf(services)
    const joined = !!communityConsent(services) && !!s.file.account
    return { available: communityAvailable(services), joined, account: joined ? s.file.account : null, pending: joined && s.pending, events: joined ? [...s.file.events].reverse() : [], lastCheck: s.last }
  }
  const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.trim().slice(0, max) : undefined)

  router.add('GET', '/personal/community', async () => { personal(); return view() }, { auth: 'user', noEnvironment: true })

  router.add('POST', '/personal/community/join', async (ctx) => {
    personal()
    const b = (ctx.body ?? {}) as Record<string, unknown>
    const handle = (text(b.handle, 40) ?? '').toLowerCase()
    const name = text(b.name, 80) ?? ''
    if (!/^[a-z][a-z0-9_]{2,29}$/.test(handle)) throw new HttpError(400, 'invalid', 'A handle is 3 to 30 characters: small letters, digits and _, starting with a letter.', 'handle')
    if (name.length < 2) throw new HttpError(400, 'invalid', 'Type your name.', 'name')
    if (!communityAvailable(services)) throw new HttpError(503, 'cloud_not_configured', 'The community is not available in this build.')
    const s = stateOf(services)
    const had = communityConsent(services)
    // joining is the consent: from here on the gate lets this computer talk to the community
    if (!had) setCommunityConsent(services, ctx.user!.user.id)
    try {
      // the licence may have an account already (PA Studio set up again): it is taken as it is
      const account = await asDevice(services, async (d) => (await d.client.pfAccount()) ?? d.client.pfCreate({ handle, name, headline: text(b.headline, 160) ?? '' }))
      s.file = { ...emptyFile(), account: kept(account) }
      save(s)
    } catch (e) {
      // nothing was made: the consent given for this try is taken back
      if (!had) setCommunityConsent(services, null)
      return asOurs(e)
    }
    await services.install.audit({ userId: ctx.user!.user.id, action: 'personal.community.joined', environmentId: null, details: { handle: s.file.account!.handle } }).catch(() => {})
    log('info', `PA Studio: joined the community as @${s.file.account!.handle}`)
    setTimer(services)
    await checkCommunity(services)
    return view()
  }, { auth: 'admin', noEnvironment: true })

  router.add('POST', '/personal/community/profile', async (ctx) => {
    personal()
    const s = stateOf(services)
    const b = (ctx.body ?? {}) as Record<string, unknown>
    const change = { ...(typeof b.name === 'string' ? { name: text(b.name, 80)! } : {}), ...(typeof b.headline === 'string' ? { headline: text(b.headline, 160)! } : {}) }
    if (change.name !== undefined && change.name.length < 2) throw new HttpError(400, 'invalid', 'Type your name.', 'name')
    try {
      const account = await asDevice(services, (d) => d.client.pfProfile(change))
      s.file.account = kept(account)
      save(s)
    } catch (e) {
      return asOurs(e)
    }
    return view()
  }, { auth: 'admin', noEnvironment: true })

  router.add('POST', '/personal/community/check', async () => {
    personal()
    communityEndpoint(services)
    await checkCommunity(services)
    return view()
  }, { auth: 'user', noEnvironment: true })

  router.add('DELETE', '/personal/community', async (ctx) => {
    personal()
    const s = stateOf(services)
    if (communityConsent(services)) {
      try {
        await asDevice(services, (d) => d.client.pfDelete())
      } catch (e) {
        return asOurs(e)
      }
    }
    setCommunityConsent(services, null)
    s.file = emptyFile()
    s.ticket = null
    s.pending = false
    save(s)
    setTimer(services)
    await services.install.audit({ userId: ctx.user!.user.id, action: 'personal.community.left', environmentId: null, details: {} }).catch(() => {})
    return view()
  }, { auth: 'admin', noEnvironment: true })
}
