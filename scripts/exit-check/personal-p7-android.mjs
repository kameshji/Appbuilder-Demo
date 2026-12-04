#!/usr/bin/env node
/**
 * Appbuilder Personal, package P7b exit checks: the Android phone app (phone/android) on an EMULATED Android, paired
 * with a REAL Electron as the computer, against a REAL server and licence service. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build
 *   (in phone/android)  gradlew assembleDebug
 *   node scripts/exit-check/personal-p7-android.mjs
 *
 * THE PHONE IS AN EMULATOR (Android SDK emulator, its own device definition in .sandbox/avd, its own adb server on port
 * 5097, serial emulator-5580). Every adb command names that serial: a real phone connected to this computer is never
 * touched. The computer's phone door listens on 127.0.0.1 only and the emulator reaches it through `adb reverse`, so
 * the home network, Wi-Fi and the firewall are NOT part of this check. The app is the debug build, started with its
 * fields filled in (a debug-only way in), so typing on the phone's keyboard is not checked either.
 *
 * SCAN=1: pairing by scanning. The app is handed the text of the computer's QR code (the debug build's stand-in for
 * the camera; the code's own text from the pairing answer, its address pointed at the tunnel unless PHONE_LAN=1): no
 * address or code typed and no certificate compared. Google's scanner screen itself is not part of the check.
 *
 * After the same start as personal-p1.mjs (checks 1 and 3: the window, activation with a Free licence):
 *  N1. the app, started with an address nobody listens on, says the computer cannot be reached; with the door's
 *      address it shows the certificate's fingerprint, the same one the computer's Phone page shows;
 *  N2. "They are the same": the app waits, the computer shows the phone's name, Confirm there, and the app shows the
 *      computer's pages as a paired phone (use only);
 *  N3. inside the app: the pages cannot read the device token or the session cookie; the menu is the phone's; building
 *      is refused; a text kept on the phone is on the computer;
 *  O1. offline entry in the app: the computer goes away, a row is entered in an app that works offline, it waits on
 *      the phone; when the computer is back it is sent exactly once;
 *  O2. a row changed on the phone while offline and, in another column, on the computer meanwhile: both changes are
 *      kept, nobody is asked;
 *  O3. the same column changed on both: the app says the row changed on the computer, the computer's value stays
 *      until the person decides, and "Keep mine" then puts the phone's value;
 *  S1. starting the app without the computer: its own copy of the pages, an offline app takes a row, and the row
 *      arrives exactly once when the computer is back;
 *  N4. the token on the phone is not stored in the clear; closed and opened again, the app is in without a question;
 *  N5. removed on the computer: the app is out, says so, and keeps nothing of the pairing;
 *  N6. a computer with ANOTHER certificate at the same address: the app does not talk to it.
 *
 * A REAL PHONE, only when its owner says so: ANDROID_SERIAL=<serial> PHONE_LAN=1. Then the computer's phone door
 * listens on the home network (the address the product itself picks), the phone reaches it over Wi-Fi (no adb
 * tunnel), and the app is installed on that phone, used, and removed again at the end (KEEP_APP=1 leaves it). The
 * phone must be unlocked; the check looks at the screen only while this app is in front.
 *
 * THROUGH TAILSCALE, a real phone only: add TAILSCALE=1. The computer and the phone must already be in the same
 * Tailscale network (the person installs Tailscale and signs in on both). The check switches on "Home Wi-Fi and
 * Tailscale" (PUT /devices/reach), pairs the phone with the computer's Tailscale address and runs every check through
 * it (docs/plan/personal-tailscale.md). WIFI_OFF=1 as well: the phone's Wi-Fi is switched off for the run and on again
 * at the end, so the calls go over mobile data: away from home.
 *
 * Settings: as personal-p1.mjs (EXIT_DB_*, PUPPETEER_CORE, KEEP), ANDROID_SDK_ROOT (default: the usual place), APK (the
 * debug build); OUT defaults to .sandbox/personal-p7-android; EXIT_DB_NAME to appbuilder_exit_personal7b.
 */
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { puppeteerCorePath } from './browser-env.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const E = process.env
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personal7b' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-p7-android'))
if (new Set([5174, 5433]).has(DB.port)) { console.error('Port 5433 belongs to the real install; choose another.'); process.exit(2) }
if (!/^appbuilder_exit/.test(DB.database)) { console.error('The database name must start with appbuilder_exit (it is dropped).'); process.exit(2) }
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('Build the app first (npm run build).'); process.exit(2) }

const electronExe = createRequire(import.meta.url)('electron')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default ?? null
// the licence service of this run: the product's own code, a signing key made here (never a real key)
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const KEY_PASS = `exit-${randomBytes(12).toString('hex')}`
const KEY = generateLicenceKey(KEY_PASS)
// CLOUD=1: also the cloud (check C1). It uses the gateway ON THE HOST (gateway/deploy.local.json): for the time of the
// run the host trusts this run's licence key (scripts/gateway/host-key.mjs), and everything the run registers there is
// deleted again by withdrawing consent.
const CLOUD = E.CLOUD === '1'
const hostKey = CLOUD ? await mod('scripts', 'gateway', 'host-key.mjs') : null
const GATEWAY = CLOUD ? hostKey.gatewayUrl() : ''
let hostTrusts = false

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (s) => console.log(s)
const results = []
const record = (n, name, ok, note = '') => { results.push({ n, name, ok, note }); log(`${ok ? 'PASS' : 'FAIL'}  ${n}. ${name}${note ? `  (${note})` : ''}`) }

async function maint(sql) {
  const c = new pg.Client({ ...DB, database: MAINT })
  await c.connect()
  try { await c.query(sql) } finally { await c.end() }
}
async function freePort() {
  return new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) }) })
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
async function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => { const c = net.connect({ port, host, timeout: 1500 }); c.once('connect', () => { c.destroy(); resolve(true) }); c.once('error', () => resolve(false)); c.once('timeout', () => { c.destroy(); resolve(false) }) })
}
async function until(fn, ms, step = 200) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) return null
    await sleep(step)
  }
}

const userData = path.join(OUT, 'user-data')
const stateFile = path.join(userData, 'desktop-state.json')
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }
let licenceUrl = ''
const closers = []

function launch(debugPort) {
  let out = ''
  const child = spawn(electronExe, [path.join(root, 'desktop', 'main.mjs'), `--remote-debugging-port=${debugPort}`], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: path.join(OUT, 'workspace'),
      APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
      APPBUILDER_LICENCE_URL: licenceUrl, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem,
      ...(CLOUD ? { APPBUILDER_CLOUD_URL: GATEWAY } : {}),
      // must not leak into the server: the shell removes it (desktop/lib.mjs STRIPPED_ENV)
      APPBUILDER_ALLOWED_HOSTS: 'evil.example',
      // the phone door of this run listens on this computer only, never on its network
      ...(E.PHONE_LAN ? {} : { APPBUILDER_PHONE_BIND: '127.0.0.1' }),
    },
  })
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { out += d })
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)))
  return { child, exited, output: () => out }
}

async function connect(debugPort) {
  const browser = await until(async () => { try { return await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }) } catch { return null } }, 30_000)
  if (!browser) throw new Error('Electron did not open its debugging port.')
  return browser
}
// the address is asked of the page itself: the one puppeteer remembers can be stale when it attached in the middle of a navigation
const portalPage = (browser, origin) => until(async () => {
  for (const p of await browser.pages()) {
    const url = await Promise.race([p.evaluate(() => location.href).catch(() => ''), sleep(3000).then(() => '')])
    if (url.startsWith(origin)) return p
  }
  return null
}, 60_000)

let code = 0
let shell = null
let licServer = null
let licDb = null
try {
  if (!puppeteer) throw new Error('puppeteer-core not found (set PUPPETEER_CORE).')
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  for (const d of [DB.database, LIC_DB]) {
    await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`)
    await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`)
  }
  log(`Appbuilder Personal P7b (Android app) exit check: database ${DB.database}, Electron ${electronExe}`)

  /* ---------------------------------------------------------------- the licence service of this run */
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(DB.user)}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${LIC_DB}` }
  const cli = async (...argv) => {
    const lines = []
    const c = await runLicenceCli(argv, svcEnv, { out: (s) => { lines.push(s) }, err: (s) => { lines.push(s) } })
    if (c !== 0) throw new Error(`licence-service ${argv.join(' ')}: ${lines.join('\n')}`)
    return lines.join('\n')
  }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const org = async (name, plan) => {
    const id = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', name, '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', plan))[1]
    return { id, key: /^(abl_\S+)$/m.exec(await cli('key', 'issue', id))[1] }
  }
  const LIC = { person: await org('Exit person', 'personal-free'), company: await org('Exit company', 'standard') }
  licServer = await listen(createHandler({ db: licDb, key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })
  licenceUrl = `http://127.0.0.1:${licServer.address().port}`

  /* ---------------------------------------------------------------- 1. the window shows the portal of the shell's own server */
  const debugPort = await freePort()
  shell = launch(debugPort)
  const state = await until(() => { const s = readState(); return s?.origin && s.serverPid ? s : null }, 90_000)
  if (!state || state.error) throw new Error(`The shell did not start its server: ${state?.error ?? 'no state file'}\n${shell.output().slice(-2000)}`)
  const origin = state.origin
  const port = Number(new URL(origin).port)
  const browser = await connect(debugPort)
  const page = await portalPage(browser, origin)
  if (!page) throw new Error('No window on the server origin.')
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  const status = await (await fetch(`${origin}/api/v1/status`, { headers: { 'X-Appbuilder': '1' } })).json()
  // the first administrator: the setup code is printed where the shell was started (first run without a console is P2)
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(shell.output())?.[1] ?? '').replace(/-/g, '')
  const ADMIN = { name: 'Asha', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  const inPage = (method, p, body) => page.evaluate(async (m, pth, b) => {
    const r = await fetch('/api/v1' + pth, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    let data = null
    try { data = await r.json() } catch { /* not JSON */ }
    return { status: r.status, data }
  }, method, p, body)
  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel)
  // typing into a React input of a window that never has the focus: the native setter and an input event
  const fill = (sel, value) => page.evaluate((s, v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, sel, value)
  const setup = await inPage('POST', '/setup/admin', { setupCode, ...ADMIN })
  const login = await inPage('POST', '/auth/login', { email: ADMIN.email, password: ADMIN.password })
  if (setup.status !== 200 || login.status !== 200) throw new Error(`setup ${setup.status} ${JSON.stringify(setup.data)}, login ${login.status}`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  const listen1 = /^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && port !== 5174 && port !== 5433
  // loopback only: the same port on the LAN address must not answer
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address
  const lanOpen = lan ? await portOpen(port, lan) : false
  // the hostile setting did not reach the server: a request with that Host is refused
  const evil = await new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => c.write('GET /api/v1/status HTTP/1.1\r\nHost: evil.example\r\nX-Appbuilder: 1\r\nConnection: close\r\n\r\n'))
    let buf = ''
    c.on('data', (d) => { buf += d })
    c.on('close', () => resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(buf)?.[1] ?? 0)))
    c.on('error', () => resolve(0))
  })
  record(1, 'the window shows the portal served by the shell\'s own server on a free loopback port', listen1 && status.app === 'appbuilder' && status.product === 'personal' && page.url().startsWith(origin) && !lanOpen && evil >= 400,
    `${origin}, server pid ${state.serverPid}, LAN address ${lan ?? 'none'} ${lanOpen ? 'OPEN' : 'closed'}, Host evil.example -> ${evil}`)

  /* ---------------------------------------------------------------- 3. not activated: only the activation screen */
  const actShown = !!(await page.waitForSelector('[data-testid="activation-screen"]', { timeout: 60_000 }).catch(() => null))
  const lockedUi = await page.evaluate(() => ({ portal: !!document.querySelector('[data-testid="portal-root"]'), nav: !!document.querySelector('nav[aria-label="Main"]') }))
  const lockedApi = []
  for (const [m, p] of [['GET', '/workspace'], ['POST', '/query'], ['POST', '/tables'], ['GET', '/personal/cloud/sync/status'], ['POST', '/backups']]) { const r = await inPage(m, p, m === 'GET' ? undefined : {}); lockedApi.push(`${r.status} ${r.data?.error?.code ?? ''}`.trim()) }
  await page.screenshot({ path: path.join(OUT, 'personal-activation.png') })
  // a company licence of the suite is not a Personal licence
  // the licence id and key by hand (the screen offers the licence file first, D90)
  await click('[data-testid="activation-by-hand"]')
  await fill('[data-testid="activation-licence"]', LIC.company.id)
  await fill('[data-testid="activation-key"]', LIC.company.key)
  await click('[data-testid="activation-submit"]')
  const refusedText = await page.waitForSelector('[data-testid="activation-error"]', { timeout: 30_000 }).then((el) => el.evaluate((n) => n.textContent)).catch(() => '')
  const stillLocked = (await inPage('GET', '/workspace')).status === 403
  await fill('[data-testid="activation-licence"]', LIC.person.id)
  await fill('[data-testid="activation-key"]', LIC.person.key)
  await click('[data-testid="activation-submit"]')
  const opened = !!(await page.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 60_000 }).catch(() => null))
  const actFile = path.join(OUT, 'workspace', 'personal-activation.json')
  const stored = fs.existsSync(actFile) ? fs.readFileSync(actFile, 'utf8') : ''
  record(3, 'not activated: only the activation screen and refusals; a non-Personal licence is refused; a Free licence activates and the product opens',
    actShown && !lockedUi.portal && !lockedUi.nav && lockedApi.every((x) => x === '403 activation_required') && /not a PA Studio licence/.test(refusedText ?? '') && stillLocked && opened && stored.includes(LIC.person.id) && !stored.includes(LIC.person.key),
    `screen ${actShown}; API while locked: ${[...new Set(lockedApi)].join(', ')}; company licence: "${refusedText}"; opened after the Free licence: ${opened}; install key stored sealed: ${stored.length > 0 && !stored.includes(LIC.person.key)}`)
  if (!opened) throw new Error('The product did not open after activation.')

  /* ================================================================ package P7b: the Android app on an emulator */
  const requests = []
  page.on('request', (rq) => requests.push(rq.url()))
  const { spawnSync } = await import('node:child_process')
  const SDK = E.ANDROID_SDK_ROOT || path.join(E.LOCALAPPDATA ?? '', 'Android', 'Sdk')
  const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name)
  const ADB = path.join(SDK, 'platform-tools', exe('adb'))
  const APK = path.resolve(E.APK || path.join(root, 'phone', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'))
  const SERIAL = E.ANDROID_SERIAL || 'emulator-5580'
  const REAL = !/^emulator-/.test(SERIAL)
  const LAN = !!E.PHONE_LAN
  if (REAL && !LAN) throw new Error('A real phone is checked over the home network: set PHONE_LAN=1 as well.')
  const APP = 'com.appbuilder.personal.phone'
  const androidEnv = { ...E, ANDROID_ADB_SERVER_PORT: '5097', ANDROID_AVD_HOME: path.join(root, '.sandbox', 'avd'), ANDROID_SDK_ROOT: SDK }
  if (!fs.existsSync(ADB)) throw new Error(`adb not found at ${ADB} (set ANDROID_SDK_ROOT).`)
  if (!fs.existsSync(APK)) throw new Error(`Build the app first: ${APK} is missing.`)
  /** adb for THE EMULATOR ONLY: every command names its serial */
  const adb = (...args) => {
    const out = spawnSync(ADB, ['-s', SERIAL, ...args], { env: androidEnv, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 })
    return `${out.stdout ?? ''}${out.stderr ?? ''}`
  }
  const adbBytes = (...args) => spawnSync(ADB, ['-s', SERIAL, ...args], { env: androidEnv, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }).stdout
  const online = () => new RegExp(`${SERIAL}\\s+device`).test(spawnSync(ADB, ['devices'], { env: androidEnv, encoding: 'utf8', timeout: 60_000 }).stdout ?? '')
  let startedEmulator = null
  if (!online() && REAL) throw new Error(`The phone ${SERIAL} is not connected (or has not allowed this computer).`)
  if (REAL && E.WIFI_OFF === '1') {
    // away from home: the phone's Wi-Fi off for this run (mobile data carries the calls), and on again at the end
    adb('shell', 'svc', 'wifi', 'disable')
    closers.push(async () => { adb('shell', 'svc', 'wifi', 'enable') })
    await sleep(6000)
    log(`The phone's Wi-Fi is off for this run: ${/inet /.test(adb('shell', 'ip -4 addr show wlan0')) ? 'STILL ON' : 'off'}`)
  }
  if (!online()) {
    log('Starting the emulator (a cold boot takes a few minutes)...')
    startedEmulator = spawn(path.join(SDK, 'emulator', exe('emulator')), ['-avd', 'abp', '-port', '5580', '-no-window', '-no-audio', '-no-snapshot', '-no-boot-anim', '-gpu', 'swiftshader_indirect'], { env: androidEnv, stdio: 'ignore', windowsHide: true })
    closers.push(async () => { adb('emu', 'kill'); await sleep(3000); try { startedEmulator.kill() } catch { /* gone */ } })
  }
  const booted = await until(() => (online() && adb('shell', 'getprop', 'sys.boot_completed').trim() === '1' ? true : null), 10 * 60_000, 3000)
  if (!booted) throw new Error('The emulator did not start (create it with avdmanager as described in docs/dev/personal.md).')
  const android = { release: adb('shell', 'getprop', 'ro.build.version.release').trim(), webview: (/versionName=(\S+)/.exec(adb('shell', 'dumpsys package com.google.android.webview')) ?? [])[1] ?? '?' }
  android.model = `${adb('shell', 'getprop', 'ro.product.manufacturer').trim()} ${adb('shell', 'getprop', 'ro.product.model').trim()}`
  log(`${REAL ? 'Phone' : 'Emulator'}: ${android.model}, Android ${android.release}, WebView ${android.webview}`)

  /** what is on the phone's screen (native screens): nodes with their text, description and middle point */
  /** is this app the one in front? On a real phone nothing else is ever looked at */
  const inFront = () => adb('shell', 'dumpsys window').split('\n').some((l) => /mCurrentFocus/.test(l) && l.includes(APP))
  const screen = () => {
    if (!inFront()) return []
    const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
    return [...xml.matchAll(/<node [^>]*>/g)].map((m) => {
      const at = (name) => (new RegExp(` ${name}="([^"]*)"`).exec(m[0])?.[1] ?? '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/&#10;/g, '\n')
      const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(at('bounds'))
      return { text: at('text'), desc: at('content-desc'), cls: at('class'), x: b ? (Number(b[1]) + Number(b[3])) / 2 : 0, y: b ? (Number(b[2]) + Number(b[4])) / 2 : 0 }
    })
  }
  const onScreen = (pred, ms = 40_000) => until(() => { const nodes = screen(); const n = nodes.find(pred); return n ? { n, nodes } : null }, ms, 1000)
  const tap = (n) => adb('shell', 'input', 'tap', String(Math.round(n.x)), String(Math.round(n.y)))
  const shot = (name) => { if (!inFront()) return; const png = adbBytes('exec-out', 'screencap', '-p'); if (png?.length) fs.writeFileSync(path.join(OUT, name), png) }
  const startApp = (extras = {}) => {
    adb('shell', 'am', 'force-stop', APP)
    return adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`, ...Object.entries(extras).flatMap(([k, v]) => ['--es', k, `'${String(v).replace(/'/g, '')}'`]))
  }
  /** the pages inside the app's web view, through the debug build's inspection socket */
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
    if (inspector) await inspector.disconnect().catch(() => {})
    adb('forward', '--remove-all')
    if (!LAN) adb('reverse', '--remove-all')
    // a real phone is left as it was found
    if (REAL) { adb('shell', 'am', 'force-stop', APP); if (!E.KEEP_APP) adb('uninstall', APP) }
  })
  const inApp = (p, method, pth, body) => p.evaluate(async (m, u, b) => {
    const res = await fetch('/api/v1' + u, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    let data = null
    try { data = await res.json() } catch { /* not JSON */ }
    return { status: res.status, data }
  }, method, pth, body)

  // the computer: phone access on (the door of this run is on this computer only), and the app installed fresh
  const access = await inPage('PUT', '/devices/access', { on: true })
  if (access.status !== 200 || !access.data.listening) throw new Error(`phone access: ${access.status} ${JSON.stringify(access.data)}`)
  // TAILSCALE=1 (a real phone only): the person's choice "Home Wi-Fi and Tailscale" is switched on, and from here on
  // "the door" is the one on this computer's Tailscale address: the phone is paired with that address and every call
  // of the app goes through Tailscale. Both devices must already be in the same Tailscale network.
  const TS = E.TAILSCALE === '1'
  if (TS && !REAL) throw new Error('TAILSCALE=1 is for a real phone (ANDROID_SERIAL and PHONE_LAN=1).')
  /** the door the phone uses: the home door, or with TAILSCALE=1 the same door at the Tailscale address */
  const doorOf = (view) => (TS ? { ...view.listening, url: view.tailscale?.url ?? '' } : view.listening)
  if (TS) {
    const reach = await inPage('PUT', '/devices/reach', { tailscale: true })
    if (reach.status !== 200 || !reach.data.tailscale?.url) throw new Error(`Tailscale: ${reach.status} ${JSON.stringify(reach.data.tailscale ?? reach.data)}`)
    access.data = reach.data
    log(`Tailscale: on; the computer's address there ${reach.data.tailscale.address}, the home door stays at ${reach.data.listening.url}`)
  }
  const door = doorOf(access.data)
  const doorPort = new URL(door.url).port
  if (!LAN) adb('reverse', `tcp:${doorPort}`, `tcp:${doorPort}`)
  const doorHost = new URL(door.url).hostname
  const phoneAddress = LAN ? (/inet (\d+\.\d+\.\d+\.\d+)/.exec(adb('shell', TS ? 'ip -4 -o addr show' : 'ip -4 addr show wlan0').split(/\r?\n/).filter((l) => !TS || (/inet 100\./.test(l) && /tun|tailscale/i.test(l))).join(' ')) ?? [])[1] ?? 'unknown' : 'through adb'
  log(`Phone door: ${door.url}; the phone's own address: ${phoneAddress}`)
  adb('uninstall', APP)
  const installed = adb('install', '-r', APK)
  if (!/Success/.test(installed)) throw new Error(`install: ${installed}`)
  await click('[data-testid="personal-nav"] [data-testid="nav-phonesync"]')
  await page.waitForSelector('[data-testid="phone-page"]', { timeout: 60_000 })
  const pcShows = await until(() => page.evaluate(() => document.querySelector('[data-testid="phone-listening"]')?.textContent ?? null), 15_000)
  const short = (fp) => `${fp.slice(0, 4)} ${fp.slice(4, 8)} ${fp.slice(8, 12)} ${fp.slice(12, 16)}`
  const newCode = async () => (await inPage('POST', '/devices/pairing', {})).data.code
  const ADDRESS = `${LAN ? doorHost : '127.0.0.1'}:${doorPort}`

  /* ---------------------------------------------------------------- N1. unreachable; the certificate to compare */
  const closedPort = await freePort()
  startApp({ address: `${LAN ? doorHost : '127.0.0.1'}:${closedPort}`, code: '12345678', name: 'Emulated phone' })
  const first = await onScreen((n) => n.text === 'Connect')
  if (!first) throw new Error(`The app did not show its first screen: ${JSON.stringify(screen().map((n) => n.text).filter(Boolean)).slice(0, 400)}`)
  const filled = first.nodes.filter((n) => /EditText/.test(n.cls)).map((n) => n.text)
  shot('p7b-setup.png')
  tap(first.n)
  const unreachable = await onScreen((n) => n.desc === 'problem' && /cannot be reached/.test(n.text))
  let compare = null
  let waitingScreen = null
  if (E.SCAN === '1') {
    // N1 by scanning: what the QR code says, handed to the app as the scanner would
    const p = (await inPage('POST', '/devices/pairing', {})).data
    const qr = JSON.parse(p.qrText)
    const qrOk = qr.v === 1 && qr.app === 'appbuilder-personal' && qr.fp === door.fingerprint && qr.code === p.code && qr.url === door.url
    if (!LAN) qr.url = `https://127.0.0.1:${doorPort}`
    startApp({ qr: JSON.stringify(qr), name: 'Emulated phone' })
    const scanButton = await onScreen((n) => n.desc === 'scan' && n.text === 'Scan the QR code')
    shot('p7b-setup-scan.png')
    tap(scanButton.n)
    waitingScreen = await onScreen((n) => n.text === 'Confirm on the computer')
    const sawCompare = screen().some((n) => n.desc === 'fingerprint')
    record('N1', 'scanning the QR code: an address nobody listens on is said to be unreachable; the QR code of the computer holds its address, certificate and code, and with it the app goes straight to "Confirm on the computer" (nothing typed, nothing to compare)',
      filled.join('|') === `Emulated phone|${LAN ? doorHost : '127.0.0.1'}:${closedPort}|12345678` && !!unreachable && qrOk && !!scanButton && !!waitingScreen && !sawCompare,
      `${android.model}, Android ${android.release}, WebView ${android.webview}; unreachable said: ${!!unreachable}; QR code holds address, certificate and code: ${qrOk}; waiting screen after the scan: ${!!waitingScreen}`)
  } else {
  startApp({ address: ADDRESS, code: await newCode(), name: 'Emulated phone' })
  tap((await onScreen((n) => n.text === 'Connect')).n)
  compare = await onScreen((n) => n.desc === 'fingerprint')
  if (!compare) { shot('p7b-failed.png'); throw new Error(`The app did not reach the computer at ${ADDRESS}: ${JSON.stringify(screen().map((n) => n.text).filter(Boolean)).slice(0, 400)}${LAN ? ' (over the home network: is this computer\'s firewall letting the phone in?)' : ''}`) }
  shot('p7b-compare.png')
  record('N1', 'the app: an address nobody listens on is said to be unreachable; at the door\'s address it shows the certificate\'s fingerprint, the same one the computer\'s Phone page shows',
    filled.join('|') === `Emulated phone|${LAN ? doorHost : '127.0.0.1'}:${closedPort}|12345678` && !!unreachable && !!compare && compare.n.text === short(door.fingerprint) && (pcShows ?? '').includes(short(door.fingerprint)) && compare.nodes.some((n) => n.text === 'They are the same') && compare.nodes.some((n) => n.text === 'They are different'),
    `${android.model}, Android ${android.release}, WebView ${android.webview}${LAN ? `, over the home network (${phoneAddress} to ${ADDRESS})` : ''}; unreachable said: ${!!unreachable}; fingerprint on the phone "${compare?.n.text}", on the computer's page: ${(pcShows ?? '').includes(short(door.fingerprint)) ? 'the same' : 'DIFFERENT'}`)

  /* ---------------------------------------------------------------- N2. pairing */
  tap(compare.nodes.find((n) => n.text === 'They are the same'))
  waitingScreen = await onScreen((n) => n.text === 'Confirm on the computer')
  }
  const pendingText = await until(() => page.evaluate(() => document.querySelector('[data-testid="phone-pending"]')?.textContent ?? null), 20_000)
  shot('p7b-waiting.png')
  await click('[data-testid="phone-confirm"]')
  const DOOR_ON_PHONE = LAN ? door.url : `https://127.0.0.1:${doorPort}`
  let app = await appPage(DOOR_ON_PHONE)
  if (!app) { shot('p7b-failed.png'); throw new Error(`The app did not show the computer's pages: ${JSON.stringify(screen().map((n) => n.text).filter(Boolean)).slice(0, 500)}`) }
  const inside = !!(await app.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 90_000 }).catch(() => null))
  const session2 = (await inApp(app, 'GET', '/auth/session')).data
  await sleep(1500)
  shot('p7b-home.png')
  record('N2', '"They are the same": the app waits, the computer shows the phone\'s name, and after Confirm there the app shows the computer\'s pages as a paired phone of the same person',
    !!waitingScreen && /Emulated phone/.test(pendingText ?? '') && inside && session2?.device === true && session2.privileges.isMaker === false && session2.privileges.isAdmin === false && session2.user.email === ADMIN.email,
    `waiting screen: ${!!waitingScreen}; the computer asks about: "${(pendingText ?? '').slice(0, 50)}"; pages shown: ${inside}; session: device ${session2?.device}, maker ${session2?.privileges?.isMaker}, administrator ${session2?.privileges?.isAdmin}`)

  /* ---------------------------------------------------------------- N3. inside the app */
  const secrets = await app.evaluate(() => ({
    bridge: typeof window.AppbuilderPhone?.reconnect, bridgeKeys: Object.keys(window.AppbuilderPhone ?? {}).join(','), stored: JSON.stringify({ ...localStorage }), cookie: document.cookie,
    nav: [...document.querySelectorAll('[data-testid="personal-nav"] [data-testid^="nav-"]')].map((b) => b.textContent.trim()), addToHome: document.body.innerText.includes('to your Home screen'), paused: document.body.innerText.includes('Live updates paused'), width: window.innerWidth,
  }))
  const refusals = []
  for (const [m, u, b] of [['POST', '/tables', { displayName: 'From the app', columns: [{ displayName: 'A', type: 'text' }] }], ['POST', '/flows', { name: 'x' }], ['PUT', '/assistant/settings', { budgets: { maxSteps: 3 } }], ['PUT', '/devices/access', { on: false }]]) refusals.push((await inApp(app, m, u, b)).status)
  await app.evaluate(() => document.querySelector('[data-testid="personal-nav"] [data-testid="nav-clipboard"]').click())
  await app.waitForSelector('[data-testid="clipboard-page"]', { timeout: 60_000 })
  const NOTE = `Typed in the Android app ${randomBytes(3).toString('hex')}`
  await app.evaluate((v) => {
    const el = document.querySelector('[data-testid="clipboard-text"]')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, NOTE)
  await app.evaluate(() => document.querySelector('[data-testid="clipboard-text-keep"]').click())
  const kept = await until(async () => ((await inPage('GET', '/clipboard')).data.clips.some((c) => c.text === NOTE) ? true : null), 20_000)
  await sleep(800)
  shot('p7b-clipboard.png')
  record('N3', 'inside the app: the pages can ask the app only to reconnect and cannot read the device token or the session cookie; the menu is the phone\'s; building is refused; a text kept in the app is on the computer',
    secrets.bridge === 'function' && !/abd_/.test(secrets.stored) && !/token/i.test(secrets.stored) && !/ab_session/.test(secrets.cookie) && secrets.nav.join(', ') === 'Home, Tasks, Notes, Clipboard, Assistant, Community, Link to computer' && !secrets.paused && !secrets.addToHome && refusals.join() === '403,403,403,403' && !!kept,
    `the app's bridge: ${secrets.bridge}; device token in the page's storage: ${/abd_/.test(secrets.stored)}; session cookie readable by the page: ${/ab_session/.test(secrets.cookie)}; menu: ${secrets.nav.join(', ')}; page width ${secrets.width}; building: ${refusals.join(', ')}; clip on the computer: ${!!kept}; live updates paused: ${secrets.paused}; "add to your Home screen" hint shown: ${secrets.addToHome}`)

  /* ================================================================ offline entry and sync, inside the app */
  // an app that works offline, made on the computer (the phone could not make it): a form for new rows, and one to change a row
  const mk = async (m, u, b) => { const res = await inPage(m, u, b); if (res.status !== 200) throw new Error(`${m} ${u}: ${res.status} ${JSON.stringify(res.data).slice(0, 200)}`); return res.data }
  await mk('POST', '/tables', { displayName: 'Production', name: 'Production', columns: [{ displayName: 'Line', name: 'Line', type: 'text', required: true }, { displayName: 'Qty', name: 'Qty', type: 'number' }, { displayName: 'Code', name: 'Code', type: 'text' }] })
  const node = (id, name, type, props) => ({ id, name, type, props, children: [] })
  const logApp = await mk('POST', '/apps', { name: 'Production log', width: 360, height: 800 })
  const logDef = (await mk('GET', `/apps/${logApp.id}`)).definition
  logDef.dataSources = ['Production']
  logDef.offline = { entry: true }
  logDef.screens[0].children = [node('n_form', 'ProdForm', 'Form', { X: '=16', Y: '=16', Width: '=328', Height: '=420', DataSource: '="Production"', Mode: '=FormMode.New', Fields: '="Line,Qty,Code"', Columns: '=1' })]
  await mk('PUT', `/apps/${logApp.id}`, { definition: logDef })
  const editApp = await mk('POST', '/apps', { name: 'Production edit', width: 360, height: 800 })
  const editDef = (await mk('GET', `/apps/${editApp.id}`)).definition
  editDef.dataSources = ['Production']
  editDef.offline = { entry: true }
  editDef.screens[0].children = [
    node('e_pick', 'Pick', 'TextInput', { X: '=16', Y: '=8', Width: '=328', Height: '=40', Default: '="Line 3"' }),
    node('e_form', 'EditForm', 'Form', { X: '=16', Y: '=60', Width: '=328', Height: '=360', DataSource: '="Production"', Mode: '=FormMode.Edit', Item: '=LookUp(Production, Line = Pick.Value)', Fields: '="Line,Qty"', Columns: '=1' }),
  ]
  await mk('PUT', `/apps/${editApp.id}`, { definition: editDef })
  await mk('POST', '/data/Production/rows', { values: { Line: 'Line 3', Qty: 120, Code: 'A' } })
  await mk('POST', '/data/Production/rows', { values: { Line: 'Line 4', Qty: 7, Code: 'B' } })
  const prodRows = async () => (await inPage('POST', '/query', { plan: { version: 2, table: 'Production' } })).data.rows
  /**
   * The computer goes away and comes back. Emulator: the tunnel to the computer is taken away (the session stays).
   * Over the home network: phone access is switched off on the computer and on again (the door shuts; the phone's
   * session ends with it and the app opens a new one when the computer is back).
   */
  const computerAway = async () => {
    if (LAN) { await inPage('PUT', '/devices/access', { on: false }); return }
    adb('reverse', '--remove', `tcp:${doorPort}`)
    // taking the tunnel away does not close a connection that is already open: wait until one has gone idle and closed
    // (the server closes an idle connection after a few seconds), and see that a request really fails
    const gone = await until(async () => {
      await sleep(8000)
      return (await app.evaluate(() => fetch('/api/v1/status', { cache: 'no-store' }).then(() => false, () => true)).catch(() => true)) ? true : null
    }, 90_000, 100)
    if (!gone) throw new Error('The connection to the computer could not be taken away.')
  }
  const computerBack = async () => { if (LAN) await inPage('PUT', '/devices/access', { on: true }); else adb('reverse', `tcp:${doorPort}`, `tcp:${doorPort}`) }
  const setField = (p, sel, v) => p.evaluate((s, value) => {
    const el2 = document.querySelector(s)
    el2.scrollIntoView({ block: 'center' })
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el2, value)
    el2.dispatchEvent(new Event('input', { bubbles: true }))
    el2.dispatchEvent(new Event('change', { bubbles: true }))
  }, sel, v)
  const openRunApp = async (p, id) => {
    await p.evaluate((i) => { location.hash = '#u-' + i }, id)
    try {
      await p.waitForSelector(`[data-testid="tab-pane-${id}"] [data-run-surface]`, { timeout: 90_000 })
    } catch (e) {
      shot('p7-open-app-failed.png')
      const seen = await p.evaluate(() => ({ href: location.href, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 400), trace: window.__abOffline?.trace?.().slice(-8) })).catch((x) => ({ text: String(x) }))
      throw new Error(`The app ${id} did not open: ${JSON.stringify(seen)}`)
    }
    await sleep(1500)
  }
  const bar = (p) => p.evaluate(() => ({ text: document.querySelector('[data-testid="connection-bar"]')?.textContent ?? '', count: document.querySelector('[data-testid="outbox-count"]')?.textContent ?? '', button: document.querySelector('[data-testid="outbox-button"]')?.textContent ?? '' })).catch(() => ({ text: '', count: '', button: '' }))
  // the app notices that the computer is away when a request fails: at the latest when something is saved
  const saysOffline = (p, ms = 30_000) => until(async () => (/offline/i.test((await bar(p)).text) ? true : null), ms, 500)
  const waitingCount = (p, n) => until(async () => ((await bar(p)).count === String(n) ? true : null), 30_000, 500)
  /** after the computer came back: the app's pages again (over the home network the app opened a new session and loaded them anew) */
  const pagesBack = async (id) => {
    if (LAN) { await sleep(4000); app = await appPage(DOOR_ON_PHONE) }
    if (!app) throw new Error('The app did not come back to the computer\'s pages.')
    await app.waitForSelector('[data-testid="portal-root"]', { timeout: 120_000 })
    await openRunApp(app, id)
    return app
  }
  const outboxEmpty = (p) => until(async () => { const b = await bar(p); return !b.count && !/needs you/.test(b.button) ? true : null }, 120_000, 1000)

  /* ---------------------------------------------------------------- O1. a row entered while the computer is away */
  await openRunApp(app, logApp.id)
  const sw = await app.evaluate(async () => ({ supported: 'serviceWorker' in navigator, registered: 'serviceWorker' in navigator ? !!(await navigator.serviceWorker.getRegistration().catch(() => null)) : false }))
  await setField(app, '[data-testid="control-ProdForm"] [id$="-Line"]', 'Line 9')
  await setField(app, '[data-testid="control-ProdForm"] [id$="-Qty"]', '42')
  await computerAway()
  await saysOffline(app, 6000)
  await app.evaluate(() => document.querySelector('[data-testid="control-ProdForm"] [data-testid="form-save"]').click())
  const waits1 = await waitingCount(app, 1)
  const offline1 = await saysOffline(app)
  await sleep(500)
  shot('p7c-offline-waiting.png')
  await computerBack()
  const during1 = (await prodRows()).filter((x) => x.Line === 'Line 9').length
  const page1 = await pagesBack(logApp.id)
  const sent1 = await outboxEmpty(page1)
  await sleep(1500)
  const after1 = (await prodRows()).filter((x) => x.Line === 'Line 9')
  // and nothing more arrives later (a second replay would make a second row)
  await sleep(4000)
  const later1 = (await prodRows()).filter((x) => x.Line === 'Line 9').length
  record('O1', 'offline entry in the app: with the computer away a row entered in an app that works offline waits on the phone; when the computer is back it is there exactly once',
    !!offline1 && !!waits1 && during1 === 0 && !!sent1 && after1.length === 1 && Number(after1[0].Qty) === 42 && later1 === 1,
    `${LAN ? 'the computer\'s door shut and opened again (the phone\'s session ended with it)' : 'the connection taken away and given back'}; the app said offline: ${!!offline1}; waiting on the phone: ${!!waits1}; on the computer meanwhile: ${during1}; after: ${after1.length} row(s), Qty ${after1[0]?.Qty}; a little later: ${later1}; service worker in the app: ${sw.registered ? 'registered' : sw.supported ? 'not registered' : 'not available'}`)

  /* ---------------------------------------------------------------- O2 and O3. the same row changed on both sides */
  const editQty = '[data-testid="control-EditForm"] [id$="-Qty"]'
  const editLine = '[data-testid="control-EditForm"] [id$="-Line"]'
  const pick = async (p, line) => {
    await setField(p, '[data-testid="control-Pick"] input', line)
    const shown = await until(() => p.evaluate((s, l) => document.querySelector(s)?.value === l, editLine, line).catch(() => false), 30_000, 500)
    if (!shown) throw new Error(`The edit form did not show ${line}.`)
  }
  const rowOf = async (line) => (await prodRows()).find((x) => x.Line === line)
  // O2: the phone changes Qty, the computer changes Code
  await openRunApp(app, editApp.id)
  await pick(app, 'Line 3')
  const row3 = await rowOf('Line 3')
  await computerAway()
  await saysOffline(app, 6000)
  await setField(app, editQty, '111')
  await app.evaluate(() => document.querySelector('[data-testid="control-EditForm"] [data-testid="form-save"]').click())
  const waits2 = await waitingCount(app, 1)
  await computerBack()
  await mk('PATCH', `/data/Production/rows/${encodeURIComponent(row3.id)}`, { changes: { Code: 'changed on the computer' } })
  const page2 = await pagesBack(editApp.id)
  const sent2 = await outboxEmpty(page2)
  await sleep(1500)
  const merged = await rowOf('Line 3')
  record('O2', 'a row changed on the phone while offline and, in another column, on the computer meanwhile: both changes are kept and nobody is asked',
    !!waits2 && !!sent2 && Number(merged.Qty) === 111 && merged.Code === 'changed on the computer',
    `waiting on the phone: ${!!waits2}; sent without a question: ${!!sent2}; the row now: Qty ${merged.Qty} (the phone's), Code "${merged.Code}" (the computer's)`)

  // O3: both change Qty
  await pick(app, 'Line 4')
  const row4 = await rowOf('Line 4')
  await computerAway()
  await saysOffline(app, 6000)
  await setField(app, editQty, '222')
  await app.evaluate(() => document.querySelector('[data-testid="control-EditForm"] [data-testid="form-save"]').click())
  const waits3 = await waitingCount(app, 1)
  await computerBack()
  await mk('PATCH', `/data/Production/rows/${encodeURIComponent(row4.id)}`, { changes: { Qty: 500 } })
  const page3 = await pagesBack(editApp.id)
  const asks3 = await until(async () => (/needs you/.test((await bar(page3)).button) ? true : null), 120_000, 1000)
  const kept3 = Number((await rowOf('Line 4')).Qty)
  await page3.evaluate(() => document.querySelector('[data-testid="outbox-button"]').click())
  await page3.waitForSelector('[data-testid="outbox-panel"]', { timeout: 20_000 })
  const status3 = await page3.evaluate(() => [...document.querySelectorAll('[data-testid="outbox-item"]')].map((e) => e.getAttribute('data-status')))
  await sleep(600)
  shot('p7c-conflict.png')
  await page3.evaluate(() => document.querySelector('[data-testid="outbox-keep-mine"]').click())
  const mine3 = await until(async () => (Number((await rowOf('Line 4')).Qty) === 222 ? true : null), 60_000, 1000)
  record('O3', 'the same column changed on both: the app says the row changed on the computer and asks; the computer\'s value stays until the person decides; "Keep mine" then puts the phone\'s value',
    !!waits3 && !!asks3 && kept3 === 500 && status3.join() === 'conflict' && !!mine3,
    `the app asks: ${!!asks3} (${status3.join(', ') || 'no item'}); the computer's value meanwhile: ${kept3}; after "Keep mine": ${(await rowOf('Line 4')).Qty}`)
  await page3.keyboard.press('Escape').catch(() => {})

  /* ---------------------------------------------------------------- S1. starting the app without the computer */
  // while connected the app kept a copy of the page and the key of what the pages keep on the phone
  await openRunApp(app, logApp.id)
  const keptOnPhone = await until(() => {
    const prefsNow = adb('shell', `run-as ${APP} cat shared_prefs/pairing.xml`)
    const files = adb('shell', `run-as ${APP} ls -l files`)
    return /name="offlineKey"/.test(prefsNow) && /page\.html/.test(files) && !/page\.html\.tmp/.test(files) ? { prefsNow, files } : null
  }, 90_000, 2000)
  const pageBytes = Number((/\s(\d{5,})\s.*page\.html/.exec(keptOnPhone?.files ?? '') ?? [])[1] ?? 0)
  // give the page a moment to seal its start record, then: the app closed, the computer away, the app opened
  await sleep(3000)
  adb('shell', 'am', 'force-stop', APP)
  if (inspector) { await inspector.disconnect().catch(() => {}); inspector = null }
  if (LAN) await inPage('PUT', '/devices/access', { on: false }); else adb('reverse', '--remove', `tcp:${doorPort}`)
  await sleep(1500)
  startApp()
  let cold = await appPage(DOOR_ON_PHONE)
  const coldUp = cold ? !!(await cold.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 90_000 }).catch(() => null)) : false
  if (!coldUp) shot('p7d-cold-failed.png')
  const coldFacts = cold && coldUp ? await cold.evaluate(() => ({
    href: location.href, injected: typeof window.__appbuilderPhoneBoot === 'object', nav: [...document.querySelectorAll('[data-testid="personal-nav"] [data-testid^="nav-"]')].map((b) => b.textContent.trim()).join(', '),
    apps: [...document.querySelectorAll('[data-testid^="launcher-app-"]')].length,
  })) : null
  let waitsCold = false
  let duringCold = -1
  if (cold && coldUp) {
    await openRunApp(cold, logApp.id)
    await setField(cold, '[data-testid="control-ProdForm"] [id$="-Line"]', 'Cold start 1')
    await setField(cold, '[data-testid="control-ProdForm"] [id$="-Qty"]', '7')
    await cold.evaluate(() => document.querySelector('[data-testid="control-ProdForm"] [data-testid="form-save"]').click())
    waitsCold = !!(await waitingCount(cold, 1))
    await sleep(800)
    shot('p7d-cold-start.png')
    duringCold = (await prodRows()).filter((x) => x.Line === 'Cold start 1').length
  }
  // the computer is back: the page notices, asks the app, the app opens its session and loads the pages anew
  if (LAN) await inPage('PUT', '/devices/access', { on: true }); else adb('reverse', `tcp:${doorPort}`, `tcp:${doorPort}`)
  const arrived = await until(async () => ((await prodRows()).filter((x) => x.Line === 'Cold start 1').length >= 1 ? true : null), 240_000, 3000)
  await sleep(5000)
  const afterCold = (await prodRows()).filter((x) => x.Line === 'Cold start 1')
  if (inspector) { await inspector.disconnect().catch(() => {}); inspector = null }
  app = await appPage(DOOR_ON_PHONE)
  const backOnline = app ? !!(await app.waitForSelector('[data-testid="portal-root"]', { timeout: 120_000 }).catch(() => null)) : false
  const sessionBack = app && backOnline ? (await inApp(app, 'GET', '/auth/session')).status : 0
  record('S1', 'starting the app without the computer: it shows its own copy of the pages, an app that works offline opens and takes a row; when the computer is back the row arrives exactly once and the app is connected again',
    !!keptOnPhone && pageBytes > 1_000_000 && coldUp && !!coldFacts && coldFacts.href.startsWith(DOOR_ON_PHONE) && coldFacts.injected && coldFacts.nav === 'Home, Tasks, Notes, Clipboard, Assistant, Community, Link to computer' && waitsCold && duringCold === 0 && !!arrived && afterCold.length === 1 && Number(afterCold[0].Qty) === 7 && backOnline && sessionBack === 200,
    `kept on the phone: the key ${keptOnPhone ? 'yes' : 'NO'}, the page ${pageBytes} bytes; started without the computer: ${coldUp}${coldFacts ? ` (menu: ${coldFacts.nav}; apps listed: ${coldFacts.apps})` : ''}; the row waits on the phone: ${waitsCold}, on the computer meanwhile: ${duringCold}; after the computer is back: ${afterCold.length} row(s); connected again: ${backOnline} (session ${sessionBack})`)

  /* ---------------------------------------------------------------- C1. away from home: through the cloud (CLOUD=1) */
  if (CLOUD) {
    hostKey.trustOnHost(KEY.publicPem)
    hostTrusts = true
    // the Hero edition, and consent for cloud sync
    await cli('plan', 'set', LIC.person.id, 'personal-hero')
    await inPage('POST', '/personal/check')
    const edition = (await inPage('GET', '/personal')).data?.edition
    const consent = await inPage('PUT', '/personal/cloud-consent', { feature: 'sync', granted: true })
    // the phone is set up for the cloud when it next opens its session at home: close the app and open it
    adb('shell', 'am', 'force-stop', APP)
    if (inspector) { await inspector.disconnect().catch(() => {}); inspector = null }
    await sleep(1000)
    startApp()
    app = await appPage(DOOR_ON_PHONE)
    await app?.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 120_000 }).catch(() => null)
    const enrolled = await until(async () => { const v = (await inPage('GET', '/personal/cloud/sync')).data; return v?.registered && v.phones?.length === 1 ? v : null }, 90_000, 2000)
    const prefsCloud = adb('shell', `run-as ${APP} cat shared_prefs/pairing.xml`)
    const syncKeyOnComputer = (() => { try { return fs.readFileSync(path.join(OUT, 'workspace', 'cloud-sync.json'), 'utf8') } catch { return '' } })()
    // the page can ask the app about the cloud, and only through the main page
    const bridge = app ? await app.evaluate(() => ({ poke: typeof window.AppbuilderPhone?.cloud, methods: Object.keys(window.AppbuilderPhone ?? {}).sort().join(',') })) : null

    let keptAfterMs = 0
    let waitsCloud = false, handed = null, duringCloud = -1, arrivedCloud = null, settled = null, afterCloud = [], againApplied = -1, backHome = false, afterHome = []
    if (enrolled && app) {
      await openRunApp(app, logApp.id)
      await computerAway()
      await setField(app, '[data-testid="control-ProdForm"] [id$="-Line"]', 'Cloud 1')
      await setField(app, '[data-testid="control-ProdForm"] [id$="-Qty"]', '5')
      await app.evaluate(() => document.querySelector('[data-testid="control-ProdForm"] [data-testid="form-save"]').click())
      // over a real network the first save after the computer has gone waits for the connection attempt to give up
      // (the computer does not refuse, it does not answer) before the row is kept on the phone
      const savedAt = Date.now()
      waitsCloud = !!(await until(async () => ((await bar(app)).count === '1' ? true : null), 120_000, 500))
      keptAfterMs = Date.now() - savedAt
      duringCloud = (await prodRows()).filter((x) => x.Line === 'Cloud 1').length
      // the entry leaves the phone for the gateway (the app's own request over the internet), sealed
      handed = await until(async () => { const t = await app.evaluate(() => window.__abOffline?.trace?.() ?? []).catch(() => []); return t.some((l) => /cloud send ok/.test(l)) ? t.filter((l) => /cloud/.test(l)).slice(-3) : null }, 120_000, 2000)
      shot('c1-in-the-cloud.png')
      // the computer collects (on its timer, or now) and applies it; the phone is still away
      arrivedCloud = await until(async () => { await inPage('POST', '/personal/cloud/sync/collect'); return (await prodRows()).filter((x) => x.Line === 'Cloud 1').length >= 1 ? true : null }, 90_000, 3000)
      // the computer's answer reaches the phone through the cloud: nothing waits any more, though the computer is still away
      settled = await until(async () => ((await bar(app)).count === '' || (await bar(app)).count === '0' ? true : null), 150_000, 3000)
      const stillAway = await app.evaluate(() => fetch('/api/v1/status', { cache: 'no-store' }).then(() => false, () => true)).catch(() => true)
      afterCloud = (await prodRows()).filter((x) => x.Line === 'Cloud 1')
      againApplied = (await inPage('POST', '/personal/cloud/sync/collect')).data?.applied ?? -1
      settled = settled && stillAway
      shot('c1-settled.png')
      await computerBack()
      if (inspector) { await inspector.disconnect().catch(() => {}); inspector = null }
      if (LAN) { adb('shell', 'am', 'force-stop', APP); await sleep(1000); startApp() }
      app = await appPage(DOOR_ON_PHONE)
      backHome = app ? !!(await until(async () => ((await inApp(app, 'GET', '/auth/session').catch(() => ({ status: 0 }))).status === 200 ? true : null), 120_000, 3000)) : false
      await sleep(4000)
      afterHome = (await prodRows()).filter((x) => x.Line === 'Cloud 1')
    }
    // consent withdrawn: the account at the gateway is deleted (the gateway then refuses this phone)
    const withdrawn = await inPage('PUT', '/personal/cloud-consent', { feature: 'sync', granted: false })
    const cloudFileAfter = (() => { try { return JSON.parse(fs.readFileSync(path.join(OUT, 'workspace', 'cloud-sync.json'), 'utf8')) } catch { return null } })()
    record('C1', 'away from home, through the cloud: a row entered in the app goes sealed to the gateway, the computer collects and applies it exactly once, and the answer comes back to the phone while the computer is still out of its reach',
      edition === 'hero' && consent.status === 200 && !!enrolled && bridge?.poke === 'function' && /name="cloud\.seed"/.test(prefsCloud) && /name="cloud\.sync"/.test(prefsCloud) && syncKeyOnComputer.includes('syncSealed')
        && waitsCloud && duringCloud === 0 && !!handed && !!arrivedCloud && !!settled && afterCloud.length === 1 && Number(afterCloud[0]?.Qty) === 5 && againApplied === 0 && backHome && afterHome.length === 1
        && withdrawn.status === 200 && cloudFileAfter?.registered === null,
      `gateway ${GATEWAY}; edition ${edition}; consent ${consent.status}; the phone enrolled: ${!!enrolled}; the page's bridge: ${bridge?.methods}; keys on the phone only sealed: ${/name="cloud\.seed"/.test(prefsCloud)}; row waits on the phone: ${waitsCloud} (kept after ${Math.round(keptAfterMs / 1000)} s), on the computer meanwhile: ${duringCloud}; handed to the cloud: ${handed ? handed.join(' | ') : 'NO'}; on the computer after collecting: ${afterCloud.length} row(s); the phone settled while away: ${!!settled}; collected again: ${againApplied} applied; at home again: ${backHome}, rows ${afterHome.length}; consent withdrawn: ${withdrawn.status}, the computer's cloud file empty: ${cloudFileAfter?.registered === null}`)
  }

  /* ---------------------------------------------------------------- N4. at rest; closed and opened again */
  const prefs = adb('shell', `run-as ${APP} cat shared_prefs/pairing.xml`)
  startApp()
  app = await appPage(DOOR_ON_PHONE)
  const again = app ? !!(await app.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 90_000 }).catch(() => null)) : false
  const session4 = app ? (await inApp(app, 'GET', '/auth/session')).data : null
  const devices4 = (await inPage('GET', '/devices')).data.devices
  record('N4', 'what the app keeps: the address, the pin and its device id, and the token only encrypted; closed and opened again, the app is in without a question',
    prefs.includes(ADDRESS) && prefs.includes(door.fingerprint) && /name="token"/.test(prefs) && !/abd_/.test(prefs) && again && session4?.device === true && devices4.length === 1 && devices4[0].name === 'Emulated phone',
    `stored: address ${prefs.includes(ADDRESS)}, pin ${prefs.includes(door.fingerprint)}, token entry ${/name="token"/.test(prefs)}, token in the clear: ${/abd_/.test(prefs)}; in again without a question: ${again}; phones on the computer: ${devices4.map((d) => d.name).join(', ')}`)

  /* ---------------------------------------------------------------- N5. removed on the computer */
  const removed = await inPage('DELETE', `/devices/${devices4[0]?.id}`)
  // the pages notice (their next request is refused) and ask the app; the app is refused too and forgets the pairing
  if (app) await app.evaluate(() => { location.hash = '#u-tasks'; location.reload() }).catch(() => {})
  const out5 = await onScreen((n) => n.desc === 'problem' && /no longer paired/.test(n.text), 60_000)
  shot('p7b-removed.png')
  const prefs5 = adb('shell', `run-as ${APP} cat shared_prefs/pairing.xml`)
  record('N5', 'removed on the computer: the app is out, says that the phone is no longer paired, and keeps nothing of the pairing',
    removed.status === 200 && !!out5 && !prefs5.includes(door.fingerprint) && !/name="token"/.test(prefs5),
    `removed: ${removed.status}; the app says: "${out5?.n.text ?? 'NOTHING'}"; pairing still stored on the phone: ${prefs5.includes(door.fingerprint) || /name="token"/.test(prefs5)}`)

  /* ---------------------------------------------------------------- N6. another certificate at the same address */
  startApp({ address: ADDRESS, code: await newCode(), name: 'Emulated phone' })
  tap((await onScreen((n) => n.text === 'Connect')).n)
  tap((await onScreen((n) => n.text === 'They are the same')).n)
  await onScreen((n) => n.text === 'Confirm on the computer')
  const pend6 = await until(async () => (await inPage('GET', '/devices')).data.pending[0] ?? null, 20_000)
  await inPage('POST', `/devices/pending/${pend6.id}`, { confirm: true })
  app = await appPage(DOOR_ON_PHONE)
  const paired6 = app ? !!(await app.waitForSelector('[data-testid="portal-root"]', { timeout: 90_000 }).catch(() => null)) : false
  adb('shell', 'am', 'force-stop', APP)
  if (inspector) { await inspector.disconnect().catch(() => {}); inspector = null }
  // the computer gets another certificate: the door is shut, its certificate removed, and opened again at the same port
  await inPage('PUT', '/devices/access', { on: false })
  for (const f of ['phone-cert.pem', 'phone-key.json']) fs.rmSync(path.join(OUT, 'workspace', f), { force: true })
  const door6 = doorOf((await inPage('PUT', '/devices/access', { on: true })).data)
  if (!LAN) adb('reverse', `tcp:${new URL(door6.url).port}`, `tcp:${new URL(door6.url).port}`)
  const seenBefore = (await inPage('GET', '/devices')).data.devices[0]?.lastSeenOn
  startApp()
  // The app does not talk to that computer. What it shows instead depends on what it kept: the message that the
  // computer cannot be reached, or (when the phone holds a copy of the page and its key, D88) its own copy of the
  // pages, started without the computer. Either way nothing goes to the computer with the other certificate.
  const refused6 = await onScreen((n) => n.desc === 'message' && /cannot be reached/.test(n.text), 30_000)
  let ownCopy6 = null
  if (!refused6) {
    const cold6 = await appPage(DOOR_ON_PHONE).catch(() => null)
    ownCopy6 = cold6 ? await cold6.evaluate(async () => ({ injected: typeof window.__appbuilderPhoneBoot === 'object', reachesComputer: await fetch('/api/v1/status', { cache: 'no-store' }).then(() => true, () => false) })).catch(() => null) : null
    if (inspector) { await inspector.disconnect().catch(() => {}); inspector = null }
  }
  const apart6 = !!refused6 || (!!ownCopy6 && ownCopy6.injected && !ownCopy6.reachesComputer)
  shot('p7b-other-certificate.png')
  await sleep(1500)
  const after6 = (await inPage('GET', '/devices')).data.devices[0]
  const sessions6 = JSON.parse(fs.readFileSync(path.join(OUT, 'workspace', 'devices.json'), 'utf8')).devices.map((d) => d.sessionHash)
  const prefs6 = adb('shell', `run-as ${APP} cat shared_prefs/pairing.xml`)
  const outside = [...new Set(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')))]
  record('N6', 'a computer with another certificate at the same address: the app does not talk to it (no session is opened, the token is not sent), and keeps its pairing for the real one',
    paired6 && door6.url === door.url && door6.fingerprint !== door.fingerprint && apart6 && after6?.lastSeenOn === seenBefore && sessions6.every((s) => s === '') && prefs6.includes(door.fingerprint) && outside.length === 0 && errors.length === 0,
    `paired again: ${paired6}; same address ${door6.url === door.url}, another certificate: ${door6.fingerprint !== door.fingerprint}; the app: "${refused6 ? refused6.n.text.slice(0, 60) : ownCopy6 ? `no message: its own copy of the pages, started without the computer (reaches that computer: ${ownCopy6.reachesComputer})` : 'NO MESSAGE'}"; a session opened on the computer: ${sessions6.some((s) => s !== '')}; the old pin kept: ${prefs6.includes(door.fingerprint)}; the computer's window asked other places: ${outside.length ? outside.slice(0, 2).join(', ') : 'none'}`)

  const cdp = await browser.target().createCDPSession()
  await cdp.send('Browser.close').catch(() => {})
  await Promise.race([shell.exited, sleep(30_000)])
  shell = null
} catch (e) {
  code = 1
  console.error(`ERROR: ${e?.stack ?? e}`)
} finally {
  if (hostTrusts) { try { hostKey.untrustOnHost() } catch (e) { code = 1; console.error(`ERROR: the run's licence key is still trusted by the gateway on the host: ${e.message}. Run: node scripts/gateway/host-check.mjs`) } }
  if (shell) { try { shell.child.kill('SIGKILL') } catch { /* gone */ } }
  const st = readState()
  if (st?.serverPid && pidAlive(st.serverPid)) { try { process.kill(st.serverPid) } catch { /* gone */ } }
  for (const c of closers.reverse()) await Promise.resolve().then(c).catch(() => {})
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections() })
  await licDb?.close().catch(() => {})
  await sleep(500)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((e) => console.error(`drop: ${e.message}`))
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
const failed = results.filter((r) => !r.ok)
log(`\n${results.length - failed.length} of ${results.length} checks passed${code ? "; STOPPED BY AN ERROR before the remaining checks" : ""}${failed.length ? `; FAILED: ${failed.map((r) => r.n).join(', ')}` : ''}. Report: ${path.join(OUT, 'report.json')}`)
process.exit(code || failed.length ? 1 : 0)
