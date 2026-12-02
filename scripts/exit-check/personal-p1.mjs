#!/usr/bin/env node
/**
 * Appbuilder Personal, package P1 exit checks (docs/plan/personal-spec.md section 13) in a REAL Electron against a
 * REAL server, a REAL licence service (in this process, its own database, a signing key made for this run) and the
 * production build. DEVELOPER TOOL (sandbox values only), not part of the product. Re-runnable.
 *
 *   npm run build
 *   node scripts/exit-check/personal-p1.mjs
 *
 *  1.  the shell opens a window that shows the portal served by a server it started on a free loopback port; quitting
 *      the shell stops the server (1b); a shell that is killed takes the server with it, and the next start works (1c);
 *  2.  a second start with the same user-data folder ends at once and starts no second server;
 *  3.  not activated: only the activation screen; the server refuses everything else; a licence that is not a Personal
 *      licence is refused on the screen; a Free licence activates and the product opens;
 *  4.  the one-person navigation, no mode switch, environment picker or chat button; every entry opens;
 *  5.  Free: cloud routes and consent refused by the server; Settings > Edition shows the limits; a table beyond the
 *      limit is refused;
 *  6.  the licence is upgraded to Super Hero at the licence service; "Check now" shows it; the Cloud entry appears;
 *      each cloud route is refused until its switch is clicked, and again after it is clicked off;
 *  7.  the window refuses to navigate to another origin and refuses a new window to another origin (recorded as a
 *      link for the system browser; in test mode nothing is opened).
 * The weekly lapse (read-only after 7 days without the licence service) is server/core/personal/personal.integration.test.ts.
 *
 * The windows are placed off the screen (APPBUILDER_DESKTOP_TEST=1). The user-data folder and workspace are under
 * OUT. The administrator's password is generated at each run and kept in memory only.
 *
 * Settings: EXIT_DB_HOST (127.0.0.1), EXIT_DB_PORT (5435), EXIT_DB_USER (abdev), EXIT_DB_PASSWORD (abdev-sandbox-only),
 * EXIT_DB_NAME (appbuilder_exit_personal; the licence service uses <name>_lic), EXIT_MAINT_DB (appbuilder_test),
 * OUT (.sandbox/personal-p1), PUPPETEER_CORE, KEEP.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personal' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-p1'))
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
  log(`Appbuilder Personal P1 exit check: database ${DB.database}, Electron ${electronExe}`)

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

  /* ---------------------------------------------------------------- 4. the one-person navigation */
  const shellInfo = await page.evaluate(() => {
    const q = (s) => document.querySelector(s)
    const rootEl = q('[data-testid="portal-root"]')
    return {
      product: rootEl?.getAttribute('data-product'), edition: rootEl?.getAttribute('data-edition'),
      nav: [...document.querySelectorAll('[data-testid="personal-nav"] button[data-testid^="nav-"]')].map((b) => b.querySelector('span')?.textContent?.trim()),
      modeSwitch: !!q('[data-testid="mode-switch"]'), devNav: !!q('[data-testid="dev-nav"]'), userNav: !!q('[data-testid="user-nav"]'),
      chat: !!q('[data-testid="chat-button"]'), env: !!q('[data-testid="env-picker"]'),
      brand: document.querySelector('header button[aria-label="Appbuilder home"]')?.textContent?.trim(), badge: q('[data-testid="edition-badge"]')?.textContent?.trim(),
      text: document.body.innerText,
    }
  })
  const wantNav = ['Home', 'Tasks', 'Notes', 'Whiteboards', 'Clipboard', 'Browser', 'Assistant', 'Apps', 'Tables', 'Data model', 'Automations', 'Connections', 'Dashboards', 'Print templates', 'Templates', 'Marketplace', 'Community', 'Phone', 'Backups', 'Help & feedback']
  const navOk = JSON.stringify(shellInfo.nav) === JSON.stringify(wantNav)
  const none = !shellInfo.modeSwitch && !shellInfo.devNav && !shellInfo.userNav && !/Security roles|Dev mode|User mode|Approvals|Mentions/.test(shellInfo.text)
  // every entry opens without an error boundary
  const broken = []
  for (const label of wantNav) {
    await page.evaluate((l) => { [...document.querySelectorAll('[data-testid="personal-nav"] button')].find((b) => b.querySelector('span')?.textContent?.trim() === l)?.click() }, label)
    await sleep(400)
    const bad = await page.evaluate(() => !document.querySelector('[data-testid="personal-nav"]') || !!document.querySelector('[data-testid^="error-boundary"]') || /Something went wrong/i.test(document.body.innerText))
    if (bad) broken.push(label)
  }
  await page.screenshot({ path: path.join(OUT, 'personal-shell.png') })
  // Home counts the person's own tables, as the Free limit does (not the built-in system tables)
  const ws = (await inPage('GET', '/workspace')).data
  const ownTables = (ws?.tables ?? []).filter((t) => !t.system).length
  const allTables = (ws?.tables ?? []).length
  await page.evaluate(() => { [...document.querySelectorAll('[data-testid="personal-nav"] button')].find((b) => b.querySelector('span')?.textContent?.trim() === 'Home')?.click() })
  const homeLine = await page.waitForSelector('[data-testid="page-home"] p', { timeout: 20_000 }).then((el) => el.evaluate((n) => n.textContent)).catch(() => '')
  const homeCount = Number(/(\d+) tables?\./.exec(homeLine ?? '')?.[1] ?? -1)
  record('4b', 'Home counts the person\'s own tables (the number the Free limit counts), not the built-in ones', homeCount === ownTables && ownTables < allTables, `Home says "${homeLine}"; own tables ${ownTables}, with the built-in ones ${allTables}`)
  record(4, 'the one-person navigation, Free edition, no mode switch / environment picker / chat button', shellInfo.product === 'personal' && shellInfo.edition === 'free' && navOk && none && !shellInfo.chat && !shellInfo.env && shellInfo.brand === 'PA Studio' && shellInfo.badge === 'Free' && broken.length === 0 && errors.length === 0,
    `nav ${navOk ? 'as specified' : JSON.stringify(shellInfo.nav)}; brand "${shellInfo.brand}", badge "${shellInfo.badge}"; broken pages: ${broken.join(', ') || 'none'}; page errors: ${errors.length}`)

  /* ---------------------------------------------------------------- 5. Free: no cloud, limits */
  const cloudNow = async () => {
    const out = []
    for (const f of ['flows', 'sync', 'backup']) { const r = await inPage('GET', `/personal/cloud/${f}/status`); out.push(r.status === 200 ? '200' : `${r.status} ${r.data?.error?.code ?? ''}`.trim()) }
    return out.join(' | ')
  }
  const freeCloud = await cloudNow()
  const consent = await inPage('PUT', '/personal/cloud-consent', { feature: 'sync', granted: true })
  await page.evaluate(() => { location.hash = '#settings-edition' })
  await page.waitForSelector('[data-testid="edition-section"]', { timeout: 20_000 })
  const ed = await page.evaluate(() => ({
    name: document.querySelector('[data-testid="edition-name"]')?.textContent,
    tables: document.querySelector('[data-testid="edition-tables"]')?.textContent,
    flows: document.querySelector('[data-testid="edition-flows"]')?.textContent,
    switches: [...document.querySelectorAll('[data-testid$="-switch"]')].map((s) => `${s.getAttribute('aria-checked')}/${s.hasAttribute('disabled') || s.getAttribute('data-disabled') !== null}`),
    rows: [...document.querySelectorAll('[data-testid^="cloud-"][data-available]')].map((r) => r.getAttribute('data-available')),
  }))
  await page.screenshot({ path: path.join(OUT, 'personal-edition-free.png') })
  // tables up to the limit, then refused by the server
  const tableResults = []
  for (let i = 0; i < 30; i++) { const r = await inPage('POST', '/tables', { displayName: `Exit ${i}`, name: `ExitT${i}`, columns: [{ displayName: 'Title', type: 'text' }] }); tableResults.push(r.status === 200 ? '200' : `${r.status} ${r.data?.error?.code ?? ''}`.trim()) }
  const firstRefusal = tableResults.findIndex((x) => x !== '200')
  const limitOk = firstRefusal > 0 && tableResults.slice(firstRefusal).every((x) => x === '403 limit_reached')
  record(5, 'Free: cloud routes and consent refused by the server; Settings > Edition shows the limits; a table beyond the limit is refused',
    freeCloud === '403 edition_required | 403 edition_required | 403 edition_required' && consent.status === 403 && consent.data?.error?.code === 'edition_required' && ed.name === 'Free' && /25 tables/.test(ed.tables ?? '') && /10 automations/.test(ed.flows ?? '') && ed.switches.length === 3 && ed.switches.every((s) => s === 'false/true') && ed.rows.every((r) => r === 'false') && limitOk,
    `cloud: ${freeCloud}; consent: ${consent.status} ${consent.data?.error?.code}; edition "${ed.name}", ${ed.tables}, ${ed.flows}; switches ${ed.switches.join(' ')}; creating tables: ${firstRefusal} created, then ${[...new Set(tableResults.slice(firstRefusal))].join(", ")}`)

  /* ---------------------------------------------------------------- 6. upgrade to Super Hero; consent per feature, by clicking */
  await cli('plan', 'set', LIC.person.id, 'personal-superhero')
  await click('[data-testid="edition-check"]')
  const superShell = !!(await page.waitForSelector('[data-testid="portal-root"][data-edition="superhero"]', { timeout: 60_000 }).catch(() => null))
  const sh = await page.evaluate(() => ({
    badge: document.querySelector('[data-testid="edition-badge"]')?.textContent?.trim(),
    cloudEntry: !!document.querySelector('[data-testid="personal-nav"] [data-testid="nav-cloud"]'),
  }))
  const tableAfter = await inPage('POST', '/tables', { displayName: 'After upgrade', name: 'ExitAfter', columns: [{ displayName: 'Title', type: 'text' }] })
  const before = await cloudNow()
  await page.evaluate(() => { location.hash = '#settings-edition' })
  await page.waitForSelector('[data-testid="edition-section"][data-edition="superhero"]', { timeout: 20_000 })
  const market = await page.evaluate(() => document.querySelector('[data-testid="edition-marketplace"]')?.textContent)
  await click('[data-testid="cloud-sync-switch"]')
  const sinceShown = !!(await page.waitForSelector('[data-testid="cloud-sync-since"]', { timeout: 20_000 }).catch(() => null))
  const withSync = await cloudNow()
  await click('[data-testid="cloud-sync-switch"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="cloud-sync-since"]'), { timeout: 20_000 }).catch(() => {})
  const withdrawn = await cloudNow()
  await page.screenshot({ path: path.join(OUT, 'personal-edition-superhero.png') })
  const need = '403 cloud_consent_required'
  record(6, 'upgrade to Super Hero at the licence service shows after "Check now": no table limit, the Cloud entry, each cloud feature only after its own consent',
    superShell && sh.badge === 'Super Hero' && sh.cloudEntry && tableAfter.status === 200 && /10% off/.test(market ?? '') && before === `${need} | ${need} | ${need}` && sinceShown && withSync === `${need} | 200 | ${need}` && withdrawn === before,
    `badge "${sh.badge}", Cloud entry ${sh.cloudEntry}; a table now: ${tableAfter.status}; marketplace line "${market}"; before: ${before}; after clicking Cloud sync: ${withSync}; after clicking it off: ${withdrawn}`)

  /* ---------------------------------------------------------------- 7. the window stays on its origin */
  await page.evaluate(() => { location.hash = '#home' })
  const targetsBefore = (await browser.pages()).length
  await page.evaluate(() => { try { location.href = 'https://example.com/leave' } catch { /* refused */ } })
  await sleep(1200)
  await page.evaluate(() => { window.open('https://example.com/popup') })
  await page.evaluate(() => { const a = document.createElement('a'); a.href = 'file:///C:/Windows/win.ini'; a.target = '_blank'; document.body.append(a); a.click(); a.remove() })
  await sleep(1200)
  const after = { url: page.url(), pages: (await browser.pages()).map((p) => p.url()), ext: readState()?.external ?? [] }
  const stayed = after.url.startsWith(origin) && after.pages.length === targetsBefore && after.pages.every((u) => u.startsWith(origin) || u.startsWith('devtools://'))
  record(7, 'the window refuses another origin and a new window to another origin', stayed && after.ext.includes('https://example.com/leave') && after.ext.includes('https://example.com/popup') && !after.ext.some((u) => u.startsWith('file:')),
    `still at ${after.url}; windows ${after.pages.length}; handed to the system browser (recorded only): ${after.ext.join(', ') || 'nothing'}`)

  /* ---------------------------------------------------------------- 2. a second start */
  const second = launch(await freePort())
  const secondCode = await Promise.race([second.exited, sleep(30_000).then(() => 'timeout')])
  if (secondCode === 'timeout') second.child.kill()
  const s2 = readState()
  record(2, 'a second start ends at once and starts no second server', secondCode === 0 && s2?.serverPid === state.serverPid && s2?.origin === origin && s2.external.includes('second-instance') && pidAlive(state.serverPid),
    `second shell exit code ${secondCode}; server pid still ${s2?.serverPid}; first shell told: ${s2?.external.includes('second-instance')}`)

  /* ---------------------------------------------------------------- 1b. quitting stops the server; 1c. a killed shell takes it along */
  const cdp = await browser.target().createCDPSession()
  await cdp.send('Browser.close').catch(() => {})
  const quitCode = await Promise.race([shell.exited, sleep(30_000).then(() => 'timeout')])
  const serverGone = !!(await until(async () => !pidAlive(state.serverPid) && !(await portOpen(port)), 15_000))
  const cleanStop = /shutdown message: shutting down/.test(shell.output())
  record('1b', 'quitting the shell stops the server cleanly (no process left, port closed)', quitCode !== 'timeout' && serverGone && cleanStop, `shell exit ${quitCode}; server process ${pidAlive(state.serverPid) ? 'ALIVE' : 'gone'}; clean shutdown logged: ${cleanStop}`)
  shell = null

  const dp3 = await freePort()
  const third = launch(dp3)
  shell = third
  fs.rmSync(stateFile, { force: true })
  const st3 = await until(() => { const s = readState(); return s?.origin && s.serverPid ? s : null }, 90_000)
  if (!st3 || st3.error) throw new Error(`The shell did not start again: ${st3?.error ?? 'no state file'}\n${third.output().slice(-1500)}`)
  const b3 = await connect(dp3)
  const p3 = await portalPage(b3, st3.origin)
  if (!p3) throw new Error(`No window on ${st3.origin} after the restart (the shell says: ${readState()?.error ?? 'no error'}): ${(await b3.pages()).map((p) => decodeURIComponent(p.url()).replace(/<[^>]+>/g, ' ').slice(0, 400)).join(' | ')}\n${third.output().slice(-1500)}`)
  // still signed in (the session cookie lives in the shell's profile) and still activated (the workspace file)
  const back = !!(await p3.waitForSelector('[data-testid="portal-root"][data-edition="superhero"] [data-testid="personal-nav"]', { timeout: 60_000 }).catch(() => null))
  await b3.disconnect()
  third.child.kill('SIGKILL')
  await third.exited
  const gone3 = !!(await until(async () => !pidAlive(st3.serverPid) && !(await portOpen(Number(new URL(st3.origin).port))), 20_000))
  record('1c', 'a shell that is killed takes its server with it; the next start works, still signed in and activated', gone3 && st3.origin !== origin && back, `new port ${new URL(st3.origin).port}; signed in and Super Hero after restart: ${back}; server after the kill: ${gone3 ? 'gone' : 'ALIVE'}`)
  if (!gone3) { try { process.kill(st3.serverPid) } catch { /* gone */ } }
  shell = null
} catch (e) {
  code = 1
  console.error(`ERROR: ${e?.stack ?? e}`)
} finally {
  if (shell) { try { shell.child.kill('SIGKILL') } catch { /* gone */ } }
  const st = readState()
  if (st?.serverPid && pidAlive(st.serverPid)) { try { process.kill(st.serverPid) } catch { /* gone */ } }
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections() })
  await licDb?.close().catch(() => {})
  await sleep(500)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((e) => console.error(`drop: ${e.message}`))
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
const failed = results.filter((r) => !r.ok)
log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length ? `; FAILED: ${failed.map((r) => r.n).join(', ')}` : ''}. Report: ${path.join(OUT, 'report.json')}`)
process.exit(code || failed.length ? 1 : 0)
