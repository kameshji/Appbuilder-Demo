#!/usr/bin/env node
/**
 * Appbuilder Personal, package P4 exit checks (the clipboard; docs/plan/personal-spec.md section 13) in a REAL
 * Electron against a REAL server and licence service (in this process) and the production build. DEVELOPER TOOL.
 * Re-runnable.
 *
 *   npm run build
 *   node scripts/exit-check/personal-p4.mjs
 *
 * THE SYSTEM CLIPBOARD OF THIS COMPUTER IS NEVER READ OR CHANGED: the shell is started with a file that stands in for
 * it (APPBUILDER_DESKTOP_TEST_CLIPBOARD). So this checks the page, the server and the way through the shell, and NOT
 * that the real Windows clipboard is read and written correctly (docs/dev/personal.md lists that as not verified).
 *
 * After the same start as personal-p1.mjs (checks 1 and 3: the window, activation with a Free licence):
 *  C1. the Clipboard page opens empty; "Capture clipboard" keeps the text that is on the clipboard;
 *  C2. an image and a file on the clipboard are kept: the image is shown, the file comes back byte for byte;
 *  C3. the same text captured again is not a second clip: it moves to the top;
 *  C4. text typed with "private" is hidden in the list and in the list the server sends, and shown on request;
 *  C5. "Copy" puts a text clip and an image clip back on the clipboard (the stand-in records it);
 *  C6. files chosen with "Add files", a paste and a drop on the page are kept (paste and drop are made-up events);
 *  C7. search and the kind filter narrow the list; pin, then "Remove all that are not pinned" leaves the pinned clip;
 *  C8. only the top page of the window can ask the shell for the clipboard; no request left this device.
 *
 * Settings: as personal-p1.mjs (EXIT_DB_*, PUPPETEER_CORE, KEEP); OUT defaults to .sandbox/personal-p4; EXIT_DB_NAME to
 * appbuilder_exit_personal4.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personal4' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-p4'))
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
  log(`Appbuilder Personal P4 exit check: database ${DB.database}, Electron ${electronExe}`)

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

  /* ================================================================ package P4: the clipboard */
  const requests = []
  page.on('request', (r) => requests.push(r.url()))
  const { createHash } = await import('node:crypto')
  const sha = (b) => createHash('sha256').update(b).digest('hex')
  /** the stand-in clipboard: what is "on it" now; what the shell wrote to it */
  const setClipboard = (c) => fs.writeFileSync(clipFile, JSON.stringify(c))
  const written = () => { try { return JSON.parse(fs.readFileSync(clipFile, 'utf8')).written ?? [] } catch { return [] } }
  const apiClips = async (q = '') => (await inPage('GET', '/clipboard' + q)).data
  /** the clips the page shows, top to bottom */
  const shownClips = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="clip"]')].map((li) => ({
    id: li.getAttribute('data-clip-id'), kind: li.getAttribute('data-kind'), pinned: li.getAttribute('data-pinned') === '1', private: li.getAttribute('data-private') === '1',
    text: li.querySelector('[data-testid="clip-text"]')?.textContent ?? null, file: li.querySelector('[data-testid="clip-file-name"]')?.textContent ?? null,
    hidden: !!li.querySelector('[data-testid="clip-hidden"]'), image: (() => { const i = li.querySelector('[data-testid="clip-image"]'); return i ? { loaded: i.complete && i.naturalWidth > 0, width: i.naturalWidth } : null })(),
    canCopy: !!li.querySelector('[data-testid="clip-copy"]'),
  })))
  const shownCount = (n) => until(async () => { const s = await shownClips(); return s.length === n ? s : null }, 20_000)
  const countLine = () => page.evaluate(() => document.querySelector('[data-testid="clipboard-count"]')?.textContent ?? '')
  const inClip = (id, testid) => page.evaluate((i, t) => document.querySelector(`[data-testid="clip"][data-clip-id="${i}"] [data-testid="${t}"]`).click(), id, testid)
  const fillArea = (sel, value) => page.evaluate((s, v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, sel, value)
  const capture = () => click('[data-testid="clipboard-capture"]')
  /** the bytes of a clip as the page gets them */
  const clipBytes = (id) => page.evaluate(async (i) => {
    const r = await fetch(`/api/v1/clipboard/${i}/data`)
    const b = new Uint8Array(await r.arrayBuffer())
    let s = ''
    for (const x of b) s += String.fromCharCode(x)
    return { status: r.status, type: r.headers.get('content-type'), disposition: r.headers.get('content-disposition'), base64: btoa(s) }
  }, id)

  /* ---------------------------------------------------------------- C1. the page; capture text */
  setClipboard({})
  await click('[data-testid="personal-nav"] [data-testid="nav-clipboard"]')
  await page.waitForSelector('[data-testid="clipboard-page"]', { timeout: 60_000 })
  const empty = { count: await countLine(), capture: await page.evaluate(() => !!document.querySelector('[data-testid="clipboard-capture"]')), bridge: await page.evaluate(() => typeof window.appbuilderDesktop?.clipboard?.read === 'function') }
  // nothing on the clipboard: nothing is kept
  await capture()
  await sleep(1500)
  const afterEmpty = (await apiClips()).count
  const TEXT = 'Copied in another program: 12 × 3 = 36 ✓\n  second line'
  setClipboard({ text: TEXT })
  await capture()
  const c1 = await shownCount(1)
  const api1 = await apiClips()
  await page.screenshot({ path: path.join(OUT, 'p4-first-clip.png') })
  record('C1', 'the Clipboard page opens empty; "Capture clipboard" keeps the text that is on the clipboard, and nothing when it is empty',
    empty.count === 'No clips yet' && empty.capture && empty.bridge && afterEmpty === 0 && !!c1 && c1[0].kind === 'text' && c1[0].text === TEXT && api1.count === 1 && api1.clips[0].text === TEXT,
    `"${empty.count}"; capture offered: ${empty.capture}; captured with an empty clipboard: ${afterEmpty} clips; then: ${c1?.length ?? 0} clip shown, text identical: ${c1?.[0]?.text === TEXT}; "${await countLine()}"`)

  /* ---------------------------------------------------------------- C2. an image and a file */
  const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  setClipboard({ imageBase64: PNG_B64 })
  await capture()
  const c2a = await shownCount(2)
  const imageLoaded = !!(await until(async () => ((await shownClips())[0]?.image?.loaded ? true : null), 15_000))
  const fileOnDisk = path.join(OUT, 'Quarter plan März.bin')
  const fileData = randomBytes(300_000)
  fs.writeFileSync(fileOnDisk, fileData)
  setClipboard({ file: fileOnDisk })
  await capture()
  const c2b = await shownCount(3)
  const fileBack = c2b ? await clipBytes(c2b[0].id) : null
  const imageBack = c2a ? await clipBytes(c2a[0].id) : null
  record('C2', 'an image and a file on the clipboard are kept: the image is shown in the page, the file comes back byte for byte as a download',
    !!c2a && c2a[0].kind === 'image' && imageLoaded && imageBack?.type === 'image/png' && imageBack.base64 === PNG_B64 && !!c2b && c2b[0].kind === 'file' && c2b[0].file === 'Quarter plan März.bin'
      && fileBack?.status === 200 && sha(Buffer.from(fileBack.base64, 'base64')) === sha(fileData) && /^attachment;/.test(fileBack.disposition ?? '') && fileBack.type === 'application/octet-stream',
    `image: kind ${c2a?.[0]?.kind}, shown: ${imageLoaded}, bytes identical: ${imageBack?.base64 === PNG_B64}; file: "${c2b?.[0]?.file}", ${fileData.length} bytes identical: ${fileBack ? sha(Buffer.from(fileBack.base64, 'base64')) === sha(fileData) : false}, sent as ${fileBack?.type} ${String(fileBack?.disposition).split(';')[0]}`)

  /* ---------------------------------------------------------------- C3. the same again */
  const textId = c1?.[0]?.id
  setClipboard({ text: TEXT })
  await capture()
  const c3 = await until(async () => { const s = await shownClips(); return s[0]?.id === textId ? s : null }, 15_000)
  const api3 = await apiClips()
  record('C3', 'the same text captured again is not a second clip: it moves to the top', !!c3 && c3.length === 3 && api3.count === 3 && api3.clips[0].id === textId,
    `clips: ${api3.count}; on top: ${c3?.[0]?.kind} (${c3?.[0]?.id === textId ? 'the first text clip' : 'another clip'})`)

  /* ---------------------------------------------------------------- C4. private */
  const SECRET = `not-for-other-eyes-${randomBytes(4).toString('hex')}`
  await click('[data-testid="clipboard-private-next"]')
  await fillArea('[data-testid="clipboard-text"]', SECRET)
  await click('[data-testid="clipboard-text-keep"]')
  const c4 = await shownCount(4)
  const secretId = c4?.[0]?.id
  const pageText4 = await page.evaluate(() => document.querySelector('[data-testid="clipboard-page"]').innerText)
  const api4 = await apiClips()
  await page.screenshot({ path: path.join(OUT, 'p4-private.png') })
  if (secretId) await inClip(secretId, 'clip-show')
  const opened4 = await until(async () => { const s = (await shownClips()).find((x) => x.id === secretId); return s?.text === SECRET ? s : null }, 10_000)
  if (secretId) await inClip(secretId, 'clip-show')
  const closed4 = await until(async () => { const s = (await shownClips()).find((x) => x.id === secretId); return s?.hidden ? s : null }, 10_000)
  await click('[data-testid="clipboard-private-next"]')
  record('C4', 'text kept as private is hidden in the list and is not in the list the server sends; it is shown on request and hidden again',
    !!c4 && c4[0].private && c4[0].hidden && c4[0].text === null && !pageText4.includes(SECRET) && !JSON.stringify(api4.clips).includes(SECRET) && !!opened4 && !!closed4,
    `private clip hidden: ${c4?.[0]?.hidden}; secret in the page: ${pageText4.includes(SECRET)}; in the server's list: ${JSON.stringify(api4.clips).includes(SECRET)}; shown on request: ${!!opened4}; hidden again: ${!!closed4}`)

  /* ---------------------------------------------------------------- C5. copy back */
  const imageId = c2a?.[0]?.id
  const fileId = c2b?.[0]?.id
  const before5 = written().length
  await inClip(textId, 'clip-copy')
  const w1 = await until(() => (written().length === before5 + 1 ? written() : null), 10_000)
  await inClip(imageId, 'clip-copy')
  const w2 = await until(() => (written().length === before5 + 2 ? written() : null), 10_000)
  const s5 = await shownClips()
  const fileCopy = s5.find((x) => x.id === fileId)?.canCopy
  record('C5', '"Copy" puts a text clip and an image clip back on the clipboard (the stand-in records it); a file has no "Copy", it is downloaded',
    !!w1 && w1.at(-1).kind === 'text' && w1.at(-1).text === TEXT && !!w2 && w2.at(-1).kind === 'image' && w2.at(-1).base64 === PNG_B64 && fileCopy === false,
    `text written identical: ${w1?.at(-1)?.text === TEXT}; image written identical: ${w2?.at(-1)?.base64 === PNG_B64}; "Copy" on the file: ${fileCopy}`)

  /* ---------------------------------------------------------------- C6. add files, paste, drop */
  const up1 = path.join(OUT, 'notes one.txt')
  const up2 = path.join(OUT, 'photo.png')
  fs.writeFileSync(up1, 'first chosen file')
  fs.writeFileSync(up2, Buffer.from(PNG_B64, 'base64'))
  const input = await page.$('[data-testid="clipboard-file-input"]')
  await input.uploadFile(up1, up2)
  const c6a = await shownCount(5)
  // the image is the one already kept, under another name: a clip of its own; the text file is new
  const c6b = await shownCount(6) ?? c6a
  // a paste and a drop as the page receives them (made here: nobody presses keys in this window)
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'pasted on the page')
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  const c6c = await shownCount(7)
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['dropped bytes'], 'dropped.dat', { type: 'application/octet-stream' }))
    document.querySelector('[data-testid="clipboard-page"]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  const c6d = await shownCount(8)
  const names6 = (c6d ?? []).map((x) => x.file ?? x.text ?? x.kind)
  const droppedBack = c6d ? await clipBytes(c6d[0].id) : null
  record('C6', 'files chosen with "Add files", a paste and a drop on the page are kept',
    !!c6b && !!c6c && !!c6d && c6d[0].file === 'dropped.dat' && c6d[1].text === 'pasted on the page' && names6.includes('notes one.txt') && c6d.some((x) => x.kind === 'image' && x.id !== imageId) && Buffer.from(droppedBack.base64, 'base64').toString() === 'dropped bytes',
    `after "Add files" (2 files): ${c6b?.length} clips; after the paste: ${c6c?.length}; after the drop: ${c6d?.length}; top two: ${names6.slice(0, 2).join(' | ')}`)

  /* ---------------------------------------------------------------- C7. search, kind, pin, remove the rest */
  await fill('[data-testid="clipboard-search"]', 'PLAN')
  const found = await until(async () => { const s = await shownClips(); return s.length === 1 ? s : null }, 10_000)
  await fill('[data-testid="clipboard-search"]', '')
  await shownCount(8)
  await page.evaluate(() => [...document.querySelectorAll('[role="radiogroup"][aria-label="Kind of clip"] [role="radio"]')].find((b) => b.textContent.trim() === 'Images').click())
  const images = await until(async () => { const s = await shownClips(); return s.length === 2 && s.every((x) => x.kind === 'image') ? s : null }, 10_000)
  await page.evaluate(() => [...document.querySelectorAll('[role="radiogroup"][aria-label="Kind of clip"] [role="radio"]')].find((b) => b.textContent.trim() === 'All').click())
  await shownCount(8)
  await inClip(fileId, 'clip-pin')
  const pinnedTop = await until(async () => { const s = await shownClips(); return s[0]?.id === fileId && s[0].pinned ? s : null }, 10_000)
  // one removed by its own button
  await inClip(textId, 'clip-delete')
  const c7 = await shownCount(7)
  await click('[data-testid="clipboard-clear"]')
  await page.waitForSelector('[data-testid="confirm-dialog"]', { timeout: 10_000 })
  await page.evaluate(() => { [...document.querySelectorAll('[data-testid="confirm-dialog"] button')].find((b) => b.textContent.trim() === 'Remove').click() })
  const left = await shownCount(1)
  const api7 = await apiClips()
  const stillThere = await clipBytes(fileId)
  await page.screenshot({ path: path.join(OUT, 'p4-pinned-left.png') })
  record('C7', 'search and the kind filter narrow the list; a pinned clip goes to the top; "Remove all that are not pinned" leaves only the pinned clip, with its bytes',
    !!found && found[0].id === fileId && !!images && !!pinnedTop && !!c7 && !c7.some((x) => x.id === textId) && !!left && left[0].id === fileId && api7.count === 1 && api7.clips[0].pinned && sha(Buffer.from(stillThere.base64, 'base64')) === sha(fileData),
    `search "PLAN": ${found?.length} (${found?.[0]?.file}); images: ${images?.length}; pinned on top: ${!!pinnedTop}; after removing one: ${c7?.length}; after removing the rest: ${api7.count} ("${await countLine()}")`)

  /* ---------------------------------------------------------------- C8. who may ask; nothing leaves this device */
  // a frame inside the page, even of the same server, gets no way to the clipboard
  const frame = await page.evaluate(async () => {
    const f = document.createElement('iframe')
    f.src = '/api/v1/status'
    document.body.appendChild(f)
    await new Promise((r) => { f.onload = r; setTimeout(r, 5000) })
    let seen = 'unreadable'
    try { seen = typeof f.contentWindow.appbuilderDesktop } catch { /* another origin */ }
    f.remove()
    return seen
  })
  const outside = [...new Set(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')))]
  record('C8', 'a frame inside the page cannot ask the shell for the clipboard; every request of the window went to the server on this device',
    frame === 'undefined' && outside.length === 0 && requests.length > 10 && errors.length === 0,
    `in a frame: appbuilderDesktop is ${frame}; ${requests.length} requests, to other places: ${outside.length ? outside.slice(0, 5).join(', ') : 'none'}; page errors: ${errors.length}${errors.length ? ' ' + errors.slice(0, 2).join(' | ') : ''}`)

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
