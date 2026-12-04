#!/usr/bin/env node
/**
 * PA Studio: the phone as camera, microphone, speaker and location of the computer, and the permission answers
 * (docs/plan/personal-phone-link.md), with a REAL Electron as the computer and a SECOND BROWSER at phone size as the
 * phone, against a REAL server and licence service and the production build. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build
 *   node scripts/exit-check/personal-phone-link.mjs
 *
 * THE "PHONE" IS A HEADLESS CHROME on this same computer with Chrome's fake camera and microphone (a test picture and
 * a beep) and a set position; the phone door listens on 127.0.0.1 only. The media goes over WebRTC between the two
 * browsers on this computer's own addresses. So this checks the pairing of a link, the WebRTC link itself, the
 * phone's "in use" bar, ending from either side and a refusal on the phone; it does NOT check a real phone, the home
 * network or the Android app (its permission code is compiled, not run here).
 *
 *  L1. the computer asks a paired phone: a 6-digit code and a QR code; the phone sees who asks and for what, no code;
 *  L2. the QR code's address opens the phone's page with the code filled in; Allow;
 *  L3. connected: the phone's camera picture, a microphone level and the phone's position on the computer;
 *  L4. the phone shows what it shares on every page, with Stop;
 *  L5. the computer's test sound reaches the phone's speaker;
 *  L6. the phone stops: the computer says so at once, and the phone's camera is off;
 *  L7. linked again and ended on the computer (the bar's End): the phone says so;
 *  L8. the phone refuses its camera and microphone: the phone says so per device, the computer says what is missing,
 *      and the location still works;
 *  L9. no page error on either side.
 *
 * Settings: as personal-p7.mjs (EXIT_DB_*, PUPPETEER_CORE, KEEP, CHROME_PATH); OUT defaults to
 * .sandbox/personal-phone-link; EXIT_DB_NAME to appbuilder_exit_phonelink.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_phonelink' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-phone-link'))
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
      // the phone door of this run listens on this computer only, never on its network
      APPBUILDER_PHONE_BIND: '127.0.0.1',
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

  /* ================================================================ the phone link */
  const { X509Certificate, createHash } = await import('node:crypto')
  const { chromePath } = await import('./browser-env.mjs')
  await click('[data-testid="personal-nav"] [data-testid="nav-phonesync"]')
  await page.waitForSelector('[data-testid="phone-page"]', { timeout: 60_000 })
  await click('[data-testid="phone-access-switch"]')
  const listening = await until(async () => (await inPage('GET', '/devices')).data.listening, 20_000)
  if (!listening) throw new Error('The phone door did not open.')
  const cert = new X509Certificate(fs.readFileSync(path.join(OUT, 'workspace', 'phone-cert.pem'), 'utf8'))
  const spki = createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64')
  const POS = { latitude: 51.50074, longitude: -0.12425, accuracy: 15 }
  const phoneBrowser = await puppeteer.launch({
    executablePath: chromePath(), headless: true, userDataDir: path.join(OUT, 'phone-profile'),
    args: [`--ignore-certificate-errors-spki-list=${spki}`, '--no-first-run', '--no-default-browser-check', '--window-size=390,844',
      // Chrome's own test camera and microphone; the questions are answered by the permissions set below
      '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  })
  closers.push(() => phoneBrowser.close())
  const ctx = phoneBrowser.defaultBrowserContext()
  await ctx.overridePermissions(listening.url, ['camera', 'microphone', 'geolocation'])
  const phone = await phoneBrowser.newPage()
  await phone.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await phone.setGeolocation(POS)
  // what the phone plays: recorded by the check (the page's own player is not in the document)
  await phone.evaluateOnNewDocument(() => {
    window.__played = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      const s = this.srcObject
      if (s && typeof s.getAudioTracks === 'function') window.__played.push(s.getAudioTracks().length)
      return play.call(this)
    }
  })
  const phoneErrors = []
  phone.on('pageerror', (e) => phoneErrors.push(String(e)))
  const pclick = (sel) => phone.evaluate((s) => document.querySelector(s).click(), sel)
  const pApi = (method, p, body) => phone.evaluate(async (m, pth, b) => {
    const r7 = await fetch('/api/v1' + pth, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    let data = null
    try { data = await r7.json() } catch { /* not JSON */ }
    return { status: r7.status, data }
  }, method, p, body)
  const ptext = (sel) => phone.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel)
  const ctext = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel)

  // pairing as in personal-p7.mjs H3, by the routes (that check covers its screens)
  await phone.goto(listening.url + '/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const pc1 = await inPage('POST', '/devices/pairing', {})
  const asked = await pApi('POST', '/devices/pair', { code: pc1.data.code, name: 'Test phone' })
  await inPage('POST', `/devices/pending/${asked.data.pairingId}`, { confirm: true })
  const claimed = await pApi('POST', '/devices/claim', { pairingId: asked.data.pairingId, secret: asked.data.secret })
  const opened7 = await pApi('POST', '/devices/session', { deviceId: claimed.data.deviceId, token: claimed.data.token })
  if (opened7.status !== 200) throw new Error(`phone session: ${opened7.status} ${JSON.stringify(opened7.data)}`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="phone-link"]', { timeout: 60_000 })

  /* ---------------------------------------------------------------- L1 */
  await click('[data-testid="phone-link-start"]')
  const shownCode = (await until(() => ctext('[data-testid="phone-link-code"]'), 15_000) ?? '').replace(/\s/g, '')
  const qrOk = await until(() => page.evaluate(() => { const i = document.querySelector('[data-testid="phone-link-qr"]'); return !!i && i.complete && i.naturalWidth > 0 }), 10_000)
  const seen = await pApi('GET', '/devices/link')
  await page.screenshot({ path: path.join(OUT, 'l1-computer-code.png') })
  record('L1', 'the computer asks a paired phone: a 6-digit code and a QR code; the phone sees who asks and for what, never the code',
    /^\d{6}$/.test(shownCode) && !!qrOk && seen.status === 200 && seen.data.waiting?.kinds?.join(',') === 'camera,microphone,speaker,location' && !JSON.stringify(seen.data).includes(shownCode),
    `code ${shownCode ? 'shown' : 'missing'}, QR ${!!qrOk}, the phone sees ${JSON.stringify(seen.data.waiting?.kinds)}`)

  /* ---------------------------------------------------------------- L2 */
  await phone.goto(`${listening.url}/?link=${shownCode}#u-phonesync`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await phone.waitForSelector('[data-testid="phone-share-page"]', { timeout: 60_000 })
  const prefilled = await until(() => phone.evaluate(() => document.querySelector('[data-testid="phone-share-code"]')?.value ?? ''), 10_000)
  const request = await until(() => ptext('[data-testid="phone-share-request"]'), 10_000)
  const cleanUrl = await phone.evaluate(() => location.search === '')
  await phone.screenshot({ path: path.join(OUT, 'l2-phone-allow.png') })
  await pclick('[data-testid="phone-share-allow"]')
  record('L2', 'the QR code\'s address opens the phone\'s page with the code filled in (and taken out of the address); the request says what is asked; Allow',
    prefilled === shownCode && /camera, microphone, speaker and location/.test(request ?? '') && cleanUrl, `request: "${request}"`)

  /* ---------------------------------------------------------------- L3 */
  const connected = await until(() => page.evaluate(() => document.querySelector('[data-testid="phone-link-live"]')?.getAttribute('data-phase') === 'connected'), 45_000)
  const video = await until(() => page.evaluate(() => { const v = document.querySelector('[data-testid="phone-link-video"]'); return v && v.videoWidth > 0 ? `${v.videoWidth}x${v.videoHeight}` : null }), 20_000)
  const level = await until(() => page.evaluate(() => { const w = parseFloat(document.querySelector('[data-testid="phone-link-level"]')?.style.width ?? '0'); return w > 0 ? w : null }), 15_000)
  const where = await until(async () => { const t = await ctext('[data-testid="phone-link-location"]'); return t && /51\.5007/.test(t) ? t : null }, 20_000)
  const bar = await until(() => ctext('[data-testid="phone-link-bar"]'), 5000)
  await page.screenshot({ path: path.join(OUT, 'l3-computer-linked.png') })
  record('L3', 'connected: the phone\'s camera picture, a microphone level and the phone\'s position on the computer; the bar above every page names the phone',
    !!connected && !!video && !!level && !!where && /Test phone is linked/.test(bar ?? ''), `connected ${!!connected}, video ${video}, level ${level}%, position "${where?.trim()}", bar "${bar}"`)

  /* ---------------------------------------------------------------- L4 */
  await phone.evaluate(() => { location.hash = '#u-tasks' })
  const phoneBar = await until(() => ptext('[data-testid="phone-share-bar"]'), 10_000)
  await phone.screenshot({ path: path.join(OUT, 'l4-phone-bar.png') })
  record('L4', 'the phone shows what it shares on every page, with Stop', /shared with your computer/.test(phoneBar ?? '') && !!(await phone.$('[data-testid="phone-share-bar-stop"]')), `"${phoneBar}"`)

  /* ---------------------------------------------------------------- L5 */
  const playedBefore = await phone.evaluate(() => window.__played.length)
  await click('[data-testid="phone-link-sound"]')
  const played = await until(() => phone.evaluate((n) => window.__played.slice(n).some((x) => x > 0)), 10_000)
  record('L5', 'the computer\'s test sound reaches the phone\'s speaker (an audio track from the computer is played)', !!played)

  /* ---------------------------------------------------------------- L6 */
  await pclick('[data-testid="phone-share-bar-stop"]')
  const endedText = await until(() => ctext('[data-testid="phone-link-ended"]'), 15_000)
  const barGone = await until(async () => !(await page.$('[data-testid="phone-link-bar"]')) && !(await phone.$('[data-testid="phone-share-bar"]')), 5000)
  record('L6', 'the phone stops: the computer says so at once; neither side shows a link any more', /phone stopped sharing/.test(endedText ?? '') && !!barGone, `"${endedText}"`)

  /* ---------------------------------------------------------------- L7 */
  await phone.evaluate(() => { location.hash = '#u-phonesync' })
  await click('[data-testid="phone-link-start"]')
  const code2 = (await until(() => ctext('[data-testid="phone-link-code"]'), 15_000) ?? '').replace(/\s/g, '')
  await phone.waitForSelector('[data-testid="phone-share-code"]', { timeout: 15_000 })
  await phone.type('[data-testid="phone-share-code"]', code2)
  await pclick('[data-testid="phone-share-allow"]')
  const connected2 = await until(() => page.evaluate(() => document.querySelector('[data-testid="phone-link-live"]')?.getAttribute('data-phase') === 'connected'), 45_000)
  await until(() => page.$('[data-testid="phone-link-bar-end"]'), 5000)
  await click('[data-testid="phone-link-bar-end"]')
  const phoneEnded = await until(() => ptext('[data-testid="phone-share-ended"]'), 30_000)
  record('L7', 'linked again by typing the code; ended on the computer: the phone says so', !!connected2 && /computer ended the link/.test(phoneEnded ?? ''), `"${phoneEnded}"`)

  /* ---------------------------------------------------------------- L8 */
  await ctx.clearPermissionOverrides()
  await ctx.overridePermissions(listening.url, ['geolocation'])
  // a refusal answered by the browser: camera and microphone are not granted (Chrome headless refuses the question)
  await phone.evaluate(() => {
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (c) => { if (c?.video || c?.audio) throw new DOMException('Permission denied', 'NotAllowedError'); return orig(c) }
  })
  await click('[data-testid="phone-link-start"]')
  const code3 = (await until(() => ctext('[data-testid="phone-link-code"]'), 15_000) ?? '').replace(/\s/g, '')
  await phone.type('[data-testid="phone-share-code"]', code3)
  await pclick('[data-testid="phone-share-allow"]')
  const refusedOnPhone = await until(async () => { const t = await ptext('[data-testid="phone-share-live"]'); return t && /refused on this phone/.test(t) ? t : null }, 20_000)
  const toldComputer = await until(async () => { const t = await ctext('[data-testid="phone-link-live"]'); return t && /could not share its camera/.test(t) && /51\.5007/.test(t) ? t : null }, 45_000)
  await page.screenshot({ path: path.join(OUT, 'l8-computer-refused.png') })
  await phone.screenshot({ path: path.join(OUT, 'l8-phone-refused.png') })
  record('L8', 'the phone refuses its camera and microphone: the phone says so per device, the computer says what is missing, the location still comes',
    !!refusedOnPhone && !!toldComputer, `phone: "${refusedOnPhone?.slice(0, 120)}"`)
  await click('[data-testid="phone-link-end"]').catch(() => {})

  /* ---------------------------------------------------------------- L9 */
  record('L9', 'no page error on either side', errors.length === 0 && phoneErrors.length === 0, [...errors, ...phoneErrors].slice(0, 3).join(' | '))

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
