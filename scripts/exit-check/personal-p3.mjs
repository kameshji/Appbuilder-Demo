#!/usr/bin/env node
/**
 * Appbuilder Personal, package P3 exit checks (whiteboards; docs/plan/personal-spec.md section 13) in a REAL Electron
 * against a REAL server and licence service (in this process) and the production build. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build
 *   node scripts/exit-check/personal-p3.mjs
 *
 * After the same start as personal-p1.mjs (checks 1 and 3: the window, activation with a Free licence):
 *  W1. a whiteboard made on the page, a rectangle drawn with the mouse, closed, opened again: the same scene;
 *  W2. the board saved "from another window" meanwhile (a save on the same version that does not come from this
 *      drawing page): this window says so and stops saving; the other save is not overwritten;
 *  W3. Free: at 3 whiteboards the page says so and the server refuses a fourth; rename and delete work;
 *  W4. while drawing and writing text, every request of the window goes to the server on this device (the fonts
 *      too), and the page's own policy had nothing to block.
 * Not here: a 5 MB image (server/core/whiteboards/whiteboards.integration.test.ts), backup and restore of boards.
 *
 * Settings: as personal-p1.mjs (EXIT_DB_*, PUPPETEER_CORE, KEEP); OUT defaults to .sandbox/personal-p3; EXIT_DB_NAME to
 * appbuilder_exit_personal3.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personal3' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-p3'))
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
  log(`Appbuilder Personal P3 exit check: database ${DB.database}, Electron ${electronExe}`)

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
    actShown && !lockedUi.portal && !lockedUi.nav && lockedApi.every((x) => x === '403 activation_required') && /not an Appbuilder Personal licence/.test(refusedText ?? '') && stillLocked && opened && stored.includes(LIC.person.id) && !stored.includes(LIC.person.key),
    `screen ${actShown}; API while locked: ${[...new Set(lockedApi)].join(', ')}; company licence: "${refusedText}"; opened after the Free licence: ${opened}; install key stored sealed: ${stored.length > 0 && !stored.includes(LIC.person.key)}`)
  if (!opened) throw new Error('The product did not open after activation.')

  /* ================================================================ package P3: whiteboards */
  // every request the window makes from here on: nothing may leave this device
  const requests = []
  const consoleLines = []
  page.on('request', (r) => requests.push(r.url()))
  page.on('console', (m) => { if (m.type() === 'error') consoleLines.push(m.text().slice(0, 200)) })
  /** the drawing page of a board is open and ready */
  const boardReady = async () => {
    try {
      await page.waitForSelector('[data-testid="whiteboard-page"] canvas.interactive', { timeout: 60_000 })
    } catch (e) {
      const seen = await page.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 200) })).catch((x) => ({ text: String(x) }))
      throw new Error(`The whiteboard did not open: ${e.message}\n  page: ${JSON.stringify(seen)}\n  console: ${consoleLines.slice(-6).join(' | ')}`)
    }
    await sleep(500)
  }
  const listReady = () => page.waitForSelector('[data-testid="whiteboards-page"]', { timeout: 60_000 })
  /** a rectangle drawn with the mouse, as a person would: the tool from the toolbar, then press, drag, release */
  const drawRect = async (dx = 0) => {
    await click('[data-testid="toolbar-rectangle"]')
    const box = await page.evaluate(() => { const r = document.querySelector('canvas.interactive').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })
    const x = box.x + box.w / 2 + dx, y = box.y + box.h / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    for (const [mx, my] of [[30, 20], [80, 50], [140, 90]]) { await page.mouse.move(x + mx, y + my); await sleep(60) }
    await page.mouse.up()
    await sleep(100)
  }
  const saveState = () => page.evaluate(() => { const p = document.querySelector('[data-testid="whiteboard-page"]'); return { state: p?.getAttribute('data-save-state'), version: Number(p?.getAttribute('data-version')), conflict: !!document.querySelector('[data-testid="whiteboard-conflict"]'), shown: document.querySelector('[data-testid="whiteboard-save-state"]')?.textContent } })
  const savedAt = (version) => until(async () => { const s = await saveState(); return s.state === 'saved' && s.version >= version ? s : null }, 20_000)

  /* ---------------------------------------------------------------- W1. create from the page, draw, close, reopen */
  await click('[data-testid="personal-nav"] [data-testid="nav-whiteboards"]')
  await listReady()
  const count0 = await page.evaluate(() => document.querySelector('[data-testid="whiteboards-count"]')?.textContent ?? '')
  await fill('[data-testid="whiteboard-new-name"]', 'Week plan')
  await click('[data-testid="whiteboard-new"]')
  await boardReady()
  const title = await page.evaluate(() => document.querySelector('[data-testid="whiteboard-title"]')?.textContent)
  const hidden = await page.evaluate(() => ({ library: [...document.querySelectorAll('.default-sidebar-trigger, .sidebar-trigger')].every((e) => e.offsetParent === null), embed: [...document.querySelectorAll('[data-testid="toolbar-embeddable"]')].every((e) => e.offsetParent === null) }))
  const boards1 = (await inPage('GET', '/whiteboards')).data.whiteboards
  const boardId = boards1[0]?.id
  await sleep(1500)
  const untouched = (await inPage('GET', `/whiteboards/${boardId}`)).data.version
  await drawRect()
  const s1 = await savedAt(2)
  const stored1 = (await inPage('GET', `/whiteboards/${boardId}`)).data
  await page.screenshot({ path: path.join(OUT, 'p3-drawn.png') })
  // back to the list, open it again
  await click('[data-testid="whiteboard-back"]')
  await listReady()
  await click('[data-testid="whiteboard-open-button"]')
  await boardReady()
  await sleep(2000)
  const s1b = await saveState()
  const stored1b = (await inPage('GET', `/whiteboards/${boardId}`)).data
  const el1 = stored1?.scene?.elements ?? []
  record('W1', 'a whiteboard made on the page, a rectangle drawn with the mouse, closed and opened again: the same scene, and opening saves nothing',
    /^0 of 3 whiteboards/.test(count0) && title === 'Week plan' && boards1.length === 1 && untouched === 1 && !!s1 && el1.length === 1 && el1[0].type === 'rectangle' && Math.round(el1[0].width) === 140 && Math.round(el1[0].height) === 90 && JSON.stringify(stored1b.scene) === JSON.stringify(stored1.scene) && stored1b.version === stored1.version && s1b.state === 'saved' && hidden.library && hidden.embed,
    `"${count0}"; opened untouched: version ${untouched}; after drawing: version ${stored1?.version}, ${el1.length} element(s) (${el1[0]?.type} ${Math.round(el1[0]?.width ?? 0)} x ${Math.round(el1[0]?.height ?? 0)}), shown "${s1?.shown}"; after reopening: version ${stored1b?.version}, scene identical: ${JSON.stringify(stored1b?.scene) === JSON.stringify(stored1?.scene)}; library and web embeds hidden: ${hidden.library && hidden.embed}`)

  /* ---------------------------------------------------------------- W2. changed in another window */
  // "another window": a save on the same version that does not come from this drawing page
  const otherScene = { elements: [{ id: 'other-window', type: 'ellipse', x: 10, y: 10, width: 50, height: 50, version: 1 }], appState: {}, files: {} }
  const other = await inPage('PUT', `/whiteboards/${boardId}`, { version: stored1b.version, scene: otherScene })
  await drawRect(180)
  const conflict = !!(await until(async () => ((await saveState()).conflict ? true : null), 20_000))
  await drawRect(-180)
  await sleep(2000)
  const after2 = (await inPage('GET', `/whiteboards/${boardId}`)).data
  const text2 = await page.evaluate(() => document.querySelector('[data-testid="whiteboard-conflict"]')?.textContent ?? '')
  await page.screenshot({ path: path.join(OUT, 'p3-conflict.png') })
  record('W2', 'the board saved from another window meanwhile: this window says so, stops saving, and the other save is not overwritten',
    other.status === 200 && conflict && /changed in another window/.test(text2) && after2.version === other.data.version && JSON.stringify(after2.scene.elements) === JSON.stringify(otherScene.elements),
    `other save: ${other.status} (version ${other.data?.version}); notice shown: ${conflict}; stored afterwards: version ${after2?.version}, ${after2?.scene?.elements?.[0]?.id}`)

  /* ---------------------------------------------------------------- W3. Free: the limit, rename, delete */
  await click('[data-testid="whiteboard-back"]')
  await listReady()
  for (const n of ['Second', 'Third']) {
    await fill('[data-testid="whiteboard-new-name"]', n)
    await click('[data-testid="whiteboard-new"]')
    await boardReady()
    await click('[data-testid="whiteboard-back"]')
    await listReady()
  }
  const full = await page.evaluate(() => ({
    count: document.querySelector('[data-testid="whiteboards-count"]')?.textContent ?? '', notice: document.querySelector('[data-testid="whiteboards-limit"]')?.textContent ?? '',
    disabled: document.querySelector('[data-testid="whiteboard-new-name"]')?.disabled === true,
  }))
  const fourth = await inPage('POST', '/whiteboards', { name: 'Fourth' })
  // rename the first in the list, then delete it through the confirmation
  await click('[data-testid="whiteboard-rename"]')
  await page.waitForSelector('[data-testid="whiteboard-rename-name"]', { timeout: 10_000 })
  await fill('[data-testid="whiteboard-rename-name"]', 'Renamed board')
  await click('[data-testid="whiteboard-rename-save"]')
  const renamed = !!(await until(async () => page.evaluate(() => [...document.querySelectorAll('[data-testid="whiteboard-open-button"]')].some((b) => b.textContent.includes('Renamed board'))), 15_000))
  await click('[data-testid="whiteboard-delete"]')
  await page.waitForSelector('[data-testid="confirm-dialog"]', { timeout: 10_000 })
  await page.evaluate(() => { [...document.querySelectorAll('[data-testid="confirm-dialog"] button')].find((b) => b.textContent.trim() === 'Delete').click() })
  const afterDelete = await until(async () => { const c = await page.evaluate(() => document.querySelector('[data-testid="whiteboards-count"]')?.textContent ?? ''); return /^2 of 3/.test(c) ? c : null }, 15_000)
  const left = (await inPage('GET', '/whiteboards')).data.whiteboards.map((b) => b.name)
  record('W3', 'Free: at 3 whiteboards the page says so and the server refuses a fourth; rename and delete work', /^3 of 3 whiteboards/.test(full.count) && /allows 3 whiteboards/.test(full.notice) && full.disabled && fourth.status === 403 && fourth.data?.error?.code === 'limit_reached' && renamed && !!afterDelete && left.length === 2 && !left.includes('Renamed board'),
    `"${full.count}"; new board field disabled: ${full.disabled}; a fourth by the API: ${fourth.status} ${fourth.data?.error?.code}; renamed: ${renamed}; after delete: "${afterDelete}" (${left.join(', ')})`)

  /* ---------------------------------------------------------------- W4. nothing leaves this device */
  // a board with text on it, so the hand-drawn font is needed too
  await click('[data-testid="whiteboard-open-button"]')
  await boardReady()
  await click('[data-testid="toolbar-text"]')
  const c4 = await page.evaluate(() => { const r = document.querySelector('canvas.interactive').getBoundingClientRect(); return { x: r.x + r.width / 3, y: r.y + r.height / 3 } })
  await page.mouse.click(c4.x, c4.y)
  await page.keyboard.type('Hello')
  await page.keyboard.press('Escape')
  await sleep(2500)
  const outside = [...new Set(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')))]
  const fonts = requests.filter((u) => u.startsWith(`${origin}/whiteboard/fonts/`)).length
  const cspErrors = consoleLines.filter((l) => /Content Security Policy/.test(l)).length
  record('W4', 'while drawing and writing, every request goes to the server on this device (the fonts too); nothing to the internet', outside.length === 0 && fonts > 0 && requests.length > 10 && errors.length === 0 && cspErrors === 0,
    `${requests.length} requests, ${fonts} for fonts from this device, to other places: ${outside.length ? outside.slice(0, 5).join(', ') : 'none'}; blocked by the page's policy: ${cspErrors}; page errors: ${errors.length}`)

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
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections() })
  await licDb?.close().catch(() => {})
  await sleep(500)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((e) => console.error(`drop: ${e.message}`))
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
const failed = results.filter((r) => !r.ok)
log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length ? `; FAILED: ${failed.map((r) => r.n).join(', ')}` : ''}. Report: ${path.join(OUT, 'report.json')}`)
process.exit(code || failed.length ? 1 : 0)
