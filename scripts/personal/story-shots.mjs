#!/usr/bin/env node
/**
 * Screens for the PA Studio website's story: a tailoring shop ("Silai Studio") set up and run by chatting with the
 * assistant. In the REAL Electron shell against the sandbox database and a licence service of this run, as
 * gallery-shots.mjs. THE MODEL IS A SCRIPT: a small OpenAI-compatible server of this run answers each message with
 * the tool call or text written below; no real model or key is used. The names and numbers are made up. DEVELOPER TOOL.
 *
 *   npm run build
 *   EXIT_DB_PORT=5436 node scripts/personal/story-shots.mjs
 *
 * Writes .sandbox/story/*.png (desktop 1440x900 and phone 390x844); scripts/personal/site-crops.ps1 turns them into
 * pastudio-site/assets/story-*.jpg.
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
const DB = { host: '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: 'appbuilder_exit_story' }
if ([5433, 5174].includes(DB.port)) throw new Error('That port belongs to the real install.')
const OUT = path.join(root, '.sandbox', 'story')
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
import http from 'node:http'

const ORDERS = `Customer,Phone,Garment,Due on,Price,Paid,Status
Meena Sharma,98260 41120,Lehenga,2026-12-18,4800,2400,Stitching
Ritu Agarwal,97540 22871,Blouse (2),2026-12-16,1300,1300,Ready
Farah Khan,99260 31845,Kurta set,2026-12-17,1800,1000,Cutting
Pooja Iyer,98930 66702,Saree blouse,2026-12-19,1450,0,Measured
Neha Gupta,97520 18834,Salwar suit,2026-12-15,2200,2200,Delivered
Kavita Joshi,91790 54410,Blouse,2026-12-20,950,500,Stitching
Sunita Rao,98270 90213,Lehenga alteration,2026-12-16,1200,0,Ready`
const CUSTOMERS = `Name,Phone,Measurements,Notes
Meena Sharma,98260 41120,"Bust 34, waist 28, length 40",Wedding on 22 Dec
Ritu Agarwal,97540 22871,"Bust 36, sleeve 9",Likes boat neck
Farah Khan,99260 31845,"Chest 38, length 42",
Pooja Iyer,98930 66702,"Bust 33, waist 27",Pays at delivery
Kavita Joshi,91790 54410,"Bust 35, sleeve 11",`

/** what the scripted model says: a message of the person matching `when` gets `calls`; the result of a tool gets `after` */
const SAY = [
  { when: /tailoring shop/i, calls: [{ name: 'set_up_lists', args: { lists: [
    { name: 'Orders', columns: [{ name: 'Customer', type: 'text' }, { name: 'Phone', type: 'phone' }, { name: 'Garment', type: 'text' }, { name: 'Due on', type: 'date' }, { name: 'Price', type: 'currency' }, { name: 'Paid', type: 'currency' }, { name: 'Status', type: 'choice', choices: ['Measured', 'Cutting', 'Stitching', 'Ready', 'Delivered'] }] },
    { name: 'Customers', columns: [{ name: 'Name', type: 'text' }, { name: 'Phone', type: 'phone' }, { name: 'Measurements', type: 'multiline' }, { name: 'Notes', type: 'multiline' }] },
  ] } }] },
  { when: /app for my orders/i, calls: [{ name: 'make_app', args: { name: 'Silai Studio', lists: ['Orders', 'Customers'] } }] },
  { when: /header teal/i, calls: [{ name: 'change_app', args: { app: 'Silai Studio', changes: [
    { do: 'set', target: 'HomeTitle', property: 'Text', formula: '"Silai Studio: orders and customers"' },
    { do: 'set', target: 'HomeHeader', property: 'Fill', formula: 'RGBA(15, 118, 110, 1)' },
  ] } }] },
  { when: /bill for Ritu/i, calls: [{ name: 'make_bill', args: { to: 'Ritu Agarwal', from: 'Silai Studio', phone: '97540 22871', items: [{ item: 'Blouse stitching', qty: 2, rate: 650 }, { item: 'Fall and pico', qty: 1, rate: 150 }] } }] },
  { when: /^who still owes/i, calls: [{ name: 'summarize_table', args: { table: 'Orders', group_by: 'Customer', sum: 'Price', minus: 'Paid' } }] },
]
const AFTER = {
  set_up_lists: 'Your two lists are ready: Orders and Customers. Shall I make an app for them?',
  make_app: 'Silai Studio is ready, with a screen for each list and a form to add orders. Ask me here for any change.',
  change_app: 'Done: the title and the header colour are changed. Undo puts them back.',
  make_bill: 'Here is the bill for Ritu Agarwal: 1,450 in all. Print it, or send it on WhatsApp.',
  summarize_table: '6,300 is still due from 5 customers. Meena Sharma owes the most: 2,400 on her lehenga.',
}
const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p.text ?? '').join(' ') : '')
function answer(body) {
  const msgs = body.messages ?? []
  const last = msgs.at(-1)
  if (!body.tools?.length) return { text: 'Silai Studio' }
  if (last?.role === 'tool') {
    const call = msgs.flatMap((m) => m.tool_calls ?? []).find((c) => c.id === last.tool_call_id)
    return { text: AFTER[call?.function?.name] ?? 'Done.' }
  }
  const said = textOf([...msgs].reverse().find((m) => m.role === 'user'))
  const line = said.trim().split('\n').at(-1).trim()
  const rule = SAY.find((r) => r.when.test(line)) ?? SAY.find((r) => r.when.test(said))
  return rule ? { calls: rule.calls } : { text: 'Done.' }
}

let shell = null, licServer = null, licDb = null, browser = null, modelServer = null
try {
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  let n = 0
  modelServer = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
      if (req.url.endsWith('/models')) return send(200, { object: 'list', data: [{ id: 'local-model', object: 'model', owned_by: 'story' }] })
      if (!req.url.endsWith('/chat/completions')) return send(404, { error: 'no such path' })
      const a = answer(raw ? JSON.parse(raw) : {})
      n++
      send(200, { choices: [{ message: { role: 'assistant', content: a.text ?? '', ...(a.calls ? { tool_calls: a.calls.map((c, i) => ({ id: `call_${n}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) } }], usage: { prompt_tokens: 300, completion_tokens: 50 } })
    })
  })
  await new Promise((r) => modelServer.listen(0, '127.0.0.1', r))
  for (const d of [DB.database, `${DB.database}_lic`]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }
  const KEY_PASS = `g-${randomBytes(12).toString('hex')}`
  const KEY = generateLicenceKey(KEY_PASS)
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${DB.user}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${DB.database}_lic` }
  const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Story', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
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
  if (await page.waitForSelector('[data-testid="welcome-setup"]', { timeout: 10_000 }).catch(() => null)) {
    await page.evaluate(() => { const bs = [...document.querySelectorAll('[data-testid="welcome-setup"] button')]; for (const t of ['Services', 'Bills and payments', 'Customers and follow-ups']) bs.find((x) => x.textContent.trim().startsWith(t))?.click() })
    await sleep(300)
    await click('[data-testid="welcome-start"]')
    await page.waitForSelector('[data-testid="welcome-setup"]', { hidden: true, timeout: 10_000 })
  }
  // the sample workspace (Contacts and Orders, the Contacts app) makes way for the shop's own lists
  const ws = async () => (await api('GET', '/workspace')).data ?? {}
  for (const a of (await ws()).apps ?? []) { const r = await api('DELETE', `/apps/${a.id}`); console.log(`app ${a.name}: ${r.status}`) }
  for (const name of ['Orders', 'Contacts']) {
    const t = ((await ws()).tables ?? []).find((x) => x.displayName === name)
    if (t) { const r = await api('DELETE', `/tables/${t.id}?dropSource=1`); console.log(`table ${name}: ${r.status} ${r.status === 200 || r.status === 204 ? '' : JSON.stringify(r.data)}`) }
  }
  const set = await api('PUT', '/assistant/settings', { provider: { kind: 'ollama', baseUrl: `http://127.0.0.1:${modelServer.address().port}/v1` }, models: { small: { id: 'local-model' } } })
  if (set.status !== 200) throw new Error(`model settings ${set.status} ${JSON.stringify(set.data)}`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="portal-root"]', { timeout: 60_000 })
  await page.evaluate(() => localStorage.setItem('pa-studio.assistant.local-dismissed', JSON.stringify(['http://127.0.0.1:11434/v1', 'http://127.0.0.1:1234/v1'])))

  const T = (id) => `[data-testid="${id}"]`
  const shot = async (name) => { await page.mouse.move(2, 2); await sleep(600); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log(`shot ${name}`) }
  const size = (w, h, dpr = 2) => page.setViewport({ width: w, height: h, deviceScaleFactor: dpr })
  const visible = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].some((e) => e.getBoundingClientRect().width > 0), sel)
  const clickVisible = (sel) => page.evaluate((s) => { const e = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 0); if (!e) throw new Error(`nothing to click: ${s}`); e.click() }, sel)
  const idle = () => until(() => page.evaluate(() => ![...document.querySelectorAll('[data-testid="assistant-busy"]')].some((e) => e.getBoundingClientRect().width > 0)), 60_000)
  const say = async (text, scope = '') => {
    const sel = `${scope} ${T('assistant-text')}`.trim()
    await page.evaluate((s, v) => { const el = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 0); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }, sel, text)
    await sleep(200)
    await clickVisible(`${scope} ${T('assistant-send')}`.trim())
    await sleep(800)
    await idle()
    await sleep(800)
  }
  const approve = async () => { await until(() => visible(T('assistant-approve')), 20_000); await clickVisible(T('assistant-approve')); await sleep(1000); await idle(); await sleep(1200) }
  const newChat = async () => {
    await page.evaluate(() => { location.hash = '#u-assistant' })
    await page.waitForSelector(T('assistant-page'), { timeout: 30_000 })
    await sleep(800)
    if (await visible(T('assistant-new-chat'))) await clickVisible(T('assistant-new-chat'))
    else if (await visible(T('assistant-new-chat-strip'))) await clickVisible(T('assistant-new-chat-strip'))
    await until(() => visible(T('assistant-text')), 15_000)
    await sleep(500)
  }

  // 1. lists from a sentence: the plan waits for the person's yes
  await size(1440, 900)
  await newChat()
  await say('I run a tailoring shop. I want to keep my orders, and who still owes me money.')
  await until(() => visible(T('assistant-pending')), 20_000)
  await shot('d-chat-lists')

  // the lists as the person would have them a few weeks on
  for (const [displayName, csv] of [['Orders', ORDERS], ['Customers', CUSTOMERS]]) {
    const t = await api('POST', '/tables/from-csv', { displayName, csv })
    if (t.status !== 200) throw new Error(`table ${displayName}: ${t.status} ${JSON.stringify(t.data)}`)
  }

  // 2. an app by chat, then a change beside it
  await newChat()
  await say('Make me an app for my orders and customers')
  await shot('d-chat-app-plan')
  await approve()
  await shot('d-chat-app')
  if (await visible(T('assistant-open-app'))) { await clickVisible(T('assistant-open-app')); await sleep(4000) }
  if (!(await visible(T('app-chat-pane'))) && (await visible(T('app-chat-toggle')))) { await clickVisible(T('app-chat-toggle')); await sleep(1500) }
  await shot('d-app-open')
  if (await visible(T('app-chat-pane'))) {
    await say('Put the shop name in the title and make the header teal', T('app-chat-pane'))
    await shot('d-app-change-plan')
    await approve()
    await sleep(1500)
    await shot('d-app-change')
  } else console.log('no Change with AI pane: ' + (await page.evaluate(() => location.hash)))

  // 3. every day: who owes money (a chart), a bill (print or WhatsApp)
  await newChat()
  await say('Who still owes me money?')
  await shot('d-chat-owes')
  await size(390, 844, 3)
  await newChat()
  await say('Make a bill for Ritu Agarwal: 2 blouses at 650, and fall and pico 150')
  await shot('p-chat-bill')
  await size(1440, 900)
  await sleep(800)
  await shot('d-chat-bill')

  // 4. Today, for this business
  await page.evaluate(() => { location.hash = '#home' })
  await sleep(3500)
  await shot('d-today')
  await size(390, 844, 3)
  await sleep(2500)
  await shot('p-today')
} finally {
  try { browser?.disconnect() } catch {}
  try { shell?.kill() } catch {}
  await new Promise((r) => (licServer ? licServer.close(() => r()) : r()))
  await new Promise((r) => (modelServer ? modelServer.close(() => r()) : r()))
  await licDb?.close().catch(() => {})
}
