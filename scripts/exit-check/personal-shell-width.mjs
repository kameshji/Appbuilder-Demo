#!/usr/bin/env node
/**
 * PA Studio's shell at every width, in the REAL Electron shell with the real server, a licence service of this run (Hero)
 * and a database of its own. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build
 *   EXIT_DB_PORT=5436 EXIT_DB_PASSWORD=... PUPPETEER_CORE=... node scripts/exit-check/personal-shell-width.mjs
 *
 *  W1. 768, 820 and 899 px (a small tablet upright, a narrow window): Home, Tasks, Notes, Community, Whiteboards and
 *      the Assistant are no wider than the window; the menu is a drawer behind the Menu button and opens;
 *  W2. 1440 px: the menu sits beside the page, no Menu button, nothing wider than the window;
 *  W3. 390 px (a phone): the Menu button and the drawer, nothing wider than the window;
 *  Z1. no console error in the whole run.
 *
 * Writes .sandbox/shell-width-check/*.png and prints PASS/FAIL lines. Ports 5433 and 5174 are never used.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import pg from 'pg'

const root = path.resolve(import.meta.dirname, '..', '..')
const E = process.env
const DB = { host: '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: 'appbuilder_exit_shellw' }
if ([5433, 5174].includes(DB.port)) throw new Error('That port belongs to the real install.')
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Build the app first (npm run build).')
const OUT = path.join(root, '.sandbox', 'shell-width-check')
const electronExe = createRequire(import.meta.url)('electron')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(E.PUPPETEER_CORE || path.join(root, '.sandbox', 'tools', 'shim'), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms, step = 300) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(step) } }
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
async function maint(sql) { const c = new pg.Client({ ...DB, database: 'postgres' }); await c.connect(); try { await c.query(sql) } finally { await c.end() } }
const results = []
const record = (id, ok, what, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}. ${what}  (${detail})`) }

let shell = null, licServer = null, licDb = null, browser = null
try {
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  for (const d of [DB.database, `${DB.database}_lic`]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }
  const KEY_PASS = `n-${randomBytes(12).toString('hex')}`
  const KEY = generateLicenceKey(KEY_PASS)
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${DB.user}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${DB.database}_lic` }
  const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Shell width', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
  const licKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', lic))[1]
  licServer = await listen(createHandler({ db: licDb, key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })
  const debugPort = await freePort()
  const userData = path.join(OUT, 'user-data')
  shell = spawn(electronExe, [path.join(root, 'desktop', 'main.mjs'), `--remote-debugging-port=${debugPort}`], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: path.join(OUT, 'workspace'),
      APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
      APPBUILDER_LICENCE_URL: `http://127.0.0.1:${licServer.address().port}`, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem },
  })
  let output = ''
  shell.stdout.on('data', (d) => { output += d })
  shell.stderr.on('data', (d) => { output += d })
  const state = await until(async () => { const s = JSON.parse(fs.readFileSync(path.join(userData, 'desktop-state.json'), 'utf8')); return s.origin && s.serverPid ? s : null }, 120_000, 1000)
  if (!state) throw new Error('The shell did not start.\n' + output.slice(-1500))
  browser = await until(async () => puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }), 30_000, 1000)
  const page = await until(async () => { for (const p of await browser.pages()) if ((await p.evaluate(() => location.href).catch(() => '')).startsWith(state.origin)) return p; return null }, 60_000, 1000)
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  const failed = []
  page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.request().method()} ${r.url().replace(/^.*\/api\/v1/, '')} ${r.status()}`) })
  await page.setViewport({ width: 1440, height: 900 })
  const api = (m, p, b) => page.evaluate(async (m, p, b) => { const r = await fetch('/api/v1' + p, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json() } catch {} return { status: r.status, data: d } }, m, p, b)
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(output)?.[1] ?? '').replace(/-/g, '')
  const admin = { name: 'Asha Verma', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  await api('POST', '/setup/admin', { setupCode, ...admin })
  await api('POST', '/auth/login', { email: admin.email, password: admin.password })
  const act = await api('POST', '/personal/activate', { licenceId: lic, installKey: licKey })
  if (act.status !== 200) throw new Error(`activate ${act.status} ${JSON.stringify(act.data)}`)
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
  /** what reaches past the right edge of the window: the page itself, the portal root, or an element (a table that scrolls inside itself, a drawer or a hidden element aside) */
  const wider = () => page.evaluate(() => {
    const out = []
    const W = window.innerWidth
    if (document.documentElement.scrollWidth > W + 1) out.push(`document ${document.documentElement.scrollWidth}`)
    const root = document.querySelector('[data-testid="portal-root"]')
    if (root && root.getBoundingClientRect().width > W + 1) out.push(`portal-root ${Math.round(root.getBoundingClientRect().width)}`)
    for (const e of document.querySelectorAll('[data-testid="portal-root"] *')) {
      const r = e.getBoundingClientRect()
      if (r.width && r.right > W + 1 && !e.closest('.overflow-x-auto, [data-slot="table-container"], nav') && getComputedStyle(e).position !== 'fixed') out.push(`${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? '#' + e.getAttribute('data-testid') : ''}:${Math.round(r.right)}`)
      if (out.length > 6) break
    }
    return out
  })
  const navShown = () => page.evaluate(() => { const n = document.querySelector('[data-testid="personal-nav"]'); if (!n) return 'none'; const r = n.getBoundingClientRect(); return r.width > 0 ? getComputedStyle(n).position : 'hidden' })
  const toggleShown = () => page.evaluate(() => { const b = document.querySelector('[data-testid="nav-toggle"]'); return !!b && b.getBoundingClientRect().width > 0 })
  const openPage = async (label) => {
    const ok = await page.evaluate((t) => { const e = [...document.querySelectorAll('[data-testid="personal-nav"] button')].find((x) => x.textContent?.trim() === t); e?.click(); return !!e }, label)
    await sleep(1500)
    return ok
  }
  const PAGES = ['Home', 'Tasks', 'Notes', 'Community', 'Whiteboards', 'Assistant']

  await page.setViewport({ width: 1440, height: 900 })
  await page.goto(state.origin + '/#home', { waitUntil: 'domcontentloaded' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="personal-nav"]', { timeout: 60_000 })
  await sleep(1500)

  /* W1 */
  const w1 = []
  for (const width of [768, 820, 899]) {
    await page.setViewport({ width, height: 1180 })
    await sleep(500)
    for (const label of PAGES) {
      const found = await openPage(label)
      const w = await wider()
      if (width === 820) await shot(`w1-820-${label.toLowerCase()}`)
      if (!found || w.length) w1.push(`${width} ${label}: ${found ? w.join(', ') : 'not in the menu'}`)
      await page.keyboard.press('Escape')
    }
    const nav = await navShown()
    const tog = await toggleShown()
    if (nav !== 'hidden' || !tog) w1.push(`${width}: menu ${nav}, Menu button ${tog}`)
    await page.click('[data-testid="nav-toggle"]').catch(() => {})
    await sleep(400)
    const open = await navShown()
    if (width === 820) await shot('w1-820-menu-open')
    if (open !== 'fixed') w1.push(`${width}: the drawer is ${open}`)
    await page.click('[data-testid="nav-toggle"]').catch(() => {})
    await sleep(300)
  }
  record('W1', !w1.length, '768-899 px: the six pages fit the window; the menu is a drawer behind the Menu button', w1.slice(0, 6).join(' | ') || 'all fit')

  /* W2 */
  await page.setViewport({ width: 1440, height: 900 })
  await openPage('Home')
  const w2 = { nav: await navShown(), tog: await toggleShown(), wide: await wider() }
  await shot('w2-1440-home')
  record('W2', w2.nav === 'static' && !w2.tog && !w2.wide.length, '1440 px: the menu beside the page, no Menu button', JSON.stringify(w2))

  /* W3 */
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await sleep(800)
  await openPage('Tasks')
  const w3 = { nav: await navShown(), tog: await toggleShown(), wide: await wider() }
  await shot('w3-390-tasks')
  record('W3', w3.nav === 'hidden' && w3.tog && !w3.wide.length, '390 px: the Menu button, the menu hidden, nothing wider than the window', JSON.stringify(w3))

  await page.setViewport({ width: 1440, height: 900 })
  // known and not of this page: the single-file build inlines the IBM Plex font as a data: URL, which the page's CSP refuses
  const known = (e) => /favicon|ResizeObserver loop|^Loading the font 'data:font\/woff2/.test(e)
  // a run with no community address: the Community page says "Not available in this copy" and its task list answers 403
  const knownFailed = (f) => f === 'GET /personal/community/tasks 403'
  const errs = [...errors.filter((e) => !known(e) && !/^Failed to load resource/.test(e)), ...failed.filter((f) => !knownFailed(f))]
  record('Z1', !errs.length, 'no console error in the whole run (the known font message aside)', errs.slice(0, 3).map((e) => e.slice(0, 160)).join(' | ') || `none (${errors.length - errs.length} known)`)
} finally {
  try { browser?.disconnect() } catch {}
  try { shell?.kill() } catch {}
  await new Promise((r) => (licServer ? licServer.close(() => r()) : r()))
  await licDb?.close().catch(() => {})
}
console.log(`${results.filter(Boolean).length} of ${results.length} checks passed.`)
process.exit(results.length && results.every(Boolean) ? 0 : 1)
