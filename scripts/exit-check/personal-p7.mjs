#!/usr/bin/env node
/**
 * Appbuilder Personal, package P7 exit checks (a paired phone that uses the workspace and never builds;
 * docs/plan/personal-spec.md section 13) with a REAL Electron as the computer and a SECOND BROWSER at phone size as
 * the phone, against a REAL server and licence service and the production build. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build
 *   node scripts/exit-check/personal-p7.mjs
 *
 * THE "PHONE" IS A DESKTOP BROWSER (Chrome or Edge, headless, 390 x 844, touch) on this same computer, and the phone
 * door listens on 127.0.0.1 only (APPBUILDER_PHONE_BIND), never on the network of the computer that runs the check.
 * That browser is started so that it accepts exactly this computer's certificate key and no other. So this checks
 * pairing, the phone door, the usage-only rule and the phone's pages; it does NOT check a real phone, the home
 * network, the firewall, or a phone app (none exists yet). The model of the assistant is a script, as in P6.
 *
 * After the same start as personal-p1.mjs (checks 1 and 3: the window, activation with a Free licence):
 *  H1. on the computer: phone access is off; switched on, the page shows the address and the certificate; "Add a
 *      phone" shows a code;
 *  H2. the phone, before pairing: the connect screen, no sign-in; the password sign-in and the setup do not exist
 *      through the phone door; a wrong code is refused;
 *  H3. the right code: the phone waits, the computer shows its name, Confirm there, and the phone is in;
 *  H4. the phone lists only what it can use; building is refused by the computer for the phone (tables, apps,
 *      automations, the assistant's settings, phone management) and still works for the person at the computer;
 *  H5. using: a text kept on the phone's Clipboard page is on the computer; Tasks and Notes open; an app from the
 *      home page opens;
 *  H6. the assistant on the phone: the chat only; a change waits for Approve on the phone and is then really there;
 *  H7. removed on the computer: the phone is out at its next request and is told to pair again.
 *  H8. the community on the phone (C7 part 1): the page opens at phone width and offers no joining; what stays on
 *      the computer is refused for the phone by the computer.
 *  H9. the same page with SAMPLE DATA answered inside the phone page (this check reaches no gateway): the phone's
 *      tabs, a conversation with a task and a shared template, nothing offered that stays on the computer.
 *
 * Settings: as personal-p1.mjs (EXIT_DB_*, PUPPETEER_CORE, KEEP) and CHROME_PATH; OUT defaults to .sandbox/personal-p7;
 * EXIT_DB_NAME to appbuilder_exit_personal7.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personal7' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-p7'))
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
  log(`Appbuilder Personal P7 exit check: database ${DB.database}, Electron ${electronExe}`)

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

  /* ================================================================ package P7: a paired phone */
  const requests = []
  page.on('request', (r7) => requests.push(r7.url()))
  const http = await import('node:http')
  const { X509Certificate, createHash } = await import('node:crypto')
  const { chromePath } = await import('./browser-env.mjs')
  // the scripted model of the assistant (as in personal-p6.mjs)
  const model = { script: [], seen: [] }
  const modelServer = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}
      model.seen.push({ path: req.url, body })
      const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
      if (req.url !== '/v1/chat/completions') return send(200, { data: [{ id: 'small-1' }] })
      const a = model.script.shift()
      if (!a) return send(500, { error: { message: 'the check has no more answers scripted' } })
      send(200, { choices: [{ message: { role: 'assistant', content: a.text ?? '', ...(a.calls ? { tool_calls: a.calls.map((c, i) => ({ id: c.id ?? `call_${model.seen.length}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) } }], usage: { prompt_tokens: 300, completion_tokens: 50 } })
    })
  })
  await new Promise((r7) => modelServer.listen(0, '127.0.0.1', r7))
  closers.push(() => new Promise((r7) => { modelServer.close(() => r7()); modelServer.closeAllConnections() }))
  const lastToolResult = () => model.seen.filter((r7) => r7.path === '/v1/chat/completions').at(-1).body.messages.filter((m) => m.role === 'tool').at(-1)?.content ?? ''
  const setModel = await inPage('PUT', '/assistant/settings', { provider: { kind: 'openai', baseUrl: `http://127.0.0.1:${modelServer.address().port}/v1` }, models: { small: { id: 'small-1' } } })
  if (setModel.status !== 200) throw new Error(`assistant settings: ${setModel.status}`)

  /* ---------------------------------------------------------------- H1. the computer: phone access, a code */
  await click('[data-testid="personal-nav"] [data-testid="nav-phonesync"]')
  await page.waitForSelector('[data-testid="phone-page"]', { timeout: 60_000 })
  const off1 = await page.evaluate(() => ({ on: document.querySelector('[data-testid="phone-access-switch"]').getAttribute('aria-checked'), pairing: !!document.querySelector('[data-testid="phone-pairing"]') }))
  const closedBefore = (await inPage('POST', '/devices/pairing', {})).status
  await click('[data-testid="phone-access-switch"]')
  const listening = await until(async () => (await inPage('GET', '/devices')).data.listening, 20_000)
  if (!listening) throw new Error('The phone door did not open.')
  const shownDoor = await until(() => page.evaluate(() => document.querySelector('[data-testid="phone-listening"]')?.textContent ?? null), 10_000)
  const certPem = fs.readFileSync(path.join(OUT, 'workspace', 'phone-cert.pem'), 'utf8')
  const cert = new X509Certificate(certPem)
  const fpOfFile = cert.fingerprint256.replace(/:/g, '').toLowerCase()
  const doorPort = Number(new URL(listening.url).port)
  // the door of this run is on this computer only
  const doorOnLan = lan ? await portOpen(doorPort, lan) : false
  /** asks for a code on the computer's page and reads it there */
  const newCode = async () => {
    await click('[data-testid="phone-add"]')
    const text = await until(() => page.evaluate(() => document.querySelector('[data-testid="phone-code"]')?.textContent ?? null), 10_000)
    await sleep(300)
    return (await page.evaluate(() => document.querySelector('[data-testid="phone-code"]')?.textContent ?? '')).replace(/\s/g, '') || String(text).replace(/\s/g, '')
  }
  const code1 = await newCode()
  const qr = await until(() => page.evaluate(() => { const i = document.querySelector('[data-testid="phone-qr"]'); return !!i && i.complete && i.naturalWidth > 0 }), 10_000)
  await page.screenshot({ path: path.join(OUT, 'p7-computer-code.png') })
  record('H1', 'on the computer: phone access is off at first; switched on, the page shows the address and the certificate of the phone door; "Add a phone" shows a code',
    off1.on === 'false' && !off1.pairing && closedBefore === 403 && /^https:\/\/127\.0\.0\.1:\d+$/.test(listening.url) && listening.fingerprint === fpOfFile && (shownDoor ?? '').includes(listening.url) && !doorOnLan && /^\d{8}$/.test(code1) && qr,
    `before: switch ${off1.on}, a code asked by the API: ${closedBefore}; door at ${listening.url}; certificate of the workspace file is the one announced: ${listening.fingerprint === fpOfFile}; door reachable on the LAN address ${lan ?? 'none'}: ${doorOnLan}; code shown: ${/^\d{8}$/.test(code1)}, with a QR code: ${qr}`)

  /* ---------------------------------------------------------------- the phone: a second browser that accepts only this certificate's key */
  const spki = createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64')
  const phoneBrowser = await puppeteer.launch({
    executablePath: chromePath(), headless: true, userDataDir: path.join(OUT, 'phone-profile'),
    args: [`--ignore-certificate-errors-spki-list=${spki}`, '--no-first-run', '--no-default-browser-check', '--window-size=390,844'],
  })
  closers.push(() => phoneBrowser.close())
  const phone = await phoneBrowser.newPage()
  await phone.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  const phoneErrors = []
  const phoneRequests = []
  phone.on('pageerror', (e) => phoneErrors.push(String(e)))
  phone.on('request', (r7) => phoneRequests.push(r7.url()))
  const pclick = (sel) => phone.evaluate((s) => document.querySelector(s).click(), sel)
  const pfill = (sel, value, proto = 'HTMLInputElement') => phone.evaluate((s, v, p) => {
    const el7 = document.querySelector(s)
    Object.getOwnPropertyDescriptor(window[p].prototype, 'value').set.call(el7, v)
    el7.dispatchEvent(new Event('input', { bubbles: true }))
  }, sel, value, proto)
  const pApi = (method, p, body) => phone.evaluate(async (m, pth, b) => {
    const r7 = await fetch('/api/v1' + pth, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    let data = null
    try { data = await r7.json() } catch { /* not JSON */ }
    return { status: r7.status, data }
  }, method, p, body)

  /* ---------------------------------------------------------------- H2. before pairing */
  await phone.goto(listening.url + '/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  const connect7 = !!(await phone.waitForSelector('[data-testid="phone-connect"]', { timeout: 60_000 }).catch(() => null))
  const noLogin = await phone.evaluate(() => ({ login: !!document.querySelector('input[type="password"]'), portal: !!document.querySelector('[data-testid="portal-root"]') }))
  const closed2 = []
  for (const [m, p, b] of [['POST', '/auth/login', { email: ADMIN.email, password: ADMIN.password }], ['POST', '/setup/admin', {}], ['GET', '/workspace'], ['GET', '/clipboard'], ['GET', '/devices']]) { const r7 = await pApi(m, p, b); closed2.push(`${m} ${p} ${r7.status}`) }
  // the realtime socket through the phone door, without a paired phone's session: cut off
  const socketBefore = await phone.evaluate(() => new Promise((resolve) => {
    const w = new WebSocket(location.origin.replace('https', 'wss') + '/api/v1/live')
    w.onopen = () => resolve('opened')
    w.onerror = () => resolve('refused')
    setTimeout(() => resolve('no answer'), 8000)
  }))
  const wrongCode = code1 === '00000000' ? '11111111' : '00000000'
  await pfill('[data-testid="phone-connect-code"]', wrongCode)
  await pfill('[data-testid="phone-connect-name"]', 'Asha\'s phone')
  await pclick('[data-testid="phone-connect-submit"]')
  const codeRefused = await until(() => phone.evaluate(() => document.querySelector('[data-testid="phone-connect-problem"]')?.textContent ?? null), 15_000)
  await phone.screenshot({ path: path.join(OUT, 'p7-phone-connect.png') })
  record('H2', 'the phone before pairing: the connect screen and no sign-in; the password sign-in, the setup and the workspace are closed through the phone door (also with the right password); a wrong code is refused',
    connect7 && !noLogin.login && !noLogin.portal && closed2.join(', ') === 'POST /auth/login 404, POST /setup/admin 404, GET /workspace 401, GET /clipboard 401, GET /devices 401' && socketBefore === 'refused' && /wrong or no longer valid/.test(codeRefused ?? ''),
    `connect screen: ${connect7}; a password field on it: ${noLogin.login}; ${closed2.join(', ')}; the realtime socket: ${socketBefore}; wrong code: "${codeRefused}"`)

  /* ---------------------------------------------------------------- H3. pairing */
  await pfill('[data-testid="phone-connect-code"]', `${code1.slice(0, 4)} ${code1.slice(4)}`)
  await pclick('[data-testid="phone-connect-submit"]')
  const waiting = !!(await phone.waitForSelector('[data-testid="phone-connect-waiting"]', { timeout: 15_000 }).catch(() => null))
  const stillOut = (await pApi('GET', '/clipboard')).status
  const pendingText = await until(() => page.evaluate(() => document.querySelector('[data-testid="phone-pending"]')?.textContent ?? null), 15_000)
  await page.screenshot({ path: path.join(OUT, 'p7-computer-confirm.png') })
  await click('[data-testid="phone-confirm"]')
  const inside = !!(await phone.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 60_000 }).catch(() => null))
  const session3 = (await pApi('GET', '/auth/session')).data
  const listed = await until(() => page.evaluate(() => { const d = [...document.querySelectorAll('[data-testid="phone-device"]')].map((e) => e.textContent); return d.length ? d : null }), 15_000)
  const storedOnPhone = await phone.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('appbuilder.personal.device') ?? '{}')).sort().join(','))
  record('H3', 'the right code: the phone waits and is still out; the computer shows its name; after Confirm there the phone is in, as the same person, marked as a phone',
    waiting && stillOut === 401 && /Asha's phone/.test(pendingText ?? '') && inside && session3?.device === true && session3.privileges.isMaker === false && session3.privileges.isAdmin === false && session3.user.email === ADMIN.email && !!listed && listed.length === 1 && /Asha's phone/.test(listed[0]) && storedOnPhone === 'deviceId,name,token',
    `waiting: ${waiting}, the workspace meanwhile: ${stillOut}; the computer asks about: "${(pendingText ?? '').slice(0, 60)}"; in after Confirm: ${inside}; session: device ${session3?.device}, maker ${session3?.privileges?.isMaker}, administrator ${session3?.privileges?.isAdmin}, ${session3?.user?.email === ADMIN.email ? 'the same person' : 'ANOTHER PERSON'}; listed on the computer: ${listed?.length ?? 0}`)

  /* ---------------------------------------------------------------- H4. use only */
  const phoneNav = await phone.evaluate(() => ({ items: [...document.querySelectorAll('[data-testid="personal-nav"] [data-testid^="nav-"]')].map((b) => b.textContent.trim()), modeSwitch: !!document.querySelector('[data-testid="mode-switch"]') }))
  const refusals = []
  for (const [m, p, b] of [
    ['POST', '/tables', { displayName: 'From the phone', columns: [{ displayName: 'A', type: 'text' }] }], ['POST', '/apps', { name: 'From the phone' }], ['POST', '/flows', { name: 'From the phone' }],
    ['PUT', '/assistant/settings', { budgets: { maxSteps: 3 } }], ['POST', '/assistant/skills', { name: 'X', description: 'd', instructions: 'i' }], ['PUT', '/devices/access', { on: false }], ['GET', '/devices'], ['POST', '/devices/pairing', {}],
  ]) { const r7 = await pApi(m, p, b); refusals.push({ what: `${m} ${p}`, status: r7.status, message: r7.data?.error?.message ?? '' }) }
  const afterPhone = await inPage('GET', '/workspace')
  // the person at the computer still builds
  const pcBuilds = await inPage('POST', '/tables', { displayName: 'From the computer', columns: [{ displayName: 'A', type: 'text' }] })
  await phone.screenshot({ path: path.join(OUT, 'p7-phone-home.png') })
  record('H4', 'the phone lists only what it can use; building and settings are refused by the computer for the phone, and still work for the person at the computer',
    phoneNav.items.join(', ') === 'Home, Tasks, Notes, Clipboard, Assistant, Community' && !phoneNav.modeSwitch && refusals.every((r7) => r7.status === 403 && /Building and settings are done on the computer/.test(r7.message)) && !JSON.stringify(afterPhone.data).includes('From the phone') && pcBuilds.status === 200,
    `menu on the phone: ${phoneNav.items.join(', ')}; refused: ${refusals.filter((r7) => r7.status === 403).length} of ${refusals.length} (${refusals.filter((r7) => r7.status !== 403).map((r7) => `${r7.what} -> ${r7.status}`).join(', ') || 'all'}); a table made by the phone exists: ${JSON.stringify(afterPhone.data).includes('From the phone')}; the computer made one: ${pcBuilds.status}`)

  /* ---------------------------------------------------------------- H5. using: clipboard, tasks, notes, an app */
  await pclick('[data-testid="personal-nav"] [data-testid="nav-clipboard"]')
  await phone.waitForSelector('[data-testid="clipboard-page"]', { timeout: 60_000 })
  const noCapture = await phone.evaluate(() => !document.querySelector('[data-testid="clipboard-capture"]'))
  const NOTE = `Typed on the phone ${randomBytes(3).toString('hex')}`
  await pfill('[data-testid="clipboard-text"]', NOTE, 'HTMLTextAreaElement')
  await pclick('[data-testid="clipboard-text-keep"]')
  const onPhone = await until(() => phone.evaluate((t) => [...document.querySelectorAll('[data-testid="clip-text"]')].some((e) => e.textContent === t), NOTE), 15_000)
  const onComputer = (await inPage('GET', '/clipboard')).data.clips.some((c) => c.text === NOTE)
  await phone.screenshot({ path: path.join(OUT, 'p7-phone-clipboard.png') })
  await pclick('[data-testid="personal-nav"] [data-testid="nav-tasks"]')
  const tasksOpen = !!(await phone.waitForSelector('[data-testid="tasks-page"]', { timeout: 30_000 }).catch(() => null))
  await pclick('[data-testid="personal-nav"] [data-testid="nav-notes"]')
  const notesOpen = !!(await phone.waitForSelector('[data-testid="notes-page"]', { timeout: 30_000 }).catch(() => null))
  await pclick('[data-testid="personal-nav"] [data-testid="nav-home"]')
  const card = await phone.waitForSelector('[data-testid^="launcher-open-"]', { timeout: 30_000 }).catch(() => null)
  const appId = card ? await card.evaluate((e) => e.getAttribute('data-testid').replace('launcher-open-', '')) : ''
  const appName = card ? await phone.evaluate((id) => (document.querySelector(`[data-testid="launcher-app-${id}"]`)?.innerText ?? '').split('\n').map((l) => l.trim()).find((l) => l && l !== 'Desktop' && l !== 'Phone') ?? '', appId) : ''
  if (card) await phone.evaluate((id) => document.querySelector(`[data-testid="launcher-open-${id}"]`).click(), appId)
  // the app runs: its pane is there and shows something of its own
  const appOpen = card ? !!(await until(() => phone.evaluate((id) => { const pane = document.querySelector(`[data-testid="tab-pane-${id}"]`); return !!pane && pane.getAttribute('aria-hidden') !== 'true' && pane.innerText.trim().length > 20 }, appId), 45_000)) : false
  await sleep(1500)
  const paused = await phone.evaluate(() => document.body.innerText.includes('Live updates paused'))
  await phone.screenshot({ path: path.join(OUT, 'p7-phone-app.png') })
  record('H5', 'using: a text kept on the phone\'s Clipboard page is on the computer; Tasks and Notes open; an app from the home page runs; live updates are not paused',
    noCapture && !!onPhone && onComputer && tasksOpen && notesOpen && !!card && appOpen && !paused && phoneErrors.length === 0,
    `kept on the phone: ${!!onPhone}, on the computer: ${onComputer}; no "Capture clipboard" on a phone: ${noCapture}; Tasks: ${tasksOpen}; Notes: ${notesOpen}; an app on the home page: ${card ? appName : 'NONE'}, runs: ${appOpen}; live updates shown as paused: ${paused}; errors on the phone's pages: ${phoneErrors.length}${phoneErrors.length ? ' ' + phoneErrors.slice(0, 2).join(' | ') : ''}`)

  /* ---------------------------------------------------------------- H8. the community on the phone (C7 part 1) */
  await phone.goto(listening.url + '/#u-community', { waitUntil: 'domcontentloaded' })
  const communityOpen = !!(await phone.waitForSelector('[data-testid="community-on-phone"]', { timeout: 30_000 }).catch(() => null))
  await sleep(800)
  const communityFacts = await phone.evaluate(() => ({
    wide: document.scrollingElement.scrollWidth - window.innerWidth,
    text: (document.querySelector('[data-testid="community-on-phone"]')?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 160),
    offersJoin: !!document.querySelector('[data-testid="community-join"]') || !!document.querySelector('[data-testid="community-join-form"]'),
  }))
  const notOnPhone = []
  for (const [m, pth, b] of [['POST', '/personal/community/join', { handle: 'from_phone', name: 'From Phone' }], ['POST', '/personal/community/circles', { name: 'From the phone' }], ['POST', '/personal/community/profile', { name: 'X Y' }], ['POST', '/personal/community/listings', { templateId: 'x' }]]) {
    const r8 = await pApi(m, pth, b); notOnPhone.push({ what: `${m} ${pth}`, status: r8.status })
  }
  const mayAsk = await pApi('GET', '/personal/community')
  await phone.screenshot({ path: path.join(OUT, 'p7-phone-community.png') })
  // The layout with something in it. This copy reaches no gateway, so the page's own requests for the community are
  // answered here with SAMPLE DATA (in this phone page only); the session is the real phone session.
  await phone.evaluate(() => {
    const real = window.fetch.bind(window)
    const iso = (m) => new Date(Date.now() - m * 60000).toISOString()
    const C = 'cnv_aaaaaaaaaaaaaaaaaaaaaaaa'
    const ravi = { handle: 'ravi_k', name: 'Ravi Kumar', headline: 'Billing apps' }
    const account = { id: 'acc_me', handle: 'asha_rao', name: 'Asha Rao', headline: 'Builds stock apps', status: 'active', createdAt: iso(9000) }
    const msgs = [
      { seq: 1, mine: false, sender: 'acc_r', text: 'Hello Asha, are you there?', at: iso(90), deleted: false, kind: 'text' },
      { seq: 2, mine: false, sender: 'acc_r', text: 'Task: Review the billing app', at: iso(60), deleted: false, kind: 'task', task: { title: 'Review the billing app', details: 'Before Friday, please', due: null, assignee: 'acc_me', status: 'open' } },
      { seq: 3, mine: false, sender: 'acc_r', text: 'Shared: Meeting notes', at: iso(10), deleted: false, kind: 'asset', asset: { name: 'Meeting notes', kind: 'note', description: 'How we run the weekly meeting', contains: ['Note'], bytes: 2400, package: 'pkg_aaaaaaaaaaaaaaaaaaaaaaaa' } },
    ]
    const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
    window.fetch = async (input, init = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url, location.origin)
      const i = url.pathname.indexOf('/personal/community')
      if (i < 0) return real(input, init)
      const p8 = url.pathname.slice(i + 19)
      const m8 = (init.method || 'GET').toUpperCase()
      if (p8 === '' || p8 === '/check') return J({ available: true, joined: true, account, profile: { photo: null, about: 'I build stock apps.', skills: ['inventory'], links: [], listed: true, visibility: { about: 'public', skills: 'public', links: 'connections' } }, pending: false, events: [{ seq: 1, kind: 'notice', ref: 'welcome', at: iso(9000) }], lastCheck: { at: iso(0), error: null } })
      if (p8 === '/connections') return J({ connections: [{ ...ravi, relation: 'connected' }], incoming: [], outgoing: [] })
      if (p8 === '/blocks') return J({ blocked: [] })
      if (p8 === '/circles') return J({ circles: [], invitations: [], requests: [], limits: { join: 3, own: 0, members: 0 } })
      if (p8 === '/tasks') return J({ tasks: [] })
      if (p8 === '/feed') return J({ posts: [], more: false })
      if (p8 === '/conversations' && m8 === 'GET') return J({ conversations: [{ id: C, with: ravi, open: true, unread: 1, lastSeq: 3, readSeq: 2, lastAt: iso(10), last: msgs[2] }] })
      if (p8 === '/conversations') return J({ conversation: { id: C, with: ravi, open: true, lastSeq: 3, readSeq: 2, locked: false } })
      if (/\/messages$/.test(p8) && m8 === 'GET') return J({ messages: msgs.filter((x) => x.seq > Number(url.searchParams.get('after') || 0)), more: false })
      if (/\/read$/.test(p8)) return J({ readSeq: 3 })
      return J({ error: { code: 'denied', message: 'On the phone you read and answer. This is done on the computer.' } }, 403)
    }
  })
  await phone.goto(listening.url + '/#u-tasks', { waitUntil: 'domcontentloaded' }).catch(() => undefined)
  await phone.evaluate(() => { location.hash = '#u-community' })
  const tabsThere = !!(await phone.waitForSelector('[data-testid="community-tab-messages"]', { timeout: 20_000 }).catch(() => null))
  await sleep(1200)
  const row = await phone.evaluate(() => [...document.querySelectorAll('[data-testid^="community-conversation-"], [data-testid^="conversation-row-"], [data-testid^="chat-row-"]')].length)
  await phone.evaluate(() => { const hit = [...document.querySelectorAll('[data-testid="community-on-phone"] button, [data-testid="community-on-phone"] [role="button"]')].find((b) => /Ravi Kumar/.test(b.textContent ?? '')); if (hit) hit.click() })
  await sleep(2500)
  const withData = await phone.evaluate(() => ({
    tabs: [...document.querySelectorAll('[data-testid^="community-tab-"]')].map((t) => t.textContent.replace(/[0-9]+/g, '').trim()),
    wide: document.scrollingElement.scrollWidth - window.innerWidth,
    notForPhone: ['community-tab-public', 'conversation-share', 'circle-new-open', 'profile-photo-change', 'community-leave'].filter((t) => document.querySelector(`[data-testid="${t}"]`)),
    task: !!document.querySelector('[data-testid^="task-card-"]'), asset: !!document.querySelector('[data-testid^="asset-card-"]'), take: !!document.querySelector('[data-testid^="asset-take-"]'),
    giveTask: !!document.querySelector('[data-testid="conversation-give-task"]'),
    text: (document.querySelector('[data-testid="community-on-phone"]')?.innerText ?? '').replace(/\s+/g, ' '),
  }))
  await phone.screenshot({ path: path.join(OUT, 'p7-phone-conversation.png') })
  record('H9', 'the community on the phone with sample data: the phone\'s tabs, a conversation with a task and a shared template at phone width; nothing that stays on the computer is offered',
    tabsThere && withData.tabs.join(', ') === 'Messages, Circles, Tasks, Feed, Find people, Connections, Notices, Profile' && withData.wide <= 1 && withData.notForPhone.length === 0 && withData.task && withData.asset && !withData.take && withData.giveTask && /Add it on the computer/.test(withData.text),
    `tabs: ${withData.tabs.join(', ')}; wider than the screen by ${withData.wide} px; offered though not for a phone: ${withData.notForPhone.join(', ') || 'nothing'}; task card: ${withData.task}; shared template card: ${withData.asset}, with "Add to my templates": ${withData.take}, says "Add it on the computer.": ${/Add it on the computer/.test(withData.text)}; "Give a task": ${withData.giveTask}; rows found before opening: ${row}`)
  record('H8', 'the community on the phone: the page opens at phone width without a sideways scroll and offers no joining; the computer refuses a phone what stays on the computer',
    communityOpen && communityFacts.wide <= 1 && !communityFacts.offersJoin && notOnPhone.every((r8) => r8.status === 403) && mayAsk.status === 200,
    `page open: ${communityOpen}; wider than the screen by ${communityFacts.wide} px; offers joining: ${communityFacts.offersJoin}; shows: "${communityFacts.text}"; refused: ${notOnPhone.filter((r8) => r8.status === 403).length} of ${notOnPhone.length}; reading the state: ${mayAsk.status}`)

  /* ---------------------------------------------------------------- H6. the assistant on the phone */
  await phone.goto(listening.url + '/#u-assistant', { waitUntil: 'domcontentloaded' })
  await phone.waitForSelector('[data-testid="assistant-page"]', { timeout: 60_000 })
  const tabsOnPhone = await phone.evaluate(() => !!document.querySelector('[role="radiogroup"][aria-label="Part of the assistant"]'))
  const pIdle = () => until(() => phone.evaluate(() => !document.querySelector('[data-testid="assistant-busy"]')), 60_000)
  model.script.push({ calls: [{ id: 'ptask', name: 'create_task', args: { subject: 'Buy stamps', priority: 'Normal' } }] })
  await pfill('[data-testid="assistant-text"]', 'Remind me to buy stamps', 'HTMLTextAreaElement')
  await pclick('[data-testid="assistant-send"]')
  const cardOnPhone = await until(() => phone.evaluate(() => document.querySelector('[data-testid="assistant-pending"]')?.innerText ?? null), 30_000)
  await phone.screenshot({ path: path.join(OUT, 'p7-phone-approve.png') })
  model.script.push({ text: 'Added to your tasks.' })
  await pclick('[data-testid="assistant-approve"]')
  await sleep(400)
  await pIdle()
  const answered = await until(() => phone.evaluate(() => [...document.querySelectorAll('[data-testid="assistant-entry"][data-kind="assistant"]')].some((e) => e.innerText.includes('Added to your tasks.'))), 20_000)
  model.script.push({ calls: [{ name: 'list_tasks', args: { status: 'all' } }] }, { text: 'checked' })
  const probe = await inPage('POST', '/assistant/chats', {})
  await inPage('POST', `/assistant/chats/${probe.data.id}/messages`, { text: 'list' })
  const tasksNow = lastToolResult()
  record('H6', 'the assistant on the phone: the chat only (no settings); a change waits for Approve on the phone and is then really there',
    !tabsOnPhone && /wants to: Create a task/.test(cardOnPhone ?? '') && /subject: Buy stamps/.test(cardOnPhone ?? '') && !!answered && tasksNow.includes('"subject":"Buy stamps"'),
    `settings tabs on the phone: ${tabsOnPhone}; asked on the phone: ${/wants to: Create a task/.test(cardOnPhone ?? '')}; answered after Approve: ${!!answered}; the task is in the workspace: ${tasksNow.includes('Buy stamps')}`)

  /* ---------------------------------------------------------------- H7. removed on the computer */
  await click('[data-testid="phone-remove"]')
  await page.waitForSelector('[data-testid="confirm-dialog"]', { timeout: 10_000 })
  await page.evaluate(() => { [...document.querySelectorAll('[data-testid="confirm-dialog"] button')].find((b) => b.textContent.trim() === 'Remove').click() })
  const gone = await until(async () => ((await inPage('GET', '/devices')).data.devices.length === 0 ? true : null), 15_000)
  const after7 = (await pApi('GET', '/clipboard')).status
  // the phone's page notices by itself (its live connection ends, its next request is refused); if it has not within a moment, it is opened again
  if (!(await phone.waitForSelector('[data-testid="phone-connect"]', { timeout: 8000 }).catch(() => null))) await phone.reload({ waitUntil: 'domcontentloaded' })
  const backAtConnect = !!(await phone.waitForSelector('[data-testid="phone-connect"][data-step="form"]', { timeout: 60_000 }).catch(() => null))
  const told = await until(() => phone.evaluate(() => document.querySelector('[data-testid="phone-connect-problem"]')?.textContent ?? null), 15_000)
  const forgotten = await phone.evaluate(() => localStorage.getItem('appbuilder.personal.device'))
  const outsidePhone = [...new Set(phoneRequests.filter((u) => !u.startsWith(listening.url) && !u.startsWith('data:') && !u.startsWith('blob:')))]
  const outside = [...new Set(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')))]
  record('H7', 'removed on the computer: the phone is out at its next request, is told to pair again and forgets its token; neither the phone nor the computer\'s window asked anything outside this device',
    !!gone && after7 === 401 && backAtConnect && /no longer paired/.test(told ?? '') && forgotten === null && outsidePhone.length === 0 && outside.length === 0 && errors.length === 0,
    `removed: ${!!gone}; the phone's next request: ${after7}; back at the connect screen: ${backAtConnect} ("${told}"); token still on the phone: ${forgotten !== null}; requests to other places: phone ${outsidePhone.length ? outsidePhone.slice(0, 3).join(', ') : 'none'}, computer ${outside.length ? outside.slice(0, 3).join(', ') : 'none'}; errors on the computer's page: ${errors.length}`)

  const cdp = await browser.target().createCDPSession()
  await cdp.send('Browser.close').catch(() => {})
  await Promise.race([shell.exited, sleep(30_000)])
  shell = null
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
