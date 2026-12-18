#!/usr/bin/env node
/**
 * The community doorbell with two real desktop copies (docs/plan/community-realtime.md, build plan step 3).
 * DEVELOPER CHECK: nothing real is touched. Two PA Studio windows from scripts/personal/dev-desktop.mjs, each with its
 * own user data and database and its own test licence, talk to a local PHP gateway (SQLite, behind a self-signed HTTPS
 * proxy this run trusts) and to the stand-in for Supabase Realtime (server/core/community/fake-realtime.ts). They
 * connect, open a conversation, and send messages to each other; the time from "sent" to "shown in the other window"
 * is measured with the doorbell live, then with Supabase unreachable (the old once-a-second read), then live again.
 *
 *   npx vite build && npx vite build -c vite.whiteboard.config.ts
 *   PUPPETEER_CORE=<a puppeteer-core folder> node scripts/exit-check/personal-realtime-two-copies.mjs
 *
 * Needs .sandbox/sample/state.json (scripts/personal/dev-sample.mjs) and the sandbox PostgreSQL on 5436 for the sample
 * licence database. REALTIME_OUT=<folder> keeps screenshots and the timings there.
 *
 * REALTIME_REAL_CONFIG=<the owner's gateway/config.local.php>: the doorbell goes through the owner's real Supabase
 * project instead of the stand-in; the gateway takes only the five realtime_* settings from that file through PHP's
 * include (this script never reads it). The part with Supabase stopped is then left out.
 * REALTIME_KEEP=1: after the measured messages the two windows stay open for a person to chat in; closing either
 * window ends the run.
 */
import fs from 'node:fs'
import https from 'node:https'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { puppeteerCorePath } from './browser-env.mjs'

const root = path.resolve(import.meta.dirname, '..', '..')
const E = process.env
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
const { startTestGateway } = await mod('server', 'core', 'cloud', 'gateway-testkit.ts')
const { startFakeRealtime } = await mod('server', 'core', 'community', 'fake-realtime.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
async function until(fn, ms, every = 250) { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v } catch { /* not yet */ } if (Date.now() > end) return null; await sleep(every) } }

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-rt-'))
const OUT = E.REALTIME_OUT || WORK
const REAL = E.REALTIME_REAL_CONFIG || ''
const KEEP = E.REALTIME_KEEP === '1'
fs.mkdirSync(OUT, { recursive: true })
const results = []
const step = (s) => console.log(`[two-copies] ${s}`)
const children = []
const browsers = []
let gw = null, fake = null, proxy = null

async function main() {
  const sample = JSON.parse(fs.readFileSync(path.join(root, '.sandbox', 'sample', 'state.json'), 'utf8'))

  // a certificate for 127.0.0.1 that only this run trusts
  const keyFile = path.join(WORK, 'key.pem'), certFile = path.join(WORK, 'cert.pem')
  const openssl = ['C:/Program Files/Git/usr/bin/openssl.exe', 'openssl'].find((p) => p === 'openssl' || fs.existsSync(p))
  const o = spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { encoding: 'utf8' })
  if (o.status !== 0) throw new Error('openssl: ' + o.stderr)

  // the stand-in for Supabase, with test keys of this run only
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const kid = randomUUID()
  const secretKey = 'sb_secret_run_' + randomBytes(8).toString('hex')
  const publishableKey = 'sb_publishable_run_' + randomBytes(8).toString('hex')
  fake = await startFakeRealtime({ secretKey, publishableKey, publicKeyPem: publicKey, kid })

  // the gateway, behind HTTPS
  const hport = await freePort()
  const audience = `https://127.0.0.1:${hport}`
  let bell = [
    `'realtime_url' => '${fake.url}'`, `'realtime_publishable_key' => '${publishableKey}'`, `'realtime_secret_key' => '${secretKey}'`,
    `'realtime_jwt_kid' => '${kid}'`, `'realtime_jwt_private' => '${privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')}'`,
  ]
  if (REAL) {
    const php = REAL.replaceAll('\\', '/').replaceAll("'", "\\'")
    bell = ['realtime_url', 'realtime_publishable_key', 'realtime_secret_key', 'realtime_jwt_kid', 'realtime_jwt_private'].map((k) => `'${k}' => ((include '${php}')['${k}'] ?? '')`)
    // PHP on Windows often trusts no certificate: give it Git's list, for this run only
    const bundle = 'C:/Program Files/Git/mingw64/etc/ssl/certs/ca-bundle.crt'
    if (process.platform === 'win32' && fs.existsSync(bundle)) {
      const iniDir = path.join(WORK, 'php-ini')
      fs.mkdirSync(iniDir, { recursive: true })
      fs.writeFileSync(path.join(iniDir, 'ca.ini'), `curl.cainfo="${bundle}"\nopenssl.cafile="${bundle}"\n`)
      process.env.PHP_INI_SCAN_DIR = `;${iniDir}`
    }
  }
  gw = await startTestGateway([
    `'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'audience' => '${audience}'`, ...bell,
  ], { licencePublicKey: sample.publicPem, ownKeyToo: true })
  const target = new URL(gw.base)
  proxy = https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, (req, res) => {
    const up = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
    up.on('error', () => { res.writeHead(502); res.end() })
    req.pipe(up)
  })
  await new Promise((r) => proxy.listen(hport, '127.0.0.1', r))
  step(`gateway ${audience}, Realtime ${REAL ? 'the owner\'s Supabase project' : `stand-in ${fake.url}`}`)

  // a second test licence on the sample's licence database (the first is dev-desktop's own)
  const DB = { host: '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only' }
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${DB.user}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/appbuilder_sample_lic` }
  const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
  const licence = async (name) => {
    const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', `Realtime test ${name} ${randomBytes(3).toString('hex')}`, '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
    return { lic, licKey: /^(abl_\S+)$/m.exec(await cli('key', 'issue', lic))[1] }
  }
  const licA = await licence('A')
  const licB = await licence('B')
  // dev-desktop makes a test licence of its own only when this checkout has none yet: it is given one of this run
  const home = path.join(root, '.sandbox', 'desktop-test')
  if (!fs.existsSync(path.join(home, 'state.json'))) { fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify(licA, null, 2), { mode: 0o600 }) }

  // the two copies, one after the other (the first makes dev-desktop's own test licence)
  const copy = async (name, licence) => {
    const userData = path.join(os.homedir(), `pa-rt-${name}`)
    fs.rmSync(userData, { recursive: true, force: true })
    const debugPort = await freePort()
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'personal', 'dev-desktop.mjs')], {
      cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...E, DESKTOP_USER_DATA: userData, DESKTOP_DEBUG_PORT: String(debugPort), APPBUILDER_CLOUD_URL: audience, NODE_EXTRA_CA_CERTS: certFile, APPBUILDER_DESKTOP_TEST: '1' },
    })
    children.push({ child, userData })
    let output = ''
    child.stdout.on('data', (d) => { output += d })
    child.stderr.on('data', (d) => { output += d })
    const state = await until(() => { const s = JSON.parse(fs.readFileSync(path.join(userData, 'desktop-state.json'), 'utf8')); return s.origin && s.serverPid ? s : null }, 240_000, 1000)
    if (!state) throw new Error(`copy ${name} did not start\n${output.slice(-2000)}`)
    const browser = await until(() => puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }), 60_000, 1000)
    browsers.push(browser)
    const page = await until(async () => { for (const p of await browser.pages()) if ((await p.evaluate(() => location.href).catch(() => '')).startsWith(state.origin)) return p; return null }, 60_000, 1000)
    await page.setViewport({ width: 1200, height: 820, deviceScaleFactor: 1 })
    const api = (m, p, b) => page.evaluate(async (m, p, b) => { const r = await fetch('/api/v1' + p, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json() } catch {} return { status: r.status, data: d } }, m, p, b)
    const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(output)?.[1] ?? '').replace(/-/g, '')
    const owner = { name: `Test ${name}`, email: `test-${name}@example.test`, password: `Pw-${randomBytes(12).toString('base64url')}` }
    const setup = await api('POST', '/setup/admin', { setupCode, ...owner })
    if (setup.status >= 300) throw new Error(`setup ${name}: ${setup.status} ${JSON.stringify(setup.data)}`)
    await api('POST', '/auth/login', { email: owner.email, password: owner.password })
    const lic = licence
    const act = await api('POST', '/personal/activate', { licenceId: lic.lic, installKey: lic.licKey })
    if (act.status !== 200) throw new Error(`activate ${name}: ${act.status} ${JSON.stringify(act.data)}`)
    await page.goto(state.origin + '/', { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 60_000 })
    if (await page.waitForSelector('[data-testid="welcome-setup"]', { timeout: 8_000 }).catch(() => null)) {
      await page.evaluate(() => document.querySelector('[data-testid="welcome-skip"]')?.click())
      await sleep(800)
    }
    const joined = await until(async () => (await api('GET', '/personal/community')).data?.joined === true, 90_000, 1500)
    if (!joined) throw new Error(`copy ${name}: no community account ${JSON.stringify((await api('GET', '/personal/community')).data)}\n${output.slice(-1500)}`)
    step(`copy ${name} started and is a member`)
    return { name, page, api, output: () => output }
  }
  const A = await copy('a', licA)
  const B = await copy('b', licB)

  // names, a connection and a conversation
  for (const [c, handle, nm] of [[A, 'rt_asha', 'Asha Rao'], [B, 'rt_ravi', 'Ravi Kumar']]) {
    const r = await c.api('POST', '/personal/community/name', { handle, name: nm })
    if (r.status !== 200) throw new Error(`name ${handle}: ${r.status} ${JSON.stringify(r.data)}`)
  }
  if ((await A.api('POST', '/personal/community/connections', { handle: 'rt_ravi' })).status !== 200) throw new Error('connection request')
  if ((await until(async () => (await B.api('POST', '/personal/community/connections/accept', { handle: 'rt_asha' })).status === 200, 20_000, 1000)) === null) throw new Error('accept')
  // A opens it and makes its key; B opens it (its encryption key reaches the gateway, it is locked for B until A hands
  // the key on); A opens it again and hands the key on; then it is open on both (the product's rule, section 5.4)
  const conv = await A.api('POST', '/personal/community/conversations', { handle: 'rt_ravi' })
  if (conv.status !== 200) throw new Error(`conversation: ${conv.status} ${JSON.stringify(conv.data)}`)
  const convId = conv.data.conversation.id
  await B.api('POST', '/personal/community/conversations', { handle: 'rt_asha' })
  const unlocked = await until(async () => {
    await A.api('POST', '/personal/community/conversations', { handle: 'rt_ravi' })
    const b = await B.api('POST', '/personal/community/conversations', { handle: 'rt_asha' })
    return b.status === 200 && b.data.conversation.locked === false
  }, 30_000, 1000)
  if (!unlocked) throw new Error('the conversation stayed locked for B')

  const live = async (c) => (await c.api('GET', '/personal/community')).data?.live === true
  if (!(await until(async () => (await live(A)) && (await live(B)), 30_000, 500))) throw new Error('the doorbell did not become live')
  step('both doorbells are live')

  // each opens the conversation on screen
  const openConversation = async (c, other) => {
    await c.page.evaluate(() => { location.hash = '#u-community' })
    await c.page.waitForSelector('[data-testid="community-tab-messages"]', { timeout: 30_000 })
    // the tabs take the press of the mouse (Radix), so a real click
    await c.page.click('[data-testid="community-tab-messages"]')
    const row = `[data-testid="community-conversation-${other}"]`
    if (!(await until(async () => { if (await c.page.$(row)) return true; await c.page.click('[data-testid="community-tab-messages"]'); return false }, 30_000, 1500))) {
      await c.page.screenshot({ path: path.join(OUT, `copy-${c.name}-no-conversation.png`) })
      throw new Error(`copy ${c.name}: the conversation with ${other} is not in the list`)
    }
    await c.page.click(row)
    if (!(await c.page.waitForSelector('[data-testid="community-composer"]', { timeout: 30_000 }).catch(() => null))) {
      await c.page.screenshot({ path: path.join(OUT, `copy-${c.name}-no-composer.png`) })
      throw new Error(`copy ${c.name}: the conversation did not open for writing`)
    }
  }
  await openConversation(A, 'rt_ravi')
  await openConversation(B, 'rt_asha')
  await sleep(1500)

  /** from = sends with its own server (as its screen does), to = waits until its window shows the text */
  const measure = async (label, from, to) => {
    const text = `${label} ${randomBytes(3).toString('hex')}`
    const t0 = Date.now()
    const sent = await from.api('POST', `/personal/community/conversations/${convId}/messages`, { text })
    if (sent.status !== 200 && sent.status !== 201) throw new Error(`send: ${sent.status} ${JSON.stringify(sent.data)}`)
    const tSent = Date.now()
    const shown = await until(() => to.page.evaluate((t) => document.querySelector('[data-testid="community-messages"]')?.textContent?.includes(t) ?? false, text), 40_000, 15)
    const ms = shown ? Date.now() - t0 : null
    results.push({ label, from: from.name, to: to.name, sendMs: tSent - t0, shownMs: ms })
    step(`${label}: ${from.name} -> ${to.name}: shown after ${ms ?? 'NEVER'} ms (send took ${tSent - t0} ms)`)
    return ms
  }

  /** B is not in the conversation: the time until B's own server holds the notice of a new message (the list and the bell) */
  const notice = async (label) => {
    const last = (await A.api('GET', `/personal/community/conversations`)).data.conversations.find((c) => c.id === convId)?.lastSeq ?? 0
    await B.api('POST', `/personal/community/conversations/${convId}/read`, { upTo: last })
    await sleep(1000)
    // the screen has caught up: no unread count before the new message
    await until(() => B.page.evaluate(() => !document.querySelector('[data-testid="community-unread-count"]')), 20_000, 100)
    const newest = async () => (await B.api('GET', '/personal/community')).data.events?.[0]?.seq ?? 0
    const before = await newest()
    const t0 = Date.now()
    await A.api('POST', `/personal/community/conversations/${convId}/messages`, { text: `${label} ${randomBytes(3).toString('hex')}` })
    const ok = await until(async () => (await newest()) > before, 60_000, 50)
    const ms = ok ? Date.now() - t0 : null
    // and on B's screen: the count of unread messages on the Messages tab
    const shown = await until(() => B.page.evaluate(() => !!document.querySelector('[data-testid="community-unread-count"]')), 60_000, 50)
    const pageMs = shown ? Date.now() - t0 : null
    results.push({ label, from: 'a', to: 'b', shownMs: ms, pageMs })
    step(`${label}: the notice was on B's computer after ${ms ?? 'NEVER'} ms, on B's screen after ${pageMs ?? 'NEVER'} ms`)
  }

  for (let i = 1; i <= 5; i++) { await measure(`live ${i}`, A, B); await sleep(1200); await measure(`live reply ${i}`, B, A); await sleep(1200) }
  await B.page.screenshot({ path: path.join(OUT, 'copy-b-live.png') })

  if (REAL || KEEP) {
    const live_ = results.map((r) => r.shownMs)
    const max = Math.max(...live_.map((x) => x ?? Infinity))
    step(`live: avg ${Math.round(live_.reduce((a, b) => a + (b ?? 0), 0) / live_.length)} ms, max ${max} ms`)
    fs.writeFileSync(path.join(OUT, REAL ? 'timings-supabase.json' : 'timings.json'), JSON.stringify({ real: !!REAL, results }, null, 2))
    if (KEEP) {
      await A.api('POST', `/personal/community/conversations/${convId}/messages`, { text: 'Namaste Ravi! Ye message turant pahuncha?' })
      step('the two windows stay open: write in either one; close a window to end')
      await new Promise((r) => { for (const b of browsers) b.on('disconnected', r) })
    }
    const ok = max <= 1500
    step(ok ? 'PASS' : 'FAIL')
    return ok
  }

  // Supabase unreachable: both fall back to the old reads
  fake.setDown(true)
  await until(async () => !(await live(A)) && !(await live(B)), 15_000, 300)
  step('Supabase down: both copies check as before')
  for (let i = 1; i <= 3; i++) { await measure(`fallback ${i}`, A, B); await sleep(1500) }

  // B leaves the conversation (Home): a new message now reaches B as a notice, through B's own check
  await B.page.click('[data-testid="community-tab-home"]')
  await notice('notice fallback')

  fake.setDown(false)
  if (!(await until(async () => (await live(A)) && (await live(B)), 90_000, 500))) throw new Error('the doorbell did not come back')
  step('Supabase back: live again')
  for (let i = 1; i <= 3; i++) { await measure(`back ${i}`, B, A); await sleep(1200) }
  await notice('notice live')
  await A.page.screenshot({ path: path.join(OUT, 'copy-a-back.png') })

  // what Supabase saw: rings with one number each, nothing else
  const leaked = fake.received.filter((m) => JSON.stringify(m.payload) !== JSON.stringify({ s: m.payload?.s }) || JSON.stringify(m).includes(convId))
  step(`rings sent to the stand-in: ${fake.received.length}; with anything but the number: ${leaked.length}`)

  const noticePageLive = results.find((r) => r.label === 'notice live')?.pageMs ?? null
  const noticeLive = results.find((r) => r.label === 'notice live')?.shownMs ?? null
  const noticeFallback = results.find((r) => r.label === 'notice fallback')?.shownMs ?? null
  const live_ = results.filter((r) => r.label.startsWith('live') || r.label.startsWith('back')).map((r) => r.shownMs)
  const fb = results.filter((r) => r.label.startsWith('fallback')).map((r) => r.shownMs)
  const summary = {
    live: { count: live_.length, max: Math.max(...live_.map((x) => x ?? Infinity)), avg: Math.round(live_.reduce((a, b) => a + (b ?? 0), 0) / live_.length) },
    fallback: { count: fb.length, max: Math.max(...fb.map((x) => x ?? Infinity)), avg: Math.round(fb.reduce((a, b) => a + (b ?? 0), 0) / fb.length) },
    noticeLive, noticeFallback, rings: fake.received.length, ringsWithMore: leaked.length, results,
  }
  fs.writeFileSync(path.join(OUT, 'timings.json'), JSON.stringify(summary, null, 2))
  step(`live: avg ${summary.live.avg} ms, max ${summary.live.max} ms; fallback: avg ${summary.fallback.avg} ms, max ${summary.fallback.max} ms`)
  step(`timings and screenshots in ${OUT}`)
  step(`notice while elsewhere: live ${noticeLive ?? 'NEVER'} ms, without Supabase ${noticeFallback ?? 'NEVER'} ms`)
  const ok = summary.live.max <= 1500 && leaked.length === 0 && summary.fallback.max < 5000 && noticeLive !== null && noticeLive <= 2000 && noticePageLive !== null && noticePageLive <= 3500 && noticeFallback !== null
  step(ok ? 'PASS' : 'FAIL')
  return ok
}

let ok = false
try {
  ok = await main()
} catch (e) {
  console.error('[two-copies] ERROR', e?.stack ?? e)
} finally {
  for (const b of browsers) await b.disconnect().catch(() => {})
  for (const { child } of children) if (child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  await sleep(1500)
  for (const { userData } of children) { try { fs.rmSync(userData, { recursive: true, force: true }) } catch { /* the database may hold it a moment */ } }
  proxy?.close()
  gw?.stop()
  await fake?.close()
}
process.exit(ok ? 0 : 1)
