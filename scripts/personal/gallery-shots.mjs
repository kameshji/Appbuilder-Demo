#!/usr/bin/env node
/**
 * Screens for the PA Studio website's gallery: four small apps made the way a person makes them (a table from a CSV
 * file, then Home > Start with data > Create app), photographed while they run. In the REAL Electron shell against the
 * sandbox database and a licence service of this run (as scripts/exit-check/personal-p1.mjs). DEVELOPER TOOL.
 *
 *   npm run build
 *   EXIT_DB_PORT=5436 PUPPETEER_CORE=... node scripts/personal/gallery-shots.mjs
 *
 * Writes .sandbox/gallery/site/*.png (desktop 1440x900 and phone 390x844, double density); scripts/personal/site-crops.ps1
 * crops them into pastudio-site/assets/shot-*.jpg. The sample data is made up for the pictures.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import pg from 'pg'

const root = path.resolve(import.meta.dirname, '..', '..')
const E = process.env
const DB = { host: '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: 'appbuilder_exit_gallery' }
if ([5433, 5174].includes(DB.port)) throw new Error('That port belongs to the real install.')
const OUT = path.join(root, '.sandbox', 'gallery')
const ASSETS = path.join(root, 'pastudio-site', 'assets')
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

const APPS = [
  { file: 'gallery-clients', name: 'Client follow-ups', csv: 'Client,Company,Phone,Next step,Follow up on,Status,Deal value\nPriya Nair,Nair Interiors,98260 11223,Send revised quote,2026-11-25,Proposal,45000\nRohan Mehta,Mehta Traders,98930 44511,Call about delivery,2026-11-24,Active,120000\nSara Khan,Bloom Bakery,91790 22094,Demo of the order form,2026-11-27,Lead,18000\nAmit Joshi,Joshi Clinic,99260 77810,Collect signed contract,2026-11-23,Proposal,60000\nNeha Gupta,Gupta Exports,97520 63308,Quarterly review,2026-12-02,Active,95000\nVikram Rao,Rao Logistics,98270 50916,First meeting,2026-11-29,Lead,30000' },
  { file: 'gallery-stock', name: 'Stock and reorder', csv: 'Item,SKU,On hand,Reorder at,Supplier,Unit cost\nCotton thread 40s,TH-40,120,50,Shree Mills,18\nBrass buttons 15mm,BB-15,35,100,Gupta Hardware,4\nLabel tags,LT-01,800,300,PrintPoint,1.5\nCanvas roll 1m,CR-1M,14,20,Shree Mills,240\nZip 20cm,ZP-20,260,150,Gupta Hardware,9\nPacking boxes M,PB-M,48,60,BoxCo,22' },
  { file: 'gallery-service', name: 'Field service log', csv: 'Customer,Address,Job,Visit date,Technician,Status,Charge\nKapoor Residence,"12 MP Nagar, Bhopal",AC not cooling,2026-11-23,Imran,Scheduled,800\nSunrise Cafe,"4 New Market, Bhopal",Fridge service,2026-11-23,Deepak,In progress,1500\nVerma Clinic,"88 Arera Colony, Bhopal",Inverter check,2026-11-24,Imran,Scheduled,600\nGreen Valley School,"Kolar Road, Bhopal",Water purifier,2026-11-22,Deepak,Done,2200\nLake View Hotel,"VIP Road, Bhopal",Kitchen exhaust,2026-11-25,Ravi,Scheduled,3500' },
  { file: 'gallery-production', name: 'Production board', csv: 'Order,Product,Quantity,Stage,Due,Line\nPO-1041,Tote bag (canvas),300,Cutting,2026-11-28,Line 1\nPO-1042,Laptop sleeve,120,Stitching,2026-11-26,Line 2\nPO-1043,Apron,500,Packing,2026-11-24,Line 1\nPO-1044,Pouch set,240,Cutting,2026-12-01,Line 3\nPO-1045,Tote bag (printed),180,Quality check,2026-11-25,Line 2' },
]

let shell = null, licServer = null, licDb = null, browser = null
try {
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  for (const d of [DB.database, `${DB.database}_lic`]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }
  const KEY_PASS = `g-${randomBytes(12).toString('hex')}`
  const KEY = generateLicenceKey(KEY_PASS)
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${DB.user}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${DB.database}_lic` }
  const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Gallery', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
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
  await page.setViewport({ width: 1440, height: 900 })
  const api = (m, p, b) => page.evaluate(async (m, p, b) => { const r = await fetch('/api/v1' + p, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json() } catch {} return { status: r.status, data: d } }, m, p, b)
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(output)?.[1] ?? '').replace(/-/g, '')
  const admin = { name: 'Asha Verma', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  await api('POST', '/setup/admin', { setupCode, ...admin })
  await api('POST', '/auth/login', { email: admin.email, password: admin.password })
  const act = await api('POST', '/personal/activate', { licenceId: lic, installKey: licKey })
  if (act.status !== 200) throw new Error(`activate ${act.status} ${JSON.stringify(act.data)}`)
  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel)
  await page.goto(state.origin + '/', { waitUntil: 'domcontentloaded' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  if (!(await page.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 60_000 }).catch(() => null))) { await page.screenshot({ path: path.join(OUT, 'stuck.png') }); throw new Error('the portal did not open after activation') }
  // the first start is a short setup (docs/plan/pa-onboarding-smb.md): a services business that wants help with customers;
  // every other screen skipped, then Today
  if (await page.waitForSelector('[data-testid="welcome-setup"]', { timeout: 10_000 }).catch(() => null)) {
    await click('[data-testid="welcome-focus-customers"]')
    await click('[data-testid="welcome-next"]')
    await click('[data-testid="welcome-type-services"]')
    await click('[data-testid="welcome-next"]')
    for (let i = 0; i < 8 && !(await page.$('[data-testid="welcome-done"]')); i++) {
      await click('[data-testid="welcome-skip-step"]')
      await sleep(200)
    }
    await click('[data-testid="welcome-later"]')
    await page.waitForSelector('[data-testid="welcome-setup"]', { hidden: true, timeout: 10_000 })
  }
  for (const a of APPS) {
    const t = await api('POST', '/tables/from-csv', { displayName: a.name, csv: a.csv })
    if (t.status !== 200) throw new Error(`table ${a.name}: ${t.status} ${JSON.stringify(t.data)}`)
    await page.evaluate(() => { location.hash = '#home' })
    if (!(await page.waitForSelector('[data-testid="start-with-data-button"]', { timeout: 30_000 }).catch(() => null))) { await page.screenshot({ path: path.join(OUT, 'stuck.png') }); throw new Error('no Start with data button') }
    await click('[data-testid="start-with-data-button"]')
    await page.waitForSelector('[data-testid="start-table-select"]', { timeout: 10_000 })
    await click('[data-testid="start-table-select"]')
    await sleep(400)
    await page.evaluate((name) => { [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent.trim() === name)?.click() }, a.name)
    await sleep(300)
    await click('[data-testid="start-with-data-create"]')
    const appId = await until(async () => /#studio-([^/?]+)/.exec(await page.evaluate(() => location.hash))?.[1] ?? null, 30_000, 500)
    if (!appId) throw new Error(`no app for ${a.name}`)
    await page.goto(`${state.origin}/#run-${appId}`, { waitUntil: 'domcontentloaded' })
    await sleep(3500)
    await page.screenshot({ path: path.join(OUT, `${a.file}-full.png`) })
    a.appId = appId
    a.tableId = t.data?.id ?? t.data?.table?.id ?? t.data?.tableId ?? null
    console.log(`${a.name}: app ${appId}, table ${a.tableId} ${a.tableId ? '' : JSON.stringify(t.data).slice(0, 300)}`)
  }

  // ---- the site's stills: sharp (double pixel density), the program's own screens, desktop and phone ----
  const SHOTS = path.join(OUT, 'site')
  fs.mkdirSync(SHOTS, { recursive: true })
  const svc = APPS.find((a) => a.file === 'gallery-service')
  const shot = async (name, hash, { w = 1440, h = 900, dpr = 2, wait = 3000 } = {}) => {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr })
    await page.goto(`${state.origin}/${hash}`, { waitUntil: 'domcontentloaded' })
    await sleep(wait)
    await page.mouse.move(w - 5, h - 5)
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
    console.log(`shot ${name} (${hash})`)
  }
  await shot('d-home', '#home')
  await shot('d-apps', '#apps')
  await shot('d-tables', '#tables')
  if (svc.tableId) await shot('d-table-service', `#table-${svc.tableId}`)
  for (const a of APPS) await shot(`d-run-${a.file.replace('gallery-', '')}`, `#run-${a.appId}`, { w: 1000, h: 640 })
  await shot('d-studio-service', `#studio-${svc.appId}`, { wait: 5000 })
  await shot('d-datamodel', '#datamodel', { wait: 4000 })
  await shot('d-flows', '#flows')
  await shot('d-u', '#u')
  await shot('d-u-service', `#u-${svc.appId}`)
  await shot('d-assistant', '#u-assistant')
  await shot('d-dashboards', '#u-dashboards')
  await shot('p-u', '#u', { w: 390, h: 844, dpr: 3 })
  await shot('p-u-service', `#u-${svc.appId}`, { w: 390, h: 844, dpr: 3 })
  await shot('p-run-service', `#run-${svc.appId}`, { w: 390, h: 844, dpr: 3 })
  await shot('p-run-clients', `#run-${APPS[0].appId}`, { w: 390, h: 844, dpr: 3 })
} finally {
  try { browser?.disconnect() } catch {}
  try { shell?.kill() } catch {}
  await new Promise((r) => (licServer ? licServer.close(() => r()) : r()))
  await licDb?.close().catch(() => {})
}
