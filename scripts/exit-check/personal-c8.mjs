#!/usr/bin/env node
/**
 * PA Studio, the community screens of 3 Dec 2026 ("The gaps filled", docs/plan/personal-community-spec.md section 16)
 * opened in the REAL window against REAL data. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build                (the pages; this check does not build them)
 *   node scripts/exit-check/personal-c8.mjs
 *
 * What is real here: the PHP gateway (gateway/site, under PHP's own web server with a throw-away SQLite file, as the
 * *.php.test.ts tests start it), behind https with a certificate of an authority made for this run (the computer takes
 * an https address only; scripts/gateway/test-gateway.mjs, as personal-c7-android.mjs); a real Electron as the
 * computer with a real server and a licence service of this run (Hero edition); and the screens of
 * src/portal/personal/Community*.tsx, pressed and read as the first person does. The second and the third person are
 * accounts made straight at the gateway with device keys made in this script; what they write is sealed with
 * server/core/community/seal.ts, and what the first person writes is opened by them with their own copy of the key.
 * No phone and no emulator: one desktop-size window, and at the end the same window at phone width.
 *
 *  J1. joining through the form; a second and a third account exist at the gateway;
 *  M1. Messages: a message is sent and EDITED ("edited"; the second account opens the new text);
 *  M2. the second account reads: "Read" under my message;
 *  M3. the second account writes, edits and deletes while the conversation is open: the screen changes by itself;
 *  M4. Mute and Unmute (no notice while muted, the unread number still counts);
 *  M5. the Device codes panel lists my code and theirs;
 *  M6. the second account gets a new device: the line with "Seen" appears, and goes after Seen;
 *  C1. Circles: a Circle is made, a tasks channel added: it shows as a task list and takes no plain message;
 *  C2. an invitation code (shown once, in a read-only field); the third account joins with it: the notice sentence;
 *  N1. choosing the tab that is shown once more goes back to its list (Circles, Messages);
 *  C3. a task given in the tasks channel stands in its list;
 *  C4. "Join with a code": the first person joins a Circle of the second account;
 *  C5. archive and bring back: the badge "Archived", writing refused while archived;
 *  S1. Sharing: an own template shared into a channel with "Use while a member";
 *  S2. a template the second account shared with that term is taken (the card says the term; Templates says so too);
 *  S3. removed from that Circle: the template is gone from Templates and the line says why;
 *  F1. Feed: a post with 2 pictures shows them as a grid;   F2. edited: "edited";
 *  F3. @handle is a UI component that opens the person;      F4. a like makes ONE notice;
 *  F5. a repost with words; the original is deleted: "This post is no longer available.";
 *  A1. Appeal: a post hidden by the owner shows the appeal strip; the appeal reaches the owner's queue;
 *  A2. restored: the post is back and the notice says so;
 *  A3. a public template the owner hides says "Hidden after we looked" on the Templates page;
 *  W1. the Community page at 390 px: every tab opens with no sideways scroll;
 *  Z1. no unexpected console error or failed request in the whole run.
 *
 * Settings: EXIT_DB_* (EXIT_DB_PORT, EXIT_DB_PASSWORD ...), PUPPETEER_CORE, KEEP as personal-p7.mjs; OUT defaults to
 * .sandbox/personal-c8; EXIT_DB_NAME to appbuilder_exit_personalc8.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crc32, deflateSync, gzipSync } from 'node:zlib'
import pg from 'pg'
import { puppeteerCorePath } from './browser-env.mjs'
import { httpsGet, makeTestAuthority, startHttpsFront } from '../gateway/test-gateway.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const E = process.env
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personalc8' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-c8'))
if (new Set([5174, 5433]).has(DB.port)) { console.error('Port 5433 belongs to the real install; choose another.'); process.exit(2) }
if (!/^appbuilder_exit/.test(DB.database)) { console.error('The database name must start with appbuilder_exit (it is dropped).'); process.exit(2) }
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('Build the app first (npm run build).'); process.exit(2) }
if (!path.relative(path.join(root, '.sandbox'), OUT) || path.relative(path.join(root, '.sandbox'), OUT).startsWith('..')) { console.error('OUT must be a folder inside .sandbox (it is deleted, and it holds the test authority).'); process.exit(2) }

const electronExe = createRequire(import.meta.url)('electron')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default ?? null
// the licence service of this run: the product's own code, a signing key made here (never a real key)
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
// the gateway as the tests start it, and the product's own signing and sealing for the other accounts
const { gatewayKit, havePhp, startTestGateway } = await mod('server', 'core', 'cloud', 'gateway-testkit.ts')
const { deviceIdOf, newDeviceKey, signRequest } = await mod('server', 'core', 'cloud', 'gateway-sign.ts')
const { boxKeyIsOf, newBoxKey, newClientId, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey } = await mod('server', 'core', 'community', 'seal.ts')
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
  for (;;) {
    const p = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)) }) })
    if (p !== 5174 && p !== 5433) return p
  }
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
async function until(fn, ms, step = 200) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) return null
    await sleep(step)
  }
}
/** a small PNG made here (no file of anybody is used): w x h pixels, each coloured by `rgb(x, y)` */
function png(w, h, rgb) {
  const line = w * 3 + 1
  const raw = Buffer.alloc(line * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = rgb(x, y); raw.set([r, g, b], y * line + 1 + x * 3) }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
/** a device's code worked out here, apart from the product's code: SHA-256 over a fixed line and the key, four groups of five digits */
function deviceCode(publicKey) {
  const h = createHash('sha256').update('pf-device-code-v1\n').update(Buffer.from(publicKey, 'base64url')).digest()
  return [0, 5, 10, 15].map((at) => String(h.readUIntBE(at, 5) % 100000).padStart(5, '0')).join(' ')
}

const userData = path.join(OUT, 'user-data')
const workspace = path.join(OUT, 'workspace')
const stateFile = path.join(userData, 'desktop-state.json')
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }
const closers = []
let licenceUrl = ''
let gatewayUrl = ''
let authorityFile = ''

function launch(debugPort) {
  let out = ''
  const child = spawn(electronExe, [path.join(root, 'desktop', 'main.mjs'), `--remote-debugging-port=${debugPort}`], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: workspace,
      APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
      APPBUILDER_LICENCE_URL: licenceUrl, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem,
      // the test gateway of this run, and the one authority its certificate comes from (this test copy only)
      APPBUILDER_CLOUD_URL: gatewayUrl, NODE_EXTRA_CA_CERTS: authorityFile,
      APPBUILDER_PHONE_BIND: '127.0.0.1',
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
let gw = null
try {
  if (!puppeteer) throw new Error('puppeteer-core not found (set PUPPETEER_CORE).')
  if (!havePhp) throw new Error('php (8.1 or newer, with sodium and pdo_sqlite) is not on the PATH: the gateway cannot be started.')
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  for (const d of [DB.database, LIC_DB]) {
    await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`)
    await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`)
  }
  log(`PA Studio C8 (the community screens against a real gateway) exit check: database ${DB.database}, Electron ${electronExe}`)

  /* ---------------------------------------------------------------- the authority of this run, the gateway, https in front of it */
  const authority = makeTestAuthority({ addresses: ['127.0.0.1'] })
  const authorityDir = path.join(OUT, 'test-authority')
  fs.mkdirSync(authorityDir, { recursive: true })
  authorityFile = path.join(authorityDir, 'authority.pem')
  // only the authority's CERTIFICATE is written (the computer's test copy reads it); no key is
  fs.writeFileSync(authorityFile, authority.caPem)
  const frontPort = await freePort()
  gatewayUrl = `https://127.0.0.1:${frontPort}`
  // the owner's key of this run, for the owner's commands (the queue of reports and appeals)
  const owner = newDeviceKey()
  // the gateway's own limits and brakes stay as they are; the test kit only lifts the brakes per device and per address
  gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'audience' => '${gatewayUrl}'`, `'admin_public_keys' => ['${owner.publicKey}']`], { licencePublicKey: KEY.publicPem, ownKeyToo: true })
  closers.push(() => gw.stop())
  const front = await startHttpsFront({ target: gw.base, port: frontPort, ...authority })
  closers.push(() => front.stop())
  const health = await httpsGet(`${gatewayUrl}/v1/health`, authority.caPem)
  if (health.status !== 200) throw new Error(`The test gateway does not answer over https: ${health.status ?? health.error}`)
  // the other accounts talk to the gateway itself (plain http on this computer), signing for the gateway's address
  const k = gatewayKit(() => ({ ...gw, audience: gatewayUrl }))
  const rows = (statement) => JSON.parse(k.sql(statement) || '[]')
  const stored = () => fs.readFileSync(gw.databaseFile).toString('latin1')
  const must = (r, what, ...ok) => { if (!ok.includes(r.status)) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data ?? r.body).slice(0, 300)}`); return r }
  const ownerCmd = async (b) => {
    const text = JSON.stringify(b)
    const headers = { ...signRequest(owner, { audience: gatewayUrl, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(owner.publicKey, 'utf8').digest('hex').slice(0, 24) }
    const r = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
    return { status: r.status, body: await r.json() }
  }
  /** somebody else: a computer of their own (Hero) with an account and an encryption key it signed */
  const person = async (handle, name) => {
    const { pc } = await k.computer('personal-hero')
    const made = must(await k.send(pc, 'POST', '/v1/pf/account', { handle, name }), `the account @${handle}`, 201)
    const box = newBoxKey()
    must(await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) }), `the encryption key of @${handle}`, 200)
    return { pc, box, id: made.data.account.id, handle, name, device: deviceIdOf(pc.publicKey) }
  }
  /** the conversation's key as this person's device holds it now (the first person's computer makes and hands on the keys); null when it never came */
  const keyFor = (p, conv, ms = 30_000) => until(async () => {
    const st = (await k.send(p.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    const epoch = st?.conversation?.epoch
    if (typeof epoch !== 'number' || epoch < 1 || st.conversation.rekey || !st.mine) return null
    return { key: openKey(p.box, st.mine, { conversation: conv, epoch, device: p.device }), epoch }
  }, ms, 1000)
  /**
   * what a person's computer does when a channel of a Circle joined later is opened: nobody hands over the old key (what was written
   * before is not for it), so it makes the next key and seals it for every member device that signed its own encryption key
   */
  const opensAsJoiner = async (p, conv) => {
    const st = must(await k.send(p.pc, 'GET', `/v1/pf/conversations/${conv}/keys`), `the keys of ${conv}`, 200).data
    if (st.mine && !st.conversation.rekey && st.conversation.epoch > 0) return st.conversation.epoch
    const trusted = st.devices.filter((x) => x.boxKey && x.boxSignature && boxKeyIsOf({ id: x.id, publicKey: x.publicKey }, x.boxKey, x.boxSignature))
    const key = newConversationKey()
    const next = st.conversation.epoch + 1
    const keys = Object.fromEntries(trusted.map((x) => [x.id, sealKey(key, x.boxKey, { conversation: conv, epoch: next, device: x.id })]))
    must(await k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/keys`, { epoch: next, create: true, keys }), `a key of @${p.handle}'s own for ${conv}`, 200, 201)
    return next
  }
  const say = async (p, conv, content, extra = {}) => {
    const kk = await keyFor(p, conv)
    if (!kk) throw new Error(`@${p.handle} never got the key of ${conv}`)
    const clientId = newClientId()
    const r = must(await k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: kk.epoch, body: sealMessage(kk.key, { conversation: conv, sender: p.id, epoch: kk.epoch, clientId }, content), ...extra }), `a message of @${p.handle}`, 201)
    return { seq: r.data.seq, clientId, ...kk }
  }
  /** what lies at the gateway in a conversation, as this person reads it, each message opened with their own key where it can be */
  const readAs = async (p, conv) => {
    const kk = await keyFor(p, conv)
    const list = (await k.read(await k.ticket(p.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages ?? []
    return list.map((m) => {
      let content = null
      try { if (kk && !m.deleted) content = openMessage(kk.key, { conversation: conv, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body) } catch { /* not opened */ }
      return { ...m, content }
    })
  }
  const NOTE = { kind: 'note', name: 'Workshop rules', description: 'How we work in the workshop', definition: { format: 'appbuilder/own-template', formatVersion: 1, tables: [], item: { subject: 'Workshop rules', body: '<p>Tools back in place</p>' } } }
  /** this person shares a template of their own making into a conversation, as the computer does: a sealed package, then a sealed message that names it */
  const shareAs = async (p, conv, asset) => {
    const kk = await keyFor(p, conv)
    if (!kk) throw new Error(`@${p.handle} never got the key of ${conv}`)
    const pkgKey = randomBytes(32)
    const sealed = sealMessage(pkgKey, { conversation: conv, sender: p.id, epoch: 0, clientId: 'package' }, { z: gzipSync(Buffer.from(JSON.stringify(NOTE))).toString('base64') })
    const up = must(await k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/packages`, { body: sealed }), 'the package', 201)
    const clientId = newClientId()
    const content = { t: `Shared: ${NOTE.name}`, asset: { name: NOTE.name, kind: 'note', description: NOTE.description, contains: ['Note'], bytes: sealed.length, key: pkgKey.toString('base64url'), ...asset } }
    const r = must(await k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: kk.epoch, body: sealMessage(kk.key, { conversation: conv, sender: p.id, epoch: kk.epoch, clientId }, content), kind: 'asset', package: up.data.package }), 'the message that shares', 201)
    return r.data.seq
  }

  /* ---------------------------------------------------------------- the licence service of this run (Hero: Circles, sharing) */
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(DB.user)}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${LIC_DB}` }
  const cli = async (...argv) => {
    const lines = []
    const c = await runLicenceCli(argv, svcEnv, { out: (s) => { lines.push(s) }, err: (s) => { lines.push(s) } })
    if (c !== 0) throw new Error(`licence-service ${argv.join(' ')}: ${lines.join('\n')}`)
    return lines.join('\n')
  }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const licId = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Exit person', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
  const LIC = { id: licId, key: /^(abl_\S+)$/m.exec(await cli('key', 'issue', licId))[1] }
  licServer = await listen(createHandler({ db: licDb, key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })
  licenceUrl = `http://127.0.0.1:${licServer.address().port}`

  /* ---------------------------------------------------------------- the computer: a test copy pointed at the test gateway */
  const debugPort = await freePort()
  shell = launch(debugPort)
  const state = await until(() => { const s = readState(); return s?.origin && s.serverPid ? s : null }, 90_000)
  if (!state || state.error) throw new Error(`The shell did not start its server: ${state?.error ?? 'no state file'}\n${shell.output().slice(-2000)}`)
  const origin = state.origin
  const port = Number(new URL(origin).port)
  if (port === 5174 || port === 5433) throw new Error('The shell took a port that is not for tests.')
  const browser = await connect(debugPort)
  const page = await portalPage(browser, origin)
  if (!page) throw new Error('No window on the server origin.')
  page.setDefaultTimeout(30_000)
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(shell.output())?.[1] ?? '').replace(/-/g, '')
  const ADMIN = { name: 'Asha Rao', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  const inPage = (method, p, body) => page.evaluate(async (m, pth, b) => {
    const r = await fetch('/api/v1' + pth, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    let data = null
    try { data = await r.json() } catch { /* not JSON */ }
    return { status: r.status, data }
  }, method, p, body)

  /* ---- the screen: found by test id, pressed with the mouse, read as text ---- */
  const T = (id) => `[data-testid="${id}"]`
  const sees = (sel) => page.evaluate((s) => !!document.querySelector(s), sel)
  const textOf = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? (e.innerText ?? e.textContent ?? '').replace(/\s+/g, ' ').trim() : null }, sel)
  const waitSel = (sel, ms = 25_000) => page.waitForSelector(sel, { timeout: ms }).then(() => true, () => false)
  const waitGone = (sel, ms = 25_000) => until(async () => !(await sees(sel)), ms)
  const waitText = (sel, part, ms = 25_000) => until(async () => { const t = await textOf(sel); return t !== null && t.includes(part) ? t : null }, ms)
  /** presses that had to wait because something lay over the UI component */
  const covered = []
  /** a real press of the mouse on the UI component, brought into the middle of the window first */
  const press = async (sel, ms = 25_000) => {
    const el = await page.waitForSelector(sel, { timeout: ms, visible: true }).catch(() => null)
    if (!el) throw new Error(`nothing to press: ${sel}`)
    await el.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'nearest' }))
    // something may lie over it for a moment (an error message under the header bar, a dialog that closes): a person
    // waits until it is gone, and so does this. A message that only passes lets the press through and is not counted.
    const over = () => el.evaluate((e) => {
      const r = e.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !hit || e.contains(hit) || hit.contains(e) ? null : (hit.closest('[data-testid]')?.getAttribute('data-testid') ?? hit.tagName)
    })
    const what = await over()
    if (what) { covered.push(`${sel.replace(/^\[data-testid="|"\]$/g, '')} under ${what}`); await until(async () => !(await over()), 8000) }
    await el.click()
    await el.dispose()
  }
  // typing into a React field of a window that never has the focus: the native setter and the event React listens to
  const fill = async (sel, value) => {
    if (!(await waitSel(sel))) throw new Error(`nothing to fill: ${sel}`)
    await page.evaluate((s, v) => {
      const el = document.querySelector(s)
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
    }, sel, value)
  }
  const valueOf = (sel) => page.evaluate((s) => document.querySelector(s)?.value ?? null, sel)
  const shot = async (name) => { await sleep(350); await page.screenshot({ path: path.join(OUT, name) }).catch(() => {}) }
  const goTo = async (hash, sel) => {
    await page.evaluate((h) => { location.hash = h }, hash)
    if (!(await waitSel(sel))) throw new Error(`the page ${hash} did not open`)
  }
  /** one tab of the Community page; choosing a tab again reads it again */
  const tab = async (name) => {
    if ((await page.evaluate(() => location.hash)) !== '#u-community') await goTo('#u-community', T('community-page'))
    await press(T(`community-tab-${name}`))
    if (!(await waitSel(`${T(`community-tab-${name}`)}[data-state="active"]`))) throw new Error(`the tab ${name} did not open`)
  }
  /** leaves the tab and comes back: what it shows is read again */
  const again = async (name, by = 'profile') => { await tab(by); await tab(name) }
  /** the Notices tab after "Check now": the sentences that stand there */
  const notices = async () => {
    await tab('notices')
    await press(T('community-check'))
    await sleep(400)
    await until(() => page.evaluate((s) => document.querySelector(s)?.disabled === false, T('community-check')), 20_000)
    return page.evaluate(() => [...document.querySelectorAll('[data-testid^="community-event-"]:not([data-testid^="community-event-open-"])')].map((e) => ({ seq: Number(e.getAttribute('data-testid').replace('community-event-', '')), text: (e.querySelector('div')?.innerText ?? '').replace(/\s+/g, ' ').trim() })))
  }
  /** one check: what it returns is recorded; when it stops, that is a failure of this check and the next one goes on */
  const check = async (n, name, fn) => {
    try {
      const r = await fn()
      record(n, name, !!r.ok, r.note ?? '')
      if (!r.ok) await shot(`fail-${n}.png`)
    } catch (e) {
      record(n, name, false, `STOPPED: ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 500)}`)
      await shot(`fail-${n}.png`)
    }
  }

  const setup = await inPage('POST', '/setup/admin', { setupCode, ...ADMIN })
  const login = await inPage('POST', '/auth/login', { email: ADMIN.email, password: ADMIN.password })
  if (setup.status !== 200 || login.status !== 200) throw new Error(`setup ${setup.status} ${JSON.stringify(setup.data)}, login ${login.status}`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector(T('activation-screen'), { timeout: 60_000 })
  await press(T('activation-by-hand'))
  await fill(T('activation-licence'), LIC.id)
  await fill(T('activation-key'), LIC.key)
  await press(T('activation-submit'))
  const opened = !!(await page.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 60_000 }).catch(() => null))
  if (!opened) throw new Error('The product did not open after activation.')
  const edition = (await inPage('GET', '/personal')).data?.edition

  /* ---- from here on: every console error, every failed request and every refused call of the window is noted ---- */
  const trouble = []
  const refusedCalls = []
  /** refusals this check asks for on purpose: { method, part of the address, status } */
  const meant = []
  page.on('pageerror', (e) => trouble.push(`page error: ${String(e).slice(0, 300)}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) trouble.push(`console error: ${m.text().slice(0, 300)}`) })
  page.on('requestfailed', (r) => trouble.push(`request failed: ${r.method()} ${r.url().replace(origin, '')} ${r.failure()?.errorText ?? ''}`))
  page.on('response', (r) => { if (r.status() >= 400) refusedCalls.push({ method: r.request().method(), url: r.url().replace(origin, ''), status: r.status() }) })
  const refusedOnPurpose = async (method, p, body) => {
    meant.push({ method, url: `/api/v1${p}` })
    return inPage(method, p, body)
  }

  const ASHA = { handle: 'asha_c8', name: 'Asha Rao' }
  let asha = ''
  let ravi = null
  let meera = null
  let conv = ''

  /* ================================================================ J1. joining through the form; the other accounts */
  await check('J1', 'the first person joins the community through the form of the Community page (Hero edition); a second and a third account exist at the gateway, and the second is a connection', async () => {
    await goTo('#u-community', T('community-join'))
    await fill(T('community-name'), ASHA.name)
    await fill(T('community-handle'), ASHA.handle)
    await fill(T('community-headline'), 'Stock apps for small shops')
    await shot('c8-join.png')
    await press(T('community-join-submit'))
    const joined = await waitSel(T('community-tab-feed'), 60_000)
    const view = (await inPage('GET', '/personal/community')).data
    asha = view?.account?.id ?? ''
    ravi = await person('ravi_k', 'Ravi Kumar')
    meera = await person('meera_c8', 'Meera Shah')
    must(await inPage('POST', '/personal/community/connections', { handle: ravi.handle }), 'asking to connect', 200)
    must(await k.send(ravi.pc, 'POST', '/v1/pf/connections/accept', { handle: ASHA.handle }), 'accepting', 200)
    const atGateway = rows(`SELECT handle FROM pf_accounts ORDER BY handle`).map((r) => r[0])
    const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="community-tab-"]')].map((t) => t.getAttribute('data-testid').replace('community-tab-', '')))
    const win = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight, hidden: document.hidden }))
    return {
      ok: edition === 'hero' && joined && /^acc_/.test(asha) && view.account.handle === ASHA.handle && atGateway.join() === 'asha_c8,meera_c8,ravi_k' && tabs.length === 9 && win.w >= 1000 && win.hidden === false,
      note: `edition ${edition}; account ${asha} (@${view?.account?.handle}); accounts at the gateway: ${atGateway.join(', ')}; tabs: ${tabs.join(', ')}; the window is ${win.w} x ${win.h}, hidden: ${win.hidden}`,
    }
  })
  if (!asha || !ravi || !meera) throw new Error('Without the three accounts nothing else can be checked.')

  /* ================================================================ Messages */
  const FIRST = `Can you send the stock list ${randomBytes(3).toString('hex')}?`
  const EDITED = `Can you send the stock list for March ${randomBytes(3).toString('hex')}?`
  const openConversation = async () => {
    await tab('messages')
    await press(T(`community-conversation-${ravi.handle}`))
    if (!(await waitSel(T('community-composer')))) throw new Error('the conversation did not open')
  }
  await check('M1', 'Messages: a message to the second account is sent from the composer and then EDITED: "Edit" puts its text back into the composer, "Save" shows the new text with "edited"; the second account opens the new text with its own key, and nothing readable lies at the gateway', async () => {
    await tab('connections')
    await press(T(`community-message-${ravi.handle}`))
    if (!(await waitSel(T('community-composer')))) throw new Error('the conversation did not open from the Connections tab')
    conv = (await inPage('GET', '/personal/community/conversations')).data.conversations.find((c) => c.with?.handle === ravi.handle)?.id ?? ''
    await fill(T('community-composer'), FIRST)
    await press(T('community-send'))
    const sent = await waitText(T('community-msg-1'), FIRST)
    const before = (await readAs(ravi, conv)).find((m) => m.seq === 1)
    const canEdit = await sees(T('community-edit-1'))
    await press(T('community-edit-1'))
    const editing = await waitSel(T('community-editing'))
    const inComposer = await valueOf(T('community-composer'))
    const saveWord = await textOf(T('community-send'))
    await fill(T('community-composer'), EDITED)
    await press(T('community-send'))
    const mark = await waitText(T('community-edited-1'), 'edited')
    const shown = await textOf(T('community-msg-1'))
    const after = (await readAs(ravi, conv)).find((m) => m.seq === 1)
    const row = rows(`SELECT edited_at, rev, deleted FROM pf_messages WHERE conv_id = '${conv}' AND seq = 1`)[0] ?? []
    const count = rows(`SELECT COUNT(*) FROM pf_messages WHERE conv_id = '${conv}'`)[0][0]
    const db = stored()
    await shot('c8-message-edited.png')
    return {
      ok: !!conv && !!sent && before?.content?.t === FIRST && canEdit && editing && inComposer === FIRST && saveWord === 'Save' && !!mark && shown.includes(EDITED) && !shown.includes(FIRST) && after?.content?.t === EDITED && Number(row[0]) > 0 && Number(row[1]) >= 1 && Number(count) === 1
        && !(await sees(T('community-editing'))) && !db.includes(FIRST) && !db.includes(EDITED),
      note: `sent and shown: ${!!sent}; the second account opened "${before?.content?.t ?? 'NOT OPENED'}"; Edit put into the composer: "${inComposer}", the button said "${saveWord}"; now shown: "${shown}"; the second account opens "${after?.content?.t ?? 'NOT OPENED'}"; at the gateway: ${count} message, edited_at set ${Number(row[0]) > 0}, the conversation's change counter ${row[1]}; readable there: ${db.includes(FIRST) || db.includes(EDITED)}`,
    }
  })

  await check('M2', '"Read": nothing says so before the second account has read; after it reads at the gateway, "Read" stands under my message without anything being pressed', async () => {
    const early = await sees(T('community-read-1'))
    must(await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/read`, { upTo: 1 }), 'reading', 200)
    const read = await waitText(T('community-read-1'), 'Read', 15_000)
    return { ok: !early && !!read, note: `"Read" before: ${early}; after the second account read up to 1: "${read ?? 'NOTHING'}"` }
  })

  const R_A = `Here it is ${randomBytes(3).toString('hex')}.`
  const R_A2 = `Here it is, with the prices ${randomBytes(3).toString('hex')}.`
  const R_B = `Wrong file, sorry ${randomBytes(3).toString('hex')}.`
  await check('M3', 'the conversation is open: the second account writes two messages, EDITS one and DELETES the other; the open screen shows each change by itself (no reload, nothing pressed)', async () => {
    const stamp = randomBytes(6).toString('hex')
    await page.evaluate((s) => { window.c8Stamp = s }, stamp)
    const a = await say(ravi, conv, { t: R_A })
    const b = await say(ravi, conv, { t: R_B })
    const gotA = await waitText(T(`community-msg-${a.seq}`), R_A, 15_000)
    const gotB = await waitText(T(`community-msg-${b.seq}`), R_B, 15_000)
    must(await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${a.seq}/edit`, { epoch: a.epoch, body: sealMessage(a.key, { conversation: conv, sender: ravi.id, epoch: a.epoch, clientId: a.clientId }, { t: R_A2 }) }), 'the second account edits', 200)
    const changed = await waitText(T(`community-msg-${a.seq}`), R_A2, 15_000)
    const marked = await waitText(T(`community-edited-${a.seq}`), 'edited', 5000)
    must(await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${b.seq}/delete`, {}), 'the second account deletes', 200)
    const gone = await waitText(T(`community-msg-${b.seq}`), 'This message was deleted.', 15_000)
    const live = await sees(T('community-live'))
    const same = (await page.evaluate(() => window.c8Stamp)) === stamp
    await shot('c8-conversation-live.png')
    return {
      ok: !!gotA && !!gotB && !!changed && !changed.includes(R_A) && !!marked && !!gone && !gone.includes(R_B) && live && same,
      note: `arrived by themselves: ${!!gotA && !!gotB}; after the edit: "${changed ?? 'NOT CHANGED'}"; after the deletion: "${gone ?? 'STILL THERE'}"; "Live" shown: ${live}; the page was not loaded again: ${same}`,
    }
  })

  await check('M4', 'Mute: the button turns to "Unmute" and the gateway holds it for my account; a message that arrives then makes no notice, the list shows the muted mark and still counts it unread; Unmute takes it back', async () => {
    const member = () => rows(`SELECT muted, notified FROM pf_conv_members WHERE conv_id = '${conv}' AND account_id = '${asha}'`)[0] ?? []
    const noticesAbout = () => Number(rows(`SELECT COUNT(*) FROM pf_events WHERE account_id = '${asha}' AND kind = 'message' AND ref = '${conv}'`)[0][0])
    // everything of the second account is read here by now, so a new message would make a notice again
    await until(() => Number(member()[1]) === 0, 10_000)
    await press(T('community-mute'))
    const word = await waitText(T('community-mute'), 'Unmute')
    const pressed = await page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-pressed'), T('community-mute'))
    const held = member()
    await press(T('community-conversation-back'))
    await waitSel(T(`community-conversation-${ravi.handle}`))
    const before = noticesAbout()
    await say(ravi, conv, { t: `While you are away ${randomBytes(3).toString('hex')}.` })
    await again('messages')
    const mark = await waitSel(T(`community-muted-${ravi.handle}`))
    const unread = await waitText(T(`community-unread-${ravi.handle}`), '1', 10_000)
    const after = noticesAbout()
    await shot('c8-messages-muted.png')
    await press(T(`community-conversation-${ravi.handle}`))
    const stillMuted = await waitText(T('community-mute'), 'Unmute')
    await press(T('community-mute'))
    const back = await waitText(T('community-mute'), 'Mute')
    const backWord = await textOf(T('community-mute'))
    const freed = member()
    return {
      ok: !!word && pressed === 'true' && Number(held[0]) === 1 && Number(held[1]) === 0 && mark && !!unread && after === before && !!stillMuted && !!back && backWord === 'Mute' && Number(freed[0]) === 0,
      note: `the button: "${word}" (pressed ${pressed}); at the gateway muted ${held[0]}; notices about this conversation before the message ${before}, after ${after}; the list shows the muted mark ${mark} and unread "${unread ?? 'NOTHING'}"; opened again it still says "${stillMuted}"; after Unmute: "${backWord}", at the gateway muted ${freed[0]}`,
    }
  })

  await check('M5', 'Device codes: the panel lists my device ("this computer") and the second account\'s device, each as four groups of five digits; theirs is the code worked out here from their key', async () => {
    await press(T('community-codes-open'))
    await waitSel(T('community-device-codes'))
    const mine = await waitText(T('community-codes-mine'), 'this computer')
    const theirs = await textOf(T('community-codes-theirs'))
    const CODE = /\b\d{5} \d{5} \d{5} \d{5}\b/g
    const myCodes = mine?.match(CODE) ?? []
    const theirCodes = theirs?.match(CODE) ?? []
    await shot('c8-device-codes.png')
    return {
      ok: myCodes.length === 1 && theirCodes.length === 1 && theirCodes[0] === deviceCode(ravi.pc.publicKey) && myCodes[0] !== theirCodes[0] && !/\bnew\b/.test(theirs) && !(await sees(T('community-new-device'))),
      note: `mine: "${mine}"; theirs: "${theirs}"; worked out here for the second account: ${deviceCode(ravi.pc.publicKey)}`,
    }
  })

  await check('M6', 'the second account gets a new device (its computer adds a phone, which registers its own encryption key): the conversation says "@ravi_k uses a new device" with "Seen", the panel marks that code "new"; after Seen the line is gone, stays gone, and the computer remembers the device', async () => {
    await press(T('community-conversation-back'))
    await waitSel(T(`community-conversation-${ravi.handle}`))
    const phone = newDeviceKey()
    must(await k.send(ravi.pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' }), 'the phone of the second account', 201)
    const phoneBox = newBoxKey()
    must(await k.send(phone, 'POST', '/v1/pf/boxkey', { key: phoneBox.publicKey, signature: signBoxKey(phone, phoneBox.publicKey) }), 'the phone\'s encryption key', 200)
    const phoneId = deviceIdOf(phone.publicKey)
    await press(T(`community-conversation-${ravi.handle}`))
    const line = await waitText(T('community-new-device'), `@${ravi.handle} uses a new device`, 20_000)
    const seenButton = await sees(T('community-device-seen'))
    await press(T('community-codes-open'))
    const theirs = await waitText(T('community-codes-theirs'), deviceCode(phone.publicKey))
    const lines = await page.evaluate((s) => [...document.querySelectorAll(`${s} li`)].map((li) => li.innerText.replace(/\s+/g, ' ').trim()), T('community-codes-theirs'))
    await shot('c8-new-device.png')
    await press(T('community-device-seen'))
    const gone = await waitGone(T('community-new-device'), 15_000)
    const linesAfter = await page.evaluate((s) => [...document.querySelectorAll(`${s} li`)].map((li) => li.innerText.replace(/\s+/g, ' ').trim()), T('community-codes-theirs'))
    const file = JSON.parse(fs.readFileSync(path.join(workspace, 'community-devices.json'), 'utf8'))
    const confirmed = file.accounts?.[ravi.id]?.confirmed ?? []
    await press(T('community-conversation-back'))
    await waitSel(T(`community-conversation-${ravi.handle}`))
    await press(T(`community-conversation-${ravi.handle}`))
    await waitSel(T('community-composer'))
    await sleep(2500)
    const again2 = await sees(T('community-new-device'))
    return {
      ok: !!line && seenButton && !!theirs && lines.length === 2 && lines.filter((l) => /\bnew$/.test(l)).length === 1 && lines.find((l) => /\bnew$/.test(l)).startsWith(deviceCode(phone.publicKey)) && !!gone && linesAfter.length === 2 && linesAfter.every((l) => !/\bnew$/.test(l))
        && confirmed.includes(phoneId) && confirmed.includes(ravi.device) && !again2,
      note: `the line: "${line ?? 'NOTHING'}"; "Seen" offered: ${seenButton}; their codes: ${JSON.stringify(lines)}; after Seen the line is gone: ${!!gone}, codes: ${JSON.stringify(linesAfter)}; the computer's file names the phone as confirmed: ${confirmed.includes(phoneId)}; shown again when the conversation is opened again: ${again2}`,
    }
  })

  /* ================================================================ Circles */
  const CIRCLE = 'Shelf makers'
  const RAVI_CIRCLE = 'Ravi workshop'
  let circle = ''
  let general = ''
  let jobs = ''
  let raviCircle = ''
  let raviChannel = ''
  const circleNow = async (id) => (await inPage('GET', `/personal/community/circles/${id}`)).data?.circle
  const openCircle = async (id) => {
    await tab('circles')
    // a Circle that is still open is left by its own "Back" (N1 checks that choosing the tab again does it too)
    if (!(await waitSel(T('community-circles'), 3000)) && (await sees(T('circle-back')))) await press(T('circle-back'))
    await press(T(`circle-row-${id}`))
    if (!(await waitSel(T('circle-name')))) throw new Error('the Circle did not open')
  }
  await check('C1', 'Circles: a Circle is made on the Circles tab; in its Settings a channel of the type "Tasks" is added; that channel shows as a task list with no composer, and a plain message is refused there (by the computer and so by the gateway)', async () => {
    await tab('circles')
    await press(T('circle-new-open'))
    await fill(T('circle-new-name'), CIRCLE)
    await fill(T('circle-new-about'), 'People who build shelves')
    await press(T('circle-new-submit'))
    const name = await waitText(T('circle-name'), CIRCLE)
    circle = (await inPage('GET', '/personal/community/circles')).data.circles.find((c) => c.name === CIRCLE)?.id ?? ''
    await press(T('circle-tab-settings'))
    await fill(T('circle-channel-new-name'), 'jobs')
    await press(T('circle-channel-new-tasks'))
    const chosen = await page.evaluate((s) => document.querySelector(s)?.closest('[role="radio"]')?.getAttribute('aria-checked'), T('circle-channel-new-tasks'))
    await press(T('circle-channel-new-add'))
    const typed = await waitSel('[data-testid^="circle-channel-type-"]')
    const c = await circleNow(circle)
    jobs = c?.channels.find((ch) => ch.name === 'jobs')?.id ?? ''
    general = c?.channels.find((ch) => ch.name !== 'jobs')?.id ?? ''
    const rowWord = await textOf(T(`circle-channel-type-${jobs}`))
    await shot('c8-circle-settings.png')
    await press(T('circle-tab-channels'))
    await press(T(`circle-channel-${jobs}`))
    const list = await waitSel(T('channel-tasks'))
    const none = await waitText(T('channel-tasks-none'), 'No tasks here yet.')
    const mark = await sees(T(`circle-channel-tasks-${jobs}`))
    const only = await waitText(T('community-read-only'), 'This channel takes tasks only.')
    const composer = await sees(T('community-composer'))
    const refused = await refusedOnPurpose('POST', `/personal/community/conversations/${jobs}/messages`, { text: 'A plain message' })
    const kept = Number(rows(`SELECT COUNT(*) FROM pf_messages WHERE conv_id = '${jobs}'`)[0][0])
    const type = rows(`SELECT COUNT(*) FROM pf_circles WHERE circle_id = '${circle}'`)[0][0]
    await shot('c8-tasks-channel.png')
    return {
      ok: !!name && !!circle && chosen === 'true' && typed && !!jobs && !!general && rowWord === 'tasks' && list && !!none && mark && !!only && !composer && refused.status >= 400 && refused.status < 500 && kept === 0 && Number(type) === 1,
      note: `the Circle "${name}" (${circle}); "Tasks" chosen: ${chosen}; the channel # jobs is ${jobs} and says "${rowWord}" in Settings; opened: a task list ${list} ("${none}"), its mark in the list of channels ${mark}, in place of the composer: "${only}", a composer: ${composer}; a plain message through the computer: ${refused.status} "${refused.data?.error?.message ?? ''}"; messages there at the gateway: ${kept}`,
    }
  })

  let inviteCode = ''
  await check('C2', 'an invitation code: made in Settings, shown once in a read-only field (never copied by the page), kept at the gateway only as a hash; the third account joins with it at the gateway, and the Notices tab says "@meera_c8 joined a Circle you are in." with "Open" that shows the Circle, where the People list has them', async () => {
    await press(T('circle-tab-settings'))
    await press(T('circle-code-make'))
    await waitSel(T('circle-code-made'))
    const field = await page.evaluate((s) => { const e = document.querySelector(s); return e ? { value: e.value, readOnly: e.readOnly, tag: e.tagName } : null }, T('circle-code-value'))
    inviteCode = field?.value ?? ''
    await shot('c8-circle-code.png')
    const codes = rows(`SELECT hash, uses, used FROM pf_circle_codes WHERE circle_id = '${circle}'`)
    const db = stored()
    const readable = db.includes(inviteCode) || db.includes(inviteCode.replace(/-/g, ''))
    const listed = (await circleNow(circle))?.codes?.length ?? 0
    await press(T('circle-code-hide'))
    const hidden = await waitGone(T('circle-code-made'), 5000)
    const joined = await k.send(meera.pc, 'POST', '/v1/pf/circles/join', { code: inviteCode })
    // the third account's computer opens the channels of the Circle it joined: each gets a key of its making, which my computer has to take up
    if (joined.status === 200) for (const c of [general, jobs]) if (c) await opensAsJoiner(meera, c)
    const list = await notices()
    const sentence = `@${meera.handle} joined a Circle you are in.`
    const said = list.filter((e) => e.text === sentence)
    await shot('c8-notice-joined.png')
    let openedName = null
    let member = false
    if (said.length) {
      await press(T(`community-event-open-${said[0].seq}`))
      openedName = await waitText(T('circle-name'), CIRCLE)
      await press(T('circle-tab-people'))
      member = await waitSel(T(`circle-member-${meera.handle}`))
    }
    return {
      ok: field?.tag === 'INPUT' && field.readOnly === true && /^[A-Z0-9]{5}(-[A-Z0-9]{5}){3}$/.test(inviteCode) && codes.length === 1 && !readable && listed === 1 && !!hidden && joined.status === 200 && joined.data.state === 'member' && said.length === 1 && !!openedName && member,
      note: `the field: ${field?.tag}, read only ${field?.readOnly}, a code of four groups of five: ${/^[A-Z0-9]{5}(-[A-Z0-9]{5}){3}$/.test(inviteCode)}; at the gateway ${codes.length} code, readable there: ${readable}; "I have copied it" takes it off the screen: ${!!hidden}; the third account joined: ${joined.status} ${joined.data?.state ?? JSON.stringify(joined.data).slice(0, 120)}; notices that say "${sentence}": ${said.length}; "Open" shows "${openedName ?? 'NOTHING'}", the People list has @${meera.handle}: ${member}`,
    }
  })

  await check('N1', 'choosing the tab that is shown once more goes back to its list: "Circles" with a Circle open shows my Circles, "Messages" with a conversation open shows the conversations', async () => {
    // C2 left the Circle open on the Circles tab
    const wasOpen = await sees(T('community-circle'))
    await press(T('community-tab-circles'))
    const list = await waitSel(T('community-circles'), 8000)
    const circleGone = !(await sees(T('community-circle')))
    await tab('messages')
    await press(T(`community-conversation-${ravi.handle}`))
    const conversation = await waitSel(T('community-composer'))
    await press(T('community-tab-messages'))
    const conversations = await waitSel(T('community-conversations'), 8000)
    const conversationGone = !(await sees(T('community-conversation')))
    if (!conversations && (await sees(T('community-conversation-back')))) await press(T('community-conversation-back'))
    return { ok: wasOpen && list && circleGone && conversation && conversations && conversationGone, note: `a Circle was open: ${wasOpen}; "Circles" pressed again: the list ${list}, the Circle closed ${circleGone}; a conversation was open: ${conversation}; "Messages" pressed again: the list ${conversations}, the conversation closed ${conversationGone}` }
  })

  const TASK = `Count the oak boards ${randomBytes(3).toString('hex')}`
  await check('C3', 'the tasks channel: "Give a task" to the new member puts the task into the channel\'s list ("1 open of 1"), sealed; the third account has it among its tasks', async () => {
    await openCircle(circle)
    await press(T(`circle-channel-${jobs}`))
    await press(T('channel-give-task'))
    await waitSel(T('give-task-dialog'))
    await fill(T('give-task-for'), meera.handle)
    await fill(T('give-task-title'), TASK)
    await press(T('give-task-send'))
    const inList = await until(() => page.evaluate((t) => [...document.querySelectorAll('[data-testid^="channel-task-"]')].find((e) => /^channel-task-\d+$/.test(e.getAttribute('data-testid')) && e.innerText.includes(t))?.innerText.replace(/\s+/g, ' ') ?? null, TASK), 25_000)
    const count = await waitText(T('channel-tasks-count'), '1 open of 1', 20_000)
    const theirs = (await k.send(meera.pc, 'GET', '/v1/pf/tasks')).data.tasks ?? []
    const db = stored()
    await shot('c8-tasks-channel-task.png')
    return {
      ok: !!inList && inList.includes(`For ${meera.name} (@${meera.handle}), from you.`) && !!count && theirs.length === 1 && theirs[0].mine === true && theirs[0].status === 'open' && !db.includes(TASK),
      note: `in the list: "${inList ?? 'NOTHING'}"; the count: "${count ?? 'NOTHING'}"; tasks of the third account at the gateway: ${theirs.length} (for them: ${theirs[0]?.mine}, ${theirs[0]?.status}); the title readable at the gateway: ${db.includes(TASK)}`,
    }
  })

  await check('C4', '"Join with a code": the second account has a Circle and a code; typed on my Circles tab in small letters with spaces, it makes me a member at once and the Circle opens', async () => {
    const made = must(await k.send(ravi.pc, 'POST', '/v1/pf/circles', { name: RAVI_CIRCLE }), 'the Circle of the second account', 201)
    raviCircle = made.data.circle.id
    raviChannel = made.data.circle.channels[0].id
    const theirCode = must(await k.send(ravi.pc, 'POST', `/v1/pf/circles/${raviCircle}/code`, {}), 'its code', 200).data.code.code
    await tab('circles')
    const typed = theirCode.toLowerCase().replace(/-/g, ' ')
    await fill(T('circle-code-input'), typed)
    await shot('c8-join-with-code.png')
    await press(T('circle-code-join'))
    const name = await waitText(T('circle-name'), RAVI_CIRCLE)
    const facts = await textOf(T('circle-facts'))
    const state = rows(`SELECT state, role FROM pf_circle_members WHERE circle_id = '${raviCircle}' AND account_id = '${asha}'`)[0] ?? []
    // the channel opens by itself and this computer makes its key: the second account can write there afterwards
    const writes = await waitSel(T('community-composer'))
    const error = await textOf(T('circle-code-join-error'))
    return {
      ok: !!name && /You: member\./.test(facts ?? '') && state[0] === 'member' && state[1] === 'member' && writes && !error,
      note: `typed "${typed.replace(/[a-z0-9]/g, 'x')}" (the code in small letters, spaces for hyphens); opened: "${name ?? 'NOTHING'}", "${facts}"; at the gateway: ${state.join(' ') || 'NOT A MEMBER'}; the channel can be written in: ${writes}${error ? `; the page said: ${error}` : ''}`,
    }
  })

  const AFTER = `Back in use ${randomBytes(3).toString('hex')}.`
  await check('C5', 'archive and bring back (the owner, in Settings): the badge "Archived" in the Circle and in the list, every channel read only, no code can be made, and a message is refused while archived; brought back, the badge is gone and a message goes out again', async () => {
    await openCircle(circle)
    await press(T('circle-tab-settings'))
    const offer = await textOf(T('circle-archive-toggle'))
    await press(T('circle-archive-toggle'))
    await waitSel(T('confirm-dialog'))
    await press(T('confirm-ok'))
    const badge = await waitText(T('circle-archived'), 'Archived')
    const noteLine = await textOf(T('circle-archived-note'))
    const noCodes = await waitSel(T('circle-codes-archived'), 5000)
    const codeForm = await sees(T('circle-code-new'))
    await press(T('circle-tab-channels'))
    await press(T(`circle-channel-${general}`))
    const closed = await waitText(T('community-closed'), 'archived')
    const composer = await sees(T('community-composer'))
    const refused = await refusedOnPurpose('POST', `/personal/community/conversations/${general}/messages`, { text: 'Written while archived' })
    const held = Number(rows(`SELECT archived FROM pf_circles WHERE circle_id = '${circle}'`)[0][0])
    await shot('c8-circle-archived.png')
    await press(T('circle-back'))
    const inList = await waitText(T(`circle-archived-${circle}`), 'Archived')
    await press(T(`circle-row-${circle}`))
    await waitSel(T('circle-name'))
    await press(T('circle-tab-settings'))
    const offerBack = await textOf(T('circle-archive-toggle'))
    await press(T('circle-archive-toggle'))
    await waitSel(T('confirm-dialog'))
    await press(T('confirm-ok'))
    const badgeGone = await waitGone(T('circle-archived'), 15_000)
    const heldAfter = Number(rows(`SELECT archived FROM pf_circles WHERE circle_id = '${circle}'`)[0][0])
    await press(T('circle-tab-channels'))
    await press(T(`circle-channel-${general}`))
    await fill(T('community-composer'), AFTER)
    await press(T('community-send'))
    const wrote = await until(() => page.evaluate((t) => [...document.querySelectorAll('[data-testid^="community-msg-"]')].some((e) => e.innerText.includes(t) && e.getAttribute('data-testid') !== 'community-msg-waiting'), AFTER), 20_000)
    const atGateway = Number(rows(`SELECT COUNT(*) FROM pf_messages WHERE conv_id = '${general}'`)[0][0])
    return {
      ok: offer === 'Archive the Circle' && !!badge && !!noteLine && noCodes && !codeForm && !!closed && !composer && (refused.status === 403 || refused.status === 409) && held === 1 && !!inList && offerBack === 'Bring the Circle back' && !!badgeGone && heldAfter === 0 && !!wrote && atGateway === 1,
      note: `"${offer}" -> badge "${badge ?? 'NOTHING'}", "${noteLine}"; codes: the form is gone ${!codeForm}; the channel says "${closed ?? 'NOTHING'}", a composer: ${composer}; a message through the computer while archived: ${refused.status} "${refused.data?.error?.message ?? ''}"; at the gateway archived ${held}; the list shows "${inList ?? 'NOTHING'}"; "${offerBack}" -> the badge is gone ${!!badgeGone}, at the gateway archived ${heldAfter}; a message then goes out: ${!!wrote} (${atGateway} at the gateway)`,
    }
  })

  /* ================================================================ Sharing */
  let ownTemplate = ''
  await check('S1', 'Sharing: one small template of my own is shared into a channel of my Circle with "Use while a member of Shelf makers": its card says the term; the third account (a member) opens the sealed message and finds the term and the Circle in it; the gateway learns neither the template nor the term', async () => {
    const table = must(await inPage('POST', '/tables', { displayName: 'Shelf Counts Cq', name: 'ShelfCountsCq', columns: [{ displayName: 'Item', type: 'text' }, { displayName: 'Counted', type: 'number' }] }), 'a small table', 200)
    const draft = must(await inPage('POST', '/templates/own', { kind: 'table', sourceId: table.data.id, name: 'Shelf count table' }), 'my own template', 200)
    ownTemplate = draft.data.template.id
    must(await inPage('PATCH', `/templates/own/${ownTemplate}`, { status: 'published' }), 'publishing it', 200)
    // the general channel of my Circle is open (C5 left it so); opened again to be sure
    await openCircle(circle)
    await press(T(`circle-channel-${general}`))
    await waitSel(T('community-composer'))
    await page.evaluate((sel) => { document.querySelector(sel).setAttribute('data-c8-mark', '1') }, T('community-composer'))
    await press(T('conversation-share'))
    const dialogCame = await waitSel(T('share-dialog'), 8000)
    if (!dialogCame || !(await waitSel(T('share-template'), 10_000))) {
      const state = await page.evaluate((sel) => ({
        dialogs: [...document.querySelectorAll('[role="dialog"]')].map((e) => `${e.getAttribute('data-testid')}: ${e.innerText.replace(/\s+/g, ' ').slice(0, 200)}`),
        sameComposer: document.querySelector(sel)?.getAttribute('data-c8-mark') === '1', composer: !!document.querySelector(sel),
        share: !!document.querySelector('[data-testid="conversation-share"]'), circle: document.querySelector('[data-testid="circle-name"]')?.innerText ?? null,
      }), T('community-composer'))
      throw new Error(`the share dialog ${dialogCame ? 'came without the list of templates' : 'did not come'}: ${JSON.stringify(state)}`)
    }
    await fill(T('share-template'), ownTemplate)
    const termWords = await textOf(T('share-term'))
    await press(T('share-term-member'))
    const picked = await page.evaluate((s) => document.querySelector(s)?.checked, T('share-term-member'))
    await shot('c8-share-dialog.png')
    await press(T('share-send'))
    await waitGone(T('share-dialog'), 20_000)
    const card = await until(() => page.evaluate(() => [...document.querySelectorAll('[data-testid^="asset-card-"]')].map((e) => Number(e.getAttribute('data-testid').replace('asset-card-', '')))[0] ?? null), 20_000)
    const cardText = await textOf(T(`asset-card-${card}`))
    const term = await textOf(T(`asset-term-${card}`))
    const mine = await sees(T(`asset-mine-${card}`))
    const got = (await readAs(meera, general)).find((m) => m.seq === card)
    const db = stored()
    await shot('c8-shared-own.png')
    return {
      ok: /Use while a member of Shelf makers/.test(termWords ?? '') && picked === true && !!card && term === 'To use while a member of this Circle.' && mine && got?.kind === 'asset' && got.content?.asset?.term === 'member' && got.content.asset.circle === circle && got.content.asset.name === 'Shelf count table'
        && !db.includes('ShelfCountsCq') && !db.includes('Shelf count table'),
      note: `the choice: "${termWords}"; the card: "${cardText}"; the third account opened: ${got?.content ? `"${got.content.t}" (term ${got.content.asset?.term}, Circle ${got.content.asset?.circle === circle ? 'mine' : got.content.asset?.circle})` : 'NOT OPENED'}; the template's name or table readable at the gateway: ${db.includes('ShelfCountsCq') || db.includes('Shelf count table')}`,
    }
  })

  let lent = ''
  let lentName = ''
  await check('S2', 'the second account shares a template into its Circle\'s channel "to use while a member"; I open that channel, the card says the term, "Add to my templates" takes it; the Templates page shows it with "Yours while you are a member of Ravi workshop" and who it is from', async () => {
    const seq = await shareAs(ravi, raviChannel, { term: 'member', circle: raviCircle, circleName: RAVI_CIRCLE })
    await openCircle(raviCircle)
    const card = await waitSel(T(`asset-card-${seq}`))
    const term = await textOf(T(`asset-term-${seq}`))
    const cardText = await textOf(T(`asset-card-${seq}`))
    await press(T(`asset-take-${seq}`))
    const taken = await waitText(T(`asset-taken-${seq}`), 'Added to your templates')
    await shot('c8-shared-taken.png')
    const own = (await inPage('GET', '/templates/own')).data.items
    const it = own.find((t) => t.origin?.from === ravi.handle)
    lent = it?.id ?? ''
    lentName = it?.name ?? ''
    await goTo('#templates', T('templates-page'))
    await waitSel(T('tpl-mine'))
    const cardHere = await waitSel(T(`tpl-own-${lent}`))
    const line = await waitText(T(`template-lent-${lent}`), 'Yours while you are a member of', 15_000)
    const from = await textOf(T(`template-from-${lent}`))
    await shot('c8-templates-lent.png')
    return {
      ok: card && term === 'To use while a member of this Circle.' && !!taken && !!lent && cardHere && line === `Yours while you are a member of ${RAVI_CIRCLE}` && from === `From @${ravi.handle}`,
      note: `the card: "${cardText}"; after the press: "${taken ?? 'NOTHING'}"; among my templates: "${lentName}" (${lent || 'NOT THERE'}); the Templates page says: "${line ?? 'NOTHING'}", "${from}"`,
    }
  })

  await check('S3', 'the second account removes me from that Circle at the gateway; when the Templates page is opened next, the template is gone from it and a message says why; the Circles tab keeps the line until "Dismiss"; my own template stays', async () => {
    await goTo('#home', T('portal-root'))
    must(await k.send(ravi.pc, 'POST', `/v1/pf/circles/${raviCircle}/remove`, { handle: ASHA.handle }), 'removing me', 200)
    const sentence = `"${lentName}" was removed from your templates. @${ravi.handle} shared it to use while you are a member of ${RAVI_CIRCLE}, and you are no longer a member. What you already made from it stays.`
    await goTo('#templates', T('templates-page'))
    await waitSel(T('tpl-mine'))
    await waitSel(T(`tpl-own-${ownTemplate}`))
    const toast = await waitText(T('toasts'), 'was removed from your templates', 20_000)
    // where the message sits: under the header bar, away from the buttons at the bottom; a press goes through its text
    const place = await page.evaluate((sel) => {
      const e = document.querySelector(`${sel} [role=status]`)
      if (!e) return null
      const r = e.getBoundingClientRect()
      const under = document.elementFromPoint(r.left + 24, r.top + r.height / 2)
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: window.innerHeight, through: !!under && !e.contains(under) }
    }, T('toasts'))
    const gone = await waitGone(T(`tpl-own-${lent}`), 10_000)
    const mineStays = await sees(T(`tpl-own-${ownTemplate}`))
    await shot('c8-templates-removed.png')
    const ids = ((await inPage('GET', '/templates/own')).data.items ?? []).map((t) => t.id)
    await tab('circles')
    const line = await waitText(T('circle-removed-templates'), 'was removed from your templates', 15_000)
    const stillListed = await sees(T(`circle-row-${raviCircle}`))
    await shot('c8-circles-removed-line.png')
    await press(T('circle-removed-dismiss'))
    const dismissed = await waitGone(T('circle-removed-templates'), 10_000)
    const left = await until(async () => ((await inPage('GET', '/personal/community/sharing')).data.notices ?? []).length === 0, 10_000)
    return {
      ok: !!toast && toast.includes(sentence) && !!place && place.top >= 48 && place.bottom < place.h / 2 && place.through && !!gone && mineStays && !ids.includes(lent) && ids.includes(ownTemplate) && !!line && line.includes(sentence) && !stillListed && !!dismissed && !!left,
      note: `the message on the Templates page: "${toast ?? 'NOTHING'}"; it sits ${place ? `from ${place.top} to ${place.bottom} px of ${place.h}, a press goes through it: ${place.through}` : 'NOWHERE'}; the template's card is gone from the page: ${!!gone}; among my templates at the computer: ${ids.includes(lent)}; my own template stays: ${mineStays}; the Circles tab says: "${line ?? 'NOTHING'}"; that Circle still listed: ${stillListed}; after Dismiss the line is gone ${!!dismissed} and the computer keeps none ${!!left}`,
    }
  })

  /* ================================================================ Feed */
  const POST1 = `Our stock app is ready ${randomBytes(3).toString('hex')}. Thanks @${'ravi_k'} for the idea.`
  const POST1B = `Our stock app is ready for small shops ${randomBytes(3).toString('hex')}. Thanks @${'ravi_k'} for the idea.`
  let post1 = ''
  const postWith = (words) => until(() => page.evaluate((t) => {
    const a = [...document.querySelectorAll('[data-testid="post-list"] article')].find((e) => e.innerText.includes(t))
    return a ? a.getAttribute('data-testid').replace('post-', '') : null
  }, words), 25_000)
  const pictureFacts = (id) => page.evaluate((id) => [...document.querySelectorAll(`[data-testid="post-pictures-${id}"] img`)].map((i) => ({ ok: i.complete && i.naturalWidth > 0, data: i.src.startsWith('data:image/'), w: Math.round(i.getBoundingClientRect().width), h: Math.round(i.getBoundingClientRect().height), top: Math.round(i.getBoundingClientRect().top) })), id)
  await check('F1', 'Feed: a post is written with 2 pictures chosen through the file input (small PNG files made by this script); the composer shows both, and the post shows them as a grid of two squares side by side; the second account gets a post with 2 pictures', async () => {
    const files = [['c8-picture-1.png', png(96, 64, (x, y) => [30 + x * 2, 90 + y * 2, 200])], ['c8-picture-2.png', png(64, 96, (x, y) => [220, 60 + x * 2, 40 + y * 2])]].map(([name, bytes]) => { const f = path.join(OUT, name); fs.writeFileSync(f, bytes); return f })
    await tab('feed')
    await fill(T('post-body'), POST1)
    const input = await page.$(T('post-picture-add-file'))
    await input.uploadFile(files[0])
    const one = await waitSel(T('post-picture-preview'))
    const word = await textOf(T('post-picture-add'))
    await input.uploadFile(files[1])
    const two = await waitSel(T('post-picture-preview-2'))
    await shot('c8-post-composer.png')
    await press(T('post-submit'))
    post1 = (await postWith(POST1.slice(0, 30))) ?? ''
    const grid = await waitSel(T(`post-pictures-${post1}`))
    await until(async () => { const f = await pictureFacts(post1); return f.length === 2 && f.every((p) => p.ok) }, 20_000)
    const facts = await pictureFacts(post1)
    const theirs = (await k.send(ravi.pc, 'GET', `/v1/pf/posts/${post1}`)).data.post
    const error = await textOf(T('post-error'))
    await shot('c8-post-pictures.png')
    return {
      ok: one && two && word === 'Add another picture' && !!post1 && grid && facts.length === 2 && facts.every((p) => p.ok && p.data && p.w > 40 && Math.abs(p.w - p.h) <= 1) && facts[0].top === facts[1].top && (theirs?.images ?? []).length === 2 && !error,
      note: `the composer showed 2 pictures: ${one && two} (after the first the button said "${word}"); the post ${post1 || 'NOT FOUND'} shows ${facts.length} pictures: ${JSON.stringify(facts)}; the second account's copy has ${(theirs?.images ?? []).length} pictures${error ? `; the page said: ${error}` : ''}`,
    }
  })

  await check('F2', 'the post is edited ("Edit", new words, "Save"): it shows the new words and says "edited", its pictures stay; the second account reads the new words', async () => {
    await press(T(`post-edit-${post1}`))
    await waitSel(T(`post-edit-form-${post1}`))
    const had = await valueOf(T(`post-edit-body-${post1}`))
    await fill(T(`post-edit-body-${post1}`), POST1B)
    await press(T(`post-edit-save-${post1}`))
    const mark = await waitText(T(`post-edited-${post1}`), 'edited')
    const words = await textOf(T(`post-text-${post1}`))
    const facts = await pictureFacts(post1)
    const theirs = (await k.send(ravi.pc, 'GET', `/v1/pf/posts/${post1}`)).data.post
    await shot('c8-post-edited.png')
    return {
      ok: had === POST1 && !!mark && words === POST1B && facts.length === 2 && theirs?.body === POST1B && !!theirs.edited,
      note: `the form had the old words: ${had === POST1}; now: "${words}", marked "${mark ?? 'NOTHING'}"; pictures: ${facts.length}; the second account reads: "${theirs?.body}" (edited: ${!!theirs?.edited})`,
    }
  })

  await check('F3', 'a mention: "@ravi_k" in the post is a UI component (a button, the rest stays text); pressed, it opens that person\'s profile; the second account was told once that it was mentioned', async () => {
    const m = await page.evaluate((id) => { const e = document.querySelector(`[data-testid="post-text-${id}"] [data-testid="mention-ravi_k"]`); return e ? { tag: e.tagName, text: e.innerText } : null }, post1)
    await press(`${T(`post-text-${post1}`)} ${T('mention-ravi_k')}`)
    const name = await waitText(T('community-person-name'), ravi.name)
    await shot('c8-mention-profile.png')
    await press(T('community-person-back'))
    const backToFeed = await waitSel(T(`post-${post1}`))
    const told = rows(`SELECT COUNT(*) FROM pf_events WHERE account_id = '${ravi.id}' AND kind = 'post' AND ref = 'mention:${post1}'`)[0][0]
    return { ok: m?.tag === 'BUTTON' && m.text === '@ravi_k' && !!name && backToFeed && Number(told) === 1, note: `the mention is a ${m?.tag ?? 'NOTHING'} "${m?.text ?? ''}"; pressed: the profile of "${name ?? 'NOBODY'}"; Back shows the feed again: ${backToFeed}; notices to the second account about the mention: ${told}` }
  })

  await check('F4', 'the second account likes the post (likes, takes it back, likes again): ONE notice "Somebody liked one of your posts.", whose "Open" shows my post with "Like (1)"', async () => {
    for (const step of ['like', 'unlike', 'like']) must(await k.send(ravi.pc, 'POST', `/v1/pf/posts/${post1}/${step}`, {}), step, 200)
    const atGateway = rows(`SELECT COUNT(*) FROM pf_events WHERE account_id = '${asha}' AND kind = 'post' AND ref = 'like:${post1}'`)[0][0]
    const list = await notices()
    const said = list.filter((e) => e.text === 'Somebody liked one of your posts.')
    await shot('c8-notice-like.png')
    let focus = false
    let likes = null
    if (said.length) {
      await press(T(`community-event-open-${said[0].seq}`))
      focus = await waitSel(`${T('post-focus')} ${T(`post-${post1}`)}`)
      likes = await waitText(T(`post-like-${post1}`), 'Like (1)', 10_000)
    }
    return { ok: Number(atGateway) === 1 && said.length === 1 && focus && !!likes, note: `notices about the like at the gateway: ${atGateway}; on the Notices tab: ${said.length}; "Open" shows my post: ${focus}, its button says "${likes ?? 'NOTHING'}"` }
  })

  const RAVI_POST = `Oak is cheaper this month ${randomBytes(3).toString('hex')}.`
  const MY_WORDS = `Worth reading ${randomBytes(3).toString('hex')}.`
  await check('F5', 'a repost: a public post of the second account is reposted with words of my own and shows the original inside it; the second account deletes the original, and my repost says "This post is no longer available."', async () => {
    const original = must(await k.send(ravi.pc, 'POST', '/v1/pf/posts', { body: RAVI_POST }), 'the post of the second account', 201).data.post.id
    await again('feed')
    await press(T(`post-repost-open-${original}`))
    await fill(T(`post-repost-body-${original}`), MY_WORDS)
    await press(T(`post-repost-send-${original}`))
    const mine = (await postWith(MY_WORDS)) ?? ''
    const inside = await waitText(T(`post-repost-${mine}`), RAVI_POST)
    const by = await textOf(T(`post-repost-by-${mine}`))
    const words = await textOf(T(`post-text-${mine}`))
    const error = await textOf(T(`post-repost-error-${original}`))
    await shot('c8-repost.png')
    must(await k.send(ravi.pc, 'POST', `/v1/pf/posts/${original}/delete`, {}), 'deleting the original', 200)
    await again('feed')
    const gone = await waitText(T(`post-repost-gone-${mine}`), 'This post is no longer available.')
    const originalShown = await sees(T(`post-${original}`))
    const still = await textOf(T(`post-text-${mine}`))
    await shot('c8-repost-gone.png')
    return {
      ok: !!mine && !!inside && /Ravi Kumar/.test(by ?? '') && words === MY_WORDS && !!gone && !originalShown && still === MY_WORDS && !(await sees(T(`post-repost-${mine}`))),
      note: `my repost ${mine || 'NOT FOUND'} says "${words}" and shows inside it: "${inside ?? 'NOTHING'}" by "${by}"${error ? `; the page said: ${error}` : ''}; after the original was deleted: "${gone ?? 'NOTHING'}", my words stay: ${still === MY_WORDS}, the original in the feed: ${originalShown}`,
    }
  })

  /* ================================================================ Appeal */
  const OFFER = `My honest offer ${randomBytes(3).toString('hex')}: shelves at cost this week.`
  const WHY = `This is my own work and breaks no rule ${randomBytes(3).toString('hex')}.`
  let post2 = ''
  let appealId = ''
  await check('A1', 'Appeal: a post of mine is reported and the owner hides it (the owner\'s commands, signed with the owner key of this run); the Feed tab shows the strip "Your post was hidden. You can appeal once." with its words; "Appeal" sends my reason; the strip then says the appeal is with us, and the owner\'s queue lists it as an appeal with the reason', async () => {
    await tab('feed')
    await fill(T('post-body'), OFFER)
    await press(T('post-submit'))
    post2 = (await postWith(OFFER.slice(0, 24))) ?? ''
    must(await k.send(ravi.pc, 'POST', '/v1/pf/reports', { kind: 'post', ref: post2, reason: 'Looks like a scam' }), 'the report', 200)
    const queue = (await ownerCmd({ cmd: 'mod-queue' })).body.reports ?? []
    const report = queue.find((r) => r.ref === post2)
    const hid = await ownerCmd({ cmd: 'mod-resolve', id: report?.id, action: 'hide', note: 'Looks like a scam' })
    const forOthers = (await k.send(ravi.pc, 'GET', `/v1/pf/posts/${post2}`)).status
    await again('feed')
    const strip = await waitText(T(`appeal-${post2}`), 'Your post was hidden. You can appeal once.')
    const hiddenMark = await textOf(T(`post-hidden-${post2}`))
    await shot('c8-appeal-strip.png')
    await press(T(`appeal-open-${post2}`))
    await waitSel(T('appeal-dialog'))
    await fill(T('appeal-text'), WHY)
    await shot('c8-appeal-dialog.png')
    await press(T('appeal-send'))
    const sent = await waitText(T(`appeal-${post2}`), 'Your appeal is with us. We will answer it.')
    const button = await sees(T(`appeal-open-${post2}`))
    const error = await textOf(T('appeal-error'))
    const waiting = (await ownerCmd({ cmd: 'mod-queue' })).body.reports ?? []
    const appeal = waiting.find((r) => r.ref === post2 && r.appeal === true)
    appealId = appeal?.id ?? ''
    await shot('c8-appeal-sent.png')
    return {
      ok: !!post2 && !!report && report.appeal === false && hid.status === 200 && forOthers === 404 && !!strip && strip.includes(OFFER) && hiddenMark === 'We looked at a report and hid this post. Only you see it.' && !!sent && !button && !!appeal && appeal.reason === WHY && appeal.kind === 'post' && appeal.content?.hidden === true && appeal.reporter?.handle === ASHA.handle,
      note: `the post ${post2 || 'NOT FOUND'}; reported, in the queue: ${!!report}; hidden by the owner: ${hid.status}; the second account then gets ${forOthers}; the strip: "${strip ?? 'NOTHING'}"${hiddenMark ? `; on the post: "${hiddenMark}"` : ''}; after sending: "${sent ?? 'NOTHING'}", "Appeal" still offered: ${button}${error ? `; the dialog said: ${error}` : ''}; the owner's queue: ${appeal ? `an appeal by @${appeal.reporter?.handle} about a ${appeal.kind}, reason "${appeal.reason}", the post hidden ${appeal.content?.hidden}` : 'NO APPEAL'}`,
    }
  })

  await check('A2', 'the owner grants the appeal ("restore"): the notice "One of your posts is shown again." arrives, the post is back in the feed without the hidden mark, the strip is gone, and the second account reads the post again', async () => {
    const restored = await ownerCmd({ cmd: 'mod-resolve', id: appealId, action: 'restore' })
    const list = await notices()
    const said = list.filter((e) => e.text === 'One of your posts is shown again.')
    const hiddenSaid = list.filter((e) => e.text === 'We looked at a report and hid one of your posts.')
    await shot('c8-notice-restored.png')
    await tab('feed')
    const back = await waitSel(T(`post-${post2}`))
    const mark = await sees(T(`post-hidden-${post2}`))
    const strip = await waitGone(T(`appeal-${post2}`), 10_000)
    const forOthers = await k.send(ravi.pc, 'GET', `/v1/pf/posts/${post2}`)
    await shot('c8-post-restored.png')
    return {
      ok: restored.status === 200 && said.length === 1 && hiddenSaid.length === 1 && back && !mark && !!strip && forOthers.status === 200 && forOthers.data.post.body === OFFER,
      note: `restore: ${restored.status}; notices: "shown again" ${said.length}, "was hidden" ${hiddenSaid.length}; the post is in the feed: ${back}, marked hidden: ${mark}; the strip is gone: ${!!strip}; the second account reads it: ${forOthers.status}`,
    }
  })

  await check('A3', 'a public template of mine: the Templates page says "Public"; the second account reports it and the owner hides it; the page then says "Hidden after we looked" (not "Hidden after reports": one report alone hides nothing)', async () => {
    const made = await inPage('POST', '/personal/community/listings', { templateId: ownTemplate })
    const lid = made.data?.listing?.id ?? ''
    await goTo('#home', T('portal-root'))
    await goTo('#templates', T('templates-page'))
    const before = await waitText(T(`template-state-${ownTemplate}`), 'Public')
    must(await k.send(ravi.pc, 'POST', `/v1/pf/listings/${lid}/report`, { reason: 'Copied from me' }), 'the report', 200)
    const report = ((await ownerCmd({ cmd: 'mod-queue' })).body.reports ?? []).find((r) => r.ref === lid)
    const stillPublic = (await k.send(ravi.pc, 'GET', `/v1/pf/listings/${lid}/package`)).status
    const hid = await ownerCmd({ cmd: 'mod-resolve', id: report?.id, action: 'hide', note: 'A copy' })
    const forOthers = (await k.send(ravi.pc, 'GET', `/v1/pf/listings/${lid}/package`)).status
    await goTo('#home', T('portal-root'))
    await goTo('#templates', T('templates-page'))
    const after = await waitText(T(`template-state-${ownTemplate}`), 'Hidden')
    await shot('c8-template-hidden.png')
    // the checks after this one start on the Community page
    await goTo('#u-community', T('community-page'))
    return {
      ok: !!lid && before === 'Public' && !!report && stillPublic === 200 && hid.status === 200 && forOthers === 404 && after === 'Hidden after we looked',
      note: `the listing ${lid || `NOT MADE (${made.status})`}; the label before: "${before ?? 'NOTHING'}"; reported, in the queue: ${!!report}, others still get it: ${stillPublic}; hidden by the owner: ${hid.status}, others then get ${forOthers}; the label after: "${after ?? 'NOTHING'}"`,
    }
  })

  /* ================================================================ W1. the Community page at phone width */
  await check('W1', 'the Community page in this window at 390 px wide: every tab opens and nothing is wider than the window (no sideways scroll), also with a conversation and a Circle open', async () => {
    await page.setViewport({ width: 390, height: 844 })
    await sleep(500)
    const measure = () => page.evaluate(() => {
      const w = window.innerWidth
      const root = document.querySelector('[data-testid="community-page"]')
      // what sticks out of the window to the right, unless it lies inside something that scrolls sideways by itself
      const inScroller = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll' || o === 'hidden') && p !== document.body && p !== document.documentElement) return true } return false }
      const out = root ? [...root.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 && !inScroller(e) }).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : ''} to ${Math.round(e.getBoundingClientRect().right)}`) : ['NO PAGE']
      return { w, wide: document.scrollingElement.scrollWidth - w, page: root ? Math.round(root.getBoundingClientRect().right) : -1, out }
    })
    const seen = []
    const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="community-tab-"]')].map((t) => t.getAttribute('data-testid').replace('community-tab-', '')))
    for (const t of tabs) {
      await tab(t)
      await sleep(900)
      seen.push({ what: t, ...(await measure()) })
      await shot(`c8-phone-width-${t}.png`)
    }
    await tab('messages')
    await press(T(`community-conversation-${ravi.handle}`))
    await waitSel(T('community-composer'))
    await sleep(900)
    seen.push({ what: 'a conversation', ...(await measure()) })
    await shot('c8-phone-width-conversation.png')
    await tab('circles')
    await press(T(`circle-row-${circle}`))
    await waitSel(T('circle-name'))
    await sleep(1200)
    seen.push({ what: 'a Circle', ...(await measure()) })
    await shot('c8-phone-width-circle.png')
    const bad = seen.filter((s) => s.w !== 390 || s.wide > 0 || s.page > 390 || s.out.length > 0)
    return {
      ok: tabs.length === 9 && seen.length === 11 && bad.length === 0,
      note: `window ${seen[0]?.w} px; opened: ${seen.map((s) => s.what).join(', ')}; wider than the window: ${bad.length ? bad.map((s) => `${s.what} (the page scrolls ${s.wide} px sideways, the Community page ends at ${s.page}${s.out.length ? `, sticking out: ${s.out.join('; ')}` : ''})`).join(' | ') : 'none'}`,
    }
  })
  await page.setViewport({ width: 1360, height: 860 }).catch(() => {})

  /* ================================================================ Q1. the assistant button, its side chat and the quick picker */
  await check('Q1', 'the assistant button: a click opens the assistant as a side chat on the page you are on and Esc closes it; a tap of Alt does nothing; holding Alt opens the quick picker, the arrow keys light an option, letting Alt go runs it, and Backspace clears the choice so that letting go runs nothing', async () => {
    await goTo('#home', T('assistant-fab'))
    const lit = () => page.evaluate(() => (document.querySelector('[data-testid^="quick-picker-item-"][data-active="true"]')?.getAttribute('data-testid') ?? '').replace('quick-picker-item-', ''))
    const hash = () => page.evaluate(() => location.hash)
    await press(T('assistant-fab'))
    const chat = await waitSel(T('assistant-side-chat'), 10_000)
    const chatOn = await hash()
    await page.keyboard.press('Escape')
    const closed = await waitGone(T('assistant-side-chat'), 10_000)
    // a tap of Alt is left alone
    await page.keyboard.down('Alt'); await sleep(60); await page.keyboard.up('Alt'); await sleep(500)
    const tap = await sees(T('quick-picker'))
    // a hold: the ring; two steps clockwise land on the second option of the default ring (New task); letting go runs it
    await page.keyboard.down('Alt')
    const ring = await waitSel(T('quick-picker'), 5_000)
    const options = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="quick-picker-item-"]')].map((e) => e.getAttribute('data-testid').replace('quick-picker-item-', '')))
    const none = await lit()
    await page.keyboard.press('ArrowRight'); await sleep(120)
    const first = await lit()
    await page.keyboard.press('ArrowRight'); await sleep(120)
    const second = await lit()
    await page.keyboard.up('Alt')
    const ran = await until(async () => /tasks/.test(await hash()), 10_000)
    const ringGone = await waitGone(T('quick-picker'), 5_000)
    // a hold, one step, Backspace: nothing is lit, and letting go runs nothing (Esc is not used: Windows takes Alt+Esc)
    await goTo('#home', T('assistant-fab'))
    await page.keyboard.down('Alt')
    const ring2 = await waitSel(T('quick-picker'), 5_000)
    await page.keyboard.press('ArrowRight'); await sleep(120)
    await page.keyboard.press('Backspace'); await sleep(120)
    const cleared = await lit()
    await page.keyboard.up('Alt')
    const left = await waitGone(T('quick-picker'), 5_000)
    await sleep(500)
    const after = { hash: await hash(), chat: await sees(T('assistant-side-chat')) }
    return {
      ok: chat && chatOn === '#home' && closed && !tap && ring && options.length >= 2 && none === '' && first === options[0] && second === options[1] && second === 'new-task' && !!ran && ringGone && ring2 && cleared === '' && left && after.hash === '#home' && !after.chat,
      note: `side chat opened ${chat} on ${chatOn}, closed by Esc ${closed}; a tap opened the ring: ${tap}; a hold: ${ring}, options ${options.join(', ')}; lit at first "${none}", after one step "${first}", after two "${second}"; Alt let go: the page ${ran ? 'went to Tasks' : 'did NOT change'}, the ring gone ${ringGone}; hold, a step, Backspace: lit "${cleared}", let go: the ring gone ${left}, the page ${after.hash}, side chat ${after.chat}`,
    }
  })
  await page.keyboard.up('Alt').catch(() => {})
  await goTo('#u-community', T('community-page')).catch(() => {})

  /* ================================================================ Z1. what the window complained about in the whole run */
  await sleep(1500)
  const unmeant = refusedCalls.filter((c) => !meant.some((m) => m.method === c.method && c.url.startsWith(m.url)))
  // "wait": the computer answers a repeated read of one conversation at most every 700 ms and does not ask the gateway; the screen
  // says nothing and asks again a second later. It happens here when this check opens a conversation again within that time.
  const tooFast = unmeant.filter((c) => c.status === 429 && c.method === 'GET' && /^\/api\/v1\/personal\/community\/conversations\/cnv_[0-9a-f]{24}\/messages\?/.test(c.url) && !/[?&]before=/.test(c.url))
  const others = unmeant.filter((c) => !tooFast.includes(c))
  record('Z1', 'in the whole run the window had no console error, no page error, no request that failed, and no call that was refused, apart from the refusals this check asked for itself and the computer\'s "wait" to a repeated read (counted)',
    trouble.length === 0 && others.length === 0 && tooFast.length <= 3,
    `console and page errors, failed requests: ${trouble.length}${trouble.length ? ` (${[...new Set(trouble)].slice(0, 6).join(' | ')})` : ''}; refused calls nobody asked for: ${others.length}${others.length ? ` (${[...new Set(others.map((c) => `${c.status} ${c.method} ${c.url}`))].slice(0, 8).join(' | ')})` : ''}${tooFast.length ? `; a repeated read answered "wait" (429, the computer's own rule for a conversation opened again within 700 ms; the screen asks again a second later): ${tooFast.length} (${[...new Set(tooFast.map((c) => `${c.method} ${c.url.replace(/\?.*$/, '')}`))].slice(0, 4).join(' | ')})` : ''}; refusals asked for on purpose: ${refusedCalls.length - unmeant.length}; presses that waited because something lay over the UI component: ${covered.length}${covered.length ? ` (${covered.slice(0, 6).join(' | ')})` : ''}`)

  /* ================================================================ LOOK=1: pictures of the main pages, for a person to look at.
     Not a check: nothing here passes or fails. Light and dark, at twice the sharpness (look-*.png in the same folder). */
  if (E.LOOK === '1') {
    await page.setViewport({ width: 1360, height: 860, deviceScaleFactor: 2 })
    const pages = [['home', '#home'], ['apps', '#apps'], ['tables', '#tables'], ['tasks', '#u-tasks'], ['notes', '#u-notes'], ['automations', '#flows'], ['templates', '#templates'], ['assistant', '#u-assistant'], ['phone', '#u-phonesync'], ['community', '#u-community'], ['settings', '#settings']]
    const tour = async (suffix) => {
      for (const [name, hash] of pages) {
        await page.evaluate((h) => { location.hash = h }, hash)
        await page.mouse.move(900, 700).catch(() => {}) // off the menu, so no entry looks pressed
        await sleep(1800)
        await page.screenshot({ path: path.join(OUT, `look-${name}${suffix}.png`) }).catch(() => {})
      }
    }
    // every tab of Community (look-community-<tab>.png)
    const communityTour = async (suffix, only) => {
      await page.evaluate((h) => { location.hash = h }, '#u-community')
      await sleep(1500)
      for (const t of only ?? ['feed', 'profile', 'people', 'connections', 'circles', 'messages', 'tasks', 'public', 'notices']) {
        await press(T(`community-tab-${t}`)).catch(() => {})
        await page.mouse.move(1300, 840).catch(() => {})
        await sleep(1300)
        await page.screenshot({ path: path.join(OUT, `look-community-${t}${suffix}.png`) }).catch(() => {})
      }
    }
    await tour('')
    await communityTour('')
    await page.evaluate((h) => { location.hash = h }, '#home')
    await sleep(600)
    await press(T('portal-theme-toggle')).catch(() => {})
    await tour('-dark')
    await communityTour('-dark', ['feed', 'messages', 'notices'])
    await page.evaluate((h) => { location.hash = h }, '#home')
    await sleep(600)
    await press(T('portal-theme-toggle')).catch(() => {})
    await sleep(400)
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 })
    await page.evaluate((h) => { location.hash = h }, '#home')
    await sleep(1500)
    await page.screenshot({ path: path.join(OUT, 'look-home-phone.png') }).catch(() => {})
    await press(T('nav-toggle')).catch(() => {})
    await sleep(600)
    await page.screenshot({ path: path.join(OUT, 'look-menu-phone.png') }).catch(() => {})
    await page.keyboard.press('Escape').catch(() => {})
    await page.evaluate((h) => { location.hash = h }, '#u-community')
    await sleep(1500)
    await page.screenshot({ path: path.join(OUT, 'look-community-phone.png') }).catch(() => {})
    await page.setViewport({ width: 1360, height: 860, deviceScaleFactor: 1 })
  }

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
  for (const c of closers.reverse()) await Promise.resolve().then(c).catch(() => {})
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections() })
  await licDb?.close().catch(() => {})
  await sleep(500)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((e) => console.error(`drop: ${e.message}`))
}
fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
const failed = results.filter((r) => !r.ok)
log(`\n${results.length - failed.length} of ${results.length} checks passed${code ? '; STOPPED BY AN ERROR before the remaining checks' : ''}${failed.length ? `; FAILED: ${failed.map((r) => r.n).join(', ')}` : ''}. Report: ${path.join(OUT, 'report.json')}`)
process.exit(code || failed.length ? 1 : 0)
