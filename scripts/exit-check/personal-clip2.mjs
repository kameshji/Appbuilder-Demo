#!/usr/bin/env node
/**
 * PA Studio clipboard v2 exit checks (docs/plan/pa-clipboard-v2.md) in a REAL Electron against a REAL server and
 * licence service (in this process) and the production build. DEVELOPER TOOL. Re-runnable.
 *
 *   npx vite build
 *   node scripts/exit-check/personal-clip2.mjs
 *
 * THE SYSTEM CLIPBOARD OF THIS COMPUTER IS NEVER READ OR CHANGED: the shell is started with a file that stands in for
 * it (APPBUILDER_DESKTOP_TEST_CLIPBOARD), and the test "copies" by changing that file. So this checks the watcher, the
 * page, the server and the shell, NOT Windows' own clipboard formats. No phone is used: the phone's copy is a row
 * written as the phone's session would write it.
 *
 * After the same start as personal-p1.mjs (checks 1 and 3: the window, activation with a Free licence):
 *  V1. text copied is kept once (as copied, to sort); a copy marked secret is skipped; a password-like copy is private;
 *  V2. an image copied is kept;
 *  V3. "To sort" lists the copies; "Add as task" files one as a task; nothing is filed before the person chooses;
 *  V4. back after a while, a card offers to sort; "Sort" opens the Clipboard page;
 *  V5. the phone's copy is put on the computer's clipboard and does not come back as a new clip;
 *  V6. "Copy" on the page does not make a new clip;
 *  V7. Explorer's "Send to" (a second start with --pa-keep / --pa-send and files) keeps or sends the files;
 *  V8. every request of the window stayed on this device.
 *
 * Settings: as personal-p1.mjs (EXIT_DB_*, PUPPETEER_CORE, KEEP); OUT defaults to .sandbox/personal-clip2; EXIT_DB_NAME
 * to appbuilder_exit_clip2.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_clip2' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-clip2'))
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
const clipFile = path.join(OUT, 'clipboard.json')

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
      // the clipboard of this run is a file: the system clipboard of this computer is never read or changed
      APPBUILDER_DESKTOP_TEST_CLIPBOARD: clipFile,
      // the clipboard is looked at every 300 ms here (1 s in the product)
      APPBUILDER_CLIPBOARD_TICK_MS: '300',
      // as if Windows' Phone Link were not running (with it, PA Studio leaves phone copies to Phone Link: V5 would wait)
      APPBUILDER_PHONE_LINK: '0',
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
  log(`PA Studio clipboard v2 exit check: database ${DB.database}, Electron ${electronExe}`)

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

  /* ================================================================ clipboard v2 */
  const requests = []
  page.on('request', (r) => requests.push(r.url()))
  const { createHash } = await import('node:crypto')
  const sha = (b) => createHash('sha256').update(b).digest('hex')
  /** the stand-in clipboard: what is "on it" now; what the shell wrote to it */
  const load = () => { try { return JSON.parse(fs.readFileSync(clipFile, 'utf8')) } catch { return {} } }
  // the person copies: what was on it goes, what the shell wrote stays on record
  const copy = (c) => fs.writeFileSync(clipFile, JSON.stringify({ written: load().written ?? [], ...c }))
  const written = () => load().written ?? []
  const clips = async (q = '') => (await inPage('GET', '/clipboard' + q)).data?.clips ?? []
  const byText = async (t) => (await clips()).filter((c) => c.text === t)
  const db = new pg.Client(DB)
  await db.connect()

  /* ---------------------------------------------------------------- V1. what is copied on the computer is kept */
  const T1 = 'Call Priya about the revised quote at 11'
  copy({ text: T1 })
  const kept1 = await until(async () => { const l = await byText(T1); return l.length ? l : null }, 20_000)
  copy({ text: T1 })
  await sleep(2500)
  const again = await byText(T1)
  copy({ text: 'Bank OTP 482913', secret: true })
  await sleep(2500)
  const secretKept = (await clips()).some((c) => c.text === 'Bank OTP 482913')
  copy({ text: 'Hunter2!Xq9#zLp0' })
  const priv = await until(async () => (await clips()).find((c) => c.private && c.via === 'copy') ?? null, 15_000)
  record('V1', 'text copied on the computer is kept once, as copied and to sort; a copy the app marked secret is skipped; a password-like copy is kept as private',
    !!kept1 && again.length === 1 && kept1[0].via === 'copy' && kept1[0].source === 'pc' && kept1[0].sorted === false && !secretKept && !!priv,
    `kept: ${kept1?.length ?? 0} (via ${kept1?.[0]?.via}, from ${kept1?.[0]?.source}, sorted ${kept1?.[0]?.sorted}); copied again: ${again.length}; marked secret kept: ${secretKept}; password-like private: ${!!priv}`)

  /* ---------------------------------------------------------------- V2. an image copied is kept */
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  copy({ imageBase64: PNG })
  const img = await until(async () => (await clips('?kind=image')).find((c) => c.via === 'copy') ?? null, 15_000)
  record('V2', 'an image copied on the computer is kept as an image clip', !!img, img ? `${img.bytes} bytes, ${img.mime}` : 'not kept')

  /* ---------------------------------------------------------------- V3. the person files what they copied */
  const T3 = 'https://example.invalid/price-list'
  copy({ text: T3 })
  await until(async () => (await byText(T3)).length > 0, 15_000)
  await page.evaluate(() => { location.hash = '#u-clipboard' })
  const toSort = await until(() => page.evaluate(() => document.querySelectorAll('[data-testid="clip-to-sort"]').length), 20_000)
  const id1 = kept1?.[0]?.id
  await page.evaluate((id) => document.querySelector(`[data-testid="clip-to-sort"][data-clip-id="${id}"] [data-testid="clip-file-task"]`)?.click(), id1)
  const filed = await until(async () => (await clips()).find((c) => c.id === id1 && c.filedTo === 'task') ?? null, 15_000)
  const task = (await db.query(`SELECT count(*)::int AS n FROM env_default.sys_activities a WHERE row_to_json(a)::text LIKE '%Call Priya about the revised quote%'`)).rows[0].n
  const left = await page.evaluate(() => document.querySelectorAll('[data-testid="clip-to-sort"]').length)
  await page.screenshot({ path: path.join(OUT, 'clip2-to-sort.png') })
  record('V3', '"To sort" lists the copies; "Add as task" files one as a task, and it leaves the list; nothing was filed before',
    toSort >= 3 && !!filed && task === 1 && left === toSort - 1,
    `to sort: ${toSort}, after filing: ${left}; tasks with the text: ${task}`)

  /* ---------------------------------------------------------------- V4. coming back offers to sort */
  await page.evaluate(() => { localStorage.setItem('pa.clipboard.awayMs', '1'); location.hash = '#home' })
  await sleep(1500)
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')) })
  await sleep(300)
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')) })
  const offer = await until(() => page.evaluate(() => document.querySelector('[data-testid="clipboard-sort-card"]')?.textContent ?? ''), 10_000)
  await page.screenshot({ path: path.join(OUT, 'clip2-offer.png') })
  await page.evaluate(() => document.querySelector('[data-testid="clipboard-sort-now"]')?.click())
  const sortOpened = await until(() => page.evaluate(() => location.hash.startsWith('#u-clipboard')), 5_000)
  record('V4', 'back after a while with copies to sort: a card offers to sort them; "Sort" opens the Clipboard page', !!offer && !!sortOpened, `card: "${offer}"; opened: ${!!sortOpened}`)

  /* ---------------------------------------------------------------- V5. the phone's copy reaches the computer's clipboard, once */
  const owner = (await db.query('SELECT owner_id FROM env_default.ab_clips WHERE owner_id IS NOT NULL LIMIT 1')).rows[0]?.owner_id
  const T5 = 'Gate code 4471 from the phone'
  await db.query(`INSERT INTO env_default.ab_clips (id, kind, text, mime, bytes, sha256, owner_id, source, via, sorted, sync_on)
    VALUES ('clip_exitphone1', 'text', $1, 'text/plain', $2, $3, $4, 'phone', 'copy', false, now())`, [T5, Buffer.byteLength(T5), sha(Buffer.from(T5, 'utf8')), owner])
  const onPc = await until(() => written().some((w) => w.kind === 'text' && w.text === T5), 15_000)
  await sleep(3000)
  const rows5 = (await db.query('SELECT source FROM env_default.ab_clips WHERE text = $1', [T5])).rows
  record('V5', 'text copied on the phone is put on the computer\'s clipboard; it does not come back as a new copy of the computer',
    !!onPc && rows5.length === 1 && rows5[0].source === 'phone', `written to the clipboard: ${!!onPc}; clips with it: ${rows5.length} (from ${rows5.map((r) => r.source).join(', ')})`)

  /* ---------------------------------------------------------------- V6. "Copy" on the page does not make a new clip */
  const before6 = (await clips()).length
  await page.evaluate(() => { location.hash = '#u-clipboard' })
  await sleep(1500)
  const copied6 = await page.evaluate((t) => {
    for (const li of document.querySelectorAll('li, article, div')) {
      const pre = li.querySelector(':scope > [data-testid="clip-text"], :scope [data-testid="clip-text"]')
      const btn = li.querySelector(':scope [data-testid="clip-copy"]')
      if (pre && btn && pre.textContent.startsWith(t) && li.querySelectorAll('[data-testid="clip-copy"]').length === 1) { btn.click(); return true }
    }
    return false
  }, T3)
  const w6 = await until(() => written().some((w) => w.kind === 'text' && w.text === T3), 10_000)
  await sleep(3000)
  const after6 = (await clips()).length
  record('V6', '"Copy" puts a clip on the clipboard and it is not kept again as a new copy', copied6 && !!w6 && after6 === before6, `clicked: ${copied6}; written: ${!!w6}; clips ${before6} -> ${after6}`)

  /* ---------------------------------------------------------------- V7. Explorer's "Send to": keep, and send to the phone */
  const sentDir = path.join(OUT, 'sent')
  fs.mkdirSync(sentDir, { recursive: true })
  const fKeep = path.join(sentDir, 'Quote Nair Interiors.pdf')
  const fSend = path.join(sentDir, 'Site photo.jpg')
  fs.writeFileSync(fKeep, randomBytes(4096))
  fs.writeFileSync(fSend, randomBytes(8192))
  const second = (args) => new Promise((resolve) => {
    const c = spawn(electronExe, [path.join(root, 'desktop', 'main.mjs'), ...args], { cwd: root, windowsHide: true, stdio: 'ignore', env: { ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_DESKTOP_TEST_CLIPBOARD: clipFile } })
    c.once('exit', (code) => resolve(code))
    setTimeout(() => { try { c.kill() } catch { /* gone */ } resolve('timeout') }, 30_000)
  })
  const exitKeep = await second(['--pa-keep', fKeep])
  const exitSend = await second(['--pa-send', fSend])
  const keptFile = await until(async () => (await clips('?kind=file')).find((c) => c.fileName === 'Quote Nair Interiors.pdf') ?? null, 20_000)
  const sentFile = await until(async () => (await clips()).find((c) => c.fileName === 'Site photo.jpg') ?? null, 20_000)
  const bytesOk = keptFile ? sha(Buffer.from(await page.evaluate(async (id) => { const r = await fetch(`/api/v1/clipboard/${id}/data`, { headers: { 'X-Appbuilder': '1' } }); return [...new Uint8Array(await r.arrayBuffer())] }, keptFile.id))) === sha(fs.readFileSync(fKeep)) : false
  record('V7', 'Explorer\'s "Send to" (a second start with the files): "keep" keeps the file byte for byte; "send to phone" keeps it for the phone',
    !!keptFile && keptFile.via === 'menu' && bytesOk && !!sentFile && sentFile.sentTo === 'phone',
    `second starts ended ${exitKeep}, ${exitSend}; kept: ${keptFile?.fileName} via ${keptFile?.via}, bytes equal ${bytesOk}; sent: ${sentFile?.fileName} to ${sentFile?.sentTo}`)
  await db.end()

  /* ---------------------------------------------------------------- V8. nothing leaves this device */
  const outside = [...new Set(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')))]
  record('V8', 'every request of the window went to the server on this device; no page errors',
    outside.length === 0 && requests.length > 10 && errors.length === 0,
    `${requests.length} requests, to other places: ${outside.length ? outside.slice(0, 5).join(', ') : 'none'}; page errors: ${errors.length}${errors.length ? ' ' + errors.slice(0, 2).join(' | ') : ''}`)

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
