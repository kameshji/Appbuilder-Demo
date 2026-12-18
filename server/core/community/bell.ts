/**
 * PA Studio community doorbell on the computer (docs/plan/community-realtime.md section 2.2). One websocket to
 * Supabase Realtime, joined to this account's private topic `pf:<account id>` with a short token the gateway gives
 * (gateway/site/app/realtime.php). A ring says only "something changed for you" and the account's last event number;
 * the computer then asks the gateway as it always did (index.ts), at once instead of at its next check.
 *
 * Protocol 2.0.0 (arrays [join_ref, ref, topic, event, payload]): phx_join with `private: true` and the token,
 * heartbeat every 25 s (no reply by the next one: the socket is given up), `access_token` before the token ends,
 * broadcasts in as [null, null, topic, 'broadcast', { event: 'ring', payload: { s } }]. Any error, close or refusal:
 * the computer is not "live" and checks as before; it tries again after 1, 2, 5, 10, 30 and then every 60 s.
 *
 * Nothing goes to Supabase from here but the join, the heartbeat and the token; the token holds only the account id.
 */
import WebSocket from 'ws'
import { errText, log } from '../util.ts'

export interface BellToken { on: false }
export interface BellTokenOn { on: true; url: string; apikey: string; topic: string; token: string; ttlMs: number }
export type BellAnswer = BellToken | BellTokenOn

export type BellState = 'off' | 'connecting' | 'live' | 'down'

export interface BellHooks {
  /** the gateway's answer to POST /v1/pf/realtime (throws when the gateway cannot be reached) */
  token(): Promise<BellAnswer>
  /** a ring: `s` is the account's last event number at the gateway */
  ring(s: number): void
  /** joined (first time or again): whatever was rung while not live is asked for now */
  joined(): void
  /** live or not any more (the checks change their pace) */
  state(state: BellState): void
}

export interface BellOptions {
  heartbeatMs?: number
  /** the waits between tries, ms; the last is repeated */
  backoffMs?: number[]
  /** asked again this long before the token ends */
  refreshBeforeMs?: number
  /** the doorbell is off at the gateway: asked again after this long */
  offRetryMs?: number
}

export interface Bell {
  readonly state: BellState
  stop(): void
}

const DEFAULTS = { heartbeatMs: 25_000, backoffMs: [1_000, 2_000, 5_000, 10_000, 30_000, 60_000], refreshBeforeMs: 60_000, offRetryMs: 15 * 60_000 }

export function startBell(hooks: BellHooks, options: BellOptions = {}): Bell {
  const o = { ...DEFAULTS, ...options }
  let state: BellState = 'connecting'
  let stopped = false
  let ws: WebSocket | null = null
  let fails = 0
  let ref = 0
  let joinRef = ''
  let topic = ''
  let waitTimer: ReturnType<typeof setTimeout> | null = null
  let beatTimer: ReturnType<typeof setInterval> | null = null
  let refreshTimer: ReturnType<typeof setTimeout> | null = null
  let beatOpen: string | null = null

  const setState = (s: BellState): void => {
    if (s === state) return
    state = s
    try { hooks.state(s) } catch { /* the hook's own trouble */ }
  }
  const clearTimers = (): void => {
    if (waitTimer) clearTimeout(waitTimer)
    if (beatTimer) clearInterval(beatTimer)
    if (refreshTimer) clearTimeout(refreshTimer)
    waitTimer = beatTimer = refreshTimer = null
    beatOpen = null
  }
  const drop = (): void => {
    const w = ws
    ws = null
    if (w) { w.removeAllListeners(); w.on('error', () => {}); try { w.terminate() } catch { /* gone */ } }
  }
  const later = (ms: number): void => {
    if (stopped) return
    clearTimers()
    waitTimer = setTimeout(() => { waitTimer = null; void connect() }, ms)
    waitTimer.unref?.()
  }
  /** something went wrong: not live, and another try after the next wait */
  const fail = (why: string): void => {
    if (stopped) return
    drop()
    const wait = o.backoffMs[Math.min(fails, o.backoffMs.length - 1)]
    if (state === 'live' || fails === 0) log('info', `PA Studio community doorbell: ${why}; checking as before, trying again in ${Math.round(wait / 1000)} s`)
    fails++
    setState('down')
    later(wait)
  }
  const send = (frame: unknown[]): void => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame)) }
  const nextRef = (): string => String(++ref)

  const scheduleRefresh = (ttlMs: number): void => {
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => { refreshTimer = null; void refresh() }, Math.max(5_000, ttlMs - o.refreshBeforeMs))
    refreshTimer.unref?.()
  }
  const refresh = async (): Promise<void> => {
    if (stopped || !ws) return
    try {
      const t = await hooks.token()
      if (stopped || !ws) return
      if (!t.on) { drop(); clearTimers(); setState('off'); later(o.offRetryMs); return }
      send([joinRef, nextRef(), `realtime:${topic}`, 'access_token', { access_token: t.token }])
      scheduleRefresh(t.ttlMs)
    } catch {
      // the gateway did not answer: once more in 30 s; if the token ends first, Supabase closes the channel
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => { refreshTimer = null; void refresh() }, 30_000)
      refreshTimer.unref?.()
    }
  }

  const connect = async (): Promise<void> => {
    if (stopped) return
    clearTimers()
    drop()
    let t: BellAnswer
    try {
      t = await hooks.token()
    } catch (e) {
      fail(`no token (${errText(e).slice(0, 120)})`)
      return
    }
    if (stopped) return
    if (!t.on) { fails = 0; setState('off'); later(o.offRetryMs); return }
    if (state !== 'live') setState('connecting')
    topic = t.topic
    const base = t.url.replace(/\/+$/, '').replace(/^http/i, 'ws')
    const w = new WebSocket(`${base}/realtime/v1/websocket?apikey=${encodeURIComponent(t.apikey)}&vsn=2.0.0`, { handshakeTimeout: 10_000 })
    ws = w
    w.on('error', (e) => { if (ws === w) fail(`no connection (${errText(e).slice(0, 120)})`) })
    w.on('close', () => { if (ws === w) fail('the connection closed') })
    w.on('open', () => {
      if (ws !== w) return
      joinRef = nextRef()
      send([joinRef, joinRef, `realtime:${topic}`, 'phx_join', {
        config: { broadcast: { ack: false, self: false }, presence: { enabled: false, key: '' }, postgres_changes: [], private: true },
        access_token: t.token,
      }])
      beatTimer = setInterval(() => {
        if (beatOpen !== null) { fail('no answer to the heartbeat'); return }
        beatOpen = nextRef()
        send([null, beatOpen, 'phoenix', 'heartbeat', {}])
      }, o.heartbeatMs)
      beatTimer.unref?.()
      scheduleRefresh(t.ttlMs)
    })
    w.on('message', (raw) => {
      if (ws !== w) return
      let m: unknown
      try { m = JSON.parse(String(raw)) } catch { return }
      if (!Array.isArray(m) || m.length !== 5) return
      const [, mref, mtopic, event, payload] = m as [string | null, string | null, string, string, Record<string, unknown> | null]
      if (mtopic === 'phoenix' && event === 'phx_reply') { if (mref === beatOpen) beatOpen = null; return }
      if (mtopic !== `realtime:${topic}`) return
      if (event === 'phx_reply' && mref === joinRef) {
        if (payload?.status === 'ok') {
          fails = 0
          setState('live')
          try { hooks.joined() } catch { /* the hook's own trouble */ }
        } else {
          const reason = (payload?.response as { reason?: unknown } | undefined)?.reason
          fail(`refused (${typeof reason === 'string' ? reason.slice(0, 120) : 'no reason'})`)
        }
        return
      }
      if (event === 'broadcast') {
        const b = payload as { event?: unknown; payload?: { s?: unknown } } | null
        if (b?.event === 'ring') {
          const s = b.payload?.s
          try { hooks.ring(typeof s === 'number' && Number.isSafeInteger(s) && s >= 0 ? s : 0) } catch { /* the hook's own trouble */ }
        }
        return
      }
      if (event === 'system' && payload?.status === 'error') { fail(`ended (${String(payload.message ?? '').slice(0, 120)})`); return }
      if (event === 'phx_close' || event === 'phx_error') fail('the channel closed')
    })
  }

  void connect()
  return {
    get state() { return state },
    stop() {
      stopped = true
      clearTimers()
      const w = ws
      ws = null
      if (w) {
        if (w.readyState === WebSocket.OPEN) w.send(JSON.stringify([joinRef, nextRef(), `realtime:${topic}`, 'phx_leave', {}]))
        w.removeAllListeners()
        w.on('error', () => {})
        try { w.close() } catch { /* gone */ }
      }
    },
  }
}
