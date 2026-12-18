#!/usr/bin/env node
/**
 * Appbuilder Personal, package P5 exit checks (the in-app browser; docs/plan/personal-spec.md section 13) in a REAL
 * Electron against a REAL server and licence service (in this process) and the production build. DEVELOPER TOOL.
 * Re-runnable.
 *
 *   npm run build
 *   node scripts/exit-check/personal-p5.mjs
 *
 * The web site the tabs visit is a small server of this script on this computer: NOTHING IS LOADED FROM THE INTERNET,
 * so no real site (WhatsApp Web, Instagram, a search site) is tried here. The site is reached as 127.0.0.1 and as
 * localhost, which a browser treats as two sites.
 *
 * After the same start as personal-p1.mjs (checks 1 and 3: the window, activation with a Free licence):
 *  B1. the Browser page opens without tabs; an address typed in the address bar opens a tab; the page is drawn in
 *      the page area of the window;
 *  B2. two profiles signed in to the same site with different accounts stay apart, also after the shell was closed
 *      and started again; clearing one profile signs only that one out;
 *  B3. a tab cannot open or call the shell's own server, gets nothing of the shell, and opens no files;
 *  B4. a download asks (recorded; the save dialog itself is not seen by a test) and nothing is saved by itself;
 *  B5. a page that opens a window gets a tab in its own profile;
 *  B6. a permission is asked once per site and profile, and the answer is kept;
 *  B7. the page text of a tab can be read for a normal profile and is refused for a social profile, in the shell;
 *      social accounts are added and opened on the Socials page, not the Browser page; removing a profile closes its tabs;
 *  B8. leaving the Browser page hides the tabs and coming back shows them; a thirteenth tab is refused; back works.
 *
 * Settings: as personal-p1.mjs (EXIT_DB_*, PUPPETEER_CORE, KEEP); OUT defaults to .sandbox/personal-p5; EXIT_DB_NAME to
 * appbuilder_exit_personal5.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personal5' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-p5'))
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
  log(`Appbuilder Personal P5 exit check: database ${DB.database}, Electron ${electronExe}`)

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

  /* ================================================================ package P5: the in-app browser */
  const requests = []
  page.on('request', (r) => requests.push(r.url()))
  const http = await import('node:http')
  /** the web site of this run: what each request brought (by its tag), and what pages reported back */
  const seen = {}
  const reports = {}
  const html = (title, body = '') => `<!doctype html><meta charset="utf-8"><title>${title}</title><body><h1>${title}</h1>${body}</body>`
  const site = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://site')
    const send = (body, headers = {}) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(body) }
    const cookie = req.headers.cookie ?? ''
    if (u.pathname === '/set') return send(html(`signed in as ${u.searchParams.get('v')}`), { 'Set-Cookie': `acct=${u.searchParams.get('v')}; Max-Age=86400; Path=/` })
    if (u.pathname === '/whoami') { seen[u.searchParams.get('tag')] = cookie; return send(html(`who ${u.searchParams.get('tag')}: ${cookie || 'nobody'}`)) }
    if (u.pathname === '/text') return send(html('A page to read', '<p>page text 4711</p>'))
    if (u.pathname === '/report') { reports[u.searchParams.get('k')] = u.searchParams.get('v'); return send('ok') }
    if (u.pathname === '/dl') return send('a,b\n1,2\n', { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="report.csv"' })
    if (u.pathname === '/open') return send(html('opener', `<script>window.open('/whoami?tag=popup')</script>`))
    if (u.pathname === '/perm') return send(html('asks', `<script>Notification.requestPermission().then((r) => fetch('/report?k=${u.searchParams.get('k')}&v=' + r))</script>`))
    if (u.pathname === '/probe') {
      const to = u.searchParams.get('to')
      return send(html('probe', `<script>
        const say = (k, v) => fetch('/report?k=' + k + '&v=' + encodeURIComponent(v))
        say('shell', typeof window.appbuilderDesktop + ',' + typeof window.require + ',' + typeof window.process)
        fetch(${JSON.stringify(to)} + '/api/v1/status', { mode: 'no-cors', credentials: 'include' }).then(() => say('fetch', 'reached'), () => say('fetch', 'blocked'))
        const i = new Image(); i.onload = () => say('image', 'reached'); i.onerror = () => say('image', 'blocked'); i.src = ${JSON.stringify(to)} + '/api/v1/clipboard/x/data'
        const f = document.createElement('iframe'); f.src = ${JSON.stringify(to)} + '/'; document.body.appendChild(f)
        try { const w = new WebSocket(${JSON.stringify(to)}.replace('http', 'ws') + '/api/v1/live'); w.onopen = () => say('socket', 'reached'); w.onerror = () => say('socket', 'blocked') } catch { say('socket', 'blocked') }
      </script>`))
    }
    res.writeHead(404)
    res.end('no')
  })
  await new Promise((r) => site.listen(0, '127.0.0.1', r))
  closers.push(() => new Promise((r) => { site.close(() => r()); site.closeAllConnections() }))
  const sitePort = site.address().port
  const SITE = `http://127.0.0.1:${sitePort}`
  const SITE2 = `http://localhost:${sitePort}`

  let win = { page, browser, shell }
  const call = (name, arg) => win.page.evaluate((n, a) => window.appbuilderDesktop.browser.call(n, a), name, arg ?? null)
  const bstate = async () => (await call('state')).state
  const blog = () => readState()?.browser ?? []
  /** the tab (of the state) once it shows this address and has finished loading */
  const tabAt = (part, ms = 30_000) => until(async () => (await bstate()).tabs.find((t) => t.url.includes(part) && !t.loading) ?? null, ms)
  const wclick = (sel) => win.page.evaluate((s) => document.querySelector(s).click(), sel)
  const wfill = (sel, value) => win.page.evaluate((s, v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, sel, value)
  const go = async (address) => { await wfill('[data-testid="browser-address"]', address); await wclick('[data-testid="browser-go"]') }
  const newTabIn = (profileId) => win.page.evaluate((p) => document.querySelector(`[data-testid="browser-new-tab"][data-profile="${p}"]`).click(), profileId)
  const openBrowserPage = async () => {
    await wclick('[data-testid="personal-nav"] [data-testid="nav-browser"]')
    await win.page.waitForSelector('[data-testid="browser-page"]', { timeout: 60_000 })
  }
  const shownProblem = () => win.page.evaluate(() => document.querySelector('[data-testid="browser-problem"]')?.textContent ?? '')

  /* ---------------------------------------------------------------- B1. the page, a tab from the address bar, drawn in the page area */
  await openBrowserPage()
  const s0 = await bstate()
  const emptyText = await win.page.evaluate(() => document.querySelector('[data-testid="browser-area"]')?.innerText ?? '')
  await go(`127.0.0.1:${sitePort}/text`)
  const t1 = await tabAt('/text')
  const strip1 = await until(async () => { const l = await win.page.evaluate(() => [...document.querySelectorAll('[data-testid="browser-tab"]')].map((e) => e.textContent.trim())); return l.length === 1 && l[0].includes('A page to read') ? l : null }, 15_000)
  const placed = await until(async () => {
    const s = await bstate()
    const r = await win.page.evaluate(() => { const b = document.querySelector('[data-testid="browser-area"]').getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) } })
    return s.shown && s.area && JSON.stringify(s.area) === JSON.stringify(r) ? r : null
  }, 15_000)
  const pic = t1 ? await call('test:picture', { tabId: t1.id }) : null
  const picBytes = pic?.base64 ? Buffer.from(pic.base64, 'base64') : Buffer.alloc(0)
  if (picBytes.length) fs.writeFileSync(path.join(OUT, 'p5-tab.png'), picBytes)
  // the size of the picture is in its header (PNG: width and height at bytes 16 and 20)
  const picSize = picBytes.length > 24 ? { w: picBytes.readUInt32BE(16), h: picBytes.readUInt32BE(20) } : null
  const addressShown = await win.page.evaluate(() => document.querySelector('[data-testid="browser-address"]').value)
  await win.page.screenshot({ path: path.join(OUT, 'p5-browser-page.png') })
  record('B1', 'the Browser page opens without tabs; an address typed in the address bar opens a tab; the page is drawn at the size of the page area',
    s0.tabs.length === 0 && s0.profiles.length === 1 && s0.profiles[0].name === 'Browsing' && /No tab is open/.test(emptyText) && !!t1 && t1.title === 'A page to read' && !!strip1 && !!placed && placed.width > 400 && placed.height > 200
      && !!picSize && picSize.w >= placed.width && picSize.h >= placed.height && picBytes.length > 2000 && addressShown === `${SITE}/text`,
    `before: ${s0.tabs.length} tabs, profiles: ${s0.profiles.map((p) => p.name).join(', ')}; tab "${t1?.title}" at ${t1?.url}; page area ${placed ? `${placed.width} x ${placed.height} at ${placed.x},${placed.y}` : 'NOT placed'}; picture of the tab ${picSize ? `${picSize.w} x ${picSize.h}` : 'none'} (${picBytes.length} bytes); address bar shows "${addressShown}"`)

  /* ---------------------------------------------------------------- B2. two profiles, two accounts, a restart */
  await wclick('[data-testid="browser-manage"]')
  await win.page.waitForSelector('[data-testid="browser-profiles"]', { timeout: 10_000 })
  await wfill('[data-testid="browser-profile-name"]', 'Second account')
  await wclick('[data-testid="browser-profile-add"]')
  const second = await until(async () => (await bstate()).profiles.find((p) => p.name === 'Second account') ?? null, 10_000)
  const hiddenWhileManaging = (await bstate()).shown === false
  await wclick('[data-testid="browser-manage"]')
  if (!second) throw new Error(`The profile was not added: ${await shownProblem()}`)
  /** opens an address in a new tab of a profile, through the page's own buttons; closes it again */
  const visit = async (profileId, address, part) => {
    await newTabIn(profileId)
    const fresh = await until(async () => { const s = await bstate(); const a = s.tabs.find((t) => t.id === s.activeTabId); return a && a.profileId === profileId && !a.url ? a : null }, 15_000)
    if (!fresh) throw new Error(`No new tab in ${profileId}`)
    await go(address)
    const t = await until(async () => { const s = await bstate(); const a = s.tabs.find((x) => x.id === s.activeTabId); return a && a.url.includes(part) && !a.loading ? a : null }, 30_000)
    if (!t) throw new Error(`The tab did not load ${address}: ${await shownProblem()}`)
    return t
  }
  const close = (t) => call('closeTab', { tabId: t.id })
  await close(await visit('browsing', `${SITE}/set?v=Asha`, '/set?v=Asha'))
  await close(await visit(second.id, `${SITE}/set?v=Bela`, '/set?v=Bela'))
  await close(await visit('browsing', `${SITE}/whoami?tag=a1`, 'tag=a1'))
  await close(await visit(second.id, `${SITE}/whoami?tag=b1`, 'tag=b1'))
  // the same site under its other name is another site: no cookie there
  await close(await visit('browsing', `${SITE2}/whoami?tag=other-site`, 'tag=other-site'))
  // close the shell and start it again
  const restart = async () => {
    const cdp0 = await win.browser.target().createCDPSession()
    await cdp0.send('Browser.close').catch(() => {})
    const ended = await Promise.race([win.shell.exited.then(() => true), sleep(60_000).then(() => false)])
    if (!ended) throw new Error('The shell did not end.')
    await until(() => !readState(), 10_000)
    const port2 = await freePort()
    shell = launch(port2)
    const st = await until(() => { const s = readState(); return s?.origin && s.serverPid ? s : null }, 90_000)
    if (!st || st.error) throw new Error(`The shell did not start again: ${st?.error ?? 'no state file'}\n${shell.output().slice(-2000)}`)
    const b2 = await connect(port2)
    const p2 = await portalPage(b2, st.origin)
    p2.on('pageerror', (e) => errors.push(String(e)))
    p2.on('request', (r) => requests.push(r.url()))
    win = { page: p2, browser: b2, shell }
    const r = await p2.evaluate(async (m, pw) => (await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'X-Appbuilder': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ email: m, password: pw }) })).status, ADMIN.email, ADMIN.password)
    if (r !== 200) throw new Error(`sign-in after the restart: ${r}`)
    await p2.reload({ waitUntil: 'domcontentloaded' })
    await p2.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 60_000 })
    return st.origin
  }
  const origin2 = await restart()
  await openBrowserPage()
  const afterRestart = await bstate()
  await close(await visit('browsing', `${SITE}/whoami?tag=a2`, 'tag=a2'))
  await close(await visit(second.id, `${SITE}/whoami?tag=b2`, 'tag=b2'))
  // clearing the second profile signs only that one out
  await wclick('[data-testid="browser-manage"]')
  await win.page.evaluate((id) => document.querySelector(`[data-testid="browser-profile"][data-profile="${id}"] [data-testid="browser-profile-clear"]`).click(), second.id)
  await win.page.waitForSelector('[data-testid="confirm-dialog"]', { timeout: 10_000 })
  await win.page.evaluate(() => { [...document.querySelectorAll('[data-testid="confirm-dialog"] button')].find((b) => b.textContent.trim() === 'Clear').click() })
  await sleep(1500)
  await wclick('[data-testid="browser-manage"]')
  await close(await visit(second.id, `${SITE}/whoami?tag=b3`, 'tag=b3'))
  await close(await visit('browsing', `${SITE}/whoami?tag=a3`, 'tag=a3'))
  record('B2', 'two profiles signed in to the same site with different accounts stay apart, also after the shell was closed and started again; clearing one profile signs only that one out',
    seen.a1 === 'acct=Asha' && seen.b1 === 'acct=Bela' && seen['other-site'] === '' && hiddenWhileManaging && afterRestart.profiles.map((p) => p.name).join() === 'Browsing,Second account' && afterRestart.tabs.length === 0
      && seen.a2 === 'acct=Asha' && seen.b2 === 'acct=Bela' && seen.b3 === '' && seen.a3 === 'acct=Asha',
    `before the restart: Browsing "${seen.a1}", Second account "${seen.b1}", the site under another name "${seen['other-site']}"; after: "${seen.a2}" and "${seen.b2}" (profiles kept: ${afterRestart.profiles.map((p) => p.name).join(', ')}); after clearing the second: "${seen.b3}", the first still "${seen.a3}"`)

  /* ---------------------------------------------------------------- B3. a tab and the shell's own server */
  const probeTab = await visit('browsing', `${SITE}/probe?to=${encodeURIComponent(origin2)}`, '/probe')
  await until(() => (reports.fetch && reports.image && reports.shell ? true : null), 15_000)
  await sleep(1500)
  // typed into the address bar: the server under each of its names, and a file
  const refusals = []
  for (const a of [origin2, `${origin2}/api/v1/status`, `localhost:${new URL(origin2).port}`, 'file:///C:/Windows/win.ini', 'javascript:alert(1)']) {
    await go(a)
    await sleep(600)
    refusals.push({ a, problem: await shownProblem(), url: (await bstate()).tabs.find((t) => t.id === probeTab.id)?.url ?? '' })
  }
  // asked of the shell directly, not through the page's own checks
  const direct = await call('newTab', { profileId: 'browsing', address: origin2 })
  // the portal's sign-in is not in any profile: the server on this device saw no request from a tab at all
  const refused3 = refusals.every((r) => /cannot be opened here|Only web addresses/.test(r.problem) && r.url.includes('/probe'))
  await close(probeTab)
  record('B3', 'a tab cannot open or call the shell\'s own server (page, fetch, image, frame, socket; by any of its names), gets nothing of the shell, and opens no files',
    reports.fetch === 'blocked' && reports.image === 'blocked' && reports.socket !== 'reached' && reports.shell === 'undefined,undefined,undefined' && refused3 && direct.ok === false,
    `from a page: fetch ${reports.fetch}, image ${reports.image}, socket ${reports.socket ?? 'no answer'}; the shell in the page (appbuilderDesktop, require, process): ${reports.shell}; typed addresses refused: ${refusals.filter((r) => r.problem).length} of ${refusals.length}; asked directly: ${direct.ok ? 'OPENED' : 'refused'}`)

  /* ---------------------------------------------------------------- B4. a download asks */
  const dlTab = await visit('browsing', `${SITE}/text`, '/text')
  const dlBefore = blog().filter((e) => e.kind === 'download').length
  await go(`${SITE}/dl`)
  const dl = await until(() => blog().filter((e) => e.kind === 'download')[dlBefore] ?? null, 15_000)
  await sleep(500)
  const dlState = (await bstate()).tabs.find((t) => t.id === dlTab.id)
  record('B4', 'a download is handed to the save dialog (recorded; the dialog itself is not seen by a test) and the tab stays on its page',
    !!dl && dl.fileName === 'report.csv' && dl.asks === true && dl.profile === 'browsing' && !!dlState && dlState.url.includes('/text'),
    `download seen: ${dl ? `${dl.fileName} from ${dl.url}` : 'none'}; the tab is still at ${dlState?.url}`)
  await close(dlTab)

  /* ---------------------------------------------------------------- B5. a page that opens a window gets a tab */
  const targetsBefore = (await win.browser.targets()).length
  // the window it opens becomes the shown tab at once, so this one is not waited for as the shown tab
  await newTabIn(second.id)
  await until(async () => { const s = await bstate(); const a = s.tabs.find((t) => t.id === s.activeTabId); return a && a.profileId === second.id && !a.url ? a : null }, 15_000)
  await go(`${SITE}/open`)
  const opener = await tabAt('/open')
  const popup = await tabAt('tag=popup', 15_000)
  const s5 = await bstate()
  const opened5 = blog().filter((e) => e.kind === 'window-open')
  record('B5', 'a page that opens a window gets a tab in its own profile, not a window of its own',
    !!popup && popup.profileId === second.id && s5.tabs.length === 2 && s5.activeTabId === popup.id && opened5.length === 1,
    `tabs: ${s5.tabs.length} (${s5.tabs.map((t) => t.title).join(' | ')}); the new one is in the profile of its opener: ${popup?.profileId === second.id}; shown: ${s5.activeTabId === popup?.id}; new views of the shell: ${(await win.browser.targets()).length - targetsBefore}`)
  if (popup) await close(popup)
  await close(opener)

  /* ---------------------------------------------------------------- B6. a permission is asked once */
  const permTab = await visit('browsing', `${SITE}/perm?k=perm1`, 'k=perm1')
  await until(() => reports.perm1 ?? null, 15_000)
  await go(`${SITE}/perm?k=perm2`)
  await tabAt('k=perm2')
  await until(() => reports.perm2 ?? null, 15_000)
  await close(permTab)
  // the same site in the other profile is asked on its own
  const permTab2 = await visit(second.id, `${SITE}/perm?k=perm3`, 'k=perm3')
  await until(() => reports.perm3 ?? null, 15_000)
  await close(permTab2)
  const asked = blog().filter((e) => e.kind === 'permission')
  const stored6 = JSON.parse(fs.readFileSync(path.join(userData, 'browser.json'), 'utf8')).permissions
  record('B6', 'a page asking for notifications: asked once per site and profile (the test answers no), the answer is kept, and the page gets it',
    reports.perm1 === 'denied' && reports.perm2 === 'denied' && reports.perm3 === 'denied' && asked.length === 2 && asked[0].profile === 'browsing' && asked[1].profile === second.id && asked.every((e) => e.permission === 'notifications' && e.answer === 'deny' && e.origin === SITE)
      && stored6[`browsing|${SITE}|notifications`] === 'deny' && stored6[`${second.id}|${SITE}|notifications`] === 'deny',
    `the page was told: ${reports.perm1}, ${reports.perm2}, ${reports.perm3}; questions asked: ${asked.length} (${asked.map((e) => e.profile === 'browsing' ? 'Browsing' : 'Second account').join(', ')}); kept in browser.json: ${Object.keys(stored6).length}`)

  /* ---------------------------------------------------------------- B7. reading a page; social profiles; removing a profile */
  // social accounts live on the Socials page
  await wclick('[data-testid="personal-nav"] [data-testid="nav-socials"]')
  await win.page.waitForSelector('[data-testid="socials-page"]', { timeout: 10_000 })
  await wclick('[data-testid="browser-manage"]')
  await wfill('[data-testid="browser-profile-name"]', 'Chat site')
  await wfill('[data-testid="browser-profile-home"]', `${SITE}/text`)
  await wclick('[data-testid="browser-profile-add"]')
  const social = await until(async () => (await bstate()).profiles.find((p) => p.name === 'Chat site') ?? null, 10_000)
  // a social account without its address is refused
  await wfill('[data-testid="browser-profile-name"]', 'No address')
  await wclick('[data-testid="browser-profile-add"]')
  await sleep(500)
  const noAddress = await shownProblem()
  await wclick('[data-testid="browser-manage"]')
  if (!social) throw new Error(`The social profile was not added: ${await shownProblem()}`)
  // its button on Socials opens its site
  await win.page.evaluate((id) => document.querySelector(`[data-testid="socials-network"][data-profile="${id}"]`).click(), social.id)
  const socialTab = await until(async () => (await bstate()).tabs.find((t) => t.profileId === social.id && t.url.includes('/text') && !t.loading) ?? null, 20_000)
  await wclick('[data-testid="personal-nav"] [data-testid="nav-browser"]')
  await win.page.waitForSelector('[data-testid="browser-page"]', { timeout: 10_000 })
  const socialOnBrowser = await win.page.evaluate((id) => !!document.querySelector(`[data-testid="browser-new-tab"][data-profile="${id}"], [data-testid="browser-tab"][data-profile="${id}"]`), social.id)
  const normalTab = await visit('browsing', `${SITE}/text`, '/text')
  const readNormal = await call('test:text', { tabId: normalTab.id })
  const readSocial = socialTab ? await call('test:text', { tabId: socialTab.id }) : null
  await wclick('[data-testid="personal-nav"] [data-testid="nav-socials"]')
  await win.page.waitForSelector('[data-testid="socials-page"]', { timeout: 10_000 })
  await wclick('[data-testid="browser-manage"]')
  await win.page.evaluate((id) => document.querySelector(`[data-testid="browser-profile"][data-profile="${id}"] [data-testid="browser-profile-remove"]`).click(), social.id)
  await win.page.waitForSelector('[data-testid="confirm-dialog"]', { timeout: 10_000 })
  await win.page.evaluate(() => { [...document.querySelectorAll('[data-testid="confirm-dialog"] button')].find((b) => b.textContent.trim() === 'Remove').click() })
  const s7 = await until(async () => { const s = await bstate(); return s.profiles.some((p) => p.id === social.id) ? null : s }, 15_000)
  const cannotRemoveDefault = await call('removeProfile', { profileId: 'browsing' })
  await wclick('[data-testid="browser-manage"]')
  await wclick('[data-testid="personal-nav"] [data-testid="nav-browser"]')
  await win.page.waitForSelector('[data-testid="browser-page"]', { timeout: 10_000 })
  record('B7', 'the text of a page can be read from a tab of a normal profile and is refused for a social profile, in the shell; removing a profile closes its tabs; "Browsing" cannot be removed',
    !!social && social.social === true && social.home === `${SITE}/text` && /needs the address/.test(noAddress) && !socialOnBrowser && !!socialTab && readNormal.ok === true && /page text 4711/.test(readNormal.text) && readSocial?.ok === false && /never read/.test(readSocial.problem ?? '') && !('text' in readSocial)
      && !!s7 && s7.tabs.length === 1 && s7.tabs[0].id === normalTab.id && cannotRemoveDefault.ok === false,
    `normal profile: ${readNormal.ok ? `read (${readNormal.text.replace(/\s+/g, ' ').slice(0, 40)})` : 'refused'}; social profile: ${readSocial?.ok ? 'READ' : `refused ("${readSocial?.problem}")`}; a social account without an address: "${noAddress}"; after removing it: ${s7?.profiles.length} profiles, ${s7?.tabs.length} tab`)

  /* ---------------------------------------------------------------- B8. leaving and coming back; the limit; back */
  await wclick('[data-testid="personal-nav"] [data-testid="nav-clipboard"]')
  await win.page.waitForSelector('[data-testid="clipboard-page"]', { timeout: 30_000 })
  const hiddenAway = await until(async () => ((await bstate()).shown === false ? true : null), 10_000)
  await openBrowserPage()
  const shownBack = await until(async () => { const s = await bstate(); return s.shown && s.tabs.length === 1 ? true : null }, 10_000)
  // a second page in the same tab, then back
  await go(`${SITE}/whoami?tag=second-page`)
  await tabAt('tag=second-page')
  const canBack = await until(async () => ((await bstate()).tabs[0].canGoBack ? true : null), 10_000)
  await wclick('[data-testid="browser-back"]')
  const wentBack = await tabAt('/text', 15_000)
  let openedMore = 0
  let refused13 = null
  for (let i = 0; i < 13; i++) {
    const r = await call('newTab', { profileId: 'browsing' })
    if (r.ok) openedMore++
    else { refused13 = r.problem; break }
  }
  const s8 = await bstate()
  const fullButtons = await until(() => win.page.evaluate(() => [...document.querySelectorAll('[data-testid="browser-new-tab"]')].every((b) => b.disabled)), 10_000)
  const outside = [...new Set(requests.filter((u) => !u.startsWith(origin) && !u.startsWith(origin2) && !u.startsWith('data:') && !u.startsWith('blob:')))]
  record('B8', 'leaving the Browser page hides the tabs and coming back shows them; back works; a thirteenth tab is refused; the portal window itself asked nothing outside this device',
    !!hiddenAway && !!shownBack && !!canBack && !!wentBack && s8.tabs.length === 12 && openedMore === 11 && /at most/.test(refused13 ?? '') && !!fullButtons && outside.length === 0 && errors.length === 0,
    `hidden on another page: ${!!hiddenAway}; shown again: ${!!shownBack}; back to ${wentBack?.url ?? 'nowhere'}; tabs ${s8.tabs.length}, one more: "${refused13}"; requests of the portal window to other places: ${outside.length ? outside.slice(0, 3).join(', ') : 'none'}; page errors: ${errors.length}${errors.length ? ' ' + errors.slice(0, 2).join(' | ') : ''}`)

  const cdp = await win.browser.target().createCDPSession()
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
  for (const c of closers) await c().catch(() => {})
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections() })
  await licDb?.close().catch(() => {})
  await sleep(500)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((e) => console.error(`drop: ${e.message}`))
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
const failed = results.filter((r) => !r.ok)
log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length ? `; FAILED: ${failed.map((r) => r.n).join(', ')}` : ''}. Report: ${path.join(OUT, 'report.json')}`)
process.exit(code || failed.length ? 1 : 0)
