/**
 * The phone as camera, microphone, speaker and location of the computer (docs/plan/personal-phone-link.md).
 *
 * Only a phone that is already paired (index.ts) can be linked, and only on the person's word on both sides:
 *   1. on the computer the person picks a paired phone and what it may share              POST /devices/links
 *      (a 6-digit code and a QR code are shown; valid 2 minutes, 5 wrong tries end it)
 *   2. on that phone the person types the code (or scans the QR code), sees what the
 *      computer asks for and allows it                                                     POST /devices/link/accept
 *   3. both sides exchange WebRTC offers, answers and network candidates through this
 *      server (a mailbox per side, read with a long poll)                                 POST|GET /devices/links/:id/signal
 *   4. either side ends the link at any time                                               DELETE /devices/links/:id
 * Camera, microphone and speaker go phone <-> computer directly over WebRTC (DTLS-SRTP, encrypted); location goes as
 * messages on its data channel. No STUN or TURN server is given to either side, and this relay drops every network
 * candidate that is not on a local or private network (lanCandidate), so the media never leaves the home network
 * (or the person's own Tailscale network). The keys of the encryption are checked through this relay: the phone
 * reaches it only through the phone door (HTTPS with the certificate the phone pinned at pairing) with its device
 * session, the computer only through its own session; nobody else can read or write a link's mailbox.
 *
 * A link ends when either side ends it, when the phone is removed, when the code was not used in time, when neither
 * side has asked for messages for 90 seconds (the page was closed), or after 8 hours. Nothing is kept on disk.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { HttpError } from '../contracts.ts'

export const LINK_KINDS = ['camera', 'microphone', 'speaker', 'location'] as const
export type LinkKind = typeof LINK_KINDS[number]
export const LINK_CODE_TTL_MS = 2 * 60_000
export const LINK_CODE_TRIES = 5
export const LINK_IDLE_MS = 90_000
export const LINK_MAX_MS = 8 * 3600_000
export const LINK_WAIT_MAX_MS = 20_000
export const SIGNAL_MAX_CHARS = 64 * 1024
export const INBOX_MAX = 200

export type LinkSide = 'computer' | 'phone'
export type LinkStatus = 'waiting' | 'active' | 'ended'
export type LinkEnd = 'computer' | 'phone' | 'expired' | 'idle' | 'removed' | 'replaced' | 'tries'
export type SignalType = 'hello' | 'offer' | 'answer' | 'candidate' | 'bye'
export interface SignalCandidate { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }
export interface Signal { type: SignalType; sdp?: string; candidate?: SignalCandidate }
export interface SignalMessage extends Signal { n: number }

interface Link {
  id: string
  userId: string
  deviceId: string
  deviceName: string
  kinds: LinkKind[]
  codeHash: string
  tries: number
  status: LinkStatus
  endedBy: LinkEnd | null
  createdAt: number
  acceptedAt: number
  seen: Record<LinkSide, number>
  inbox: Record<LinkSide, SignalMessage[]>
  seq: number
  waiters: Set<() => void>
}
/** what each side may see of a link (never the code) */
export interface LinkView { id: string; deviceId: string; deviceName: string; kinds: LinkKind[]; status: LinkStatus; endedBy: LinkEnd | null; createdOn: string; validUntil: string | null; acceptedOn: string | null }

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** the kinds asked for, cleaned: known ones, each once, in the usual order; null when none */
export function cleanKinds(v: unknown): LinkKind[] | null {
  if (!Array.isArray(v)) return null
  const got = LINK_KINDS.filter((k) => v.includes(k))
  return got.length && v.every((k) => (LINK_KINDS as readonly unknown[]).includes(k)) ? got : null
}

/* ------------------------------------------------------------------ the local-network rule */

/** is this IP address (v4 or v6, as a WebRTC candidate writes it) on a local or private network? */
export function privateAddress(addr: string): boolean {
  const a = addr.trim().toLowerCase().replace(/^\[|\]$/g, '')
  // a hidden host address (Chrome's mDNS name, "<uuid>.local"): resolvable only on the local network
  if (/^[a-z0-9-]+\.local$/.test(a)) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a)
  if (v4) {
    const [p, q] = [Number(v4[1]), Number(v4[2])]
    if ([1, 2, 3, 4].some((i) => Number(v4[i]) > 255)) return false
    return p === 10 || p === 127 || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 169 && q === 254)
      // the person's own Tailscale network (100.64.0.0/10)
      || (p === 100 && q >= 64 && q <= 127)
  }
  if (a.includes(':')) {
    if (a === '::1') return true
    const first = parseInt(a.split(':')[0] || '0', 16)
    // fe80::/10 link-local, fc00::/7 unique local (Tailscale's fd7a:115c:a1e0::/48 is one)
    return (first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00
  }
  return false
}

/**
 * Is this WebRTC candidate line one that stays on the local network? Only host candidates on a private address are
 * (a server-reflexive or relayed one would mean a path through the internet). The empty candidate (end of
 * candidates) is allowed.
 */
export function lanCandidate(line: string): boolean {
  const c = line.trim().replace(/^a=/, '')
  if (c === '') return true
  const parts = c.split(/\s+/)
  // candidate:<foundation> <component> <transport> <priority> <address> <port> typ <type> ...
  if (!/^candidate:/.test(parts[0] ?? '') || parts.length < 8 || parts[6] !== 'typ') return false
  if (parts[7] !== 'host') return false
  return privateAddress(parts[4] ?? '')
}

/** an SDP with every candidate line that is not on the local network taken out */
export function lanSdp(sdp: string): string {
  return sdp.split(/\r?\n/).filter((l) => !l.startsWith('a=candidate:') || lanCandidate(l)).join('\r\n')
}

/** a signal as it may be passed on, or null (dropped: unknown, too large, or a candidate off the local network) */
export function cleanSignal(v: unknown): Signal | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const type = o.type
  if (type === 'hello' || type === 'bye') return { type }
  if (type === 'offer' || type === 'answer') {
    if (typeof o.sdp !== 'string' || !o.sdp.startsWith('v=0') || o.sdp.length > SIGNAL_MAX_CHARS) return null
    return { type, sdp: lanSdp(o.sdp) }
  }
  if (type === 'candidate') {
    const c = o.candidate as Record<string, unknown> | null | undefined
    if (!c || typeof c !== 'object' || typeof c.candidate !== 'string' || c.candidate.length > 1000) return null
    if (!lanCandidate(c.candidate)) return null
    const mid = typeof c.sdpMid === 'string' && c.sdpMid.length <= 32 ? c.sdpMid : null
    const idx = typeof c.sdpMLineIndex === 'number' && Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex < 16 ? c.sdpMLineIndex : null
    return { type, candidate: { candidate: c.candidate, sdpMid: mid, sdpMLineIndex: idx } }
  }
  return null
}

/* ------------------------------------------------------------------ the links */

export interface LinkBookOptions { now?: () => number; code?: () => string }

/** the links of one server, in memory */
export class LinkBook {
  private links = new Map<string, Link>()
  private now: () => number
  private code: () => string
  constructor(o: LinkBookOptions = {}) {
    this.now = o.now ?? Date.now
    this.code = o.code ?? (() => String(randomInt(0, 1_000_000)).padStart(6, '0'))
  }

  view(l: Link): LinkView {
    return {
      id: l.id, deviceId: l.deviceId, deviceName: l.deviceName, kinds: [...l.kinds], status: l.status, endedBy: l.endedBy,
      createdOn: new Date(l.createdAt).toISOString(),
      validUntil: l.status === 'waiting' ? new Date(l.createdAt + LINK_CODE_TTL_MS).toISOString() : null,
      acceptedOn: l.acceptedAt ? new Date(l.acceptedAt).toISOString() : null,
    }
  }

  /** a new link for a paired phone; an earlier one of that phone ends. The code is given out here only. */
  create(userId: string, device: { id: string; name: string }, kinds: LinkKind[]): { link: LinkView; code: string } {
    this.sweep()
    this.endForDevice(device.id, 'replaced')
    const code = this.code()
    const now = this.now()
    const l: Link = {
      id: `lnk_${randomBytes(9).toString('hex')}`, userId, deviceId: device.id, deviceName: device.name, kinds, codeHash: sha(code), tries: 0,
      status: 'waiting', endedBy: null, createdAt: now, acceptedAt: 0, seen: { computer: now, phone: 0 }, inbox: { computer: [], phone: [] }, seq: 0,
      waiters: new Set(),
    }
    this.links.set(l.id, l)
    return { link: this.view(l), code }
  }

  /** the link that waits for this phone's code, if any (what the phone may know before the code: who asks, for what) */
  waitingFor(deviceId: string): LinkView | null {
    this.sweep()
    const l = [...this.links.values()].find((x) => x.deviceId === deviceId && x.status === 'waiting')
    return l ? this.view(l) : null
  }
  /** the phone's active link, if any */
  activeFor(deviceId: string): LinkView | null {
    this.sweep()
    const l = [...this.links.values()].find((x) => x.deviceId === deviceId && x.status === 'active')
    return l ? this.view(l) : null
  }

  /** the phone allows the link with the code shown on the computer */
  accept(deviceId: string, code: unknown): LinkView {
    this.sweep()
    const l = [...this.links.values()].find((x) => x.deviceId === deviceId && x.status === 'waiting')
    if (!l) throw new HttpError(404, 'not-found', 'The computer is not asking for this phone now. Start again on the computer.')
    const typed = typeof code === 'string' ? code.replace(/\s/g, '') : ''
    if (!/^\d{6}$/.test(typed) || !same(sha(typed), l.codeHash)) {
      if (++l.tries >= LINK_CODE_TRIES) {
        this.end(l.id, 'tries')
        throw new HttpError(403, 'denied', 'Too many wrong codes. Start again on the computer.')
      }
      throw new HttpError(422, 'invalid', 'This is not the code the computer shows.', 'code')
    }
    l.status = 'active'
    l.acceptedAt = this.now()
    l.seen.phone = l.acceptedAt
    this.wake(l)
    return this.view(l)
  }

  /** the link, when this side of this person may use it; otherwise 404 (no hint that it exists) */
  private own(id: string, side: LinkSide, who: { userId: string; deviceId?: string }): Link {
    this.sweep()
    const l = this.links.get(id)
    const mine = !!l && (side === 'phone' ? !!who.deviceId && l.deviceId === who.deviceId : !who.deviceId && l.userId === who.userId)
    if (!l || !mine) throw new HttpError(404, 'not-found', 'This link is not known.')
    return l
  }

  get(id: string, side: LinkSide, who: { userId: string; deviceId?: string }): LinkView {
    return this.view(this.own(id, side, who))
  }

  /** a signal from one side to the other; dropped silently when it is not one that may pass (lanCandidate) */
  post(id: string, side: LinkSide, who: { userId: string; deviceId?: string }, raw: unknown): { passed: boolean } {
    const l = this.own(id, side, who)
    if (l.status !== 'active') throw new HttpError(409, 'conflict', l.status === 'waiting' ? 'The phone has not allowed the link yet.' : 'This link has ended.')
    l.seen[side] = this.now()
    const s = cleanSignal(raw)
    if (!s) return { passed: false }
    const to: LinkSide = side === 'phone' ? 'computer' : 'phone'
    if (l.inbox[to].length >= INBOX_MAX) throw new HttpError(429, 'rate_limited', 'Too many messages wait on the other side.')
    l.inbox[to].push({ ...s, n: ++l.seq })
    this.wake(l)
    if (s.type === 'bye') this.end(l.id, side)
    return { passed: true }
  }

  /** the messages for this side after number `after` (they are then dropped); waits up to waitMs for one */
  async read(id: string, side: LinkSide, who: { userId: string; deviceId?: string }, after: number, waitMs: number): Promise<{ link: LinkView; messages: SignalMessage[] }> {
    const l = this.own(id, side, who)
    l.seen[side] = this.now()
    const take = () => {
      l.inbox[side] = l.inbox[side].filter((m) => m.n > after)
      return [...l.inbox[side]]
    }
    let got = take()
    const wait = Math.max(0, Math.min(LINK_WAIT_MAX_MS, Math.floor(waitMs)))
    if (!got.length && l.status !== 'ended' && wait > 0) {
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(t); l.waiters.delete(done); resolve() }
        const t = setTimeout(done, wait)
        l.waiters.add(done)
      })
      got = take()
    }
    l.seen[side] = this.now()
    return { link: this.view(l), messages: got }
  }

  /** ends a link (either side, or the server); idempotent */
  end(id: string, by: LinkEnd): void {
    const l = this.links.get(id)
    if (!l || l.status === 'ended') return
    l.status = 'ended'
    l.endedBy = by
    l.inbox = { computer: [], phone: [] }
    this.wake(l)
  }
  endBy(id: string, side: LinkSide, who: { userId: string; deviceId?: string }): LinkView {
    const l = this.own(id, side, who)
    this.end(l.id, side)
    return this.view(l)
  }
  endForDevice(deviceId: string, by: LinkEnd): void {
    for (const l of this.links.values()) if (l.deviceId === deviceId) this.end(l.id, by)
  }

  /** the person's links, newest first (the computer's list) */
  list(userId: string): LinkView[] {
    this.sweep()
    return [...this.links.values()].filter((l) => l.userId === userId && l.status !== 'ended').sort((a, b) => b.createdAt - a.createdAt).map((l) => this.view(l))
  }

  /** ends what ran out of time, and forgets links that ended a while ago */
  sweep(): void {
    const now = this.now()
    for (const l of this.links.values()) {
      if (l.status === 'waiting' && now - l.createdAt > LINK_CODE_TTL_MS) this.end(l.id, 'expired')
      else if (l.status === 'active' && (now - Math.max(l.seen.computer, l.seen.phone) > LINK_IDLE_MS)) this.end(l.id, 'idle')
      else if (l.status === 'active' && now - l.acceptedAt > LINK_MAX_MS) this.end(l.id, 'expired')
      if (l.status === 'ended' && now - l.createdAt > LINK_MAX_MS + 3600_000) this.links.delete(l.id)
    }
  }

  private wake(l: Link): void {
    for (const w of [...l.waiters]) w()
  }
}
