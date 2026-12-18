#!/usr/bin/env node
/**
 * The community doorbell against the owner's real Supabase project (docs/plan/community-realtime.md, build plan step 4).
 * A local PHP gateway (SQLite, test accounts only) takes ONLY the five realtime_* settings from the owner's
 * config.local.php through PHP's include: this script never reads that file and prints no key, token or address of it.
 * It checks what the stand-in cannot prove:
 *   - the gateway's token (ES256, the owner's imported key) is accepted by Supabase for the account's own private topic;
 *   - the RLS policy refuses the same token on somebody else's topic;
 *   - the gateway's broadcast with the secret key reaches the private topic, and how fast;
 *   - nothing but the number travels.
 *
 *   REALTIME_REAL_CONFIG=<path to gateway/config.local.php> node scripts/exit-check/realtime-supabase-check.mjs
 *
 * PHP on Windows often has no list of trusted certificates, and curl then cannot reach Supabase over HTTPS. Point it at
 * Git's: a folder with an .ini holding curl.cainfo="C:/Program Files/Git/mingw64/etc/ssl/certs/ca-bundle.crt", and
 * PHP_INI_SCAN_DIR=";<that folder>" for this run.
 * A new project may answer the first join with "MissingPartition"; Supabase makes the day's partitions then, and the
 * next run joins.
 */
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import WebSocket from 'ws'

const root = path.resolve(import.meta.dirname, '..', '..')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const { startTestGateway, gatewayKit, sleep } = await mod('server', 'core', 'cloud', 'gateway-testkit.ts')
const { newBoxKey, signBoxKey } = await mod('server', 'core', 'community', 'seal.ts')

const cfg = process.env.REALTIME_REAL_CONFIG
if (!cfg) { console.error('REALTIME_REAL_CONFIG is not set'); process.exit(2) }
const php = cfg.replaceAll('\\', '/').replaceAll("'", "\\'")
const from = (k) => `'${k}' => ((include '${php}')['${k}'] ?? '')`
const step = (s) => console.log(`[supabase] ${s}`)
let bad = 0
const check = (ok, text) => { if (!ok) bad++; step(`${ok ? 'OK  ' : 'FAIL'} ${text}`) }

const gw = await startTestGateway([
  `'ticket_secret' => '${randomBytes(32).toString('base64')}'`,
  ...['realtime_url', 'realtime_publishable_key', 'realtime_secret_key', 'realtime_jwt_kid', 'realtime_jwt_private'].map(from),
])
const k = gatewayKit(() => gw)
const sockets = []
try {
  const person = async (handle) => {
    const { pc } = await k.computer('personal-free')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name: 'Doorbell Check' })
    if (r.status !== 201) throw new Error(`account ${r.status}`)
    const box = newBoxKey()
    await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })
    return { pc, id: r.data.account.id, handle }
  }
  const tag = randomBytes(3).toString('hex')
  const a = await person(`rtchk_a_${tag}`)
  const b = await person(`rtchk_b_${tag}`)

  const t = (await k.send(a.pc, 'POST', '/v1/pf/realtime', {})).data
  check(t?.on === true, 'the gateway hands out a doorbell token (all five settings are there)')
  if (t?.on !== true) throw new Error('doorbell off: the realtime_* settings are missing or empty in the config')
  check(t.topic === `pf:${a.id}`, 'the topic is the account\'s own')

  /** one socket: joins a topic with the token; resolves with the join reply and collects broadcasts */
  const open = (topic) => new Promise((resolve) => {
    const ws = new WebSocket(`${t.url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(t.apikey)}&vsn=2.0.0`)
    sockets.push(ws)
    const got = []
    const hb = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify([null, 'hb', 'phoenix', 'heartbeat', {}])), 20_000)
    ws.on('open', () => ws.send(JSON.stringify(['1', '1', `realtime:${topic}`, 'phx_join', {
      config: { broadcast: { ack: false, self: false }, presence: { enabled: false, key: '' }, postgres_changes: [], private: true },
      access_token: t.token,
    }])))
    ws.on('message', (raw) => {
      const [, ref, , event, payload] = JSON.parse(String(raw))
      if (event === 'phx_reply' && ref === '1') resolve({ ws, status: payload?.status, reason: payload?.response?.reason ?? '', got })
      else if (event === 'broadcast') got.push({ at: Date.now(), payload })
      else if (event === 'system' && payload?.status === 'error') resolve({ ws, status: 'error', reason: payload?.message ?? '', got })
    })
    ws.on('error', (e) => resolve({ ws, status: 'socket-error', reason: e.message, got }))
    ws.on('close', () => { clearInterval(hb); resolve({ ws, status: 'closed', reason: '', got }) })
    setTimeout(() => resolve({ ws, status: 'timeout', reason: '', got }), 10_000)
  })

  const own = await open(t.topic)
  check(own.status === 'ok', `Supabase lets the token join the account's own private topic (${own.status}${own.reason ? `: ${own.reason}` : ''})`)
  // Supabase checks the policy at join for private channels; a refusal can also come as a system message right after
  await sleep(1500)
  const other = await open(`pf:${b.id}`)
  await sleep(1500)
  const refused = other.status !== 'ok' || other.ws.readyState !== 1
  check(refused, `the same token is refused on somebody else's topic (${other.status}${other.reason ? `: ${other.reason}` : ''})`)

  // five people send A a connection request: each time the gateway rings A's topic through Supabase
  const times = []
  for (let i = 0; i < 5; i++) {
    const before = own.got.length
    const who = i === 0 ? b : await person(`rtchk_${i}_${tag}`)
    const t0b = Date.now()
    await k.send(who.pc, 'POST', '/v1/pf/connections', { handle: a.handle })
    for (let w = 0; w < 100 && own.got.length === before; w++) await sleep(20)
    times.push(own.got.length > before ? own.got[own.got.length - 1].at - t0b : null)
    await sleep(500)
  }
  step(`ring arrival after the gateway call (ms): ${times.map((x) => x ?? 'NEVER').join(', ')}`)
  check(times.filter((x) => x !== null).length >= 1 && times.every((x) => x === null || x < 2000), 'rings arrive through Supabase, each within 2 s')
  const shapes = own.got.map((g) => g.payload)
  check(shapes.length > 0 && shapes.every((p) => p?.event === 'ring' && JSON.stringify(p.payload) === JSON.stringify({ s: p.payload?.s }) && Number.isInteger(p.payload.s)), 'every ring carries only { s: <number> }')
  check(other.got.length === 0, 'nothing reached the refused socket')
} catch (e) {
  bad++
  step(`ERROR ${e.message}`)
} finally {
  for (const s of sockets) { try { s.close() } catch { /* gone */ } }
  gw.stop()
}
step(bad ? `FAIL (${bad})` : 'PASS')
process.exit(bad ? 1 : 0)
