#!/usr/bin/env node
/**
 * PA Studio: the phone link and the clipboard on a REAL PHONE over the home network (docs/plan/personal-phone-link.md).
 * DEVELOPER TOOL, for a real phone only and only when its owner says so:
 *
 *   npm run build
 *   (in phone/android)  gradlew assembleDebug
 *   ANDROID_SERIAL=<serial> node scripts/exit-check/personal-phone-link-real.mjs
 *
 * The computer is a real Electron on this computer with its phone door on the home network; the phone is the debug
 * build of the Android app (phone/android), installed for the run and removed at the end (KEEP_APP=1 leaves it). Its
 * pages are driven through the debug build's WebView inspection socket; Android's own permission questions are
 * answered by tapping them. The screen is only looked at while this app or Android's permission question is in front.
 * The adb server is the one that holds the phone (ANDROID_ADB_SERVER_PORT, default 5037).
 *
 * CAMERA_PROBE=1 lists the phone's cameras and tries each one after the first link (to see which ones start).
 * CLIPBOARD=1 also checks copy and paste with a made-up text: this REPLACES what is on this computer's and the
 * phone's system clipboard (the owner allowed it for a test); only what the check wrote is read back.
 *
 *  R1. the app pairs with the computer over Wi-Fi;
 *  R2. the computer asks; on the phone the code is typed and allowed; Android asks for the camera, the microphone
 *      and the location and the check allows them there;
 *  R3. connected: the phone's camera picture, microphone level and position on the computer; Android reports the
 *      camera open by this app;
 *  R4. the computer's test sound plays on the phone (an audio track played, Android reports the app playing);
 *  R5. the phone's camera and microphone as sources of a UI component on the computer (the scanner's camera sheet);
 *  R6. the in-use bar on the phone; Stop there ends the link on both sides and the camera is closed;
 *  R7. linked again, End on the computer's bar: the phone says so;
 *  C1. (CLIPBOARD=1) text kept on the phone is on the computer; Copy on the computer puts it on this computer's
 *      clipboard; a text kept on the computer is copied on the phone and pasted there.
 */
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { puppeteerCorePath } from './browser-env.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const E = process.env
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_phonelink_real' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-phone-link-real'))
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
      // must not leak into the server: the shell removes it (desktop/lib.mjs STRIPPED_ENV)
      APPBUILDER_ALLOWED_HOSTS: 'evil.example',
      // the phone door listens on the home network: the real phone reaches it over Wi-Fi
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
  log(`PA Studio phone link check: database ${DB.database}, Electron ${electronExe}`)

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


  /* ================================================================ the real phone */
  const SDK = E.ANDROID_SDK_ROOT || path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk')
  const ADB = path.join(SDK, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
  const APK = path.resolve(E.APK || path.join(root, 'phone', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'))
  const SERIAL = E.ANDROID_SERIAL
  if (!SERIAL || /^emulator-/.test(SERIAL)) throw new Error('Set ANDROID_SERIAL to the real phone (this check is for a real phone).')
  const APP = 'com.appbuilder.personal.phone'
  const androidEnv = { ...E, ANDROID_ADB_SERVER_PORT: E.ANDROID_ADB_SERVER_PORT || '5037' }
  const adb = (...args) => { const o = spawnSync(ADB, ['-s', SERIAL, ...args], { env: androidEnv, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 }); return `${o.stdout ?? ''}${o.stderr ?? ''}` }
  const adbBytes = (...args) => spawnSync(ADB, ['-s', SERIAL, ...args], { env: androidEnv, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }).stdout
  if (!new RegExp(`${SERIAL}\\s+device`).test(spawnSync(ADB, ['devices'], { env: androidEnv, encoding: 'utf8' }).stdout ?? '')) throw new Error(`The phone ${SERIAL} is not connected.`)
  if (adb('shell', 'pm', 'list', 'packages', APP).includes(`package:${APP}`)) throw new Error('The app is already installed on the phone: it is left alone (the check would replace it).')
  const model = `${adb('shell', 'getprop', 'ro.product.manufacturer').trim()} ${adb('shell', 'getprop', 'ro.product.model').trim()}, Android ${adb('shell', 'getprop', 'ro.build.version.release').trim()}`
  const PERM_APPS = /permissioncontroller|packageinstaller/
  const focus = () => (adb('shell', 'dumpsys window').split('\n').find((l) => /mCurrentFocus/.test(l)) ?? '')
  const mayLook = () => { const f = focus(); return f.includes(APP) || PERM_APPS.test(f) }
  const screen = () => {
    if (!mayLook()) return []
    const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
    return [...xml.matchAll(/<node [^>]*>/g)].map((m) => {
      const at = (name) => (new RegExp(` ${name}="([^"]*)"`).exec(m[0])?.[1] ?? '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
      const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(at('bounds'))
      return { text: at('text'), desc: at('content-desc'), cls: at('class'), rid: at('resource-id'), x: b ? (Number(b[1]) + Number(b[3])) / 2 : 0, y: b ? (Number(b[2]) + Number(b[4])) / 2 : 0 }
    })
  }
  const onScreen = (pred, ms = 40_000) => until(() => { const nodes = screen(); const n = nodes.find(pred); return n ? { n, nodes } : null }, ms, 1000)
  const tap = (n) => adb('shell', 'input', 'tap', String(Math.round(n.x)), String(Math.round(n.y)))
  const shot = (name) => { if (!mayLook()) return; const png = adbBytes('exec-out', 'screencap', '-p'); if (png?.length) fs.writeFileSync(path.join(OUT, name), png) }
  /** Android's permission questions while they come: "While using the app" (or "Allow"); the texts answered */
  const allowAndroid = async (ms) => {
    const answered = []
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (!PERM_APPS.test(focus())) { await sleep(700); continue }
      const nodes = screen()
      const q = nodes.find((n) => /permission_message/.test(n.rid))?.text ?? nodes.find((n) => /Allow .* to/.test(n.text))?.text ?? '?'
      const yes = nodes.find((n) => /permission_allow_foreground_only_button|permission_allow_button/.test(n.rid)) ?? nodes.find((n) => /^(While using the app|Allow)$/i.test(n.text))
      if (!yes) { await sleep(700); continue }
      shot(`perm-${answered.length + 1}.png`)
      tap(yes)
      answered.push(q)
      await sleep(1500)
    }
    return answered
  }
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
    adb('shell', 'am', 'force-stop', APP)
    if (!E.KEEP_APP) adb('uninstall', APP)
  })
  const ctext = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel)

  /* ---------------------------------------------------------------- R1. pairing over Wi-Fi */
  const access = await inPage('PUT', '/devices/access', { on: true })
  if (access.status !== 200 || !access.data.listening) throw new Error(`phone access: ${access.status} ${JSON.stringify(access.data)}`)
  const door = access.data.listening
  const fw = (await inPage('GET', '/devices/firewall')).data
  const phoneIp = /inet (\d+\.\d+\.\d+\.\d+)/.exec(adb('shell', 'ip -4 addr show wlan0'))?.[1] ?? 'none'
  log(`Phone ${model} at ${phoneIp}; door ${door.url}; Windows Firewall for phones: ${fw.state} (${fw.network})`)
  const installed = adb('install', '-r', APK)
  if (!/Success/.test(installed)) throw new Error(`install: ${installed}`)
  await page.evaluate(() => { location.hash = '#u-phonesync' })
  const code1 = (await inPage('POST', '/devices/pairing', {})).data.code
  adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`, '--es', 'address', `'${new URL(door.url).host}'`, '--es', 'code', `'${code1}'`, '--es', 'name', "'Real phone'")
  const first = await onScreen((n) => n.text === 'Connect')
  if (!first) throw new Error('The app did not open on the phone (is it unlocked?).')
  tap(first.n)
  const compare = await onScreen((n) => n.desc === 'fingerprint', 40_000)
  if (!compare) { shot('r1-failed.png'); throw new Error(`The app did not reach the computer at ${door.url} over Wi-Fi: ${JSON.stringify(screen().map((n) => n.text).filter(Boolean)).slice(0, 300)}`) }
  tap(compare.nodes.find((n) => n.text === 'They are the same'))
  if (!(await until(() => page.evaluate(() => !!document.querySelector('[data-testid="phone-confirm"]')), 30_000))) throw new Error('The computer did not show the phone waiting for confirmation.')
  await click('[data-testid="phone-confirm"]')
  const app = await appPage(door.url)
  if (!app) throw new Error('The app did not show the computer\'s pages.')
  const inside = !!(await app.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 90_000 }).catch(() => null))
  shot('r1-home.png')
  record('R1', 'the app pairs with the computer over Wi-Fi', inside, `${model}, ${phoneIp} -> ${door.url}`)
  const appErrors = []
  app.on('pageerror', (e) => appErrors.push(String(e)))
  const appWarnings = []
  app.on('console', (m) => { if (m.type() === 'warn' || m.type() === 'error') appWarnings.push(m.text().slice(0, 200)) })
  const aclick = (sel) => app.evaluate((s) => document.querySelector(s).click(), sel)
  const atext = (sel) => app.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel)
  const afill = (sel, v, proto = 'HTMLInputElement') => app.evaluate((s, val, p) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(window[p].prototype, 'value').set.call(el, val)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, sel, v, proto)
  const playedHook = () => app.evaluate(() => {
    if (window.__played) return
    window.__played = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () { const s = this.srcObject; if (s && typeof s.getAudioTracks === 'function') window.__played.push(s.getAudioTracks().length); return play.call(this) }
  })
  const cameraOpen = () => /Client package: com\.appbuilder\.personal\.phone|com\.appbuilder\.personal\.phone/.test(adb('shell', 'dumpsys', 'media.camera').split('== Camera service events log')[0] ?? '')
  const appPlaying = () => adb('shell', 'dumpsys', 'audio').split('\n').some((l) => /AudioPlaybackConfiguration/.test(l) && /state:started/.test(l) && new RegExp(`u/pid:${appUid}/`).test(l))
  const appUid = /userId=(\d+)/.exec(adb('shell', 'dumpsys', 'package', APP))?.[1] ?? 'x'

  /** the computer asks, the code is typed in the app and allowed; Android's questions are answered */
  const link = async (answerAndroid) => {
    await page.evaluate(() => { location.hash = '#u-phonesync' })
    await page.waitForSelector('[data-testid="phone-link-start"]', { timeout: 30_000 })
    await click('[data-testid="phone-link-start"]')
    const code = (await until(() => ctext('[data-testid="phone-link-code"]'), 15_000) ?? '').replace(/\s/g, '')
    await app.evaluate(() => { location.hash = '#u-phonesync' })
    await app.waitForSelector('[data-testid="phone-share-code"]', { timeout: 30_000 })
    const request = await until(() => atext('[data-testid="phone-share-request"]'), 10_000)
    await playedHook()
    await afill('[data-testid="phone-share-code"]', code)
    await aclick('[data-testid="phone-share-allow"]')
    const answered = answerAndroid ? await allowAndroid(15_000) : []
    const connected = await until(() => page.evaluate(() => document.querySelector('[data-testid="phone-link-live"]')?.getAttribute('data-phase') === 'connected'), 60_000)
    if (!connected) log(`  not connected: computer "${(await ctext('[data-testid="phone-link"]'))?.slice(0, 200)}", phone "${(await atext('[data-testid="phone-share-page"]'))?.slice(0, 200)}"`)
    return { code, request, answered, connected }
  }

  /* ---------------------------------------------------------------- R2, R3 */
  const l1 = await link(true)
  if (E.CAMERA_PROBE === '1') {
    // which of the phone's cameras the WebView can open, one at a time with a pause for the camera service
    const found = await app.evaluate(async () => {
      const out = []
      const race = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('no answer'), { name: 'Timeout' })), 12000))])
      const tryOpen = async (name, c) => {
        try { const s = await race(navigator.mediaDevices.getUserMedia({ video: c, audio: false })); const st = s.getVideoTracks()[0].getSettings(); out.push(`${name}: ok ${st.width}x${st.height} ${s.getVideoTracks()[0].label}`); s.getTracks().forEach((t) => t.stop()) } catch (e) { out.push(`${name}: ${e.name}`) }
        await new Promise((r) => setTimeout(r, 9000))
      }
      const ds = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
      out.push(`devices: ${ds.map((d) => `${d.label || '?'}`).join(' | ')}`)
      await new Promise((r) => setTimeout(r, 15000))
      const back = ds.filter((d) => /back/.test(d.label)).sort((x, y) => x.label.localeCompare(y.label))
      for (const d of back) await tryOpen(d.label, { deviceId: { exact: d.deviceId } })
      await tryOpen('back 640x480', { deviceId: { exact: back[0]?.deviceId }, width: { ideal: 640 }, height: { ideal: 480 } })
      await tryOpen('environment', { facingMode: { exact: 'environment' } })
      return out
    })
    for (const line of found) log(`  probe ${line}`)
  }
  const shares = await atext('[data-testid="phone-share-live"]')
  record('R2', 'the computer asks; the code is typed and allowed on the phone; Android asks for the camera, the microphone and the location and they are allowed there',
    /^\d{6}$/.test(l1.code) && /camera, microphone, speaker and location/.test(l1.request ?? '') && l1.answered.length >= 2, `Android asked: ${JSON.stringify(l1.answered)}; the phone: "${shares}"`)
  const video = await until(() => page.evaluate(() => { const v = document.querySelector('[data-testid="phone-link-video"]'); return v && v.videoWidth > 0 ? `${v.videoWidth}x${v.videoHeight}` : null }), 20_000)
  const level = await until(() => page.evaluate(() => { const w = parseFloat(document.querySelector('[data-testid="phone-link-level"]')?.style.width ?? '0'); return w > 0 ? w : null }), 20_000)
  const where = await until(async () => { const t = await ctext('[data-testid="phone-link-location"]'); return t && /\d+\.\d{5}, -?\d+\.\d{5}/.test(t) ? t.replace(/\d+\.\d+, -?\d+\.\d+/, '<position>') : null }, 45_000)
  const camOpen = await until(() => cameraOpen() || null, 10_000)
  await page.screenshot({ path: path.join(OUT, 'r3-computer.png') })
  shot('r3-phone.png')
  if (appWarnings.length) log(`  phone warnings: ${JSON.stringify(appWarnings.slice(0, 4))}`)
  record('R3', 'connected over Wi-Fi: the phone\'s camera picture, microphone level and position on the computer; Android has the camera open for the app',
    !!l1.connected && !!video && !!level && !!where && !!camOpen, `connected ${!!l1.connected}, video ${video}, level ${level}%, position ${where ? `"${where.trim()}"` : (await ctext('[data-testid="phone-link-location"]'))}, camera open ${!!camOpen}`)

  /* ---------------------------------------------------------------- R4 */
  const before = await app.evaluate(() => window.__played.length)
  await click('[data-testid="phone-link-sound"]')
  const played = await until(() => app.evaluate((n) => window.__played.slice(n).some((x) => x > 0)), 10_000)
  const playing = await until(() => appPlaying() || null, 8000)
  record('R4', 'the computer\'s test sound plays on the phone (an audio track played; Android reports the app playing sound)', !!played && !!playing, `track played ${!!played}, Android playback ${!!playing}`)

  /* ---------------------------------------------------------------- R5 */
  await page.evaluate(() => { const b = document.querySelector('[data-testid="phone-link-use-camera"]'); if (b && !b.checked) b.click() })
  const kept = await page.evaluate(() => localStorage.getItem('appbuilder.device-sources') ?? '')
  record('R5', 'the phone\'s camera can be chosen as the source of the computer\'s UI components (the choice is kept on the computer)', /"camera":"phone"/.test(kept), kept.slice(0, 120))

  /* ---------------------------------------------------------------- R6 */
  await app.evaluate(() => { location.hash = '#u-tasks' })
  const bar = await until(() => atext('[data-testid="phone-share-bar"]'), 10_000)
  shot('r6-phone-bar.png')
  await aclick('[data-testid="phone-share-bar-stop"]')
  const ended = await until(() => ctext('[data-testid="phone-link-ended"]'), 20_000)
  const camClosed = await until(() => (!cameraOpen() ? true : null), 10_000)
  record('R6', 'the in-use bar on the phone on every page; Stop there ends the link on both sides and Android closes the camera', /shared with your computer/.test(bar ?? '') && /phone stopped sharing/.test(ended ?? '') && !!camClosed, `bar "${bar}", computer "${ended}", camera closed ${!!camClosed}`)

  /* ---------------------------------------------------------------- R7 */
  const l2 = await link(false)
  if (await until(() => page.$('[data-testid="phone-link-bar-end"]'), 5000)) await click('[data-testid="phone-link-bar-end"]')
  await app.evaluate(() => { location.hash = '#u-phonesync' })
  const phoneEnded = await until(() => atext('[data-testid="phone-share-ended"]'), 30_000)
  record('R7', 'linked again (no second question from Android); End on the computer\'s bar: the phone says so', !!l2.connected && /computer ended the link/.test(phoneEnded ?? ''), `"${phoneEnded}"`)

  /* ---------------------------------------------------------------- C1. clipboard (CLIPBOARD=1) */
  if (E.CLIPBOARD === '1') {
    const T1 = `PA Studio test from the phone ${randomBytes(3).toString('hex')}`
    const T2 = `PA Studio test from the computer ${randomBytes(3).toString('hex')}`
    // the phone keeps a text: it is on the computer's Clipboard page
    await app.evaluate(() => { location.hash = '#u-clipboard' })
    await app.waitForSelector('[data-testid="clipboard-text"]', { timeout: 30_000 })
    await afill('[data-testid="clipboard-text"]', T1, 'HTMLTextAreaElement')
    await aclick('[data-testid="clipboard-text-keep"]')
    const onComputer = await until(async () => ((await inPage('GET', '/clipboard')).data.clips.some((c) => c.text === T1) ? true : null), 20_000)
    // Copy on the computer: this computer's clipboard holds it (read back with PowerShell: only the text written here)
    await page.evaluate(() => { location.hash = '#u-clipboard' })
    await page.waitForSelector('[data-testid="clipboard-list"]', { timeout: 30_000 })
    await until(() => page.evaluate((t) => [...document.querySelectorAll('[data-testid="clip"]')].some((c) => c.textContent.includes(t)), T1), 15_000)
    await page.evaluate((t) => [...document.querySelectorAll('[data-testid="clip"]')].find((c) => c.textContent.includes(t)).querySelector('[data-testid="clip-copy"]').click(), T1)
    await sleep(1500)
    const pcClip = spawnSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8' }).stdout.trim()
    const pcHas = pcClip === T1
    // the computer keeps a text; Copy on the phone, then paste into the phone's own text field
    await fill('[data-testid="clipboard-text"]', T2).catch(async () => page.evaluate((v) => { const el = document.querySelector('[data-testid="clipboard-text"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }, T2))
    await click('[data-testid="clipboard-text-keep"]')
    await app.evaluate(() => { location.hash = '#u-tasks' })
    await sleep(500)
    await app.evaluate(() => { location.hash = '#u-clipboard' })
    const shownOnPhone = await until(() => app.evaluate((t) => [...document.querySelectorAll('[data-testid="clip"]')].some((c) => c.textContent.includes(t)), T2), 20_000)
    // a real tap on the phone's Copy button (a script click is not a user gesture for the clipboard)
    const copyAt = await app.evaluate((t) => {
      const b = [...document.querySelectorAll('[data-testid="clip"]')].find((c) => c.textContent.includes(t)).querySelector('[data-testid="clip-copy"]')
      b.scrollIntoView({ block: 'center' })
      const r = b.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, dpr: window.devicePixelRatio, top: window.screen.height - window.innerHeight }
    }, T2)
    const bounds = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec((adb('exec-out', 'uiautomator', 'dump', '/dev/tty').match(/<node [^>]*class="android.webkit.WebView"[^>]*>/) ?? [''])[0])
    const offY = bounds ? Number(bounds[2]) : 0
    adb('shell', 'input', 'tap', String(Math.round(copyAt.x * copyAt.dpr)), String(Math.round(offY + copyAt.y * copyAt.dpr)))
    await sleep(1500)
    const copiedToast = await app.evaluate(() => document.body.innerText.includes('Copied.'))
    // paste into the phone's text field with Android's paste key
    await app.evaluate(() => { const el = document.querySelector('[data-testid="clipboard-text"]'); el.scrollIntoView({ block: 'center' }); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); el.focus() })
    adb('shell', 'input', 'keyevent', '279')
    await sleep(1200)
    const pasted = await app.evaluate(() => document.querySelector('[data-testid="clipboard-text"]').value)
    shot('c1-phone-clipboard.png')
    record('C1', 'clipboard: a text kept on the phone is on the computer and Copy puts it on this computer\'s clipboard; a text kept on the computer is copied on the phone and pasted there (both clipboards were overwritten with test text)',
      !!onComputer && pcHas && !!shownOnPhone && pasted === T2, `on the computer ${!!onComputer}; this computer's clipboard holds it ${pcHas}; shown on the phone ${!!shownOnPhone}; "Copied." on the phone ${copiedToast}; pasted on the phone ${pasted === T2 ? 'the same text' : JSON.stringify(pasted.slice(0, 60))}`)
  }
  record('R8', 'no page error on either side', errors.length === 0 && appErrors.length === 0, [...errors, ...appErrors].slice(0, 3).join(' | '))

} catch (e) {
  code = 1
  console.error(`ERROR: ${e?.stack ?? e}`)
} finally {
  if (shell) { try { shell.child.kill('SIGKILL') } catch { /* gone */ } }
  const st = readState()
  if (st?.serverPid && pidAlive(st.serverPid)) { try { process.kill(st.serverPid) } catch { /* gone */ } }
  for (const c of closers.reverse()) await c().catch(() => {})
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections() })
  await licDb?.close().catch(() => {})
  await sleep(500)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((e) => console.error(`drop: ${e.message}`))
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
const failed = results.filter((r) => !r.ok)
log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length ? `; FAILED: ${failed.map((r) => r.n).join(', ')}` : ''}. Report: ${path.join(OUT, 'report.json')}`)
process.exit(code || failed.length ? 1 : 0)
