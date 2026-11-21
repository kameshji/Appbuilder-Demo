#!/usr/bin/env node
/**
 * Appbuilder Personal, package P2 exit checks (docs/plan/personal-spec.md section 13) in a REAL Electron with the
 * BUNDLED PostgreSQL (no database prepared by this script), a licence stamped into the copy, and a REAL licence
 * service (in this process, a signing key made for this run). DEVELOPER TOOL (sandbox values only). Re-runnable.
 *
 *   npm run build
 *   APPBUILDER_PG_BIN=<PostgreSQL 16 programs> node scripts/exit-check/personal-p2.mjs
 *   APP_EXE=<packaged Appbuilder Personal.exe> ...   runs the same checks against a packaged copy (its own programs
 *                                                    and licence files; see scripts/personal/package.mjs)
 *
 *  1.  first run with no console and no internet: the shell creates the database, the window asks only for a name,
 *      an email address and a password (no setup code); after that the copy waits for its licence check;
 *  2.  the licence service reachable: "Check again" opens the product in the edition of the stamp, nothing typed;
 *  3.  one person, one environment, no other licence: a second sign-in, a second environment and manual activation
 *      are refused by the server;
 *  4.  the database listens on loopback only and its password is stored sealed;
 *  5.  quit: no server, no supervisor, no PostgreSQL left; the next start is signed in, activated, the data is there;
 *  6.  the shell killed: no server and no PostgreSQL after 10 seconds; the next start works;
 *  7.  PostgreSQL killed while the product runs, 3 times: every next start recovers with the committed rows; and 20
 *      times at the level of the database code (a cluster of its own);
 *  8.  the stamp edited (Hero into Super Hero): the copy is locked and says why; the original file opens it again.
 * Not here: a second Windows user, the installer on a clean profile, updates (see docs/dev/personal.md).
 *
 * Settings: APPBUILDER_PG_BIN, EXIT_DB_HOST/PORT/USER/PASSWORD and EXIT_MAINT_DB (only for the licence service's own
 * database, EXIT_DB_NAME default appbuilder_exit_personal2_lic), OUT (.sandbox/personal-p2), PUPPETEER_CORE, APP_EXE, KEEP.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only' }
const LIC_DB = E.EXIT_DB_NAME || 'appbuilder_exit_personal2_lic'
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-p2'))
const APP_EXE = E.APP_EXE ? path.resolve(E.APP_EXE) : null
const appDir = APP_EXE ? path.join(path.dirname(APP_EXE), 'resources', 'app') : root
const PG_BIN = APP_EXE ? path.join(appDir, 'desktop', 'vendor', 'pgsql', 'bin') : E.APPBUILDER_PG_BIN
if (new Set([5174, 5433]).has(DB.port)) { console.error('Port 5433 belongs to the real install; choose another.'); process.exit(2) }
if (!/^appbuilder_exit/.test(LIC_DB)) { console.error('The database name must start with appbuilder_exit (it is dropped).'); process.exit(2) }
if (!PG_BIN || !fs.existsSync(PG_BIN)) { console.error('Set APPBUILDER_PG_BIN to the PostgreSQL 16 programs (or APP_EXE to a packaged copy).'); process.exit(2) }
if (!fs.existsSync(path.join(appDir, 'dist', 'index.html'))) { console.error('Build the app first (npm run build).'); process.exit(2) }

const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default ?? null
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const { bringUp, isRunning, stopPostgres, newPassword } = await mod('desktop', 'postgres.mjs')
const KEY_PASS = `exit-${randomBytes(12).toString('hex')}`
const KEY = generateLicenceKey(KEY_PASS)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const countOf = (d) => (Array.isArray(d?.rows) ? d.rows.length : -1)
const log = (s) => console.log(s)
const results = []
const record = (n, name, ok, note = '') => { results.push({ n, name, ok, note }); log(`${ok ? 'PASS' : 'FAIL'}  ${n}. ${name}${note ? `  (${note})` : ''}`) }

async function maint(sql) {
  const c = new pg.Client({ ...DB, database: MAINT })
  await c.connect()
  try { await c.query(sql) } finally { await c.end() }
}
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) }) })
const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const portOpen = (port, host = '127.0.0.1') => new Promise((resolve) => { const c = net.connect({ port, host, timeout: 1500 }); c.once('connect', () => { c.destroy(); resolve(true) }); c.once('error', () => resolve(false)); c.once('timeout', () => { c.destroy(); resolve(false) }) })
async function until(fn, ms, step = 200) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) return null
    await sleep(step)
  }
}

const userData = path.join(OUT, 'user data')
const dataDir = path.join(userData, 'pgdata')
const stateFile = path.join(userData, 'desktop-state.json')
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }
const dbRunning = () => isRunning({ binDir: PG_BIN, dataDir })
const postmasterPid = () => Number(fs.readFileSync(path.join(dataDir, 'postmaster.pid'), 'utf8').split(/\r?\n/)[0])
// a packaged copy reads its licence files from inside itself; a development run gets them by environment
const stampFile = APP_EXE ? path.join(appDir, 'desktop', 'licence', 'personal-licence.json') : path.join(OUT, 'personal-licence.json')
let licenceUrl = ''

function launch(debugPort) {
  let out = ''
  const env = { ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_PG_BIN: PG_BIN, APPBUILDER_PERSONAL_LICENCE_FILE: stampFile, APPBUILDER_LICENCE_URL: licenceUrl, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem }
  // no database is prepared for the shell: it must bring its own
  for (const k of Object.keys(env)) if (/^APPBUILDER_DB_|^APPBUILDER_WORKSPACE$|^APPBUILDER_LICENCE_(ID|KEY)/.test(k)) delete env[k]
  const [exe, args] = APP_EXE ? [APP_EXE, []] : [createRequire(import.meta.url)('electron'), [path.join(root, 'desktop', 'main.mjs')]]
  const child = spawn(exe, [...args, `--remote-debugging-port=${debugPort}`], { cwd: APP_EXE ? path.dirname(APP_EXE) : root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env })
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { out += d })
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)))
  return { child, exited, output: () => out }
}

/** starts the shell and gives the window on its server: { shell, state, browser, page, inPage, click, fill } */
async function open() {
  const debugPort = await freePort()
  fs.rmSync(stateFile, { force: true })
  const shell = launch(debugPort)
  const state = await until(() => { const s = readState(); return s && (s.error || (s.origin && s.serverPid)) ? s : null }, 180_000)
  if (!state || state.error) throw new Error(`The shell did not start: ${state?.error ?? 'no state file'}\n${shell.output().slice(-2500)}`)
  const browser = await until(async () => { try { return await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }) } catch { return null } }, 30_000)
  if (!browser) throw new Error('Electron did not open its debugging port.')
  // the address is asked of the page itself: the one puppeteer remembers can be stale when it attached in the middle of a navigation
  const page = await until(async () => { for (const p of await browser.pages()) { const url = await Promise.race([p.evaluate(() => location.href).catch(() => ''), sleep(3000).then(() => '')]); if (url.startsWith(state.origin)) return p } return null }, 60_000)
  if (!page) throw new Error(`No window on ${state.origin}.\n${shell.output().slice(-1500)}`)
  const inPage = (method, p, body) => page.evaluate(async (m, pth, b) => {
    const r = await fetch('/api/v1' + pth, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    let data = null
    try { data = await r.json() } catch { /* not JSON */ }
    return { status: r.status, data }
  }, method, p, body)
  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel)
  const fill = (sel, value) => page.evaluate((s, v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, sel, value)
  return { shell, state, browser, page, inPage, click, fill }
}
async function quit(a) {
  const cdp = await a.browser.target().createCDPSession()
  await cdp.send('Browser.close').catch(() => {})
  return Promise.race([a.shell.exited, sleep(90_000).then(() => 'timeout')])
}
const allDown = (state, ms) => until(async () => !pidAlive(state.serverPid) && !pidAlive(state.databasePid) && !(await dbRunning()) && !(await portOpen(Number(new URL(state.origin).port))), ms)

let code = 0
let current = null
let licServer = null
let licDb = null
const keyDir = path.join(OUT, 'vendor-keys')
try {
  if (!puppeteer) throw new Error('puppeteer-core not found (set PUPPETEER_CORE).')
  if (fs.existsSync(dataDir)) await stopPostgres({ binDir: PG_BIN, dataDir }).catch(() => {})
  fs.rmSync(OUT, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  fs.mkdirSync(keyDir, { recursive: true })
  await maint(`DROP DATABASE IF EXISTS "${LIC_DB}" WITH (FORCE)`)
  await maint(`CREATE DATABASE "${LIC_DB}" ENCODING 'UTF8' TEMPLATE template0`)
  log(`Appbuilder Personal P2 exit check: ${APP_EXE ? `packaged copy ${APP_EXE}` : 'development run'}; PostgreSQL programs ${PG_BIN}`)

  /* ---------------------------------------------------------------- the vendor side: licence service and the stamp */
  fs.writeFileSync(path.join(keyDir, 'licence.key'), KEY.privatePem)
  const svcEnv = {
    APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(DB.user)}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${LIC_DB}`,
    APPBUILDER_LICENCE_SIGNING_KEY: path.join(keyDir, 'licence.key'), APPBUILDER_LICENCE_KEY_PASSPHRASE: KEY_PASS,
  }
  const cli = async (...argv) => {
    const lines = []
    const c = await runLicenceCli(argv, svcEnv, { out: (s) => { lines.push(s) }, err: (s) => { lines.push(s) } })
    if (c !== 0) throw new Error(`licence-service ${argv.join(' ')}: ${lines.join('\n')}`)
    return lines.join('\n')
  }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const licId = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Exit person', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero', '--maintenance-until', '2028-11-21'))[1]
  const other = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Another person', '--kind', 'lifetime', '--plan', 'personal-superhero'))[1]
  const otherKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', other))[1]
  if (APP_EXE) {
    // the packaged copy is stamped as a download would be: its licence file and its licence service address inside it
    fs.mkdirSync(path.dirname(stampFile), { recursive: true })
  }
  await cli('key', 'stamp', licId, '--out', stampFile)
  // the port of the licence service is fixed now, but it starts later: the first run has no internet
  const licPort = await freePort()
  licenceUrl = `http://127.0.0.1:${licPort}`
  if (APP_EXE) {
    fs.writeFileSync(path.join(appDir, 'desktop', 'licence', 'service.json'), JSON.stringify({ url: licenceUrl }))
    // the build trusts the vendor's licence key: here the key of this run
    const { trustedKeyEntry } = await mod('server', 'core', 'update', 'release.ts')
    const { createPublicKey } = await import('node:crypto')
    fs.writeFileSync(path.join(appDir, 'server', 'core', 'licence', 'licence-keys.json'), JSON.stringify({ keys: [trustedKeyEntry(createPublicKey(KEY.publicPem), 'exit check')] }, null, 2))
  }

  /* ---------------------------------------------------------------- 1. first run: no console, no internet */
  let a = current = await open()
  const st1 = a.state
  await a.page.waitForSelector('[data-testid="setup-admin-form"]', { timeout: 120_000 })
  const first = await a.page.evaluate(() => ({ text: document.querySelector('[data-testid="setup-wizard"]').innerText, inputs: document.querySelectorAll('[data-testid="setup-admin-form"] input').length, address: location.search }))
  const ADMIN = { name: 'Asha', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  await a.fill('[data-testid="setup-admin-name"]', ADMIN.name)
  await a.fill('[data-testid="setup-admin-email"]', ADMIN.email)
  await a.fill('[data-testid="admin-pw-new"]', ADMIN.password)
  await a.fill('[data-testid="admin-pw-confirm"]', ADMIN.password)
  await a.page.screenshot({ path: path.join(OUT, 'p2-first-run.png') })
  await a.click('[data-testid="setup-admin-create"]')
  const waiting = !!(await a.page.waitForSelector('[data-testid="activation-screen"][data-stamped="true"]', { timeout: 120_000 }).catch(() => null))
  const waitInfo = await a.page.evaluate(() => ({ fields: document.querySelectorAll('[data-testid="activation-screen"] input').length, text: document.querySelector('[data-testid="activation-screen"]')?.innerText ?? '' }))
  const lockedNow = (await a.inPage('GET', '/workspace')).data?.error?.code
  await a.page.screenshot({ path: path.join(OUT, 'p2-waiting-for-licence.png') })
  record(1, 'first run with no console and no internet: database created by the shell, only name, email and password asked, then waiting for the licence check',
    !!st1.databasePid && fs.existsSync(path.join(dataDir, 'PG_VERSION')) && /Create your sign-in/.test(first.text) && !/setup code|administrator|more people/i.test(first.text) && first.inputs === 4 && first.address === '' && waiting && waitInfo.fields === 0 && lockedNow === 'activation_required',
    `database process ${st1.databasePid}; form: ${first.inputs} fields, "Create your sign-in": ${/Create your sign-in/.test(first.text)}, setup code asked: ${/setup code/i.test(first.text)}, code left in the address: ${first.address !== ''}; then waiting screen ${waiting} with ${waitInfo.fields} fields; API: ${lockedNow}`)
  if (!waiting) throw new Error('The copy did not reach the licence check screen.')

  /* ---------------------------------------------------------------- 2. the licence service reachable */
  licServer = await listen(createHandler({ db: licDb, key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: licPort })
  await a.click('[data-testid="activation-check"]')
  const opened = !!(await a.page.waitForSelector('[data-testid="portal-root"][data-product="personal"][data-edition="hero"]', { timeout: 90_000 }).catch(() => null))
  const badge = await a.page.evaluate(() => document.querySelector('[data-testid="edition-badge"]')?.textContent?.trim())
  const view = (await a.inPage('GET', '/personal')).data
  record(2, '"Check again" with the licence service reachable opens the product in the edition of the stamp, nothing typed', opened && badge === 'Hero' && view?.stamped === true && view?.licenceId === licId && /^2028-11-21/.test(view?.updatesUntil ?? '') && !fs.existsSync(path.join(userData, 'workspace', 'personal-activation.json')),
    `opened ${opened}; badge "${badge}"; licence ${view?.licenceId === licId ? 'of the stamp' : view?.licenceId}; updates until ${view?.updatesUntil?.slice(0, 10)}`)
  if (!opened) throw new Error('The product did not open after the licence check.')

  /* ---------------------------------------------------------------- 3. one person, one environment, no other licence */
  const second = await a.inPage('POST', '/users', { name: 'Second', email: 'second@example.test', roleIds: ['role_maker'], password: 'second-password-1' })
  const env2 = await a.inPage('POST', '/environments', { name: 'Second', type: 'sandbox' })
  const manual = await a.inPage('POST', '/personal/activate', { licenceId: other, installKey: otherKey })
  record(3, 'a second sign-in, a second environment and another licence are refused by the server', second.status === 403 && second.data?.error?.code === 'limit_reached' && env2.status >= 400 && manual.status === 403 && manual.data?.error?.code === 'denied',
    `second sign-in: ${second.status} ${second.data?.error?.code}; second environment: ${env2.status} ${env2.data?.error?.code ?? ''}; another licence: ${manual.status} ${manual.data?.error?.code}`)

  /* ---------------------------------------------------------------- 4. loopback only; password sealed */
  const table = await a.inPage('POST', '/tables', { displayName: 'Kept', name: 'Kept', columns: [{ displayName: 'Title', type: 'text' }] })
  const addRow = (title) => a.inPage('POST', `/data/${table.data?.id}/rows`, { values: { Title: title } })
  const rowCount = async () => (await a.inPage('POST', '/query', { plan: { version: 2, table: table.data?.id } })).data
  await addRow('first')
  const settings = JSON.parse(fs.readFileSync(path.join(userData, 'database.json'), 'utf8'))
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address
  const pgLan = lan ? await portOpen(settings.port, lan) : false
  const pgLocal = await portOpen(settings.port)
  const srvEnvLeak = /Pw-|abl_/.test(JSON.stringify(readState()))
  record(4, 'the database listens on loopback only and its password is stored sealed', table.status === 200 && pgLocal && !pgLan && Object.keys(settings).sort().join() === 'passwordSealed,port,v' && settings.passwordSealed.length > 40 && !srvEnvLeak,
    `port ${settings.port}: loopback ${pgLocal ? 'open' : 'CLOSED'}, LAN address ${lan ?? 'none'} ${pgLan ? 'OPEN' : 'closed'}; database.json keys: ${Object.keys(settings).join(', ')}`)

  /* ---------------------------------------------------------------- 5. quit and start again */
  const quitCode = await quit(a)
  const down = !!(await allDown(st1, 20_000))
  const cleanDb = /database: stopped/.test(a.shell.output()) && /shutdown message: shutting down/.test(a.shell.output())
  a = current = await open()
  const back = !!(await a.page.waitForSelector('[data-testid="portal-root"][data-edition="hero"] [data-testid="personal-nav"]', { timeout: 120_000 }).catch(() => null))
  const rows5 = await rowCount()
  const n5 = countOf(rows5)
  record(5, 'quit: no server, no supervisor, no PostgreSQL left; the next start is signed in, activated, the data is there', quitCode !== 'timeout' && down && cleanDb && back && n5 === 1,
    `shell exit ${quitCode}; everything down: ${down}; clean stops logged: ${cleanDb}; back signed in and Hero: ${back}; rows: ${n5}${n5 < 0 ? ' ' + JSON.stringify(rows5).slice(0, 200) : ''}`)

  /* ---------------------------------------------------------------- 6. the shell killed */
  await addRow('before the kill')
  const st6 = a.state
  await a.browser.disconnect()
  a.shell.child.kill('SIGKILL')
  await a.shell.exited
  const t6 = Date.now()
  const down6 = !!(await allDown(st6, 10_000))
  const took = Date.now() - t6
  const alive6 = down6 ? '' : `server ${pidAlive(st6.serverPid) ? 'ALIVE' : 'gone'}, supervisor ${pidAlive(st6.databasePid) ? 'ALIVE' : 'gone'}, PostgreSQL ${(await dbRunning()) ? 'RUNNING' : 'down'}`
  const later6 = down6 ? 0 : ((await allDown(st6, 60_000)) ? Date.now() - t6 : -1)
  a = current = await open()
  const back6 = !!(await a.page.waitForSelector('[data-testid="personal-nav"]', { timeout: 120_000 }).catch(() => null))
  const rows6 = await rowCount()
  const n6 = countOf(rows6)
  record(6, 'the shell killed: no server and no PostgreSQL after 10 seconds; the next start works with the data', down6 && back6 && n6 === 2, `down after ${down6 ? `${took} ms` : `MORE THAN 10 s (${alive6}; all down after ${later6} ms)`}; next start: ${back6}; rows: ${n6}`)

  /* ---------------------------------------------------------------- 7. PostgreSQL killed while the product runs */
  let expected = 2
  const notes7 = []
  let ok7 = true
  for (let round = 1; round <= 3; round++) {
    for (let i = 0; i < 5; i++) { const r = await addRow(`round ${round} row ${i}`); if (r.status === 200) expected++ }
    // rows under way when the database process dies
    const inFlight = Promise.allSettled(Array.from({ length: 10 }, (_x, i) => addRow(`in flight ${round} ${i}`)))
    process.kill(postmasterPid(), 'SIGKILL')
    const settled = await inFlight
    const landed = settled.filter((s) => s.status === 'fulfilled' && s.value.status === 200).length
    await quit(a).catch(() => {})
    await until(async () => !(await dbRunning()), 20_000)
    a = current = await open()
    const up = !!(await a.page.waitForSelector('[data-testid="personal-nav"]', { timeout: 120_000 }).catch(() => null))
    const rows = await rowCount()
    const n = countOf(rows)
    // every row the server confirmed is there; rows that were under way may or may not be
    const good = up && n >= expected && n <= expected + 10
    if (!good) ok7 = false
    notes7.push(`round ${round}: ${n} rows (${expected} confirmed, ${landed} of 10 under way answered 200)${up ? '' : ' NOT UP'}`)
    expected = n
  }
  // 20 times at the level of the database code, on a cluster of its own
  const d7 = path.join(OUT, 'crash cluster')
  const pw7 = newPassword()
  let p7 = (await bringUp({ binDir: PG_BIN, dataDir: d7, password: pw7, logFile: path.join(OUT, 'crash.log') })).port
  const connect7 = async () => { const c = new pg.Client({ host: '127.0.0.1', port: p7, user: 'appbuilder', password: pw7, database: 'appbuilder' }); c.on('error', () => {}); await c.connect(); return c }
  let c7 = await connect7()
  await c7.query('CREATE TABLE kept (id int PRIMARY KEY)')
  let committed = 0
  let lost = 0
  for (let round = 0; round < 20; round++) {
    for (let i = 0; i < 20; i++) { await c7.query('INSERT INTO kept VALUES ($1)', [++committed]) }
    const pending = Promise.allSettled(Array.from({ length: 20 }, (_x, i) => c7.query('INSERT INTO kept VALUES ($1)', [1_000_000 + round * 100 + i])))
    process.kill(Number(fs.readFileSync(path.join(d7, 'postmaster.pid'), 'utf8').split(/\r?\n/)[0]), 'SIGKILL')
    await pending
    await c7.end().catch(() => {})
    p7 = (await bringUp({ binDir: PG_BIN, dataDir: d7, password: pw7, port: p7, logFile: path.join(OUT, 'crash.log') })).port
    c7 = await connect7()
    const n = (await c7.query('SELECT count(*)::int AS n FROM kept WHERE id < 1000000')).rows[0].n
    if (n !== committed) lost++
  }
  await c7.end().catch(() => {})
  await stopPostgres({ binDir: PG_BIN, dataDir: d7 })
  record(7, 'PostgreSQL killed while the product runs, 3 times, and 20 times on a cluster of its own: every start recovers, no confirmed row is lost', ok7 && lost === 0, `${notes7.join('; ')}; 20 kills: ${committed} committed rows, rounds with a lost row: ${lost}`)

  /* ---------------------------------------------------------------- 8. the stamp edited */
  await quit(a)
  await until(async () => !(await dbRunning()), 20_000)
  const good = fs.readFileSync(stampFile, 'utf8')
  const f = JSON.parse(good)
  const p = JSON.parse(Buffer.from(f.payload, 'base64').toString('utf8'))
  fs.writeFileSync(stampFile, JSON.stringify({ ...f, payload: Buffer.from(JSON.stringify({ ...p, edition: 'superhero' })).toString('base64') }))
  a = current = await open()
  const lockedScreen = !!(await a.page.waitForSelector('[data-testid="activation-screen"][data-stamped="true"]', { timeout: 120_000 }).catch(() => null))
  const why = await a.page.evaluate(() => document.querySelector('[data-testid="activation-problem"]')?.textContent ?? '')
  const api8 = (await a.inPage('GET', '/workspace')).data?.error?.code
  await a.click('[data-testid="activation-check"]')
  await sleep(1500)
  const stillLocked = await a.page.evaluate(() => !!document.querySelector('[data-testid="activation-screen"]') && !document.querySelector('[data-testid="portal-root"]'))
  await a.page.screenshot({ path: path.join(OUT, 'p2-edited-stamp.png') })
  await quit(a)
  await until(async () => !(await dbRunning()), 20_000)
  fs.writeFileSync(stampFile, good)
  a = current = await open()
  const again = !!(await a.page.waitForSelector('[data-testid="portal-root"][data-edition="hero"]', { timeout: 120_000 }).catch(() => null))
  record(8, 'the stamp edited (Hero into Super Hero): locked, with the reason; the original file opens the copy again', lockedScreen && /changed after it was issued/.test(why) && api8 === 'activation_required' && stillLocked && again, `locked ${lockedScreen}: "${why}"; API ${api8}; "Check again" does not open it: ${stillLocked}; original file: opens ${again}`)
  const last = a.state
  await quit(a)
  current = null
  const finalDown = !!(await allDown(last, 20_000))
  if (!finalDown) record('end', 'nothing left running at the end', false, 'a process of the last run is still alive')
} catch (e) {
  code = 1
  console.error(`ERROR: ${e?.stack ?? e}`)
} finally {
  if (current) { try { current.shell.child.kill('SIGKILL') } catch { /* gone */ } }
  await sleep(1500)
  for (const d of [dataDir, path.join(OUT, 'crash cluster')]) if (fs.existsSync(path.join(d, 'PG_VERSION'))) await stopPostgres({ binDir: PG_BIN, dataDir: d }).catch(() => {})
  const st = readState()
  for (const pid of [st?.serverPid, st?.databasePid]) if (pid && pidAlive(pid)) { try { process.kill(pid) } catch { /* gone */ } }
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections() })
  await licDb?.close().catch(() => {})
  fs.rmSync(keyDir, { recursive: true, force: true })
  if (!E.KEEP) await maint(`DROP DATABASE IF EXISTS "${LIC_DB}" WITH (FORCE)`).catch((e) => console.error(`drop: ${e.message}`))
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), packaged: !!APP_EXE, results }, null, 2))
const failed = results.filter((r) => !r.ok)
log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length ? `; FAILED: ${failed.map((r) => r.n).join(', ')}` : ''}. Report: ${path.join(OUT, 'report.json')}`)
process.exit(code || failed.length ? 1 : 0)
