/**
 * What the computer and a linked phone agree on (server/core/devices/link.ts; docs/plan/personal-phone-link.md):
 *  - the media lines, in a fixed order known to both from the link's kinds (plan);
 *  - one data channel, negotiated with id 0, for location and the phone's state (PhoneMessage);
 *  - the signalling mailbox on the computer's server, read with a long poll (SignalPump);
 *  - no STUN or TURN server (RTC_CONFIG): only addresses on the local network are tried, and the server drops any other.
 * The computer always makes the offer. The phone says 'hello' when it is ready (after allowing, after a reload, and
 * in answer to the computer's 'hello'); the computer answers every 'hello' from the phone with a fresh offer.
 */
import { API_BASE, CSRF_HEADER } from '@/platform/http'

export type LinkKind = 'camera' | 'microphone' | 'speaker' | 'location'
export const LINK_KINDS: readonly LinkKind[] = ['camera', 'microphone', 'speaker', 'location']
export type LinkStatus = 'waiting' | 'active' | 'ended'
export type LinkEnd = 'computer' | 'phone' | 'expired' | 'idle' | 'removed' | 'replaced' | 'tries'
export interface LinkView { id: string; deviceId: string; deviceName: string; kinds: LinkKind[]; status: LinkStatus; endedBy: LinkEnd | null; createdOn: string; validUntil: string | null; acceptedOn: string | null }
export interface Signal { type: 'hello' | 'offer' | 'answer' | 'candidate' | 'bye'; sdp?: string; candidate?: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null } }
export interface SignalMessage extends Signal { n: number }

/** no ICE servers: host candidates only, so the media stays on the local network */
export const RTC_CONFIG: RTCConfiguration = { iceServers: [], bundlePolicy: 'max-bundle' }
export const DATA_CHANNEL = { label: 'phone', id: 0 } as const

/** one media line of the link, as the computer offers it (direction seen from the computer) */
export interface MediaLine { kind: 'camera' | 'microphone' | 'speaker'; media: 'video' | 'audio'; direction: 'recvonly' | 'sendonly' }
/** the media lines for these kinds, in the order both sides use */
export function plan(kinds: readonly LinkKind[]): MediaLine[] {
  const out: MediaLine[] = []
  if (kinds.includes('camera')) out.push({ kind: 'camera', media: 'video', direction: 'recvonly' })
  if (kinds.includes('microphone')) out.push({ kind: 'microphone', media: 'audio', direction: 'recvonly' })
  if (kinds.includes('speaker')) out.push({ kind: 'speaker', media: 'audio', direction: 'sendonly' })
  return out
}

/** the phone's location, as it is sent on the data channel */
export interface PhoneLocation { latitude: number; longitude: number; accuracy: number; altitude: number | null; time: number }
export type ShareState = 'off' | 'on' | 'denied' | 'unavailable' | 'insecure' | 'busy'
/** phone -> computer on the data channel */
export type PhoneMessage =
  | { t: 'location'; latitude: number; longitude: number; accuracy: number; altitude: number | null; time: number }
  | { t: 'state'; camera?: ShareState; microphone?: ShareState; location?: ShareState; speaker?: ShareState }
/** computer -> phone on the data channel */
export type ComputerMessage = { t: 'camera-facing'; facing: 'user' | 'environment' }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const SHARE: readonly string[] = ['off', 'on', 'denied', 'unavailable', 'insecure', 'busy']
/** a data-channel message from the phone, checked (anything else is ignored) */
export function readPhoneMessage(raw: unknown): PhoneMessage | null {
  let o: Record<string, unknown>
  try { o = typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown>) } catch { return null }
  if (!o || typeof o !== 'object') return null
  if (o.t === 'location') {
    if (!num(o.latitude) || !num(o.longitude) || Math.abs(o.latitude) > 90 || Math.abs(o.longitude) > 180 || !num(o.accuracy) || !num(o.time)) return null
    return { t: 'location', latitude: o.latitude, longitude: o.longitude, accuracy: Math.max(0, o.accuracy), altitude: num(o.altitude) ? o.altitude : null, time: o.time }
  }
  if (o.t === 'state') {
    const m: PhoneMessage = { t: 'state' }
    for (const k of ['camera', 'microphone', 'location', 'speaker'] as const) if (typeof o[k] === 'string' && SHARE.includes(o[k] as string)) m[k] = o[k] as ShareState
    return m
  }
  return null
}

/**
 * The phone's cameras on one side, to try in turn when the browser's own choice does not start: the ones that say
 * they face that side first, in the phone's own order (Android numbers its main camera of a side lowest), then the
 * rest. Labels are known once the camera is allowed; without them, the list order.
 */
export function cameraOrder(devices: readonly Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>[], facing: 'user' | 'environment'): string[] {
  const side = facing === 'user' ? /front|user/i : /back|rear|environment/i
  const cams = devices.filter((d) => d.kind === 'videoinput' && d.deviceId)
  const num = (l: string) => Number(/(\d+)\D*$/.exec(l)?.[1] ?? Number.MAX_SAFE_INTEGER) // "camera2 0, facing back": 0
  const mine = cams.filter((d) => side.test(d.label)).sort((a, b) => num(a.label) - num(b.label))
  return [...mine, ...cams.filter((d) => !mine.includes(d))].map((d) => d.deviceId)
}

/** the words for how a link ended, for the side that did not end it */
export function endText(by: LinkEnd | null, side: 'computer' | 'phone'): string {
  switch (by) {
    case 'computer': return side === 'computer' ? 'You ended the link.' : 'The computer ended the link.'
    case 'phone': return side === 'phone' ? 'You stopped sharing.' : 'The phone stopped sharing.'
    case 'expired': return 'The code was not used in time. Start again.'
    case 'idle': return 'The link ended because the other side was closed.'
    case 'removed': return 'This phone was removed from the computer.'
    case 'replaced': return 'A newer link replaced this one.'
    case 'tries': return 'Too many wrong codes. Start again on the computer.'
    default: return 'The link ended.'
  }
}

/* ------------------------------------------------------------------ server calls */

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>
export class LinkApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
/** a call to the link routes, same origin, with the session cookie */
export async function linkCall<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, o: { signal?: AbortSignal; fetcher?: Fetcher } = {}): Promise<T> {
  const f = o.fetcher ?? ((i, init) => fetch(i, init))
  let res: Response
  try {
    res = await f(`${API_BASE}${path}`, {
      method, credentials: 'same-origin', cache: 'no-store', signal: o.signal,
      headers: { [CSRF_HEADER]: '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') throw e
    throw new LinkApiError(0, 'The computer cannot be reached.')
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null
  if (!res.ok) throw new LinkApiError(res.status, data?.error?.message ?? 'The request failed.')
  return data as T
}

/**
 * Reads one side's mailbox with a long poll and sends signals. onMessage gets each message once, in order;
 * onLink gets the link's state after every read (it ends the pump when the link has ended).
 */
export class SignalPump {
  private after = 0
  private stopped = false
  private abort: AbortController | null = null
  constructor(
    private linkId: string,
    private on: { message(m: SignalMessage): void | Promise<void>; link(l: LinkView): void; error?(e: unknown): void },
    private o: { fetcher?: Fetcher; waitMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ) {}

  send(s: Signal): Promise<{ passed: boolean }> {
    return linkCall('POST', `/devices/links/${this.linkId}/signal`, s, { fetcher: this.o.fetcher })
  }

  async run(): Promise<void> {
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    let failures = 0
    while (!this.stopped) {
      this.abort = new AbortController()
      try {
        const r = await linkCall<{ link: LinkView; messages: SignalMessage[] }>('GET', `/devices/links/${this.linkId}/signal?after=${this.after}&wait=${this.o.waitMs ?? 20_000}`, undefined, { signal: this.abort.signal, fetcher: this.o.fetcher })
        failures = 0
        for (const m of r.messages) {
          if (m.n <= this.after) continue
          this.after = m.n
          if (!this.stopped) await this.on.message(m)
        }
        if (!this.stopped) this.on.link(r.link)
        if (r.link.status === 'ended') this.stopped = true
      } catch (e) {
        if (this.stopped) break
        this.on.error?.(e)
        // the link is gone (404) or the person is signed out: stop; otherwise try again, slower each time
        if (e instanceof LinkApiError && (e.status === 404 || e.status === 401 || e.status === 403)) { this.stopped = true; break }
        failures++
        await sleep(Math.min(10_000, 500 * 2 ** Math.min(failures, 5)))
      }
    }
  }

  stop(): void {
    this.stopped = true
    this.abort?.abort()
  }
  get running(): boolean { return !this.stopped }
}

/**
 * Candidates that arrive before the other side's description is set must wait for it (WebRTC refuses them before).
 */
export class CandidateQueue {
  private q: RTCIceCandidateInit[] = []
  private ready = false
  constructor(private add: (c: RTCIceCandidateInit) => Promise<void>) {}
  async push(c: RTCIceCandidateInit): Promise<void> {
    if (!this.ready) { this.q.push(c); return }
    await this.add(c).catch(() => {})
  }
  async open(): Promise<void> {
    this.ready = true
    const q = this.q
    this.q = []
    for (const c of q) await this.add(c).catch(() => {})
  }
}
