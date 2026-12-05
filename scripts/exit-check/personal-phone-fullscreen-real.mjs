#!/usr/bin/env node
/**
 * PA Studio's full-screen phone pages and the carrom-striker assistant button on a REAL PHONE
 * (docs/plan/personal-phone-fullscreen.md). DEVELOPER TOOL, for a real phone only and only when its owner says so:
 *
 *   npm run build
 *   (in phone/android)  gradlew assembleDebug      (or APK=<path to app-debug.apk>)
 *   ANDROID_SERIAL=<serial> EXIT_DB_PORT=5436 EXIT_DB_PASSWORD=... node scripts/exit-check/personal-phone-fullscreen-real.mjs
 *
 * The computer is a real Electron with its phone door on the home network, the community gateway and licence service
 * of this run (as personal-phone-fullscreen.mjs); the phone is the debug build of the Android app, paired over Wi-Fi as
 * personal-phone-link-real.mjs does, installed for the run and removed at the end. The pages are read through the
 * WebView's inspection socket; every touch is REAL Android input (adb input tap / swipe), the keyboard is the phone's
 * own, the pictures are the phone's screen. Rotation is set for one check and put back as it was. No clipboard.
 *
 *  P1. every phone page (Chat, Tasks, Assistant, Notes, Home, Community, Clipboard, Link to computer): edge to edge,
 *      one 48 px bar with the title, no sideways scroll;
 *  P2. the real keyboard: the message boxes of Chat and the Assistant stay above it, and so does the button;
 *  P3. nothing under the status bar or the navigation bar (the page's box against Android's own bar frames);
 *  B1. a real tap opens the side chat;      B2. a slow real drag moves the button and opens nothing;
 *  B3. a real flick slides on and bounces off the left edge;   B4. a flick down and one up: it rests clear of the bars;
 *  B5. its place survives a reload;          B6. and a turn to landscape and back;
 *  N1. Notes: the tree and the graph open as side panels from their icons (real taps);
 *  S1. the button's re-measure while a long answer comes in and while the log grows every frame (streaming-like),
 *      against the same growth hidden from its observer (a shadow root), in the same side chat;
 *  Z1. no uncaught error in the phone's page.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import os from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { puppeteerCorePath } from './browser-env.mjs'
import { httpsGet, makeTestAuthority, startHttpsFront } from '../gateway/test-gateway.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const E = process.env
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_phonefull_real' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'postgres'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'phone-fullscreen-real'))
if (new Set([5174, 5433]).has(DB.port)) { console.error('Port 5433 belongs to the real install; choose another.'); process.exit(2) }
if (!/^appbuilder_exit/.test(DB.database)) { console.error('The database name must start with appbuilder_exit (it is dropped).'); process.exit(2) }
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('Build the app first (npm run build).'); process.exit(2) }

const electronExe = createRequire(import.meta.url)('electron')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const { gatewayKit, havePhp, startTestGateway } = await mod('server', 'core', 'cloud', 'gateway-testkit.ts')
const { deviceIdOf, newDeviceKey } = await mod('server', 'core', 'cloud', 'gateway-sign.ts')
const { newBoxKey, newClientId, openKey, sealMessage, signBoxKey } = await mod('server', 'core', 'community', 'seal.ts')
const { markdownToBody } = await mod('src', 'notes', 'vault.ts')
const KEY_PASS = `pf-${randomBytes(12).toString('hex')}`
const KEY = generateLicenceKey(KEY_PASS)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms, step = 200) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(step) } }
async function freePort() { for (;;) { const p = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => r(port)) }) }); if (p !== 5174 && p !== 5433) return p } }
async function maint(sql) { const c = new pg.Client({ ...DB, database: MAINT }); await c.connect(); try { await c.query(sql) } finally { await c.end() } }
const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const results = []
const record = (id, ok, what, detail = '') => { results.push({ id, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}. ${what}${detail ? `  (${detail})` : ''}`) }

const userData = path.join(OUT, 'user-data')
const stateFile = path.join(userData, 'desktop-state.json')
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }
const closers = []
let shell = null, licServer = null, licDb = null, browser = null, code = 0

try {
  if (!havePhp) throw new Error('php (with sodium and pdo_sqlite) is not on the PATH: the community gateway cannot be started.')
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  for (const d of [DB.database, LIC_DB]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }

  /* ---------------------------------------------------------------- the gateway of this run, https in front of it */
  const authority = makeTestAuthority({ addresses: ['127.0.0.1'] })
  const authorityFile = path.join(OUT, 'test-authority', 'authority.pem')
  fs.mkdirSync(path.dirname(authorityFile), { recursive: true })
  fs.writeFileSync(authorityFile, authority.caPem)
  const frontPort = await freePort()
  const gatewayUrl = `https://127.0.0.1:${frontPort}`
  const owner = newDeviceKey()
  const gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'audience' => '${gatewayUrl}'`, `'admin_public_keys' => ['${owner.publicKey}']`], { licencePublicKey: KEY.publicPem, ownKeyToo: true })
  closers.push(() => gw.stop())
  const front = await startHttpsFront({ target: gw.base, port: frontPort, ...authority })
  closers.push(() => front.stop())
  if ((await httpsGet(`${gatewayUrl}/v1/health`, authority.caPem)).status !== 200) throw new Error('The test gateway does not answer over https.')
  const k = gatewayKit(() => ({ ...gw, audience: gatewayUrl }))
  const must = (r, what, ...ok) => { if (!ok.includes(r.status)) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data ?? r.body).slice(0, 300)}`); return r }

  /* ---------------------------------------------------------------- the licence service (Hero) */
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(DB.user)}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${LIC_DB}` }
  const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Phone', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
  const licKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', lic))[1]
  licServer = await listen(createHandler({ db: licDb, key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })

  /* ---------------------------------------------------------------- the computer */
  const debugPort = await freePort()
  let output = ''
  shell = spawn(electronExe, [path.join(root, 'desktop', 'main.mjs'), `--remote-debugging-port=${debugPort}`], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: path.join(OUT, 'workspace'),
      APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
      APPBUILDER_LICENCE_URL: `http://127.0.0.1:${licServer.address().port}`, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem,
      APPBUILDER_CLOUD_URL: gatewayUrl, NODE_EXTRA_CA_CERTS: authorityFile },
  })
  shell.stdout.on('data', (d) => { output += d })
  shell.stderr.on('data', (d) => { output += d })
  const state = await until(async () => { const s = readState(); return s?.origin && s.serverPid ? s : null }, 120_000, 1000)
  if (!state || state.error) throw new Error(`The shell did not start.\n${output.slice(-1500)}`)
  const origin = state.origin
  if ([5174, 5433].includes(Number(new URL(origin).port))) throw new Error('The shell took a port that is not for tests.')
  browser = await until(async () => puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }), 30_000, 1000)
  const page = await until(async () => { for (const p of await browser.pages()) if ((await p.evaluate(() => location.href).catch(() => '')).startsWith(origin)) return p; return null }, 60_000, 1000)
  page.setDefaultTimeout(30_000)
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)))
  const api = (m, p, b) => page.evaluate(async (m, p, b) => { const r = await fetch('/api/v1' + p, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json() } catch {} return { status: r.status, data: d } }, m, p, b)
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(output)?.[1] ?? '').replace(/-/g, '')
  const admin = { name: 'Asha Verma', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  must(await api('POST', '/setup/admin', { setupCode, ...admin }), 'setup', 200)
  must(await api('POST', '/auth/login', { email: admin.email, password: admin.password }), 'login', 200)
  must(await api('POST', '/personal/activate', { licenceId: lic, installKey: licKey }), 'activate', 200)

  /* ---------------------------------------------------------------- what the pages show */
  for (const [s, due, prio] of [['Call the plumber', 1, 'High'], ['Pay the electricity bill', 3, 'Normal'], ['Order seeds for the garden', 6, 'Low'], ['Book the car service', 10, 'Normal'], ['Write to the school', 0, 'Normal']]) {
    must(await api('POST', '/data/Activities/rows', { values: { Type: 'Task', Subject: s, Status: 'Open', Priority: prio, DueOn: new Date(Date.now() + due * 86400_000).toISOString() } }), `task ${s}`, 200)
  }
  const note = async (Subject, md, Category) => must(await api('POST', '/data/Activities/rows', { values: { Type: 'Note', Subject, Body: markdownToBody(md) || null, ...(Category ? { Category } : {}) } }), `note ${Subject}`, 200).data.row.id
  const homeNote = await note('Home', '# Home\nWhere my notes start. The garden is in [[Garden plan]]; books in [[Reading list]].\n\n## This week\n- [ ] Water the plants\n- [x] Buy seeds\n\n> Small steps, every day.', '')
  await note('Garden plan', '# Garden plan\nSeeds from the shop on the corner. Back to [[Home]].\n\n| Bed | Plant |\n|---|---|\n| 1 | Tomato |\n| 2 | Basil |', 'Projects')
  await note('Reading list', '- **Deep Work**\n- *The Overstory*\n\nSee also [[Garden plan]].', 'Personal')
  await note('Recipes', 'Tomato soup. Basil from [[Garden plan]].', 'Personal/Kitchen')
  // the community: I join, a second person (at the gateway) connects, we write
  must(await api('POST', '/personal/community/join', { handle: 'asha_pf', name: 'Asha Verma', headline: 'Small shop apps' }), 'join', 200, 201)
  const { pc } = await k.computer('personal-hero')
  const raviId = must(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'ravi_pf', name: 'Ravi Kumar' }), 'the second account', 201).data?.account?.id
  const box = newBoxKey()
  must(await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) }), 'the second key', 200)
  must(await api('POST', '/personal/community/connections', { handle: 'ravi_pf' }), 'asking to connect', 200)
  must(await k.send(pc, 'POST', '/v1/pf/connections/accept', { handle: 'asha_pf' }), 'accepting', 200)
  const conv = must(await api('POST', '/personal/community/conversations', { handle: 'ravi_pf' }), 'the conversation', 200, 201).data.conversation.id
  const mine = async (text) => must(await api('POST', `/personal/community/conversations/${encodeURIComponent(conv)}/messages`, { text, clientId: newClientId() }), 'a message', 200, 201)
  await mine('Hello Ravi, did the stock list arrive?')
  // his answers, sealed with the conversation key my computer handed to his device (best effort: the screens do not need them)
  const theirs = async (text) => {
    const kk = await until(async () => {
      const st = (await k.send(pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
      const epoch = st?.conversation?.epoch
      if (typeof epoch !== 'number' || epoch < 1 || st.conversation.rekey || !st.mine) return null
      return { key: openKey(box, st.mine, { conversation: conv, epoch, device: deviceIdOf(pc.publicKey) }), epoch }
    }, 20_000, 1000)
    if (!kk || !raviId) return false
    const clientId = newClientId()
    const r = await k.send(pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: kk.epoch, body: sealMessage(kk.key, { conversation: conv, sender: raviId, epoch: kk.epoch, clientId }, { t: text }) })
    return r.status === 201
  }
  const answered = await theirs('Yes, thank you. I will send the March figures tonight.').catch(() => false)
  await mine('Great. Shall we meet on Friday to go through them?')
  if (answered) await theirs('Friday works. Ten in the morning?').catch(() => false)


  /* ================================================================ a scripted model with one long answer (S1) */
  const http = await import('node:http')
  const LONG = Array.from({ length: 60 }, (_, i) => `## Part ${i + 1}\n\n${'Water the tomatoes in the morning and the basil at night; keep the seed list next to the stock list. '.repeat(6)}`).join('\n\n')
  const modelServer = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      const send = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)) }
      if (req.url === '/v1/models') return send(200, { data: [{ id: 'small-1' }, { id: 'large-1' }] })
      if (req.url !== '/v1/chat/completions') return send(404, { error: 'no such path' })
      setTimeout(() => send(200, { choices: [{ message: { role: 'assistant', content: LONG }, finish_reason: 'stop' }], usage: { prompt_tokens: 300, completion_tokens: 4000 } }), 1500)
    })
  })
  await new Promise((r) => modelServer.listen(0, '127.0.0.1', r))
  closers.push(() => new Promise((r) => { modelServer.close(() => r()); modelServer.closeAllConnections() }))
  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel)
  const fill = (sel, v) => page.evaluate((s, val) => { const el = document.querySelector(s); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })) }, sel, v)
  await page.evaluate(() => { location.hash = '#u-assistant' })
  await page.waitForSelector('[data-testid="assistant-page"]', { timeout: 60_000 })
  await page.evaluate(() => [...document.querySelectorAll('[role="radiogroup"][aria-label="Part of the assistant"] [role="radio"]')].find((b) => b.textContent.trim() === 'Model and limits').click())
  await page.waitForSelector('[data-testid="assistant-provider"]', { timeout: 10_000 })
  await page.evaluate(() => [...document.querySelectorAll('[role="radiogroup"][aria-label="Provider"] [role="radio"]')].find((b) => b.textContent.trim() === 'My own key').click())
  await page.waitForSelector('[data-testid="assistant-key"]', { timeout: 10_000 })
  await fill('[data-testid="assistant-base-url"]', `http://127.0.0.1:${modelServer.address().port}/v1`)
  await fill('[data-testid="assistant-key"]', `sk-exit-check-${randomBytes(12).toString('hex')}`)
  await click('[data-testid="assistant-check"]')
  await until(() => page.evaluate(() => document.querySelector('[data-testid="assistant-check-result"]')?.textContent ?? null), 20_000)
  await fill('[data-testid="assistant-model-small"]', 'small-1')
  await fill('[data-testid="assistant-model-large"]', 'large-1')
  await click('[data-testid="assistant-settings-save"]')
  if (!(await until(async () => (await api('GET', '/assistant')).data?.settings?.models?.small?.id === 'small-1', 15_000))) throw new Error('The model could not be set.')

  /* ================================================================ the real phone, paired over Wi-Fi */
  const SDK = E.ANDROID_SDK_ROOT || path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk')
  const ADB = path.join(SDK, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
  const APK = path.resolve(E.APK || path.join(root, 'phone', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'))
  const SERIAL = E.ANDROID_SERIAL
  if (!SERIAL || /^emulator-/.test(SERIAL)) throw new Error('Set ANDROID_SERIAL to the real phone (this check is for a real phone).')
  if (!fs.existsSync(APK)) throw new Error(`No app to install: ${APK}`)
  const APP = 'com.appbuilder.personal.phone'
  const androidEnv = { ...E, ANDROID_ADB_SERVER_PORT: E.ANDROID_ADB_SERVER_PORT || '5037' }
  const adb = (...args) => { const o = spawnSync(ADB, ['-s', SERIAL, ...args], { env: androidEnv, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 }); return `${o.stdout ?? ''}${o.stderr ?? ''}` }
  const adbBytes = (...args) => spawnSync(ADB, ['-s', SERIAL, ...args], { env: androidEnv, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }).stdout
  if (!new RegExp(`${SERIAL}\\s+device`).test(spawnSync(ADB, ['devices'], { env: androidEnv, encoding: 'utf8' }).stdout ?? '')) throw new Error(`The phone ${SERIAL} is not connected.`)
  if (adb('shell', 'pm', 'list', 'packages', APP).includes(`package:${APP}`)) throw new Error('The app is already installed on the phone: it is left alone (the check would replace it).')
  const model = `${adb('shell', 'getprop', 'ro.product.manufacturer').trim()} ${adb('shell', 'getprop', 'ro.product.model').trim()}, Android ${adb('shell', 'getprop', 'ro.build.version.release').trim()}`
  // the rotation settings as found: put back at the end whatever happens
  const rot0 = { acc: adb('shell', 'settings', 'get', 'system', 'accelerometer_rotation').trim(), user: adb('shell', 'settings', 'get', 'system', 'user_rotation').trim() }
  const putRotationBack = () => {
    if (/^\d+$/.test(rot0.user)) adb('shell', 'settings', 'put', 'system', 'user_rotation', rot0.user)
    if (/^\d+$/.test(rot0.acc)) adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', rot0.acc)
  }
  const focus = () => (adb('shell', 'dumpsys window').split('\n').find((l) => /mCurrentFocus/.test(l)) ?? '')
  const PERM_APPS = /permissioncontroller|packageinstaller/
  const mayLook = () => { const f = focus(); return f.includes(APP) || PERM_APPS.test(f) }
  const nodes = () => {
    if (!mayLook()) return []
    const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
    return [...xml.matchAll(/<node [^>]*>/g)].map((m) => {
      const at = (name) => (new RegExp(` ${name}="([^"]*)"`).exec(m[0])?.[1] ?? '')
      const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(at('bounds'))
      return { text: at('text'), desc: at('content-desc'), cls: at('class'), l: b ? +b[1] : 0, t: b ? +b[2] : 0, r: b ? +b[3] : 0, b: b ? +b[4] : 0, x: b ? (+b[1] + +b[3]) / 2 : 0, y: b ? (+b[2] + +b[4]) / 2 : 0 }
    })
  }
  const onScreen = (pred, ms = 40_000) => until(async () => { const ns = nodes(); const n = ns.find(pred); return n ? { n, ns } : null }, ms, 1000)
  const tapDev = (x, y) => adb('shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y)))
  const shots = []
  const pshot = (name) => { if (!mayLook()) return; const png = adbBytes('exec-out', 'screencap', '-p'); if (png?.length) { fs.writeFileSync(path.join(OUT, `${name}.png`), png); shots.push(`${name}.png`) } }
  /** Android's own frames of its bars and of the keyboard, in device px */
  const bars = () => {
    const d = adb('shell', 'dumpsys', 'window')
    const f = (t) => { const m = new RegExp(`InsetsSource type=${t} frame=\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\](?: visibleFrame=\\S+)? visible=(true|false)`, 'g'); const all = [...d.matchAll(m)].map((x) => ({ l: +x[1], t: +x[2], r: +x[3], b: +x[4], visible: x[5] === 'true' })); return all.find((x) => x.visible && x.r > x.l && x.b > x.t) ?? all[0] ?? null }
    return { status: f('ITYPE_STATUS_BAR'), nav: f('ITYPE_NAVIGATION_BAR'), ime: f('ITYPE_IME') }
  }
  const imeShown = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))
  const overlaps = (a, b) => !!a && !!b && b.visible !== false && b.r > b.l && b.b > b.t && a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t
  const webView = () => nodes().find((n) => n.cls === 'android.webkit.WebView') ?? null

  let forwardPort = 0
  let inspector = null
  const appPage = async (doorUrl) => {
    if (inspector) { await inspector.disconnect().catch(() => {}); inspector = null }
    return until(async () => {
      const name = /@(webview_devtools_remote_\d+)/.exec(adb('shell', 'cat /proc/net/unix'))?.[1]
      if (!name) return null
      if (!forwardPort) forwardPort = await freePort()
      adb('forward', `tcp:${forwardPort}`, `localabstract:${name}`)
      try {
        inspector = await puppeteer.connect({ browserURL: `http://127.0.0.1:${forwardPort}`, defaultViewport: null })
        for (const p of await inspector.pages()) {
          const url = await Promise.race([p.evaluate(() => location.href).catch(() => ''), sleep(3000).then(() => '')])
          if (url.startsWith(doorUrl)) return p
        }
        await inspector.disconnect().catch(() => {})
        inspector = null
      } catch { /* not ready yet */ }
      return null
    }, 90_000, 1500)
  }
  closers.push(async () => {
    putRotationBack()
    if (inspector) await inspector.disconnect().catch(() => {})
    adb('forward', '--remove-all')
    adb('shell', 'am', 'force-stop', APP)
    if (!E.KEEP_APP) adb('uninstall', APP)
  })

  const access = await api('PUT', '/devices/access', { on: true })
  if (access.status !== 200 || !access.data.listening) throw new Error(`phone access: ${access.status} ${JSON.stringify(access.data)}`)
  const door = access.data.listening
  const phoneIp = /inet (\d+\.\d+\.\d+\.\d+)/.exec(adb('shell', 'ip -4 addr show wlan0'))?.[1] ?? 'none'
  console.log(`Phone ${model} at ${phoneIp}; door ${door.url}; rotation as found: auto ${rot0.acc}, user ${rot0.user}`)
  const installed = adb('install', '-r', APK)
  if (!/Success/.test(installed)) throw new Error(`install: ${installed}`)
  await page.evaluate(() => { location.hash = '#u-phonesync' })
  const code1 = (await api('POST', '/devices/pairing', {})).data.code
  adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`, '--es', 'address', `'${new URL(door.url).host}'`, '--es', 'code', `'${code1}'`, '--es', 'name', "'Real phone'")
  const first = await onScreen((n) => n.text === 'Connect')
  if (!first) throw new Error('The app did not open on the phone (is it unlocked?).')
  tapDev(first.n.x, first.n.y)
  const compare = await onScreen((n) => n.desc === 'fingerprint', 40_000)
  if (!compare) { pshot('pair-failed'); throw new Error(`The app did not reach the computer at ${door.url} over Wi-Fi.`) }
  const same = compare.ns.find((n) => n.text === 'They are the same')
  tapDev(same.x, same.y)
  if (!(await until(() => page.evaluate(() => !!document.querySelector('[data-testid="phone-confirm"]')), 30_000))) throw new Error('The computer did not show the phone waiting for confirmation.')
  await click('[data-testid="phone-confirm"]')
  const app = await appPage(door.url)
  if (!app) throw new Error('The app did not show the computer\'s pages.')
  if (!(await app.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 90_000 }).catch(() => null))) throw new Error('The phone did not open PA Studio.')
  app.setDefaultTimeout(30_000)
  const appErrors = []
  app.on('pageerror', (e) => appErrors.push(String(e).slice(0, 300)))
  // Android may ask for the notification permission when the app opens: no answer is given, it is put away
  await sleep(1500)
  if (PERM_APPS.test(focus())) { adb('shell', 'input', 'keyevent', '4'); await sleep(800) }

  /* ---------------------------------------------------------------- helpers on the phone */
  const T = (id) => `[data-testid="${id}"]`
  const dpr = await app.evaluate(() => devicePixelRatio)
  let wv = webView()
  const refreshWv = async () => { await sleep(300); wv = webView() ?? wv; return wv }
  const dev = (x, y) => [wv.l + x * dpr, wv.t + y * dpr]
  const goTo = async (hash, sel) => { await app.evaluate((h) => { location.hash = h }, hash); return app.waitForSelector(sel, { timeout: 30_000 }).then(() => true, () => false) }
  const rectOf = (sel) => app.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, bottom: r.bottom, right: r.right } }, sel)
  const tapEl = async (sel) => { const r = await rectOf(sel); if (!r) throw new Error(`not on the phone's page: ${sel}`); const [x, y] = dev(r.cx, r.cy); tapDev(x, y) }
  const layout = (outer) => app.evaluate((outerSel) => {
    const W = window.innerWidth
    const main = document.querySelector('main > div')
    const sideways = [document.documentElement.scrollWidth > W + 1 ? `document ${document.documentElement.scrollWidth}` : '', main && main.scrollWidth > main.clientWidth + 1 ? `main ${main.scrollWidth}/${main.clientWidth}` : '',
      ...[...document.querySelectorAll('[data-screen-body]')].filter((b) => b.scrollWidth > b.clientWidth + 1 && getComputedStyle(b).display !== 'contents').map((b) => `screen body ${b.scrollWidth}/${b.clientWidth}`)].filter(Boolean)
    const o = document.querySelector(outerSel)?.getBoundingClientRect()
    const header = document.querySelector('[data-fab-top]')
    const hr = header?.getBoundingClientRect()
    const bars = [...document.querySelectorAll('header')].filter((h) => h.getBoundingClientRect().height > 0)
    const slot = document.getElementById('page-bar')
    const vis = (e) => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden'
    const titleInPage = [...document.querySelectorAll('main h1')].filter((h) => !h.closest('[data-testid="note-reading"]')).filter(vis).map((h) => h.textContent.trim())
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)'
    document.body.appendChild(probe)
    const cs = getComputedStyle(probe)
    const safe = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((v) => parseFloat(v) || 0)
    probe.remove()
    return {
      W, H: window.innerHeight, sideways, outer: o ? { left: Math.round(o.left * 10) / 10, width: Math.round(o.width * 10) / 10 } : null,
      bar: hr ? Math.round(hr.height) : 0, barTop: hr ? hr.top : 0, headers: bars.length,
      barTitle: slot?.querySelector('h1, h2')?.textContent?.trim() ?? '', back: vis(slot?.querySelector('[data-bar-back]')), menu: vis(document.querySelector('[data-testid="nav-toggle"]')),
      brand: vis(document.querySelector('[data-bar-brand]')) ? (document.querySelector('[data-bar-brand]')?.textContent?.trim() ?? '') : '',
      titleInPage, safe,
    }
  }, outer)
  const phoneOk = (l, { title, back = false, brand = false }) => {
    const why = []
    if (l.W >= 640) why.push(`not a phone width: ${l.W}`)
    if (l.sideways.length) why.push(`sideways: ${l.sideways.join(', ')}`)
    if (!l.outer || Math.abs(l.outer.left) > 0.5 || Math.abs(l.outer.width - l.W) > 1) why.push(`outer block ${JSON.stringify(l.outer)} in ${l.W}`)
    if (l.bar !== 48 || l.headers !== 1) why.push(`bar ${l.bar} px, ${l.headers} bars`)
    if (brand ? !l.brand.includes('PA Studio') : !l.barTitle || !l.barTitle.includes(title)) why.push(`bar title "${l.barTitle}", brand "${l.brand}"`)
    if (back && (!l.back || l.menu)) why.push(`back ${l.back}, menu ${l.menu}`)
    if (!brand && l.titleInPage.length) why.push(`a second title in the page: ${l.titleInPage.join(', ')}`)
    return why
  }
  /** P3 for the page on screen now: the WebView (all the page can draw on) against Android's bars; the bar under the status bar */
  const clearOfBars = async (l) => {
    await refreshWv()
    const b = bars()
    const why = []
    if (!wv) why.push('no WebView found')
    if (!b.status || !b.nav) why.push(`Android's bar frames not read: ${JSON.stringify(b)}`)
    if (overlaps(wv, b.status)) why.push(`the page's box ${JSON.stringify(wv)} reaches under the status bar ${JSON.stringify(b.status)}`)
    if (overlaps(wv, b.nav)) why.push(`the page's box ${JSON.stringify(wv)} reaches under the navigation bar ${JSON.stringify(b.nav)}`)
    if (wv && b.status && wv.t + l.barTop * dpr < b.status.b - 0.5) why.push('the top bar starts under the status bar')
    return { why, note: `page box ${wv ? `${wv.l},${wv.t}-${wv.r},${wv.b}` : '?'}; status bar to ${b.status?.b}, navigation bar from ${b.nav?.t}; safe-area insets ${l.safe.join('/')}` }
  }

  /* ================================================================ P1 + P3: the pages */
  const openConversation = async () => {
    await goTo('#u-community', T('community-page'))
    await app.waitForSelector(T('community-tab-messages'))
    await app.evaluate(() => document.querySelector('[data-testid="community-tab-messages"]').click())
    await app.waitForSelector(T('community-conversation-ravi_pf'))
    await app.evaluate(() => document.querySelector('[data-testid="community-conversation-ravi_pf"]').click())
    await app.waitForSelector(T('community-composer'))
    await until(() => app.evaluate(() => document.querySelectorAll('[data-testid^="community-msg-"]').length >= 2), 15_000)
    await sleep(600)
  }
  const PAGES = [
    { id: 'chat', open: openConversation, outer: 'community-page', title: 'Ravi Kumar', back: true },
    { id: 'tasks', hash: '#u-tasks', outer: 'tasks-page', title: 'Tasks' },
    { id: 'assistant', hash: '#u-assistant', outer: 'assistant-page', title: 'Assistant' },
    { id: 'notes', hash: `#u-notes?n=${homeNote}`, outer: 'notes-page', title: 'Home', wait: 'note-title' },
    { id: 'home', hash: '#u', outer: 'page-my-apps', title: 'My apps' },
    { id: 'community', hash: '#u-community', outer: 'community-page', title: 'Community' },
    { id: 'clipboard', hash: '#u-clipboard', outer: 'clipboard-page', title: 'Clipboard' },
    { id: 'phone', hash: '#u-phonesync', outer: 'phone-share-page', title: 'Link to computer' },
  ]
  const p1 = []
  const p3 = []
  for (const pg of PAGES) {
    const ok = pg.open ? await pg.open().then(() => true, () => false) : await goTo(pg.hash, T(pg.wait ?? pg.outer))
    await sleep(700)
    if (!ok) { pshot(`p1-${pg.id}-not-open`); const seen = await app.evaluate(() => ({ hash: location.hash, ids: [...document.querySelectorAll('main [data-testid]')].slice(0, 6).map((e) => e.getAttribute('data-testid')), text: (document.querySelector('main')?.innerText ?? '').slice(0, 160) })).catch((e) => String(e)); p1.push(`${pg.id}: did not open ${JSON.stringify(seen)}`); continue }
    const l = await layout(T(pg.outer))
    pshot(`p1-${pg.id}`)
    const why = phoneOk(l, pg)
    if (why.length) p1.push(`${pg.id}: ${why.join('; ')}`)
    const c = await clearOfBars(l)
    if (c.why.length) p3.push(`${pg.id}: ${c.why.join('; ')}`)
    if (pg.id === 'tasks') p3.note = c.note
    console.log(`  ${pg.id}: ${l.W} x ${l.H} css px, bar ${l.bar} "${l.barTitle || l.brand}", outer ${JSON.stringify(l.outer)}${why.length ? ` -- ${why.join('; ')}` : ''}`)
  }
  record('P1', !p1.length, `every phone page edge to edge with one 48 px bar (${PAGES.map((p) => p.id).join(', ')}), real ${model}`, p1.join(' | ') || `${dpr}x, ${PAGES.length} pages`)
  record('P3', !p3.length, 'nothing under the status bar or the navigation bar (the page box against Android\'s own bar frames)', p3.join(' | ') || p3.note)

  /* ================================================================ B: the assistant button, real input */
  const fab = () => app.evaluate(() => {
    const s = document.querySelector('[data-testid="assistant-fab-seat"]')
    if (!s) return null
    const r = s.getBoundingClientRect()
    const head = document.querySelector('[data-fab-top]')?.getBoundingClientRect().bottom ?? 0
    const avoid = [...document.querySelectorAll('[data-fab-avoid]')].map((e) => e.getBoundingClientRect()).filter((b) => b.height > 0 && b.bottom >= window.innerHeight - 4)
    const floor = Math.min(window.innerHeight, ...avoid.map((b) => b.top))
    const shown = getComputedStyle(s).visibility !== 'hidden' && getComputedStyle(s).display !== 'none'
    return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, state: s.getAttribute('data-state'), W: window.innerWidth, H: window.innerHeight, top: head, floor, shown }
  })
  const inside = (f) => !!f && f.x >= 8 - 0.5 && f.y >= f.top + 8 - 0.5 && f.x + f.w <= f.W - 8 + 0.5 && f.y + f.h <= f.floor - 8 + 0.5
  /** the button in device px against Android's bars and keyboard */
  const fabClearDev = async (f) => {
    await refreshWv()
    const b = bars()
    const [l, t] = dev(f.x, f.y)
    const box = { l, t, r: l + f.w * dpr, b: t + f.h * dpr }
    const hit = [overlaps(box, b.status) && 'status bar', overlaps(box, b.nav) && 'navigation bar', imeShown() && overlaps(box, b.ime) && 'keyboard'].filter(Boolean)
    return { ok: !hit.length, hit, box }
  }
  const chatOpen = () => app.evaluate(() => { const s = document.querySelector('[data-testid="assistant-side-chat"]'); return !!s && s.getAttribute('data-state') === 'open' })
  const closeChat = async () => { if (await chatOpen()) { await app.keyboard.press('Escape'); await until(async () => !(await chatOpen()), 5000) } await sleep(400) }
  const sampleStart = (ms) => app.evaluate((ms) => {
    window.__fabSamples = []
    const seat = document.querySelector('[data-testid="assistant-fab-seat"]')
    const t0 = performance.now()
    const tick = (t) => { const r = seat.getBoundingClientRect(); window.__fabSamples.push({ t: Math.round(t - t0), x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, s: seat.getAttribute('data-state') }); if (t - t0 < ms) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  }, ms)
  const samples = () => app.evaluate(() => window.__fabSamples)
  /** a real finger: from the button's middle by (dx, dy) CSS px in `ms` */
  const swipeFab = async (dx, dy, ms) => { const f = await fab(); const [x, y] = dev(f.cx, f.cy); adb('shell', 'input', 'swipe', String(Math.round(x)), String(Math.round(y)), String(Math.round(x + dx * dpr)), String(Math.round(y + dy * dpr)), String(ms)) }

  await goTo('#u-tasks', T('tasks-list'))
  await app.evaluate(() => localStorage.removeItem('pa.fab.pos.v1'))
  await app.reload({ waitUntil: 'domcontentloaded' })
  await app.waitForSelector(T('assistant-fab'), { timeout: 60_000 })
  await sleep(1000)
  {
    const f = await fab()
    const [x, y] = dev(f.cx, f.cy)
    tapDev(x, y)
    const opened = await until(chatOpen, 6000)
    await sleep(500)
    pshot('b1-tap-opens')
    await closeChat()
    const c = await fabClearDev(f)
    record('B1', !!opened && inside(f) && c.ok, 'a real tap opens the side chat; the button at rest is clear of the bars', `button at ${Math.round(f.x)},${Math.round(f.y)} css in ${f.W} x ${f.H}; chat ${opened ? 'opened' : 'did not open'}${c.hit.length ? `; under ${c.hit.join(', ')}` : ''}`)
  }
  {
    const f0 = await fab()
    await swipeFab(-100, 0, 1500)
    await sleep(700)
    const f1 = await fab()
    const opened = await chatOpen()
    pshot('b2-slow-drag')
    record('B2', Math.abs(f1.x - (f0.x - 100)) < 6 && Math.abs(f1.y - f0.y) < 3 && !opened && f1.state === 'rest', 'a slow real drag (100 css px in 1.5 s) moves the button with the finger and opens nothing', `x ${Math.round(f0.x)} -> ${Math.round(f1.x)} (want ${Math.round(f0.x - 100)}), y ${Math.round(f0.y)} -> ${Math.round(f1.y)}; ${opened ? 'OPENED' : 'closed'}`)
  }
  {
    await sampleStart(2600)
    const f0 = await fab()
    await swipeFab(-150, 0, 60)
    await sleep(2400)
    const s = (await samples()) ?? []
    const f1 = await fab()
    const opened = await chatOpen()
    const xs = s.map((p) => p.x)
    const min = Math.min(...xs)
    const minAt = xs.indexOf(min)
    const slid = s.some((p) => p.s === 'slide')
    const turned = minAt > 0 && minAt < xs.length - 1 && Math.max(...xs.slice(minAt)) > min + 10
    const fingerEnd = f0.x - 150
    pshot('b3-flick-left')
    record('B3', slid && min < fingerEnd - 20 && turned && min >= 8 - 0.5 && min < 8 + 30 && inside(f1) && !opened && f1.state === 'rest', 'a real flick to the left slides on past the finger, bounces off the left edge and comes to rest inside; opens nothing', `finger let go near x ${Math.round(fingerEnd)}; lowest x ${min} at frame ${minAt}/${xs.length}; rest x ${Math.round(f1.x)}; ${slid ? 'slid' : 'NO SLIDE'}; ${turned ? 'turned' : 'NO TURN'}; ${opened ? 'OPENED' : 'closed'}`)
  }
  {
    await swipeFab(0, 160, 60)
    await sleep(2400)
    const down = await fab()
    const cd = await fabClearDev(down)
    pshot('b4-flick-down')
    await swipeFab(0, -200, 60)
    await sleep(2400)
    const up = await fab()
    const cu = await fabClearDev(up)
    pshot('b4-flick-up')
    const opened = await chatOpen()
    record('B4', inside(down) && inside(up) && cd.ok && cu.ok && !opened, 'flicked down and up it rests clear of the navigation bar, the top bar and the status bar', `down: rest y ${Math.round(down.y)} (lowest allowed ${Math.round(down.floor - 8 - down.h)}), device bottom ${Math.round(cd.box.b)}${cd.hit.length ? ` under ${cd.hit}` : ''}; up: rest y ${Math.round(up.y)} (highest allowed ${Math.round(up.top + 8)}), device top ${Math.round(cu.box.t)}${cu.hit.length ? ` under ${cu.hit}` : ''}`)
  }
  // put it low on the right for the reload, the turn and the keyboard
  await swipeFab(40, 120, 1200)
  await sleep(800)
  {
    const before = await fab()
    const stored = await app.evaluate(() => localStorage.getItem('pa.fab.pos.v1'))
    await app.reload({ waitUntil: 'domcontentloaded' })
    await app.waitForSelector(T('assistant-fab'), { timeout: 60_000 })
    await sleep(1200)
    const after = await fab()
    record('B5', !!stored && Math.abs(after.x - before.x) < 2 && Math.abs(after.y - before.y) < 2, 'its place survives a reload of the phone\'s page', `stored ${stored}; ${Math.round(before.x)},${Math.round(before.y)} -> ${Math.round(after.x)},${Math.round(after.y)}`)
  }
  {
    const before = await fab()
    adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0')
    adb('shell', 'settings', 'put', 'system', 'user_rotation', '1')
    const turned = await until(() => app.evaluate(() => window.innerWidth > window.innerHeight), 10_000, 300)
    await sleep(1500)
    const land = await fab()
    const cl = await fabClearDev(land)
    pshot('b6-landscape')
    putRotationBack()
    const back = await until(() => app.evaluate(() => window.innerWidth < window.innerHeight), 10_000, 300)
    await sleep(1500)
    const after = await fab()
    record('B6', !!turned && !!back && inside(land) && land.shown && cl.ok && Math.abs(after.x - before.x) < 2 && Math.abs(after.y - before.y) < 2, 'turned to landscape it stays on screen and clear of the bars; turned back it is where it was', `landscape ${land.W} x ${land.H}: at ${Math.round(land.x)},${Math.round(land.y)}${cl.hit.length ? ` under ${cl.hit}` : ''}; back: ${Math.round(after.x)},${Math.round(after.y)} (was ${Math.round(before.x)},${Math.round(before.y)}); rotation put back to auto ${rot0.acc}, user ${rot0.user}`)
  }

  /* ================================================================ P2: the real keyboard */
  const keyboardCheck = async (id, open, fieldSel, wantFab) => {
    await open()
    await sleep(600)
    await tapEl(fieldSel)
    const shown = await until(async () => imeShown(), 6000, 300)
    await sleep(1200)
    await refreshWv()
    const b = bars()
    const box = await app.evaluate((s) => {
      const field = document.querySelector(s)
      const bar = field.closest('[data-fab-avoid]') ?? field.closest('form') ?? field
      const r = bar.getBoundingClientRect()
      const hr = document.querySelector('[data-fab-top]').getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, H: window.innerHeight, vv: window.visualViewport?.height ?? window.innerHeight, focused: document.activeElement === field, head: hr.bottom, kb: getComputedStyle(document.documentElement).getPropertyValue('--kb').trim() }
    }, fieldSel)
    const f = await fab()
    const fc = f?.shown ? await fabClearDev(f) : null
    pshot(`p2-${id}-keyboard`)
    const imeTop = b.ime?.visible && b.ime.b > b.ime.t ? b.ime.t : null
    const devBottom = wv.t + box.bottom * dpr
    const why = []
    if (!shown) why.push('the keyboard did not open')
    if (!box.focused) why.push('the field lost focus')
    if (box.bottom > Math.min(box.H, box.vv) + 1 || box.top < box.head - 0.5) why.push(`message box ${Math.round(box.top)}-${Math.round(box.bottom)} in ${box.H} (visual ${Math.round(box.vv)})`)
    if (imeTop != null && devBottom > imeTop + 1) why.push(`message box ends at ${Math.round(devBottom)} device px, keyboard starts at ${imeTop}`)
    if (wantFab && (!f?.shown || !inside(f) || f.y + f.h > box.top - 8 + 0.5 || !fc?.ok)) why.push(`button ${JSON.stringify(f && { y: Math.round(f.y), h: f.h, shown: f.shown })} against the message box top ${Math.round(box.top)}${fc?.hit?.length ? `, under ${fc.hit}` : ''}`)
    await app.evaluate(() => document.activeElement?.blur())
    await until(async () => !imeShown(), 6000, 300)
    await sleep(800)
    return { why, note: `${id}: keyboard from ${imeTop ?? '?'} device px, box ends ${Math.round(devBottom)}; page ${box.H} css high with the keyboard${wantFab && f ? `, button bottom ${Math.round(f.y + f.h)} css` : ''}` }
  }
  {
    const c = await keyboardCheck('chat', openConversation, T('community-composer'), true)
    const a = await keyboardCheck('assistant', () => goTo('#u-assistant', T('assistant-text')), T('assistant-text'), false)
    record('P2', !c.why.length && !a.why.length, 'the real keyboard: the message boxes of Chat and the Assistant stay above it; on Chat the button moves up clear of the box and the keyboard', [...c.why, ...a.why].join(' | ') || `${c.note}; ${a.note}`)
  }

  /* ================================================================ N1: Notes side panels, real taps */
  {
    await goTo(`#u-notes?n=${homeNote}`, T('note-title'))
    await sleep(800)
    const W = await app.evaluate(() => window.innerWidth)
    const H = await app.evaluate(() => window.innerHeight)
    await tapEl(T('notes-show-tree'))
    const tree = await until(() => rectOf(T('notes-tree-sheet')).then((r) => (r && r.w > 0 && Math.abs(r.x) < 1 ? r : null)), 6000)
    await sleep(500)
    pshot('n1-notes-tree')
    await app.keyboard.press('Escape')
    await sleep(600)
    await tapEl(T('notes-show-graph'))
    const graph = await until(() => rectOf(T('notes-graph-sheet')).then((r) => (r && r.w > 0 && Math.abs(r.right - W) < 1 ? r : null)), 6000)
    await sleep(800)
    pshot('n1-notes-graph')
    await app.keyboard.press('Escape')
    await sleep(600)
    const why = []
    if (!tree || tree.w > Math.min(340, W * 0.86) + 1 || tree.h < H - 1) why.push(`tree ${JSON.stringify(tree)}`)
    if (!graph || Math.abs(graph.w - W) > 1 || graph.h < H - 1) why.push(`graph ${JSON.stringify(graph)}`)
    record('N1', !why.length, 'Notes: real taps on the tree and graph icons open them as full-height side panels (tree from the left, graph full width)', why.join('; ') || `tree ${Math.round(tree.w)} px, graph ${Math.round(graph.w)} px, ${H} px high`)
  }

  /* ================================================================ S1: the re-measure while the log grows */
  {
    const acdp = await app.createCDPSession()
    await acdp.send('Performance.enable')
    const metrics = async () => Object.fromEntries((await acdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
    const framesStart = (ms) => app.evaluate((ms) => { window.__frames = []; const t0 = performance.now(); let last = t0; const tick = (t) => { window.__frames.push(t - last); last = t; if (t - t0 < ms) requestAnimationFrame(tick) }; requestAnimationFrame(tick) }, ms)
    const frameStats = async () => {
      const f = ((await app.evaluate(() => window.__frames)) ?? []).slice(1).sort((a, b) => a - b)
      const q = (p) => (f.length ? f[Math.min(f.length - 1, Math.floor(p * f.length))] : 0)
      return { n: f.length, p50: Math.round(q(0.5) * 10) / 10, p95: Math.round(q(0.95) * 10) / 10, long: f.filter((x) => x > 50).length }
    }
    const delta = (a, b) => ({ layouts: b.LayoutCount - a.LayoutCount, styles: b.RecalcStyleCount - a.RecalcStyleCount, layoutMs: Math.round((b.LayoutDuration - a.LayoutDuration) * 1000), styleMs: Math.round((b.RecalcStyleDuration - a.RecalcStyleDuration) * 1000), scriptMs: Math.round((b.ScriptDuration - a.ScriptDuration) * 1000) })
    /** streaming-like: one more piece of text in the log every frame for `ms` */
    const grow = (logSel, ms, hidden = false) => app.evaluate((s, ms, hidden) => new Promise((done) => {
      const log = document.querySelector(s)
      const host = document.createElement('div')
      host.setAttribute('data-check-grow', '')
      log.appendChild(host)
      const box = hidden ? host.attachShadow({ mode: 'open' }) : host
      const t0 = performance.now()
      const tick = (t) => { const span = document.createElement('span'); span.textContent = 'Water the tomatoes in the morning and the basil at night. '; box.appendChild(span); log.scrollTop = log.scrollHeight; if (t - t0 < ms) requestAnimationFrame(tick); else { const n = box.childNodes.length; host.remove(); done(n) } }
      requestAnimationFrame(tick)
    }), logSel, ms, hidden)
    // the side chat on Tasks: the button's hook is on (its seat hidden behind the full-width chat)
    await goTo('#u-tasks', T('tasks-list'))
    await sleep(800)
    const f = await fab()
    const [x, y] = dev(f.cx, f.cy)
    tapDev(x, y)
    if (!(await until(chatOpen, 6000))) throw new Error('S1: the side chat did not open')
    const side = T('assistant-side-chat')
    await app.waitForSelector(`${side} ${T('assistant-text')}`)
    await sleep(600)
    // 1. a real long answer
    let m0 = await metrics()
    await framesStart(9000)
    await app.evaluate((s) => { const el = document.querySelector(s); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'Plan the garden week by week, in detail.'); el.dispatchEvent(new Event('input', { bubbles: true })) }, `${side} ${T('assistant-text')}`)
    await app.evaluate((s) => document.querySelector(s).click(), `${side} ${T('assistant-send')}`)
    const answered = await until(() => app.evaluate((s) => { const es = [...document.querySelectorAll(`${s} [data-testid="assistant-entry"]`)]; return !document.querySelector(`${s} [data-testid="assistant-busy"]`) && es.some((e) => e.textContent.includes('Part 1')) }, side), 60_000, 300)
    await sleep(1500)
    const longAnswer = { ...delta(m0, await metrics()), ...(await frameStats()) }
    pshot('s1-long-answer')
    // 2. streaming-like growth in the same side chat: hidden from the button's observer (a shadow root) or seen by it, twice each
    const logSel = `${side} ${T('assistant-log')}`
    const run = async (hidden) => { const m = await metrics(); await framesStart(4200); const pieces = await grow(logSel, 4000, hidden); await sleep(400); return { ...delta(m, await metrics()), ...(await frameStats()), pieces } }
    const offA = await run(true)
    const onA = await run(false)
    const offB = await run(true)
    const onB = await run(false)
    await closeChat()
    const avg = (x, y) => Object.fromEntries(Object.keys(x).map((k) => [k, Math.round(((x[k] + y[k]) / 2) * 10) / 10]))
    const withHook = avg(onA, onB)
    const without = avg(offA, offB)
    const show = (o) => `${o.n} frames p50 ${o.p50} p95 ${o.p95} ms, ${o.long} over 50 ms; ${o.layouts} layouts ${o.layoutMs} ms, ${o.styles} style passes ${o.styleMs} ms, script ${o.scriptMs} ms`
    console.log(`  S1 long answer (side chat): ${show(longAnswer)}`)
    for (const [n, o] of [['seen 1', onA], ['seen 2', onB], ['hidden 1', offA], ['hidden 2', offB]]) console.log(`  S1 growing log, ${n}: ${show(o)}`)
    const ok = !!answered && withHook.p95 <= without.p95 + 4 && withHook.long <= without.long + 1 && withHook.scriptMs <= without.scriptMs + 200
    record('S1', ok, 'the button\'s once-per-frame re-measure while the side chat log grows every frame drops no frames (yardstick: the same growth hidden from it); a long answer comes in smoothly',
      `${answered ? '' : 'NO ANSWER; '}seen: p95 ${withHook.p95} ms, ${withHook.long} long, layout ${withHook.layoutMs} ms, script ${withHook.scriptMs} ms / hidden: p95 ${without.p95} ms, ${without.long} long, layout ${without.layoutMs} ms, script ${without.scriptMs} ms; long answer: p95 ${longAnswer.p95} ms, ${longAnswer.long} long`)
    await acdp.detach().catch(() => {})
  }

  record('Z1', !appErrors.length, 'no uncaught error in the phone\'s page in the whole run', appErrors.slice(0, 3).join(' | ') || 'none')
  fs.writeFileSync(path.join(OUT, 'shots.txt'), shots.join('\n'))
} catch (e) {
  code = 1
  console.error(`STOPPED: ${e?.stack ?? e}`)
} finally {
  try { browser?.disconnect() } catch { /* gone */ }
  if (shell) { try { shell.kill('SIGKILL') } catch { /* gone */ } }
  const st = readState()
  if (st?.serverPid && pidAlive(st.serverPid)) { try { process.kill(st.serverPid) } catch { /* gone */ } }
  for (const c of closers.reverse()) await Promise.resolve().then(c).catch(() => {})
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections?.() })
  await licDb?.close().catch(() => {})
  await sleep(800)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((er) => console.error(`drop: ${er.message}`))
}
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length} of ${results.length} checks passed${code ? '; STOPPED BY AN ERROR' : ''}${failed.length ? `; FAILED: ${failed.map((r) => r.id).join(', ')}` : ''}. Pictures: ${OUT}`)
process.exit(code || failed.length ? 1 : 0)
