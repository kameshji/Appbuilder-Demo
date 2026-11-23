#!/usr/bin/env node
/**
 * PA Studio's Help & feedback page in the REAL Electron shell: a support request and feedback sent from the page reach
 * PA Studio's server (the PHP licence server of contact.php, mail written to files), with the reply going to the person.
 * The licence service of the run answers activation; /contact on the same address goes to the PHP server (the program
 * derives /contact from its licence service address). DEVELOPER TOOL.
 *
 *   npm run build
 *   EXIT_DB_PORT=5436 PUPPETEER_CORE=... node scripts/exit-check/personal-help.mjs
 *
 * Writes .sandbox/help-check/*.png and prints PASS/FAIL lines.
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
const DB = { host: '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: 'appbuilder_exit_help' }
if ([5433, 5174].includes(DB.port)) throw new Error('That port belongs to the real install.')
const OUT = path.join(root, '.sandbox', 'help-check')
const electronExe = createRequire(import.meta.url)('electron')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(E.PUPPETEER_CORE || path.join(root, '.sandbox', 'tools', 'shim'), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const { startTestGateway } = await mod('server', 'core', 'cloud', 'gateway-testkit.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms, step = 300) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(step) } }
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
async function maint(sql) { const c = new pg.Client({ ...DB, database: 'postgres' }); await c.connect(); try { await c.query(sql) } finally { await c.end() } }
const results = []
const record = (id, ok, what, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}. ${what}  (${detail})`) }

let shell = null, licServer = null, licDb = null, browser = null, gw = null
try {
  fs.rmSync(OUT, { recursive: true, force: true })
  const mailDir = path.join(OUT, 'mail')
  fs.mkdirSync(mailDir, { recursive: true })
  const mails = () => fs.readdirSync(mailDir).sort().map((f) => fs.readFileSync(path.join(mailDir, f), 'utf8'))
  gw = await startTestGateway([`'mail_transport' => 'file:${mailDir.replace(/\\/g, '/')}'`, `'licence_signing_seed' => '${randomBytes(32).toString('base64')}'`, `'sales_email' => 'owner@example.com'`], { licencePublicKey: '' })
  for (const d of [DB.database, `${DB.database}_lic`]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }
  const KEY_PASS = `h-${randomBytes(12).toString('hex')}`
  const KEY = generateLicenceKey(KEY_PASS)
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${DB.user}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${DB.database}_lic` }
  const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Help', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
  const licKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', lic))[1]
  const licHandler = createHandler({ db: licDb, key: loadSigningKey(KEY.privatePem, KEY_PASS) })
  // one address for both: /contact to the PHP server, everything else to the licence service
  const toGateway = (req, res) => new Promise((resolve) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      const r = await fetch(gw.base + req.url, { method: req.method, headers: { 'Content-Type': req.headers['content-type'] ?? '' }, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined })
      res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? 'text/plain' })
      res.end(Buffer.from(await r.arrayBuffer()))
      resolve()
    })
  })
  licServer = await listen(async (req, res) => (req.url?.startsWith('/contact') ? toGateway(req, res) : licHandler(req, res)), { host: '127.0.0.1', port: 0 })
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
  await page.setViewport({ width: 1280, height: 860 })
  const api = (m, p, b) => page.evaluate(async (m, p, b) => { const r = await fetch('/api/v1' + p, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json() } catch {} return { status: r.status, data: d } }, m, p, b)
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(output)?.[1] ?? '').replace(/-/g, '')
  const admin = { name: 'Asha Verma', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  await api('POST', '/setup/admin', { setupCode, ...admin })
  await api('POST', '/auth/login', { email: admin.email, password: admin.password })
  const act = await api('POST', '/personal/activate', { licenceId: lic, installKey: licKey })
  if (act.status !== 200) throw new Error(`activate ${act.status} ${JSON.stringify(act.data)}`)
  await page.goto(state.origin + '/#u-help', { waitUntil: 'domcontentloaded' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  const help = await page.waitForSelector('[data-testid="help-page"]', { timeout: 60_000 }).catch(() => null)
  const inMenu = await page.evaluate(() => [...document.querySelectorAll('a, button')].some((e) => e.textContent?.trim() === 'Help & feedback'))
  const prefilled = await page.evaluate(() => document.querySelector('[data-testid="help-email"]')?.value)
  await page.screenshot({ path: path.join(OUT, 'help-support.png') })
  record('H1', !!help && inMenu && prefilled === admin.email, "the Help & feedback page opens and is in the menu; the address is prefilled with the signed-in person's", `page ${!!help}, in the menu ${inMenu}, address "${prefilled}"`)

  // empty: refused on the page, nothing sent
  await page.click('[data-testid="help-send"]')
  const empty = await until(() => page.evaluate(() => document.querySelector('[data-testid="help-problem"]')?.textContent ?? null), 5000)
  const n0 = mails().length
  // a support request
  await page.select('[data-testid="help-topic"]', 'phone')
  await page.type('[data-testid="help-message"]', 'My phone does not connect. I typed the address and the code.')
  await page.click('[data-testid="help-send"]')
  const sent = await until(() => page.evaluate(() => document.querySelector('[data-testid="help-sent"]')?.textContent ?? null), 20_000)
  await page.screenshot({ path: path.join(OUT, 'help-sent.png') })
  const m1 = mails().slice(n0)
  const owner = m1.find((m) => m.startsWith('To: owner@example.com')) ?? ''
  record('H2', /We have your request/.test(sent ?? '') && /Tell us what happened/.test(empty ?? '') && n0 === 0 && /Reply-To: asha@example\.test/.test(owner) && /Subject: Support: The phone app/.test(owner) && /Sent from: app/.test(owner) && /Edition: hero/.test(owner) && /Version: development/.test(owner) && m1.some((m) => m.startsWith('To: asha@example.test')),
    "a support request from the page reaches PA Studio's server: the owner gets it with the reply going to the person, the version and edition; the person gets a receipt; an empty form is refused on the page",
    `empty: "${empty}"; shown: "${(sent ?? '').slice(0, 60)}"; mails: ${m1.map((m) => m.split('\n')[0]).join(', ')}`)

  // feedback with a rating
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Write another')?.click())
  await page.click('[data-testid="help-tab-feedback"]')
  await page.click('[data-testid="help-star-5"]')
  await page.type('[data-testid="help-message"]', 'The whiteboard is lovely.')
  await page.screenshot({ path: path.join(OUT, 'help-feedback.png') })
  const n1 = mails().length
  await page.click('[data-testid="help-send"]')
  const thanks = await until(() => page.evaluate(() => document.querySelector('[data-testid="help-sent"]')?.textContent ?? null), 20_000)
  const m2 = mails().slice(n1)
  record('H3', /Thank you/.test(thanks ?? '') && m2.length === 1 && /Subject: Feedback \*\*\*\*\* \(asha@example\.test\)/.test(m2[0] ?? '') && /The whiteboard is lovely\./.test(m2[0] ?? ''),
    'feedback with five stars reaches the owner; no receipt', `shown: "${(thanks ?? '').slice(0, 40)}"; mails: ${m2.map((m) => m.split('\n').slice(0, 3).join(' | ')).join('; ')}`)
} finally {
  try { browser?.disconnect() } catch {}
  try { shell?.kill() } catch {}
  await new Promise((r) => (licServer ? licServer.close(() => r()) : r()))
  await licDb?.close().catch(() => {})
  gw?.stop()
}
console.log(`${results.filter(Boolean).length} of ${results.length} checks passed.`)
process.exit(results.length && results.every(Boolean) ? 0 : 1)
