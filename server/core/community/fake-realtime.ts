/**
 * Tests only: a small stand-in for Supabase Realtime (docs/plan/community-realtime.md), enough for the doorbell.
 *  - POST /realtime/v1/api/broadcast   { messages: [{ topic, event, payload, private }] } with the secret key in `apikey`
 *  - GET  /realtime/v1/websocket?apikey=&vsn=2.0.0   protocol 2.0.0 arrays [join_ref, ref, topic, event, payload]:
 *    phx_join (private, access_token checked like the project's policy: ES256 with the imported key, `exp`,
 *    role authenticated, topic `pf:<pf_account>`), heartbeat, access_token, phx_leave; broadcasts arrive as
 *    [null, null, topic, 'broadcast', { type: 'broadcast', event, payload }].
 * It is not Supabase: what it checks is what the note says Supabase checks, and the real project is still to be tried.
 */
import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'

export interface FakeRealtime {
  url: string
  /** every broadcast the REST endpoint took */
  received: { topic: string; event: string; payload: unknown; private: unknown }[]
  /** sockets now joined, per topic */
  joined(topic: string): number
  /** true: refuse new websocket connections and drop the open ones (Supabase unreachable) */
  setDown(down: boolean): void
  /** drop every open socket (a network blip) */
  dropAll(): void
  /** how many joins were refused, and why */
  refused: string[]
  close(): Promise<void>
}

const b64u = (s: string): Buffer => Buffer.from(s, 'base64url')

/** the claims of a token the project would accept, or the reason it would not */
export function checkToken(token: string, key: KeyObject, kid: string, nowS = Math.floor(Date.now() / 1000)): Record<string, unknown> | string {
  const p = token.split('.')
  if (p.length !== 3) return 'not a JWT'
  let head: Record<string, unknown>, body: Record<string, unknown>
  try { head = JSON.parse(b64u(p[0]).toString()); body = JSON.parse(b64u(p[1]).toString()) } catch { return 'not a JWT' }
  if (head.alg !== 'ES256' || head.kid !== kid) return 'unknown key'
  if (!verify('sha256', Buffer.from(`${p[0]}.${p[1]}`), { key, dsaEncoding: 'ieee-p1363' }, b64u(p[2]))) return 'bad signature'
  if (typeof body.exp !== 'number' || body.exp <= nowS) return 'Token has expired'
  if (body.role !== 'authenticated') return 'role'
  return body
}

export async function startFakeRealtime(o: { secretKey: string; publishableKey: string; publicKeyPem: string | KeyObject; kid: string }): Promise<FakeRealtime> {
  const key = typeof o.publicKeyPem === 'string' ? createPublicKey(o.publicKeyPem) : o.publicKeyPem
  const received: FakeRealtime['received'] = []
  const refused: string[] = []
  const members = new Map<string, Set<WebSocket>>()
  let down = false
  const sockets = new Set<WebSocket>()

  const deliver = (topic: string, event: string, payload: unknown): void => {
    for (const ws of members.get(topic) ?? []) ws.send(JSON.stringify([null, null, `realtime:${topic}`, 'broadcast', { type: 'broadcast', event, payload }]))
  }

  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/realtime/v1/api/broadcast') {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        if (down) { res.writeHead(503).end(); return }
        if (req.headers.apikey !== o.secretKey) { res.writeHead(401).end('{"message":"Invalid API key"}'); return }
        try {
          const j = JSON.parse(body) as { messages: FakeRealtime['received'] }
          for (const m of j.messages) { received.push(m); deliver(m.topic, m.event, m.payload) }
          res.writeHead(202).end()
        } catch { res.writeHead(400).end() }
      })
      return
    }
    res.writeHead(404).end()
  })
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url ?? '/', 'http://x')
    if (down || u.pathname !== '/realtime/v1/websocket' || u.searchParams.get('apikey') !== o.publishableKey || u.searchParams.get('vsn') !== '2.0.0') { socket.destroy(); return }
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws)
      const mine = new Map<string, { claims: Record<string, unknown>; joinRef: string }>()
      const leave = (topic: string) => { members.get(topic)?.delete(ws); mine.delete(topic) }
      ws.on('close', () => { sockets.delete(ws); for (const t of [...mine.keys()]) leave(t) })
      ws.on('message', (raw) => {
        let m: [string | null, string | null, string, string, Record<string, unknown>]
        try { m = JSON.parse(String(raw)) } catch { ws.close(); return }
        const [joinRef, ref, full, event, payload] = m
        const reply = (status: 'ok' | 'error', response: unknown) => ws.send(JSON.stringify([joinRef, ref, full, 'phx_reply', { status, response }]))
        if (full === 'phoenix' && event === 'heartbeat') { reply('ok', {}); return }
        const topic = full.replace(/^realtime:/, '')
        if (event === 'phx_join') {
          const cfg = (payload.config ?? {}) as { private?: boolean }
          const claims = typeof payload.access_token === 'string' ? checkToken(payload.access_token, key, o.kid) : 'no token'
          const why = !cfg.private ? 'public channels are off' : typeof claims === 'string' ? claims : topic !== `pf:${String(claims.pf_account)}` ? 'policy' : null
          if (why) { refused.push(why); reply('error', { reason: `Unauthorized: ${why}` }); return }
          mine.set(topic, { claims: claims as Record<string, unknown>, joinRef: joinRef ?? '' })
          if (!members.has(topic)) members.set(topic, new Set())
          members.get(topic)!.add(ws)
          reply('ok', { postgres_changes: [] })
          ws.send(JSON.stringify([joinRef, null, full, 'system', { message: 'Subscribed to PostgreSQL', status: 'ok', extension: 'postgres_changes', channel: topic }]))
          return
        }
        if (event === 'access_token') {
          const claims = typeof payload.access_token === 'string' ? checkToken(payload.access_token, key, o.kid) : 'no token'
          if (typeof claims === 'string' || topic !== `pf:${String(claims.pf_account)}`) {
            ws.send(JSON.stringify([joinRef, null, full, 'system', { message: typeof claims === 'string' ? claims : 'policy', status: 'error', extension: 'system', channel: topic }]))
            ws.send(JSON.stringify([joinRef, null, full, 'phx_close', {}]))
            leave(topic)
          }
          return
        }
        if (event === 'phx_leave') { leave(topic); reply('ok', {}); return }
      })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    received, refused,
    joined: (topic) => members.get(topic)?.size ?? 0,
    setDown(d) { down = d; if (d) for (const ws of sockets) ws.terminate() },
    dropAll() { for (const ws of sockets) ws.terminate() },
    close: () => new Promise<void>((r) => { for (const ws of sockets) ws.terminate(); wss.close(); server.close(() => r()) }),
  }
}
