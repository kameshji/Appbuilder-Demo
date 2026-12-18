/**
 * PA Studio, the community on the computer (docs/plan/personal-community-spec.md, package C1): the person's platform
 * account at the gateway (gateway/site/app/platform.php), and the pending flag.
 *
 * - Revision 3 (section 17.1): every activated copy is a member. The computer makes the account of its licence by
 *   itself (a neutral handle and name, nothing personal); the person chooses how they appear (POST .../name) and may
 *   turn the community off on this computer (DELETE, which deletes the account), and on again. Nothing of the
 *   workspace goes there.
 * - The computer is a device of the gateway with the ONE key it has for it (cloud/index.ts: gatewayDevice); no password
 *   and no second key. The address comes from communityEndpoint() only.
 * - While joined, a timer asks the pulse ("anything pending for this device?") with a short ticket. Only when the
 *   answer is yes the events are fetched, kept here (the newest ones) and confirmed as taken.
 * - Leaving deletes the account at the gateway and what is kept here.
 * - The doorbell (bell.ts, docs/plan/community-realtime.md): while a websocket to Supabase Realtime is live, a ring
 *   makes the check run at once and the pulse slows to a safety check every 5 minutes; without it, the pulse as above.
 *
 * Kept in <workspace>/community.json: the account as last seen, the number of the last event taken, the newest events.
 *
 * Routes (Personal only; 404 in the suite):
 *   GET    /personal/community            the state for the page
 *   POST   /personal/community/join       { handle, name, headline? }   on again, and how one appears (older screens)
 *   POST   /personal/community/on         on again (the account is made by itself)
 *   POST   /personal/community/name       { handle?, name }   how one appears: the handle once, the name any time
 *   the topics: forum.ts
 *   POST   /personal/community/profile    { name?, headline?, about?, skills?, links?, visibility?, listed? }
 *   GET    /personal/community/people?q=  find people;  GET /personal/community/people/:handle  one profile
 *   GET    /personal/community/connections;  POST the same { handle, note? };  POST .../accept | ignore | remove { handle }
 *   conversations (direct messages): conversations.ts
 *   GET    /personal/community/blocks;  POST the same { handle };  POST .../remove { handle }
 *   POST   /personal/community/check      ask the gateway now
 *   DELETE /personal/community            turn off on this computer: delete the account
 */
import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../contracts.ts'
import type { Ctx, Router } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { asHttp, forgetGatewayRegistration, gatewayDevice, withLicence, type GatewayDevice } from '../cloud/index.ts'
import { GatewayError, type PlatformAccount, type PlatformEvent, type PlatformProfile, type ProfileChange } from '../cloud/gateway-client.ts'
import { communityAvailable, communityConsent, communityEndpoint, communityTurnedOff, personalFor, setCommunityConsent } from '../personal/edition.ts'
import { errText, log } from '../util.ts'
import { conversationRoutes, forgetConversationKeys, ringConversations } from './conversations.ts'
import { startBell, type Bell, type BellAnswer, type BellState } from './bell.ts'
import { circleRoutes } from './circles.ts'
import { forgetShared, shareRoutes } from './share.ts'
import { postRoutes } from './posts.ts'
import { forumRoutes } from './forum.ts'
import { communityPhoneRoutes, forgetCommunityPhones } from './phone.ts'

export const COMMUNITY_FILE_NAME = 'community.json'
export const DEFAULT_PULSE_MS = 30_000
/** while the doorbell is live: a safety check this often (a ring that was lost is found then) */
export const LIVE_PULSE_MS = 5 * 60_000
const EVENTS_KEPT = 50
/** a ticket is asked for anew this long before it ends */
const TICKET_MARGIN_MS = 30_000

export interface CommunityAccount { id: string; handle: string; name: string; headline: string; status: string }
/** `named`: the person has chosen how they appear (null: not known yet; the topics' own answer tells) */
interface CommunityFile { v: 1; account: CommunityAccount | null; profile: PlatformProfile | null; seen: number; events: PlatformEvent[]; named?: boolean | null }
const emptyFile = (): CommunityFile => ({ v: 1, account: null, profile: null, seen: 0, events: [], named: null })

const VIS = ['public', 'connections']
/** the profile's parts as kept in the file, or null when they are not whole (they are fetched again) */
function keptProfile(v: unknown): PlatformProfile | null {
  const p = v as Partial<PlatformProfile> | null
  const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string')
  if (!p || typeof p.about !== 'string' || !strings(p.skills) || !strings(p.links) || typeof p.listed !== 'boolean' || !p.visibility) return null
  const { about, skills, links } = p.visibility
  if (!VIS.includes(about) || !VIS.includes(skills) || !VIS.includes(links)) return null
  return { photo: typeof p.photo === 'string' ? p.photo : null, about: p.about, skills: p.skills, links: p.links, listed: p.listed, visibility: { about, skills, links } }
}

/** the profile photo changed (posts.ts): the kept profile follows */
export function keepPhoto(services: CoreServices, photo: string | null): void {
  const s = stateOf(services)
  if (!s.file.profile) return
  s.file.profile = { ...s.file.profile, photo }
  save(s)
}

function readFile(dir: string): CommunityFile {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, COMMUNITY_FILE_NAME), 'utf8')) as Partial<CommunityFile>
    if (!o || o.v !== 1) return emptyFile()
    const a = o.account
    const text = (x: unknown) => (typeof x === 'string' ? x : '')
    return {
      v: 1,
      account: a && typeof a.id === 'string' && typeof a.handle === 'string' ? { id: a.id, handle: a.handle, name: text(a.name), headline: text(a.headline), status: text(a.status) || 'active' } : null,
      profile: keptProfile(o.profile),
      seen: Number.isSafeInteger(o.seen) && o.seen! >= 0 ? o.seen! : 0,
      events: (Array.isArray(o.events) ? o.events : []).filter((e) => e && Number.isSafeInteger(e.seq) && typeof e.kind === 'string' && typeof e.ref === 'string' && typeof e.at === 'string').slice(-EVENTS_KEPT),
      named: typeof o.named === 'boolean' ? o.named : null,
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
  /** the doorbell (bell.ts); by default on when the pulse runs by itself */
  bell?: boolean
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
  /** the doorbell: wanted here, the running one, and its state */
  bellOn: boolean
  bell: Bell | null
  bellState: BellState
  /** a check asked for by a ring is waiting to start */
  queued: boolean
}
const states = new WeakMap<object, State>()
function stateOf(services: CoreServices): State {
  let s = states.get(services)
  if (!s) {
    const dir = services.config.workspaceDir
    s = { file: readFile(dir), dir, timer: null, pulseMs: DEFAULT_PULSE_MS, ticket: null, pending: false, last: null, busy: null, bellOn: false, bell: null, bellState: 'off', queued: false }
    states.set(services, s)
  }
  return s
}
const save = (s: State): void => writeFile(s.dir, s.file)
const kept = (a: PlatformAccount): CommunityAccount => ({ id: a.id, handle: a.handle, name: a.name, headline: a.headline, status: a.status })

/* ------------------------------------------------------------------ talking to the gateway */

/** what the gateway said, as this server's own error (the person reads the message) */
export function asOurs(e: unknown): never {
  if (e instanceof GatewayError) {
    if (e.code === 'bad_handle') throw new HttpError(400, 'invalid', e.message, 'handle')
    if (e.code === 'handle_taken') throw new HttpError(409, 'conflict', e.message, 'handle')
    if (e.code === 'bad_request') throw new HttpError(400, 'invalid', e.message)
    if (e.code === 'not_found') throw new HttpError(404, 'not-found', e.message)
    if (e.code === 'rate_limited') throw new HttpError(429, 'rate_limited', e.message)
    if (e.code === 'too_many_requests') throw new HttpError(409, 'conflict', e.message)
    if (e.code === 'not_connected' || e.code === 'forbidden' || e.code === 'computer_only') throw new HttpError(403, 'denied', e.message)
    if (e.code === 'edition_required') throw new HttpError(403, 'edition_required', e.message)
    if (e.code === 'bad_package' || e.code === 'bad_image' || e.code === 'bad_link') throw new HttpError(400, 'invalid', e.message)
    if (e.code === 'gone') throw new HttpError(409, 'conflict', e.message)
    if (['already', 'banned', 'circle_full', 'limit_reached', 'owner_stays', 'cancelled'].includes(e.code)) throw new HttpError(409, 'conflict', e.message)
    if (e.code === 'no_account') throw new HttpError(403, 'community_not_joined', 'The community is off until you join it.')
    if (e.code === 'account_suspended') throw new HttpError(403, 'denied', 'Your account is suspended. Write to support to learn why.')
    if (e.status === 0) throw new HttpError(503, 'cloud_unavailable', 'The community could not be reached. Try again when this computer is online.')
  }
  return asHttp(e)
}

/**
 * One call as this computer. The gateway forgets a device it has not seen for a long time: then the computer registers
 * again (the account belongs to the licence, so nothing is lost) and the call is made once more.
 */
export async function asDevice<T>(services: CoreServices, fn: (d: GatewayDevice) => Promise<T>): Promise<T> {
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

/** a read with this computer's ticket (the pulse, the events, an open conversation); a ticket that ended is replaced once */
export async function readWithTicket<T>(services: CoreServices, fn: (ticket: string, d: GatewayDevice) => Promise<T>): Promise<T> {
  const s = stateOf(services)
  const d = await gatewayDevice(services, communityEndpoint(services))
  try {
    return await fn(await ticketOf(services, s), d)
  } catch (e) {
    // ended early (the gateway's clock, a new registration): one new ticket, once
    if (!(e instanceof GatewayError) || e.code !== 'ticket_invalid') throw e
    s.ticket = null
    return fn(await ticketOf(services, s), d)
  }
}

/** the person's account while joined, or null */
export function communityAccount(services: CoreServices): CommunityAccount | null {
  return communityConsent(services) ? stateOf(services).file.account : null
}

/** the newest events this computer has taken, oldest first; none while not joined (assistant/notices.ts reads them, nothing is asked) */
export function communityEvents(services: CoreServices): PlatformEvent[] {
  const s = stateOf(services)
  return communityConsent(services) && s.file.account ? [...s.file.events] : []
}

/** what the topics said about me (forum.ts): whether I have chosen how I appear */
export function keepNamed(services: CoreServices, named: boolean, account?: PlatformAccount): void {
  const s = stateOf(services)
  if (!s.file.account) return
  if (s.file.named === named && !account) return
  s.file.named = named
  if (account) s.file.account = kept(account)
  save(s)
}

/** an account the computer made by itself starts with a handle like this; the person has not chosen one */
const AUTO_HANDLE = /^member_[a-z0-9]{6}$/

/**
 * Revision 3: the account of this licence, made by the computer itself when there is none (nothing personal in it).
 * Only when the copy is activated, the community is on here and this build has an address. Throws what the gateway
 * said; callers that must not fail catch it.
 */
export async function ensureAccount(services: CoreServices): Promise<CommunityAccount | null> {
  const s = stateOf(services)
  if (s.file.account) return s.file.account
  const p = personalFor(services)
  if (!p.personal || !p.activated || !communityConsent(services) || !communityAvailable(services)) return null
  const mine = await asDevice(services, async (d) => {
    const had = await d.client.pfMine()
    if (had) return had
    await d.client.pfDo('POST', '/v1/pf/account', { auto: true })
    return (await d.client.pfMine())!
  })
  s.file = { ...emptyFile(), account: kept(mine.account), profile: mine.profile, named: AUTO_HANDLE.test(mine.account.handle) ? false : null }
  save(s)
  setTimer(services)
  log('info', 'PA Studio: this copy is a member of the community')
  return s.file.account
}

/** the pulse, and the events when something is pending. Returns how many events were taken. */
async function checkOnce(services: CoreServices): Promise<number> {
  const s = stateOf(services)
  if (!communityConsent(services) || !s.file.account) return 0
  communityEndpoint(services)
  // joined with a copy that knew no profile parts yet: they are fetched once
  if (!s.file.profile) {
    const mine = await asDevice(services, (d) => d.client.pfMine())
    if (mine) { s.file.account = kept(mine.account); s.file.profile = mine.profile; save(s) }
  }
  const withTicket = <T>(fn: (ticket: string, d: GatewayDevice) => Promise<T>): Promise<T> => readWithTicket(services, fn)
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
      if (!s.file.account && communityConsent(services)) await ensureAccount(services)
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

/** the doorbell is live: rings arrive (the screens and the conversation reads go by it) */
export function communityLive(services: CoreServices): boolean {
  return states.get(services)?.bellState === 'live'
}

/** a check as soon as the one running (if any) is done; rings while one waits are one check */
function checkSoon(services: CoreServices): void {
  const s = stateOf(services)
  if (s.queued) return
  s.queued = true
  void (async () => {
    while (s.busy) await s.busy.catch(() => {})
    s.queued = false
    await checkCommunity(services)
  })()
}

function setPulse(services: CoreServices): void {
  const s = stateOf(services)
  if (s.timer) clearInterval(s.timer)
  s.timer = null
  if (s.pulseMs > 0 && personalFor(services).personal && communityConsent(services) && s.file.account) {
    s.timer = setInterval(() => { void checkCommunity(services) }, s.bellState === 'live' ? Math.max(s.pulseMs, LIVE_PULSE_MS) : s.pulseMs)
    s.timer.unref?.()
  }
}

function setTimer(services: CoreServices): void {
  const s = stateOf(services)
  setPulse(services)
  const wanted = s.bellOn && personalFor(services).personal && !!communityConsent(services) && !!s.file.account && communityAvailable(services)
  if (!wanted) {
    s.bell?.stop()
    s.bell = null
    s.bellState = 'off'
    return
  }
  if (s.bell) return
  s.bell = startBell({
    token: () => asDevice(services, (d) => d.client.pfDo<BellAnswer>('POST', '/v1/pf/realtime', {})),
    ring: (n) => {
      // whatever is open reads at once; the events only when there is a new one
      ringConversations(services)
      if (n > s.file.seen) checkSoon(services)
    },
    joined: () => { ringConversations(services); checkSoon(services) },
    state: (st) => {
      const was = s.bellState === 'live'
      s.bellState = st
      if (was !== (st === 'live')) setPulse(services)
    },
  })
}

/** server/main.ts and tests: the timer */
export function startCommunity(services: CoreServices, o: CommunityOptions = {}): void {
  const s = stateOf(services)
  if (o.pulseMs !== undefined) s.pulseMs = o.pulseMs
  s.bellOn = o.bell ?? s.pulseMs > 0
  setTimer(services)
  // a member from activation: the account is made at start-up when the copy is activated and has none yet
  if (s.pulseMs > 0 && !s.file.account) void checkCommunity(services)
}
export function stopCommunity(services: CoreServices): void {
  const s = states.get(services)
  if (s?.timer) clearInterval(s.timer)
  if (s) s.timer = null
  s?.bell?.stop()
  if (s) { s.bell = null; s.bellState = 'off' }
}

/* ------------------------------------------------------------------ routes */

export interface CommunityView {
  /** this build has an address for the community */
  available: boolean
  /** this copy has its account (every activated copy is a member, revision 3) */
  joined: boolean
  /** the person has chosen how they appear (null: not known yet) */
  named: boolean | null
  /** the person turned the community off on this computer */
  off: boolean
  account: CommunityAccount | null
  /** the profile's parts and who sees each */
  profile: PlatformProfile | null
  /** something is waiting at the gateway that this computer has not taken yet */
  pending: boolean
  /** the doorbell is live: new things arrive at once */
  live: boolean
  /** the newest events, newest first */
  events: PlatformEvent[]
  lastCheck: { at: string; error: string | null } | null
}

export function communityRoutes(router: Router, services: CoreServices): void {
  const personal = (): void => { if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.') }
  const view = (): CommunityView => {
    const s = stateOf(services)
    const joined = !!communityConsent(services) && !!s.file.account
    return {
      available: communityAvailable(services), joined, named: joined ? s.file.named ?? null : null, off: !!communityTurnedOff(services),
      account: joined ? s.file.account : null, profile: joined ? s.file.profile : null, pending: joined && s.pending, live: joined && s.bellState === 'live', events: joined ? [...s.file.events].reverse() : [], lastCheck: s.last,
    }
  }
  /** the account is made here the first time the page is opened (when start-up could not reach the gateway) */
  const ensured = async (): Promise<void> => {
    const s = stateOf(services)
    if (s.file.account || !communityConsent(services) || !communityAvailable(services) || !personalFor(services).activated) return
    try {
      await ensureAccount(services)
    } catch (e) {
      s.last = { at: new Date().toISOString(), error: e instanceof GatewayError && e.status === 0 ? 'The community could not be reached.' : e instanceof GatewayError ? `The community refused: ${e.message}` : errText(e).slice(0, 300) }
    }
  }
  const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.trim().slice(0, max) : undefined)

  router.add('GET', '/personal/community', async () => { personal(); await ensured(); return view() }, { auth: 'user', noEnvironment: true })

  // on again after the person turned it off here
  router.add('POST', '/personal/community/on', async (ctx) => {
    personal()
    if (!communityAvailable(services)) throw new HttpError(503, 'cloud_not_configured', 'The community is not available in this build.')
    if (!communityConsent(services)) setCommunityConsent(services, ctx.user!.user.id)
    try {
      await ensureAccount(services)
    } catch (e) {
      return asOurs(e)
    }
    await services.install.audit({ userId: ctx.user!.user.id, action: 'personal.community.on', environmentId: null, details: {} }).catch(() => {})
    await checkCommunity(services)
    return view()
  }, { auth: 'admin', noEnvironment: true })

  // how one appears: the handle once (it replaces the automatic one), the name at any time
  router.add('POST', '/personal/community/name', async (ctx) => {
    personal()
    const s = stateOf(services)
    if (!communityConsent(services) || !s.file.account) throw new HttpError(403, 'community_not_joined', 'The community is turned off on this computer.')
    const b = (ctx.body ?? {}) as Record<string, unknown>
    const name = text(b.name, 80) ?? ''
    if (name.length < 2) throw new HttpError(400, 'invalid', 'Type the name you want to show.', 'name')
    const handle = b.handle === undefined || b.handle === null || b.handle === '' ? undefined : (text(b.handle, 40) ?? '').replace(/^@+/, '').toLowerCase()
    if (handle !== undefined && !/^[a-z][a-z0-9_]{2,29}$/.test(handle)) throw new HttpError(400, 'invalid', 'A handle is 3 to 30 characters: small letters, digits and _, starting with a letter.', 'handle')
    try {
      const out = await asDevice(services, (d) => d.client.pfDo<{ account: PlatformAccount; me: { named: boolean } }>('POST', '/v1/pf/forum/name', { name, ...(handle ? { handle } : {}) }))
      s.file.account = kept(out.account)
      s.file.named = out.me.named
      save(s)
    } catch (e) {
      if (e instanceof GatewayError && e.code === 'handle_fixed') throw new HttpError(409, 'conflict', e.message, 'handle')
      return asOurs(e)
    }
    return view()
  }, { auth: 'admin', noEnvironment: true })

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
      const mine = await asDevice(services, async (d) => {
        const had = await d.client.pfAccount()
        if (!had) await d.client.pfCreate({ handle, name, headline: text(b.headline, 160) ?? '' })
        // the account the computer made by itself: the person names it now
        else if (AUTO_HANDLE.test(had.handle)) await d.client.pfDo('POST', '/v1/pf/forum/name', { handle, name })
        return (await d.client.pfMine())!
      })
      s.file = { ...emptyFile(), account: kept(mine.account), profile: mine.profile, named: !AUTO_HANDLE.test(mine.account.handle) }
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
    // only the parts that were sent; the gateway checks each of them (people.php) and its refusal is passed on
    const change: ProfileChange = {}
    for (const k of ['name', 'headline', 'about', 'skills', 'links', 'visibility', 'listed'] as const) if (b[k] !== undefined) (change as Record<string, unknown>)[k] = b[k]
    if (typeof change.name === 'string' && change.name.trim().length < 2) throw new HttpError(400, 'invalid', 'Type your name.', 'name')
    try {
      const mine = await asDevice(services, (d) => d.client.pfProfile(change))
      s.file.account = kept(mine.account)
      s.file.profile = mine.profile
      save(s)
    } catch (e) {
      return asOurs(e)
    }
    return view()
  }, { auth: 'admin', noEnvironment: true })

  /* people, connections and blocks: asked at the gateway as this computer; nothing of it is kept here */
  const asked = <T>(fn: (ctx: Ctx, handle: string) => Promise<T>) => async (ctx: Ctx): Promise<T> => {
    personal()
    const raw = ctx.params.handle ?? (ctx.body as { handle?: unknown } | null)?.handle ?? ''
    const handle = typeof raw === 'string' ? raw.trim().replace(/^@+/, '').toLowerCase() : ''
    if ((ctx.params.handle !== undefined || ctx.method === 'POST') && !/^[a-z][a-z0-9_]{2,29}$/.test(handle)) throw new HttpError(404, 'not-found', 'There is no such person.')
    try {
      return await fn(ctx, handle)
    } catch (e) {
      return asOurs(e)
    }
  }
  const people = { auth: 'user', noEnvironment: true } as const
  router.add('GET', '/personal/community/people', asked(async (ctx) => {
    const q = (ctx.query.get('q') ?? '').trim().slice(0, 60)
    if (q.replace(/^@+/, '').length < 2) throw new HttpError(400, 'invalid', 'Type at least 2 characters.', 'q')
    return asDevice(services, (d) => d.client.pfPeople(q))
  }), people)
  router.add('GET', '/personal/community/people/:handle', asked(async (_ctx, handle) => ({ person: await asDevice(services, (d) => d.client.pfPerson(handle)) })), people)
  router.add('GET', '/personal/community/connections', asked(() => asDevice(services, (d) => d.client.pfConnections())), people)
  router.add('POST', '/personal/community/connections', asked((ctx, handle) => asDevice(services, (d) => d.client.pfConnect(handle, text((ctx.body as { note?: unknown } | null)?.note, 300) ?? ''))), people)
  for (const action of ['accept', 'ignore', 'remove'] as const) {
    router.add('POST', `/personal/community/connections/${action}`, asked((_ctx, handle) => asDevice(services, (d) => d.client.pfConnection(action, handle))), people)
  }
  router.add('GET', '/personal/community/blocks', asked(async () => ({ blocked: await asDevice(services, (d) => d.client.pfBlocks()) })), people)
  router.add('POST', '/personal/community/blocks', asked(async (_ctx, handle) => { await asDevice(services, (d) => d.client.pfBlock(handle)); return { blocked: handle } }), people)
  router.add('POST', '/personal/community/blocks/remove', asked(async (_ctx, handle) => { await asDevice(services, (d) => d.client.pfUnblock(handle)); return { unblocked: handle } }), people)

  conversationRoutes(router, services)
  circleRoutes(router, services)
  shareRoutes(router, services)
  postRoutes(router, services)
  forumRoutes(router, services)
  communityPhoneRoutes(router, services)

  router.add('POST', '/personal/community/check', async () => {
    personal()
    communityEndpoint(services)
    await checkCommunity(services)
    return view()
  }, { auth: 'user', noEnvironment: true })

  router.add('DELETE', '/personal/community', async (ctx) => {
    personal()
    const s = stateOf(services)
    if (communityConsent(services) && communityAvailable(services) && personalFor(services).activated) {
      try {
        await asDevice(services, (d) => d.client.pfDelete())
      } catch (e) {
        // no account at the gateway yet (never reached): there is nothing to delete there
        if (!(e instanceof GatewayError && e.code === 'no_account')) return asOurs(e)
      }
    }
    setCommunityConsent(services, null, ctx.user!.user.id)
    forgetConversationKeys(services)
    forgetShared(services)
    forgetCommunityPhones(services)
    s.file = emptyFile()
    s.ticket = null
    s.pending = false
    save(s)
    setTimer(services)
    await services.install.audit({ userId: ctx.user!.user.id, action: 'personal.community.left', environmentId: null, details: {} }).catch(() => {})
    return view()
  }, { auth: 'admin', noEnvironment: true })
}
