/**
 * HTTP router for /api/v1: path params, JSON/raw bodies with limits, Host/Origin guard (DNS rebinding),
 * CSRF header rule, security headers, session resolution and auth levels, ApiError mapping.
 * Patterns may be written with or without the "/api/v1" prefix ("/apps/:id" == "/api/v1/apps/:id").
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TLSSocket } from 'node:tls'
import { Readable } from 'node:stream'
import { HttpError } from './contracts.ts'
import type { Ctx, Handler, RawResponse, RouteOptions, Router, Services, UserContext } from './contracts.ts'
import { API_BASE, CSRF_HEADER, SESSION_COOKIE } from '../../src/platform/http.ts'
import { mapDbError } from '../connectors/mysql/index.ts'
import { isPgError, mapPgError } from '../connectors/postgres/db.ts'
import { DEFAULT_ENVIRONMENT_ID, requestedEnvironment, runInEnvironment } from './env-context.ts'
import { errText, log } from './util.ts'
import { newWorkId, runWithRequest } from './work-context.ts'
import { withLiveOrigin } from './live/changes.ts'
import { LIVE_CLIENT_HEADER } from '../../src/platform/live-protocol.ts'
import { hostingFor } from './hosting/settings.ts'
import { adaptCookiesOut } from './hosting/cookies.ts'
import { readOnlyGateFor } from './hosting/read-only.ts'
import { cloudRouteRefusal, personalFor, personalLocked } from './personal/edition.ts'
import { onePersonRefusal } from './personal/one-person.ts'
import { communityPhoneRefusal } from './community/phone.ts'
import { hostingRoutes } from './hosting/routes.ts'
import { passRefusal } from './licence/seats.ts'
import { deviceRefusal, isPhoneRequest, phoneGate, phoneHosts } from './devices/index.ts'

/** default JSON body limit; a route's maxBodyMB overrides it (JSON and raw bodies alike) */
export const JSON_LIMIT_BYTES = 2 * 1024 * 1024
export const DEFAULT_RAW_MB = 25

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
interface Route {
  method: Method
  segments: string[]
  literalCount: number
  handler: Handler
  opts: RouteOptions
}

/**
 * resolves the signed-in user (null = no valid session) and the environment the request works in (checked against the
 * user's access; ctx.requestedEnvironment is what the request named); provided by auth.ts. allowNoEnvironment: a user
 * who may enter no environment still gets a context (in Default, without roles) instead of a 403.
 */
export type SessionResolver = (ctx: Ctx, o?: { allowNoEnvironment?: boolean }) => Promise<UserContext | null>

/**
 * Routes that change an environment's design (apps, tables and columns, roles, solutions and their components, data
 * files, linking a source table). In a locked production environment they answer 403: changes arrive by solution
 * import only (POST /solutions/import, /solutions/:id/deploy into it). Data, users, connections and access stay usable.
 */
export const DESIGN_ROUTES: ReadonlySet<string> = new Set([
  'POST /apps', 'PUT /apps/:id', 'PATCH /apps/:id', 'DELETE /apps/:id', 'POST /apps/:id/duplicate', 'POST /apps/import',
  'POST /tables', 'POST /tables/from-csv', 'PATCH /tables/:id', 'DELETE /tables/:id', 'POST /tables/:id/columns',
  'PATCH /tables/:id/columns/:name', 'DELETE /tables/:id/columns/:name', 'POST /tables/:id/move',
  'POST /roles', 'PATCH /roles/:id', 'DELETE /roles/:id',
  'POST /solutions', 'PATCH /solutions/:id', 'DELETE /solutions/:id', 'POST /solutions/:id/components', 'DELETE /solutions/:id/components/:kind/:cid',
  'POST /files', 'POST /files/:id/replace', 'DELETE /files/:id',
  'POST /connections/:id/link',
  // P2-D templates: installs, uninstalls and upgrades change the design (and clients reload their metadata)
  'POST /templates/:id/install', 'POST /templates/installed/:iid/uninstall', 'POST /templates/installed/:iid/upgrade',
])

export const LOCKED_MESSAGE = 'This environment is locked: apps, tables and roles change only by importing or deploying a solution into it. An install administrator can unlock it in Admin console > Environments.'

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
}
/**
 * The HTML page's Content-Security-Policy. script-src allows only same-origin files and the inline scripts whose SHA-256
 * hashes are passed (computed from the served file by static.ts), never 'unsafe-inline'. style-src keeps 'unsafe-inline':
 * React and Radix set style attributes at run time (positions of popovers, sizes, transforms), which hashes cannot cover.
 * font-src allows data: because the single-file build puts the fonts inside the page's own stylesheet as data: URLs
 * (IBM Plex Sans in the app, the drawing program's fonts on the whiteboard page). Nothing is fetched, and a font runs no script.
 * frame-src names the two video players a community post may play (CommunityLinkPreview.tsx): loaded only when the
 * reader presses Play, in a sandboxed frame; no other site can be framed.
 */
export function htmlCsp(scriptHashes: string[] = []): string {
  const scripts = ["'self'", ...scriptHashes.map((h) => `'sha256-${h}'`)].join(' ')
  return `default-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src ${scripts}; connect-src 'self'; frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`
}
/** CSP for an HTML file without inline scripts */
export const HTML_CSP = htmlCsp()

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1']

/** the TCP peer is this machine: 127.0.0.0/8, ::1 or an IPv4-mapped loopback (::ffff:127.x.y.z). Never from headers. */
export function isLoopbackAddress(addr: string | undefined | null): boolean {
  if (!addr) return false
  const a = addr.toLowerCase()
  if (a === '::1' || a === '0:0:0:0:0:0:0:1') return true
  const v4 = a.startsWith('::ffff:') ? a.slice(7) : a
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4)
}

/** the request passed through a (local) reverse proxy: it carries X-Forwarded-For / Forwarded / X-Real-IP / Via */
export function viaProxy(req: IncomingMessage): boolean {
  const h = req.headers
  return h['x-forwarded-for'] !== undefined || h.forwarded !== undefined || h['x-real-ip'] !== undefined || h.via !== undefined || h['x-forwarded-host'] !== undefined
}

function hostnameOf(value: string): string {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'http://' + value).hostname.replace(/^\[|\]$/g, '')
  } catch {
    return ''
  }
}
function hostPortOf(value: string): string {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'http://' + value).host.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * DNS-rebinding and cross-origin guard: Host must be one of the configured host names (default: the loopback names);
 * Origin (when sent) must be the same origin. Returns a reason or null. These are headers the client chooses, so this
 * stops web pages in a browser, not programs: it is never used as proof that a request comes from this computer
 * (see isLoopbackAddress and RouteOptions.loopbackOnly).
 */
export function originProblem(req: IncomingMessage, allowAnyHost = false, allowedHosts: readonly string[] = LOCAL_HOSTS): string | null {
  if (allowAnyHost) return null
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()))
  const host = String(req.headers.host ?? '')
  if (!allowed.has(hostnameOf(host).toLowerCase())) return 'Requests must be made to a configured host name.'
  const origin = req.headers.origin
  if (origin !== undefined) {
    if (origin === 'null' || !allowed.has(hostnameOf(String(origin)).toLowerCase())) return 'Cross-origin requests are not allowed.'
    if (hostPortOf(String(origin)) !== hostPortOf(host)) return 'Cross-origin requests are not allowed.'
  }
  const site = req.headers['sec-fetch-site']
  if (site === 'cross-site') return 'Cross-origin requests are not allowed.'
  return null
}

const mbText = (bytes: number): string => {
  const mb = bytes / 1024 / 1024
  return Number.isInteger(mb) ? String(mb) : mb >= 1 ? String(Math.round(mb * 10) / 10) : String(Math.round(mb * 100) / 100)
}

/** the 413 of an oversized body; the router stops reading it into memory and ends the upload (see lingerClose) */
export function tooLarge(limit: number, message?: string): HttpError {
  const e = new HttpError(413, 'invalid', message ?? `The request body is too large (limit ${mbText(limit)} MB).`)
  ;(e as HttpError & { closeConnection?: boolean }).closeConnection = true
  return e
}

/**
 * Reads the body up to `limit` bytes. A declared Content-Length above the limit is refused before reading; a body that
 * grows past the limit is refused as soon as the limit is crossed (nothing more is buffered and the stream is paused;
 * the router answers 413, discards what still arrives for a short bounded time and then drops the connection:
 * lingerClose).
 */
export function readBody(req: IncomingMessage, limit: number, message?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > limit) {
      req.pause()
      reject(tooLarge(limit, message))
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    req.on('data', (c: Buffer) => {
      if (done) return
      size += c.length
      if (size > limit) {
        done = true
        chunks.length = 0
        req.pause()
        reject(tooLarge(limit, message))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (!done) {
        done = true
        resolve(Buffer.concat(chunks))
      }
    })
    req.on('error', (e) => {
      if (!done) {
        done = true
        reject(e)
      }
    })
  })
}

/** how long and how much of a refused upload is read and thrown away after the answer (see lingerClose) */
export const LINGER_MS = 5000
export const LINGER_BYTES = 64 * 1024 * 1024

/**
 * Closes a connection whose request body was refused, after the answer was sent. Dropping the socket at once makes
 * the operating system reset the connection while the client is still sending (always on Windows, sometimes on
 * Linux), and the client then sees a network error instead of the answer. So the rest of the upload is read and
 * thrown away (never buffered) until the client stops, LINGER_MS passed or LINGER_BYTES arrived; then the socket is
 * dropped. No Connection: close header is sent: Node drops the socket itself as soon as such an answer is written,
 * which is the reset this avoids. A client that finishes its upload in time keeps a clean, reusable connection.
 */
export function lingerClose(req: IncomingMessage, res: ServerResponse, o: { ms?: number; bytes?: number } = {}): void {
  if (req.complete || req.destroyed) return
  let seen = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    clearTimeout(timer)
    req.destroy()
  }
  // The discarding starts now, not at 'finish': a request nobody reads is "dumped" by Node when its answer finishes,
  // and a dumped request emits no data, so the byte cap would never be reached.
  req.on('data', (c: Buffer) => {
    seen += c.length
    if (seen > (o.bytes ?? LINGER_BYTES)) stop()
  })
  req.on('end', () => clearTimeout(timer))
  req.on('close', () => clearTimeout(timer))
  req.on('error', stop)
  req.resume()
  res.on('finish', () => {
    if (req.complete || req.destroyed) return
    timer = setTimeout(stop, o.ms ?? LINGER_MS)
    timer.unref?.()
  })
}

function isRaw(v: unknown): v is RawResponse {
  return !!v && typeof v === 'object' && (v as RawResponse).raw === true && 'body' in (v as object)
}

export function sendJson(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.end()
    return
  }
  const payload = JSON.stringify(body ?? null)
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(payload)),
    ...extra,
  })
  res.end(payload)
}

/** any thrown value -> HttpError (never leaks stacks, SQL or secrets; unexpected errors are logged) */
export function toHttpError(e: unknown): HttpError {
  if (e instanceof HttpError) return e
  if (isPgError(e)) {
    const mapped = mapPgError(e)
    if (mapped.status >= 500) log('error', `database error: ${errText(e)}`)
    return mapped
  }
  const code = (e as { code?: unknown })?.code
  if (typeof code === 'string' && (code.startsWith('ER_') || /^(ECONN|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|PROTOCOL_|POOL_)/.test(code))) {
    const mapped = mapDbError(e)
    if (mapped.status >= 500) log('error', `database error: ${errText(e)}`)
    return mapped
  }
  log('error', `unhandled error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
  return new HttpError(500, 'storage', 'Internal server error.')
}

export function sendError(res: ServerResponse, e: unknown, req?: IncomingMessage): void {
  const h = toHttpError(e)
  const close = !!(h as HttpError & { closeConnection?: boolean }).closeConnection
  if (close && req) {
    // answer, read and discard the rest of the upload for a short bounded time, then drop the connection
    lingerClose(req, res)
  }
  const rid = res.getHeader('X-Request-Id')
  sendJson(res, h.status, { ...(h.extra ?? {}), error: { code: h.code, message: h.message, ...(h.field ? { field: h.field } : {}), ...(typeof rid === 'string' ? { requestId: rid } : {}) } })
}

export function cookieValue(req: IncomingMessage, name: string): string | null {
  const header = req.headers.cookie
  if (!header) return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim()
      try {
        return decodeURIComponent(v)
      } catch {
        return null
      }
    }
  }
  return null
}

export interface CookieOptions {
  /** APPBUILDER_SECURE_COOKIE=1 */
  secureCookie?: boolean
  /** APPBUILDER_TRUST_PROXY=1: X-Forwarded-Proto: https marks the cookie Secure */
  trustProxy?: boolean
}

/** Secure when the socket is TLS, when configured, or behind a trusted proxy that reports https */
export function cookieIsSecure(req: IncomingMessage, o: CookieOptions = {}): boolean {
  if ((req.socket as TLSSocket | undefined)?.encrypted) return true
  if (o.secureCookie) return true
  if (o.trustProxy) {
    const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase()
    if (proto === 'https') return true
  }
  return false
}

export function sessionCookie(req: IncomingMessage, token: string | null, expires?: Date, o: CookieOptions = {}): string {
  const secure = cookieIsSecure(req, o) ? '; Secure' : ''
  if (token === null) return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`
  const exp = expires ? `; Expires=${expires.toUTCString()}` : ''
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/${exp}${secure}`
}

/** a write request that succeeded (realtime hub: app / environment / security change messages) */
export interface MutationEvent {
  method: string
  /** the route pattern without the /api/v1 prefix, e.g. "/apps/:id" */
  pattern: string
  params: Record<string, string>
  ctx: Ctx
  /** what the handler returned */
  result: unknown
}

/** one registered route (hosting/read-only.test.ts enumerates them all) */
export interface RouteInfo {
  method: Method
  /** without the /api/v1 prefix, e.g. "/apps/:id" */
  pattern: string
  /** `${method} ${pattern}`: the key of DESIGN_ROUTES and the read-only classification */
  key: string
  opts: RouteOptions
}

export interface ApiRouter extends Router {
  /** answers /api/* requests; resolves false for anything else */
  handle(req: IncomingMessage, res: ServerResponse): Promise<boolean>
  setSessionResolver(r: SessionResolver): void
  /** listen to successful non-GET requests (after the handler returned; listener errors are ignored) */
  onMutation(listener: (e: MutationEvent) => void): () => void
  /** every registered route, in registration order */
  routes(): RouteInfo[]
}

export interface RouterOptions extends CookieOptions {
  allowAnyHost?: boolean
  /** default: services.config.allowedHosts, else the loopback names */
  allowedHosts?: readonly string[]
}

export function createRouter(services: Services, opts: RouterOptions = {}): ApiRouter {
  const cfg = (services as Partial<Services>).config
  const allowedHosts = opts.allowedHosts ?? cfg?.allowedHosts ?? LOCAL_HOSTS
  const cookieOpts: CookieOptions = { secureCookie: opts.secureCookie ?? cfg?.secureCookie, trustProxy: opts.trustProxy ?? cfg?.trustProxy }
  const routes: Route[] = []
  let resolveSession: SessionResolver = async () => null
  const mutationListeners = new Set<(e: MutationEvent) => void>()
  const readOnly = readOnlyGateFor(services)

  function add(method: Method, pattern: string, handler: Handler, o: RouteOptions) {
    let p = pattern.trim()
    if (p.startsWith(API_BASE)) p = p.slice(API_BASE.length)
    const segments = p.split('/').filter(Boolean)
    const design = o.design ?? DESIGN_ROUTES.has(`${method} /${segments.join('/')}`)
    routes.push({ method, segments, literalCount: segments.filter((s) => !s.startsWith(':')).length, handler, opts: design ? { ...o, design } : o })
  }

  function match(method: string, segs: string[]): { route: Route; params: Record<string, string> } | null | 'method' {
    let best: { route: Route; params: Record<string, string> } | null = null
    let pathMatched = false
    for (const r of routes) {
      if (r.segments.length !== segs.length) continue
      const params: Record<string, string> = {}
      let ok = true
      for (let i = 0; i < segs.length; i++) {
        const s = r.segments[i]
        if (s.startsWith(':')) params[s.slice(1)] = segs[i]
        else if (s !== segs[i]) {
          ok = false
          break
        }
      }
      if (!ok) continue
      pathMatched = true
      if (r.method !== method) continue
      if (!best || r.literalCount > best.route.literalCount) best = { route: r, params }
    }
    if (!best && pathMatched) return 'method'
    return best
  }

  /**
   * every handler runs inside its environment (env-context.ts): meta store, caches, the default connector and the
   * workspace folders follow it. The environment is decided with the session (resolveSession checks the user's access).
   */
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) return false
    // H-A: __Host- cookie names behind a locked https public URL (hosting/cookies.ts), at the boundary for every cookie
    if (hostingFor(services).hostCookies) adaptCookiesOut(req, res)
    // every API answer carries its request id (X-Request-Id; errors also in the body): the id the client sent when it is
    // well-formed, else a new one. The server log lines of the request carry the same id (work-context.ts), so support
    // can match a "Reference: ..." from an error message to the log.
    const sent = String(req.headers['x-request-id'] ?? '').trim()
    const rid = /^[A-Za-z0-9._:-]{1,64}$/.test(sent) ? sent : newWorkId()
    req.headers['x-request-id'] = rid
    res.setHeader('X-Request-Id', rid)
    return handleIn(req, res, url)
  }

  async function handleIn(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    /** a streamBody route answered without reading its body: close instead of draining the upload */
    let unreadStream = false
    /**
     * P2 security re-check: the body is read only AFTER the session and the route's sign-in level are checked, so a
     * client that may not use a route cannot make the server buffer its body (up to the route's limit: 40 MB for
     * solution packages) first. A request refused before its body was read is answered and its body discarded briefly
     * (lingerClose), like a refused upload.
     */
    let unreadBody = false
    const closeIfUnread = () => {
      if ((!unreadStream && !unreadBody) || req.complete) return
      unreadStream = false
      unreadBody = false
      lingerClose(req, res)
    }
    try {
      // Appbuilder Personal: a request through the phone listener carries that listener's address, and no other
      const problem = isPhoneRequest(req) ? originProblem(req, false, phoneHosts(services)) : originProblem(req, opts.allowAnyHost, allowedHosts)
      if (problem) throw new HttpError(403, 'denied', problem)
      const method = (req.method ?? 'GET').toUpperCase()
      // API keys (package I): a request with Authorization: Bearer carries no cookie authority, so no CSRF header is needed
      const bearer = /^Bearer\s/i.test(String(req.headers.authorization ?? ''))
      const csrfMissing = method !== 'GET' && method !== 'HEAD' && !bearer && req.headers[CSRF_HEADER.toLowerCase()] !== '1'
      // P1-D: an exempt route (auth 'none', verified by its own token) is matched first; everything else as before
      const exemptMatch = (): boolean => {
        if (!csrfMissing) return false
        try {
          const segs0 = url.pathname.slice(API_BASE.length).split('/').filter(Boolean).map((s) => decodeURIComponent(s))
          const m0 = match(method, segs0)
          return !!m0 && m0 !== 'method' && m0.route.opts.csrfExempt === true && m0.route.opts.auth === 'none'
        } catch {
          return false
        }
      }
      if (csrfMissing && !exemptMatch()) {
        throw new HttpError(403, 'denied', `Missing ${CSRF_HEADER} header.`)
      }
      if (!url.pathname.startsWith(API_BASE + '/') && url.pathname !== API_BASE) throw new HttpError(404, 'not-found', 'Unknown API route.')
      let segs: string[]
      try {
        segs = url.pathname.slice(API_BASE.length).split('/').filter(Boolean).map((s) => decodeURIComponent(s))
      } catch {
        throw new HttpError(400, 'invalid', 'Malformed URL.')
      }
      const m = match(method === 'HEAD' ? 'GET' : method, segs)
      if (m === null) throw new HttpError(404, 'not-found', 'Unknown API route.')
      if (m === 'method') throw new HttpError(405, 'method_not_allowed', 'Method not allowed.')
      const { route, params } = m
      const routeKey = `${route.method} /${route.segments.join('/')}`
      // H-A: a hosted install's first-run setup is done by the server commands (migrate, admin invite), never over HTTP
      if (route.segments[0] === 'setup' && hostingFor(services).setupClosed) throw new HttpError(404, 'not-found', 'Unknown API route.')
      // setup endpoints: the TCP peer must be this machine, whatever the headers say
      // A reverse proxy on this machine (Caddy from the installers) connects from 127.0.0.1 for every client: a request
      // that carries forwarding headers came through it, so it is not "on this computer" (package L)
      if (route.opts.loopbackOnly && (!isLoopbackAddress(req.socket?.remoteAddress) || viaProxy(req))) {
        throw new HttpError(403, 'denied', 'This can only be done on the computer that runs Appbuilder (open it at http://localhost).')
      }
      // H-C: THE read-only gate (hosting/read-only.ts): one place for every route, before the session and the body
      await readOnly.check(method, routeKey, res)
      // Appbuilder Personal, not activated: nothing but setup, sign-in and activation (personal/edition.ts)
      const locked = personalLocked(services, method, route.segments)
      if (locked) throw locked
      // Appbuilder Personal: a cloud route does not exist outside Personal (the edition and consent come after the session)
      if (route.opts.cloud && !personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
      const requested = requestedEnvironment(req, url)

      const ctx: Ctx = {
        req,
        res,
        method,
        path: url.pathname,
        params,
        query: url.searchParams,
        body: undefined,
        environmentId: DEFAULT_ENVIRONMENT_ID,
        requestedEnvironment: requested,
        services,
        setSessionCookie(token, expires) {
          const prev = res.getHeader('Set-Cookie')
          const list = Array.isArray(prev) ? prev.filter((c) => !c.startsWith(SESSION_COOKIE + '=')) : []
          res.setHeader('Set-Cookie', [...list, sessionCookie(req, token, expires, cookieOpts)])
        },
      }

      const hasBody = method !== 'GET' && method !== 'HEAD'
      if (hasBody && !(route.opts.raw && route.opts.streamBody)) unreadBody = true

      // auth (and the environment: the session's access decides which one the request may work in), BEFORE the body
      if (route.opts.auth !== 'none') {
        if (!services.ready()) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
        const user = await resolveSession(ctx, { allowNoEnvironment: route.opts.noEnvironment })
        if (!user) throw new HttpError(401, 'unauthenticated', 'Please sign in.')
        ctx.environmentId = user.environmentId
        // Appbuilder Personal: a paired phone uses the workspace; it never builds or administers (devices/index.ts)
        const deviceDenied = deviceRefusal(route.opts, method, user)
        if (deviceDenied) throw deviceDenied
        if (route.opts.auth === 'maker' && !user.privileges.isMaker) throw new HttpError(403, 'denied', 'Only makers can do this.')
        if (user.user.mustChangePassword && !route.opts.allowPendingPasswordChange) {
          throw new HttpError(403, 'password_change_required', 'You must change your password before you can continue.')
        }
        if (user.user.mfaEnrolmentRequired && !route.opts.allowPendingMfaEnrolment) {
          throw new HttpError(403, 'mfa_enrolment_required', 'Set up two-step verification before you continue (your administrator requires it).')
        }
        if (route.opts.auth === 'admin' && !user.privileges.isAdmin) throw new HttpError(403, 'denied', 'Only administrators can do this.')
        ctx.user = user
        // H-H: Studio, data model, flow designer and the other maker routes need a Full user pass (licence/seats.ts)
        const passDenied = passRefusal(route.opts, method, user)
        if (passDenied) throw passDenied
        // Appbuilder Personal: THE gate for cloud features (Hero: refused; Super Hero: only with consent)
        const cloudDenied = route.opts.cloud ? cloudRouteRefusal(services, route.opts.cloud) : null
        if (cloudDenied) throw cloudDenied
        if (route.opts.design && method !== 'GET' && (await services.environments?.isLocked(ctx.environmentId))) {
          throw new HttpError(403, 'denied', LOCKED_MESSAGE)
        }
      } else if (!bearer && services.ready() && cookieValue(req, SESSION_COOKIE)) {
        try {
          ctx.user = (await resolveSession(ctx, { allowNoEnvironment: true })) ?? undefined
        } catch {
          ctx.user = undefined
        }
        if (ctx.user) ctx.environmentId = ctx.user.environmentId
      }

      // Appbuilder Personal: one person per install; writes for several people are refused (personal/one-person.ts)
      const many = onePersonRefusal(services, method, '/' + route.segments.join('/'), params, ctx.user?.user.id)
      if (many) throw many

      // Appbuilder Personal: a paired phone reads and answers in the community; the rest stays on the computer (community/phone.ts)
      const notOnPhone = communityPhoneRefusal(method, '/' + route.segments.join('/'), params, ctx.user)
      if (notOnPhone) throw notOnPhone

      // Appbuilder Personal: through the phone listener only paired phones get in (and the few pairing routes)
      const gated = phoneGate(req, routeKey, route.opts, ctx.user)
      if (gated) throw gated

      // body (limit: the route's maxBodyMB, else 2 MB for JSON / 25 MB for raw)
      const routeLimit = route.opts.maxBodyMB !== undefined ? route.opts.maxBodyMB * 1024 * 1024 : route.opts.raw ? DEFAULT_RAW_MB * 1024 * 1024 : JSON_LIMIT_BYTES
      if (hasBody && route.opts.raw && route.opts.streamBody) {
        unreadStream = true
        ctx.readBody = (limitBytes: number) => {
          if (!unreadStream) return Promise.reject(new Error('readBody called twice'))
          unreadStream = false
          return readBody(req, Math.min(limitBytes, routeLimit))
        }
      } else if (hasBody) {
        // from here on readBody answers for the body (its own 413 discards the rest of an oversized upload)
        unreadBody = false
        if (route.opts.raw) {
          ctx.rawBody = await readBody(req, routeLimit)
        } else {
          const buf = await readBody(req, routeLimit)
          if (buf.length) {
            const type = String(req.headers['content-type'] ?? 'application/json')
            if (!/^application\/json\b/i.test(type)) throw new HttpError(415, 'invalid', 'Request body must be application/json.')
            try {
              ctx.body = JSON.parse(buf.toString('utf8'))
            } catch {
              throw new HttpError(422, 'invalid', 'Request body is not valid JSON.')
            }
          }
        }
      }

      const liveOrigin = req.headers[LIVE_CLIENT_HEADER.toLowerCase()]
      const out = await withLiveOrigin(Array.isArray(liveOrigin) ? liveOrigin[0] : liveOrigin, () => runInEnvironment(ctx.environmentId, () => runWithRequest(req, () => route.handler(ctx))))
      if (method !== 'GET' && method !== 'HEAD' && mutationListeners.size) {
        const ev: MutationEvent = { method, pattern: '/' + route.segments.join('/'), params, ctx, result: out }
        for (const l of [...mutationListeners]) {
          try {
            l(ev)
          } catch (e) {
            log('warn', `mutation listener failed: ${errText(e)}`)
          }
        }
      }
      closeIfUnread()
      if (res.writableEnded) return true
      if (isRaw(out)) {
        const headers: Record<string, string> = { ...SECURITY_HEADERS, 'Cache-Control': 'no-store', ...(out.headers ?? {}) }
        if (!res.headersSent) res.writeHead(out.status ?? 200, headers)
        if (method === 'HEAD') {
          res.end()
        } else if (typeof out.body === 'string' || Buffer.isBuffer(out.body)) {
          res.end(out.body)
        } else {
          const stream = out.body as Readable
          await new Promise<void>((resolve) => {
            stream.on('error', (e) => {
              log('error', `stream failed: ${errText(e)}`)
              res.destroy()
              resolve()
            })
            res.on('close', () => resolve())
            stream.pipe(res)
          })
        }
        return true
      }
      sendJson(res, 200, out === undefined ? { ok: true } : out)
      return true
    } catch (e) {
      closeIfUnread()
      sendError(res, e, req)
      return true
    }
  }

  const api: ApiRouter = {
    add,
    handle,
    setSessionResolver(r) {
      resolveSession = r
    },
    onMutation(listener) {
      mutationListeners.add(listener)
      return () => {
        mutationListeners.delete(listener)
      }
    },
    routes() {
      return routes.map((r) => {
        const pattern = '/' + r.segments.join('/')
        return { method: r.method, pattern, key: `${r.method} ${pattern}`, opts: r.opts }
      })
    },
  }
  // hosting (H-A, H-C): the read-only status every signed-in person can read (the banner), and the job runner's gate
  hostingRoutes(api, services, readOnly)
  return api
}
