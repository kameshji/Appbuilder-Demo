#!/usr/bin/env node
/**
 * PA Studio (Appbuilder Personal): exit checks of the redesigned Assistant page in a REAL Electron against a REAL server
 * and licence service (in this process) and the production build. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build
 *   node scripts/exit-check/personal-assistant-redesign.mjs
 *
 * THE MODEL IS A SCRIPT: a small server of this run plays a local inference app (LM Studio's usual port 1234 on
 * 127.0.0.1) that speaks the OpenAI-compatible API and answers what the check tells it to. No real model or key is used.
 * A real Ollama on this computer is only asked for its model list by the page's check, and set aside for the run.
 *
 * After the same start as personal-p6.mjs (checks 1 and 3: the window, activation with a Free licence):
 *  R1. the start screen: greeting, provider line, a large centred message box with a round send arrow, no project or
 *      folder picker; the local app is offered and connected;
 *  R2. the model page: every model in drop-downs; this device checked; PA Studio AI with no address, key or URL;
 *  R3. a conversation: the person's bubble on the right, thinking folded and dim, the chat named, the box at the bottom;
 *  R4. feedback: copy, like, dislike with its form, stored in the feedback table and its system view; a question to the
 *      person has only like and dislike;
 *  R5. effort: High uses the large model; a pinned effort stays after a reload and for a new chat; Low the small one;
 *  R6. the + menu with Skills and Tools sub-menus and Search the web; both reach the model; a page opens in the in-app
 *      browser;
 *  R7. back to the top;  R8. Skills is a list; Add skill says "still in development";
 *  R9. 700 px: the chats as a sheet; 390 px: the phone layout and the movable assistant button;
 *  R10. the window asked nothing outside this device; no page errors.
 *
 * Settings: as personal-p1.mjs (EXIT_DB_*, PUPPETEER_CORE, KEEP); OUT defaults to .sandbox/personal-assistant-redesign;
 * EXIT_DB_NAME to appbuilder_exit_personal_assistant. Screenshots go to OUT.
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
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personal_assistant' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-assistant-redesign'))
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
  log(`PA Studio assistant redesign exit check: database ${DB.database}, Electron ${electronExe}`)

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

  /* ================================================================ the assistant, redesigned */
  const requests = []
  page.on('request', (r) => requests.push(r.url()))
  const http = await import('node:http')
  const { RELAY_URL } = await mod('server', 'core', 'assistant', 'relay.ts')
  /** a local inference app of this run on LM Studio's usual port: answers in order; remembers every request */
  const model = { script: [], seen: [] }
  const MODELS = ['tiny-chat', 'big-chat', 'other-model']
  const modelServer = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}
      model.seen.push({ path: req.url, body })
      const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
      if (req.url === '/v1/models') return send(200, { object: 'list', data: MODELS.map((id) => ({ id, object: 'model', owned_by: 'exit-check' })) })
      if (req.url !== '/v1/chat/completions') return send(404, { error: 'no such path' })
      const a = model.script.shift() ?? { text: 'ok' }
      send(200, {
        choices: [{ message: { role: 'assistant', content: a.text ?? '', ...(a.thinking ? { reasoning_content: a.thinking } : {}), ...(a.calls ? { tool_calls: a.calls.map((c, i) => ({ id: c.id ?? `call_${model.seen.length}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) } }],
        usage: { prompt_tokens: 300, completion_tokens: 50 },
      })
    })
  })
  const LOCAL_PORT = 1234
  if (await portOpen(LOCAL_PORT)) throw new Error(`Port ${LOCAL_PORT} is taken; this check plays LM Studio there.`)
  await new Promise((r, j) => { modelServer.once('error', j); modelServer.listen(LOCAL_PORT, '127.0.0.1', r) })
  closers.push(() => new Promise((r) => { modelServer.close(() => r()); modelServer.closeAllConnections() }))
  const LOCAL_URL = `http://127.0.0.1:${LOCAL_PORT}/v1`
  const chats = () => model.seen.filter((r) => r.path === '/v1/chat/completions')

  const T = (id) => `[data-testid="${id}"]`
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
  const fillArea = (sel, value) => page.evaluate((s, v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, sel, value)
  const has = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && e.getBoundingClientRect().width > 0 }, sel)
  // a Radix menu opens on pointerdown (not on click)
  const openMenu = (sel) => page.evaluate((s) => {
    const el = document.querySelector(s)
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }))
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }))
  }, sel)
  const entries = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="assistant-entry"]')].map((e) => ({ kind: e.getAttribute('data-kind'), tool: e.getAttribute('data-tool'), text: e.innerText })))
  const idle = () => until(() => page.evaluate(() => !document.querySelector('[data-testid="assistant-busy"]')), 60_000)
  const say = async (text) => {
    await fillArea(T('assistant-text'), text)
    await click(T('assistant-send'))
    await sleep(300)
    await idle()
    await sleep(300)
  }
  const part = async (p) => { await click(`[data-testid="assistant-part"][data-part="${p}"]`); await sleep(300) }
  const newChat = async () => { await click(T('assistant-new-chat')); await sleep(300) }
  const goChat = async () => { await click(T('assistant-new-chat')); await page.waitForSelector(T('assistant-text'), { timeout: 10_000 }); await sleep(200) }
  const toAssistant = async () => {
    await page.evaluate(() => { location.hash = '#u-assistant' })
    await page.waitForSelector(T('assistant-page'), { timeout: 30_000 })
    await sleep(500)
  }
  const sql = async (q, params = []) => {
    const c = new pg.Client(DB)
    await c.connect()
    try { return (await c.query(q, params)).rows } finally { await c.end() }
  }
  const feedbackTable = async () => { const r = await sql("SELECT table_schema FROM information_schema.tables WHERE table_name = 'ab_assistant_feedback' AND table_type = 'BASE TABLE'"); return `"${r[0].table_schema}".ab_assistant_feedback` }
  await page.setViewport({ width: 1280, height: 860 })

  /* ---------------------------------------------------------------- R1. the start screen; a local app is found and connected */
  // a real Ollama on this computer would be offered first: set aside for this run (only the page's own list of dismissed apps)
  await page.evaluate(() => localStorage.setItem('pa-studio.assistant.local-dismissed', JSON.stringify(['http://127.0.0.1:11434/v1'])))
  await toAssistant()
  await page.waitForSelector(T('assistant-start'), { timeout: 30_000 })
  const prompt = await until(() => page.evaluate(() => { const p = document.querySelector('[data-testid="assistant-local-prompt"]'); return p ? { base: p.getAttribute('data-base-url'), text: p.innerText } : null }), 15_000)
  const start = await page.evaluate(() => {
    const s = document.querySelector('[data-testid="assistant-start"]')
    const box = document.querySelector('[data-testid="assistant-composer"]')
    const send = document.querySelector('[data-testid="assistant-send"]')
    const sr = s.getBoundingClientRect()
    const br = box.getBoundingClientRect()
    return {
      greeting: document.querySelector('[data-testid="assistant-greeting"]')?.textContent ?? '',
      line: document.querySelector('[data-testid="assistant-provider-line"]')?.textContent ?? '',
      centred: Math.abs((br.left + br.right) / 2 - (sr.left + sr.right) / 2) < 4 && br.top > sr.top + 40,
      boxWidth: Math.round(br.width),
      sendIcon: !!send?.querySelector('svg') && send.textContent.trim() === '' && send.getAttribute('aria-label') === 'Send',
      folders: /\b(project|folder)s?\b/i.test(s.innerText),
    }
  })
  await shot('r1-start')
  await click(T('assistant-local-connect'))
  const connected = await until(async () => { const o = (await inPage('GET', '/assistant')).data; return o.settings.provider.kind === 'ollama' && o.settings.provider.baseUrl === LOCAL_URL ? o : null }, 15_000)
  const promptGone = await until(() => page.evaluate(() => !document.querySelector('[data-testid="assistant-local-prompt"]')), 5_000)
  record('R1', 'the start screen: greeting, provider line, a large centred message box with a round send arrow, no project or folder picker; a local app on its usual port is offered and connected',
    /What can I help with\?$/.test(start.greeting) && !!start.line && start.centred && start.boxWidth >= 600 && start.sendIcon && !start.folders && prompt?.base === LOCAL_URL && /LM Studio/.test(prompt.text) && /3 models/.test(prompt.text)
      && !!connected && connected.settings.models.small.id === 'tiny-chat' && !!promptGone,
    `greeting "${start.greeting}"; provider line "${start.line}"; box centred ${start.centred}, ${start.boxWidth} px; send is an icon ${start.sendIcon}; prompt for ${prompt?.base ?? 'none'}; connected: ${connected?.settings.provider.baseUrl ?? 'no'} with ${connected?.settings.models.small.id ?? '-'}`)

  /* ---------------------------------------------------------------- R2. the model page: every model in a drop-down; this device; PA Studio AI shows no details */
  await part('settings')
  await page.waitForSelector(T('assistant-model-small'), { timeout: 15_000 })
  await until(() => page.evaluate(() => document.querySelectorAll('[data-testid="assistant-model-small"] option').length >= 3), 10_000)
  const sel = await page.evaluate(() => ({
    small: [...document.querySelectorAll('[data-testid="assistant-model-small"] option')].map((o) => o.value),
    large: [...document.querySelectorAll('[data-testid="assistant-model-large"] option')].map((o) => o.value),
    tag: document.querySelector('[data-testid="assistant-model-small"]').tagName,
  }))
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="assistant-model-large"]')
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, 'big-chat')
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await click(T('assistant-settings-save'))
  const large = await until(async () => ((await inPage('GET', '/assistant')).data.settings.models.large.id === 'big-chat' ? true : null), 10_000)
  const device = await until(() => page.evaluate(() => { const v = document.querySelector('[data-testid="assistant-device-verdict"]'); return v ? { verdict: v.getAttribute('data-verdict'), say: v.textContent, servers: [...document.querySelectorAll('[data-testid="assistant-local-server"]')].map((x) => x.getAttribute('data-base-url')) } : null }), 15_000)
  await shot('r2-model')
  await page.evaluate(() => [...document.querySelectorAll('[role="radiogroup"][aria-label="Provider"] [role="radio"]')].find((b) => b.textContent.trim() === 'PA Studio AI').click())
  await sleep(300)
  const relayView = await page.evaluate((u) => ({
    address: !!document.querySelector('[data-testid="assistant-base-url"]'),
    key: !!document.querySelector('[data-testid="assistant-key"]'),
    url: document.documentElement.outerHTML.includes(u) || document.documentElement.outerHTML.includes(new URL(u).host),
    status: document.querySelector('[data-testid="assistant-relay-status"]')?.textContent ?? '',
  }), RELAY_URL)
  const ovRelay = JSON.stringify((await inPage('GET', '/assistant')).data)
  await shot('r2-pa-studio-ai')
  record('R2', 'the model page lists every model of the connection in drop-downs (large with None); this device is checked; PA Studio AI is one choice with no address, key or URL anywhere',
    sel.tag === 'SELECT' && MODELS.every((m) => sel.small.includes(m)) && sel.large[0] === '' && MODELS.every((m) => sel.large.includes(m)) && !!large && !!device && ['good', 'ok', 'slow', 'no'].includes(device.verdict) && device.servers.includes(LOCAL_URL)
      && !relayView.address && !relayView.key && !relayView.url && !!relayView.status && !ovRelay.includes(new URL(RELAY_URL).host),
    `small: ${sel.small.join(', ')}; large: ${sel.large.map((x) => x || 'None').join(', ')}; device "${device?.say}" (${device?.verdict}), local apps ${device?.servers.join(', ')}; PA Studio AI: address field ${relayView.address}, key field ${relayView.key}, its URL in the page ${relayView.url}, in the server's answer ${ovRelay.includes(new URL(RELAY_URL).host)}; "${relayView.status}"`)

  /* ---------------------------------------------------------------- R3. a conversation: bubble, folded thinking, a title, the box at the bottom */
  await goChat()
  model.script.push({ thinking: 'The person wants the open tasks of this week. There are none listed yet, so I say so.', text: 'You have no open tasks for this week yet. Shall I add one?' })
  await say('can you please list my open tasks for this week?')
  const e3 = await entries()
  const look3 = await page.evaluate(() => {
    const log = document.querySelector('[data-testid="assistant-log"]').getBoundingClientRect()
    const u = document.querySelector('[data-testid="assistant-entry"][data-kind="user"]')
    const bubble = u.getBoundingClientRect()
    const answer = document.querySelector('[data-testid="assistant-entry"][data-kind="assistant"]').getBoundingClientRect()
    const th = document.querySelector('[data-testid="assistant-thinking"]')
    const box = document.querySelector('[data-testid="assistant-composer"]').getBoundingClientRect()
    return {
      right: log.right - bubble.right < 40 && bubble.left > answer.left + 100,
      fab: !!document.querySelector('[data-testid="assistant-fab"]'),
      // the thinking block (chat/ui.tsx ThinkingBlock): folded unless the person opens it
      thinking: !!th && th.dataset.open === 'false' && /Thought it through|Thinking/.test(th.innerText),
      dim: th ? getComputedStyle(th.querySelector('[data-testid="assistant-thinking-toggle"]')).color : '',
      body: th ? getComputedStyle(document.body).color : '',
      boxBottom: Math.round(window.innerHeight - box.bottom),
    }
  })
  await page.click('[data-testid="assistant-thinking-toggle"]')
  await sleep(150)
  const thinkingText = await page.evaluate(() => document.querySelector('[data-testid="assistant-thinking"]').innerText)
  await page.click('[data-testid="assistant-thinking-toggle"]')
  const title3 = await until(() => page.evaluate(() => [...document.querySelectorAll('[data-testid="assistant-chat-item"]')].map((x) => x.innerText.trim()).find((t) => /tasks/i.test(t)) ?? null), 10_000)
  await shot('r3-conversation')
  record('R3', 'a conversation: the person\'s message on the right, the thinking folded and dim, opened on a click; the chat is named from the first exchange; the message box stays at the bottom',
    e3.map((e) => e.kind).join(',') === 'user,assistant' && look3.right && look3.thinking && look3.dim !== look3.body && /open tasks of this week/.test(thinkingText) && title3 === 'List my open tasks for this week' && look3.boxBottom >= 0 && look3.boxBottom < 60 && !look3.fab,
    `entries ${e3.map((e) => e.kind).join(', ')}; bubble on the right ${look3.right}; thinking folded ${look3.thinking}, colour ${look3.dim} (text ${look3.body}); title "${title3}"; box ${look3.boxBottom} px above the bottom; assistant button over the page ${look3.fab}`)

  /* ---------------------------------------------------------------- R4. feedback: copy, like, dislike with the form; a question has only like and dislike */
  await page.evaluate(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t) } } }) })
  const answerBar = '[data-testid="assistant-entry"][data-kind="assistant"] [data-testid="assistant-feedback"]'
  const bar4 = await page.evaluate((s) => { const b = document.querySelector(s); return { copy: !!b.querySelector('[data-testid="assistant-copy"]'), like: !!b.querySelector('[data-testid="assistant-like"]'), dislike: !!b.querySelector('[data-testid="assistant-dislike"]') } }, answerBar)
  await click(`${answerBar} [data-testid="assistant-copy"]`)
  await sleep(200)
  const copied = await page.evaluate(() => window.__copied)
  const chatId = (await inPage('GET', '/assistant/chats')).data.chats.find((c) => /tasks/i.test(c.title))?.id
  await click(`${answerBar} [data-testid="assistant-like"]`)
  const liked = await until(async () => { const r = await sql(`SELECT kind FROM ${await feedbackTable()} WHERE chat_id = $1`, [chatId]); return r[0]?.kind === 'like' ? true : null }, 10_000)
  await click(`${answerBar} [data-testid="assistant-dislike"]`)
  await page.waitForSelector(T('assistant-dislike-form'), { timeout: 10_000 })
  await shot('r4-dislike-form')
  const formText = await page.evaluate(() => document.querySelector('[data-testid="assistant-dislike-form"]').innerText)
  await fillArea(T('assistant-dislike-expected'), 'A list of my tasks with due dates.')
  await fillArea(T('assistant-dislike-got'), 'A question back instead of the list.')
  await click(T('assistant-dislike-send'))
  const row4 = await until(async () => { const r = await sql(`SELECT * FROM ${await feedbackTable()} WHERE chat_id = $1`, [chatId]); return r[0]?.kind === 'dislike' ? r[0] : null }, 10_000)
  const sysView = await sql(`SELECT table_schema, table_name FROM information_schema.views WHERE table_name ILIKE '%assistant_feedback%'`)
  const viewRows = sysView[0] ? await sql(`SELECT count(*)::int AS n FROM "${sysView[0].table_schema}"."${sysView[0].table_name}"`) : [{ n: 0 }]
  // a question to the person: only like and dislike
  model.script.push({ calls: [{ name: 'ask_person', args: { kind: 'choice', question: 'Which day should the task be on?', options: ['Monday', 'Tuesday'] } }] })
  await say('Add a task to call the plumber')
  const askBar = await page.evaluate(() => { const e = [...document.querySelectorAll('[data-testid="assistant-entry"][data-kind="ask"]')].at(-1); const b = e?.querySelector('[data-testid="assistant-feedback"]'); return b ? { copy: !!b.querySelector('[data-testid="assistant-copy"]'), like: !!b.querySelector('[data-testid="assistant-like"]'), dislike: !!b.querySelector('[data-testid="assistant-dislike"]') } : null })
  await shot('r4-ask')
  model.script.push({ text: 'Added for Monday.' })
  await page.evaluate(() => [...document.querySelectorAll('[data-testid="assistant-ask-option"]')].find((b) => b.textContent.trim() === 'Monday').click())
  await sleep(300)
  await idle()
  record('R4', 'under an answer: copy, like and dislike; copy takes the answer, like is stored; dislike asks what was expected and what came, and is stored in the feedback table and its system view; under a question only like and dislike',
    bar4.copy && bar4.like && bar4.dislike && copied.length === 1 && /no open tasks/.test(copied[0]) && !!liked && /What did you expect\?/.test(formText) && /What did you get instead\?/.test(formText)
      && !!row4 && row4.expected === 'A list of my tasks with due dates.' && row4.got === 'A question back instead of the list.' && row4.message_index === 1 && /no open tasks/.test(row4.message_text) && row4.chat_title === 'List my open tasks for this week'
      && viewRows[0].n >= 1 && !!askBar && !askBar.copy && askBar.like && askBar.dislike,
    `answer bar: copy ${bar4.copy}, like ${bar4.like}, dislike ${bar4.dislike}; copied "${(copied[0] ?? '').slice(0, 40)}"; like stored ${!!liked}; dislike row: ${row4 ? `${row4.kind}, message ${row4.message_index}, "${row4.expected}" / "${row4.got}"` : 'none'}; system view ${sysView[0]?.table_name ?? 'missing'} rows ${viewRows[0].n}; question bar: ${askBar ? `copy ${askBar.copy}, like ${askBar.like}, dislike ${askBar.dislike}` : 'none'}`)

  /* ---------------------------------------------------------------- R5. effort: High uses the large model; a pinned effort stays for new chats */
  await goChat()
  const effortBefore = await page.evaluate(() => document.querySelector('[data-testid="assistant-effort"]').getAttribute('data-effort'))
  await openMenu(T('assistant-effort'))
  await page.waitForSelector('[data-testid="assistant-effort-option"][data-effort="high"]', { timeout: 5_000 })
  await shot('r5-effort')
  await click('[data-testid="assistant-effort-option"][data-effort="high"]')
  await sleep(200)
  model.script.push({ text: 'A careful answer.' })
  await say('Think hard about my week')
  const highModel = chats().at(-1).body.model
  await openMenu(T('assistant-effort'))
  await page.waitForSelector(T('assistant-effort-pin'), { timeout: 5_000 })
  await click(T('assistant-effort-pin'))
  await sleep(200)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await toAssistant()
  await goChat()
  const pinned5 = await page.evaluate(() => { const c = document.querySelector('[data-testid="assistant-effort"]'); return { effort: c.getAttribute('data-effort'), pinned: c.hasAttribute('data-pinned') } })
  // back to Balanced, not pinned
  await openMenu(T('assistant-effort'))
  await page.waitForSelector(T('assistant-effort-pin'), { timeout: 5_000 })
  await click(T('assistant-effort-pin'))
  await sleep(200)
  await openMenu(T('assistant-effort'))
  await page.waitForSelector('[data-testid="assistant-effort-option"][data-effort="low"]', { timeout: 5_000 })
  await click('[data-testid="assistant-effort-option"][data-effort="low"]')
  await sleep(200)
  model.script.push({ text: 'Short.' })
  await say('Quick one')
  const lowReq = chats().at(-1).body
  record('R5', 'the effort on the message box: Balanced at first; High uses the large model; pinned, it stays after a reload and for a new chat; Low uses the small model with a shorter answer',
    effortBefore === 'balanced' && highModel === 'big-chat' && pinned5.effort === 'high' && pinned5.pinned && lowReq.model === 'tiny-chat',
    `at first ${effortBefore}; High asked ${highModel}; after reload and a new chat: ${pinned5.effort}${pinned5.pinned ? ' (pinned)' : ''}; Low asked ${lowReq.model}, answer tokens ${lowReq.max_tokens ?? lowReq.max_completion_tokens ?? '?'}`)

  /* ---------------------------------------------------------------- R6. the + menu: Skills and Tools as sub-menus; a skill and the web reach the model; a page opens in the in-app browser */
  await goChat()
  await openMenu(T('assistant-plus'))
  await page.waitForSelector(T('assistant-plus-menu'), { timeout: 5_000 })
  const top6 = await page.evaluate(() => [...document.querySelectorAll('[data-testid="assistant-plus-menu"] [role="menuitem"]')].map((x) => x.innerText.trim().split('\n')[0]))
  await click(T('assistant-plus-skills'))
  await page.waitForSelector(T('assistant-plus-skill'), { timeout: 5_000 })
  await shot('r6-plus-skills')
  const skill6 = await page.evaluate(() => { const s = [...document.querySelectorAll('[data-testid="assistant-plus-skill"]')].find((x) => x.getAttribute('data-skill')); s.setAttribute('data-exit-pick', ''); return { id: s.getAttribute('data-skill'), name: s.innerText.trim().split('\n')[0] } })
  await click('[data-exit-pick]')
  await sleep(300)
  await openMenu(T('assistant-plus'))
  await page.waitForSelector(T('assistant-plus-web'), { timeout: 5_000 })
  await click(T('assistant-plus-web'))
  await sleep(300)
  const chips6 = { skill: await has(T('assistant-skill-chip')), web: await has(T('assistant-web-chip')) }
  await shot('r6-chips')
  model.script.push({ calls: [{ name: 'open_web_page', args: { url: 'https://example.com/' } }] }, { text: 'I opened example.com for you.' })
  await say('Open example.com')
  const sys6 = chats().at(-2).body.messages[0].content
  const browserShown = await until(() => page.evaluate(() => (location.hash.startsWith('#u-browser') ? location.hash : null)), 10_000)
  await sleep(800)
  await shot('r6-browser')
  // back in the chat: the receipt is there, and reading the chat again does not open the page again
  await toAssistant()
  await page.evaluate(() => [...document.querySelectorAll('[data-testid="assistant-chat-item"] button')].find((b) => b.textContent.trim() === 'Open example.com').click())
  const receipt6 = await until(() => page.evaluate(() => document.querySelector('[data-testid="assistant-web-link"]')?.getAttribute('data-href') ?? null), 10_000)
  await sleep(1000)
  const reopened = await page.evaluate(() => location.hash.startsWith('#u-browser'))
  await shot('r6-receipt')
  record('R6', 'the + menu has Skills and Tools as sub-menus and Search the web; a chosen skill and the web reach the model; a page the assistant opens is a receipt and opens in the in-app browser',
    top6.some((t) => /Skills/.test(t)) && top6.some((t) => /Tools/.test(t)) && top6.some((t) => /web/i.test(t)) && chips6.skill && chips6.web && sys6.includes('The person chose this skill for the request') && sys6.includes('search the web for this request')
      && receipt6 === 'https://example.com/' && !!browserShown && !reopened,
    `menu: ${top6.join(' | ')}; skill chosen "${skill6.name}"; chips: skill ${chips6.skill}, web ${chips6.web}; skill in the rules ${sys6.includes('The person chose this skill')}, web in the rules ${sys6.includes('search the web for this request')}; receipt ${receipt6}; in-app browser ${browserShown}; opened again on reading the chat ${reopened}`)

  /* ---------------------------------------------------------------- R7. back to the top */
  await toAssistant()
  await goChat()
  model.script.push({ text: Array.from({ length: 60 }, (_, i) => `${i + 1}. A line of a long answer about planning the week.`).join('\n') })
  await say('Give me a long plan')
  await page.evaluate(() => [...document.querySelectorAll('[data-testid="assistant-log"] button')].find((b) => b.textContent.trim() === 'Show all')?.click())
  await sleep(300)
  const scrollerSel = await page.evaluate(() => { const log = document.querySelector('[data-testid="assistant-log"]'); let p = log.parentElement; while (p && !(p.scrollHeight > p.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement; if (!p) return false; p.setAttribute('data-exit-scroller', ''); p.scrollTop = p.scrollHeight; p.dispatchEvent(new Event('scroll')); return true })
  const topShown = await until(() => has(T('assistant-top')), 5_000)
  await shot('r7-back-to-top')
  if (topShown) await click(T('assistant-top'))
  const atTop = await until(() => page.evaluate(() => (document.querySelector('[data-exit-scroller]')?.scrollTop ?? 999) < 5), 5_000)
  record('R7', 'a long conversation shows a back-to-top button; it goes back to the top', scrollerSel && !!topShown && !!atTop, `scroll area ${scrollerSel}; button shown ${!!topShown}; back at the top ${!!atTop}`)

  /* ---------------------------------------------------------------- R8. Skills: a list only; Add skill says it is coming */
  await part('skills')
  await page.waitForSelector(T('assistant-skills'), { timeout: 10_000 })
  const skills8 = await page.evaluate(() => {
    const add = document.querySelector('[data-testid="assistant-skill-add"]').getBoundingClientRect()
    const page = document.querySelector('[data-testid="assistant-skills"]').getBoundingClientRect()
    return { form: !!document.querySelector('[data-testid="assistant-skill-form"]') || !!document.querySelector('[data-testid="assistant-skill-name"]'), rows: document.querySelectorAll('[data-testid="assistant-skill-row"]').length, topRight: add.right > page.right - 60 && add.top < page.top + 20 }
  })
  await click(T('assistant-skill-add'))
  await page.waitForSelector(T('assistant-skill-soon'), { timeout: 5_000 })
  const soon = await page.evaluate(() => document.querySelector('[data-testid="assistant-skill-soon"]').innerText)
  await shot('r8-skill-soon')
  // a click outside does not close it
  await page.mouse.click(10, 10)
  await sleep(300)
  const stays = await has(T('assistant-skill-soon'))
  await click(T('assistant-skill-soon-ok'))
  await sleep(300)
  const closed = !(await has(T('assistant-skill-soon')))
  record('R8', 'Skills is a list without a form; Add skill (top right) opens a blocking message that it is still in development',
    !skills8.form && skills8.rows > 0 && skills8.topRight && /still in development/.test(soon) && /available soon/.test(soon) && stays && closed,
    `form on the page ${skills8.form}; skills listed ${skills8.rows}; button top right ${skills8.topRight}; "${soon.replace(/\s+/g, ' ').slice(0, 90)}"; stays on an outside click ${stays}; OK closes ${closed}`)

  /* ---------------------------------------------------------------- R9. narrow windows: 700 px strip and sheet; 390 px phone layout */
  await page.setViewport({ width: 700, height: 860 })
  await toAssistant()
  await goChat().catch(() => {})
  const strip = { rail: await has(T('assistant-rail')), open: await has(T('assistant-chats-open')) }
  await click(T('assistant-chats-open'))
  const sheet = await until(() => page.evaluate(() => document.querySelector('[data-testid="assistant-chats-sheet"]')?.querySelectorAll('[data-testid="assistant-chat-item"]').length || null), 5_000)
  await shot('r9-700-sheet')
  await page.keyboard.press('Escape').catch(() => {})
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await toAssistant()
  await sleep(500)
  const phone = await page.evaluate(() => ({
    bar: !!document.querySelector('#page-bar [data-testid="assistant-chats-open"]'),
    composer: !!document.querySelector('[data-testid="assistant-text"]')?.closest('[data-fab-avoid]'),
    rail: (() => { const r = document.querySelector('[data-testid="assistant-rail"]'); return !!r && r.getBoundingClientRect().width > 0 })(),
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  }))
  await shot('r9-390')
  await page.goto(`${origin}/#u-notes`, { waitUntil: 'domcontentloaded' }).catch(() => {})
  const fab = await until(() => has(T('assistant-fab')), 10_000)
  await shot('r9-390-fab')
  await page.setViewport({ width: 1280, height: 860 })
  record('R9', 'at 700 px the chats are a sheet from a strip; at 390 px the phone layout stays: the bar, the message box at the bottom, the movable assistant button on other pages',
    !strip.rail && strip.open && !!sheet && phone.bar && phone.composer && !phone.rail && !phone.overflow && !!fab,
    `700 px: rail ${strip.rail}, strip button ${strip.open}, chats in the sheet ${sheet}; 390 px: bar ${phone.bar}, composer at the bottom ${phone.composer}, rail ${phone.rail}, sideways scroll ${phone.overflow}; assistant button on Notes ${!!fab}`)

  /* ---------------------------------------------------------------- R10. nothing left the device from the window; no page errors */
  const outside = [...new Set(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')))]
  record('R10', 'the window asked nothing outside this device; every model call came from the server; no page errors',
    outside.length === 0 && errors.length === 0 && chats().length >= 8,
    `requests to other places: ${outside.length ? outside.slice(0, 3).join(', ') : 'none'}; model calls ${chats().length}; page errors ${errors.length}${errors.length ? ' ' + errors.slice(0, 2).join(' | ') : ''}`)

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
