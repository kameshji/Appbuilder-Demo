/**
 * Community (PA Studio), package C7 part 2: the one way every community call takes. At home, and always on the
 * computer, a call goes to the computer's own server (/personal/community/...). On a paired phone that cannot reach
 * the computer, inside the phone app, it goes through the app (src/phone/cloud-bridge.ts `communityRequest`), and the
 * answer becomes the same result or the same kind of error, so the screens show the message unchanged.
 *
 * Every path goes the same way: the transport does not know what a path is for. Away from home the app answers the
 * account and notices, messages, tasks, Circles, people, reports and, since the gaps after C7, the feed, posts,
 * comments and pictures (phone/android Community.java); what stays on the computer it refuses with 403, and that
 * refusal comes back here as the error the computer would give.
 *
 * The decisions are plain functions (`communityRoute`, `splitPath`, `bridgeResult`, `isNetworkFailure`) and the
 * transport is made from its parts (`makeCommunityCall`), so all of it is tested without a browser.
 */
import { platform, PlatformError } from '@/platform'
import { startedOffline } from '@/phone/app-bridge'
import { cloudAvailable, communityRequest, type CommunityAnswer } from '@/phone/cloud-bridge'
import { report, useConnectivity } from '@/phone/connectivity'
import { idCall } from '../identityApi'

export type CommunityMethod = 'GET' | 'POST' | 'DELETE'

/** where this page stands: a paired phone's session; the computer answers; the app around the page can ask instead */
export interface Situation { onPhone: boolean; reachable: boolean; bridge: boolean }

/** the way a call takes: through the app only on a phone that cannot reach the computer and has the app around it */
export const communityRoute = (s: Situation): 'computer' | 'bridge' => (s.onPhone && !s.reachable && s.bridge ? 'bridge' : 'computer')
/** is this phone away from home (the screens then leave out what waits for the computer) */
export const isAway = (s: Situation): boolean => communityRoute(s) === 'bridge'

export const AWAY_LINE = 'Away from your computer: the community works through the cloud. Your profile, new Circles and sharing wait until you are home.'
export const AWAY_REFUSED = 'This works when the phone reaches your computer.'
export const AWAY_OFFLINE = 'No connection. Try again when the phone is online.'

/** '/people?q=asha%20rao' -> { path: '/people', query: { q: 'asha rao' } } */
export function splitPath(pathAndQuery: string): { path: string; query: Record<string, string> } {
  const cut = pathAndQuery.indexOf('?')
  if (cut < 0) return { path: pathAndQuery, query: {} }
  const query: Record<string, string> = {}
  for (const [k, v] of new URLSearchParams(pathAndQuery.slice(cut + 1))) query[k] = v
  return { path: pathAndQuery.slice(0, cut), query }
}

const codeOfStatus = (status: number): PlatformError['code'] =>
  status === 401 ? 'unauthenticated' : status === 403 ? 'denied' : status === 404 ? 'not-found' : status === 405 ? 'method_not_allowed' : status === 409 ? 'conflict' : status === 429 ? 'rate_limited' : status === 503 ? 'unavailable' : 'storage'

/** what the app answered, as a call to the computer would have ended: the data, or the error it throws (as serverApi toError makes it) */
export function bridgeResult<T>(a: CommunityAnswer): T {
  if (!a.ok) throw new PlatformError(a.reason === 'offline' ? 'unavailable' : 'denied', a.reason === 'offline' ? AWAY_OFFLINE : a.message || AWAY_REFUSED)
  if (a.status >= 200 && a.status < 300) return a.data as T
  const e = (a.data as { error?: { code?: unknown; message?: unknown; field?: unknown } } | null)?.error
  const err = new PlatformError(typeof e?.code === 'string' ? (e.code as PlatformError['code']) : codeOfStatus(a.status), typeof e?.message === 'string' ? e.message : `The server answered ${a.status}`)
  if (typeof e?.field === 'string') Object.assign(err, { field: e.field })
  throw err
}

/** the computer gave no answer at all (identityApi idCall), as opposed to answering with an error */
export const isNetworkFailure = (e: unknown): boolean => e instanceof PlatformError && e.code === 'unavailable' && e.message === 'The server cannot be reached.'

export interface TransportParts {
  situation(): Situation
  /** `path` with its query, after /personal/community */
  computer(method: CommunityMethod, path: string, body?: unknown): Promise<unknown>
  bridge(method: 'GET' | 'POST', path: string, query: Record<string, string>, body?: unknown): Promise<CommunityAnswer>
  /** a call to the computer got no answer on a phone */
  noteUnreachable(): void
}

export function makeCommunityCall(parts: TransportParts) {
  const throughApp = async <T>(method: CommunityMethod, pathAndQuery: string, body?: unknown): Promise<T> => {
    // the app reads and answers; what it cannot do is refused here as it refuses everything else
    if (method === 'DELETE') throw new PlatformError('denied', AWAY_REFUSED)
    const { path, query } = splitPath(pathAndQuery)
    return bridgeResult<T>(await parts.bridge(method, path, query, method === 'GET' ? undefined : body))
  }
  return async function communityCall<T>(method: CommunityMethod, pathAndQuery: string, body?: unknown): Promise<T> {
    const s = parts.situation()
    if (communityRoute(s) === 'bridge') return throughApp<T>(method, pathAndQuery, body)
    try {
      return (await parts.computer(method, pathAndQuery, body)) as T
    } catch (e) {
      // a phone that has just left home: the call is tried once more through the app, and the next ones start there
      if (!s.onPhone || !s.bridge || !isNetworkFailure(e)) throw e
      parts.noteUnreachable()
      return throughApp<T>(method, pathAndQuery, body)
    }
  }
}

const AT = '/personal/community'

/**
 * Where the page stands now. "The computer cannot be reached" comes from what the phone pages already know: the page
 * was started from the copy kept on the phone (app-bridge `startedOffline`), or the connectivity store says offline
 * (a request got no answer and the probe of /api/v1/status has not succeeded since).
 */
export const situationNow = (): Situation => ({
  onPhone: platform.getState().session?.device === true,
  reachable: !startedOffline() && useConnectivity.getState().status === 'online',
  bridge: cloudAvailable(),
})
export const awayNow = (): boolean => isAway(situationNow())

/** every call of the Community page; `path` is the part after /personal/community, with its query */
export const communityCall = makeCommunityCall({
  situation: situationNow,
  computer: (method, path, body) => idCall<unknown>(method, `${AT}${path}`, body),
  bridge: communityRequest,
  // the connectivity store hears it: the banner shows, the server is probed until it answers again
  noteUnreachable: () => report({ t: 'request', ok: false }),
})
