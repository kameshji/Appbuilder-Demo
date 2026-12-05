#!/usr/bin/env node
/**
 * PA Studio on a phone: full-screen pages and the assistant button that moves like a carrom striker
 * (docs/plan/personal-phone-fullscreen.md), in the REAL Electron shell with the real server, a licence service of this
 * run (Hero), a test community gateway (PHP, as personal-c8.mjs starts it) and a database of its own. DEVELOPER TOOL.
 *
 *   npm run build
 *   EXIT_DB_PORT=5436 EXIT_DB_PASSWORD=... PUPPETEER_CORE=... node scripts/exit-check/personal-phone-fullscreen.mjs
 *
 * At 390 x 844 (a phone: isMobile, touch):
 *  F1-F5. Chat (a Community conversation), Tasks, Assistant, Notes (with its tree and graph sheets) and Home: no
 *         sideways scroll; the page's outer block starts at x = 0 and spans the width; one 48 px bar with the title
 *         (and the back arrow where a sub-view is open), no second title in the page.
 * At 768 x 1024 and 1024 x 1366 (a tablet): the same pages as before: the page padding, the title in the page, cards.
 * The assistant button, with REAL input through the debugging protocol (touch at 390 px, the mouse at 1360 px):
 *  B1. a tap opens the chat;              B2. a slow 120 px drag moves it and opens nothing;
 *  B3. a flick toward an edge slides on after the release, bounces off the edge and rests inside the usable area;
 *  B4. the place survives a reload;       B5. 390 x 844 -> 844 x 390: still on screen, inside the area;
 *  B6. reduced motion: a flick does not slide;
 *  B7. the keyboard: Home puts it back, ArrowLeft moves it 24 px, Enter opens the chat;
 *  B8. hidden on the Assistant page at 390 px;
 *  B9. 1360 px with the mouse: a click opens, a drag moves and opens nothing, the Alt-hold ring still opens.
 *  C1. the pull shot: the border ring lights up under the mouse;  C2. a mouse pull shows the aim line, more pull is more force,
 *      it shoots the other way and stops where the line said;  C3. a click on the ring opens, Escape puts a shot away;
 *  C4. a finger takes the wider ring, a middle press still drags;  C5. reduced motion: straight to the line's end, no slide.
 *  Z1. no uncaught error in the page in the whole run.
 *
 * Writes .sandbox/phone-fullscreen/*.png and prints PASS/FAIL lines. Ports 5433 and 5174 are never used.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { puppeteerCorePath } from './browser-env.mjs'
import { httpsGet, makeTestAuthority, startHttpsFront } from '../gateway/test-gateway.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const E = process.env
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_phonefull' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'postgres'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'phone-fullscreen'))
if (new Set([5174, 5433]).has(DB.port)) { console.error('Port 5433 belongs to the real install; choose another.'); process.exit(2) }
if (!/^appbuilder_exit/.test(DB.database)) { console.error('The database name must start with appbuilder_exit (it is dropped).'); process.exit(2) }
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('Build the app first (npm run build).'); process.exit(2) }

const electronExe = createRequire(import.meta.url)('electron')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const { gatewayKit, havePhp, startTestGateway } = await mod('server', 'core', 'cloud', 'gateway-testkit.ts')
const { deviceIdOf, newDeviceKey } = await mod('server', 'core', 'cloud', 'gateway-sign.ts')
const { newBoxKey, newClientId, openKey, sealMessage, signBoxKey } = await mod('server', 'core', 'community', 'seal.ts')
const { markdownToBody } = await mod('src', 'notes', 'vault.ts')
const KEY_PASS = `pf-${randomBytes(12).toString('hex')}`
const KEY = generateLicenceKey(KEY_PASS)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms, step = 200) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(step) } }
async function freePort() { for (;;) { const p = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => r(port)) }) }); if (p !== 5174 && p !== 5433) return p } }
async function maint(sql) { const c = new pg.Client({ ...DB, database: MAINT }); await c.connect(); try { await c.query(sql) } finally { await c.end() } }
const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const results = []
const record = (id, ok, what, detail = '') => { results.push({ id, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}. ${what}${detail ? `  (${detail})` : ''}`) }

const userData = path.join(OUT, 'user-data')
const stateFile = path.join(userData, 'desktop-state.json')
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }
const closers = []
let shell = null, licServer = null, licDb = null, browser = null, code = 0

try {
  if (!havePhp) throw new Error('php (with sodium and pdo_sqlite) is not on the PATH: the community gateway cannot be started.')
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  for (const d of [DB.database, LIC_DB]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }

  /* ---------------------------------------------------------------- the gateway of this run, https in front of it */
  const authority = makeTestAuthority({ addresses: ['127.0.0.1'] })
  const authorityFile = path.join(OUT, 'test-authority', 'authority.pem')
  fs.mkdirSync(path.dirname(authorityFile), { recursive: true })
  fs.writeFileSync(authorityFile, authority.caPem)
  const frontPort = await freePort()
  const gatewayUrl = `https://127.0.0.1:${frontPort}`
  const owner = newDeviceKey()
  const gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'audience' => '${gatewayUrl}'`, `'admin_public_keys' => ['${owner.publicKey}']`], { licencePublicKey: KEY.publicPem, ownKeyToo: true })
  closers.push(() => gw.stop())
  const front = await startHttpsFront({ target: gw.base, port: frontPort, ...authority })
  closers.push(() => front.stop())
  if ((await httpsGet(`${gatewayUrl}/v1/health`, authority.caPem)).status !== 200) throw new Error('The test gateway does not answer over https.')
  const k = gatewayKit(() => ({ ...gw, audience: gatewayUrl }))
  const must = (r, what, ...ok) => { if (!ok.includes(r.status)) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data ?? r.body).slice(0, 300)}`); return r }

  /* ---------------------------------------------------------------- the licence service (Hero) */
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(DB.user)}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${LIC_DB}` }
  const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Phone', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
  const licKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', lic))[1]
  licServer = await listen(createHandler({ db: licDb, key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })

  /* ---------------------------------------------------------------- the computer */
  const debugPort = await freePort()
  let output = ''
  shell = spawn(electronExe, [path.join(root, 'desktop', 'main.mjs'), `--remote-debugging-port=${debugPort}`], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: path.join(OUT, 'workspace'),
      APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
      APPBUILDER_LICENCE_URL: `http://127.0.0.1:${licServer.address().port}`, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem,
      APPBUILDER_CLOUD_URL: gatewayUrl, NODE_EXTRA_CA_CERTS: authorityFile, APPBUILDER_PHONE_BIND: '127.0.0.1' },
  })
  shell.stdout.on('data', (d) => { output += d })
  shell.stderr.on('data', (d) => { output += d })
  const state = await until(async () => { const s = readState(); return s?.origin && s.serverPid ? s : null }, 120_000, 1000)
  if (!state || state.error) throw new Error(`The shell did not start.\n${output.slice(-1500)}`)
  const origin = state.origin
  if ([5174, 5433].includes(Number(new URL(origin).port))) throw new Error('The shell took a port that is not for tests.')
  browser = await until(async () => puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }), 30_000, 1000)
  const page = await until(async () => { for (const p of await browser.pages()) if ((await p.evaluate(() => location.href).catch(() => '')).startsWith(origin)) return p; return null }, 60_000, 1000)
  page.setDefaultTimeout(30_000)
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)))
  const api = (m, p, b) => page.evaluate(async (m, p, b) => { const r = await fetch('/api/v1' + p, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json() } catch {} return { status: r.status, data: d } }, m, p, b)
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(output)?.[1] ?? '').replace(/-/g, '')
  const admin = { name: 'Asha Verma', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  must(await api('POST', '/setup/admin', { setupCode, ...admin }), 'setup', 200)
  must(await api('POST', '/auth/login', { email: admin.email, password: admin.password }), 'login', 200)
  must(await api('POST', '/personal/activate', { licenceId: lic, installKey: licKey }), 'activate', 200)

  /* ---------------------------------------------------------------- what the pages show */
  for (const [s, due, prio] of [['Call the plumber', 1, 'High'], ['Pay the electricity bill', 3, 'Normal'], ['Order seeds for the garden', 6, 'Low'], ['Book the car service', 10, 'Normal'], ['Write to the school', 0, 'Normal']]) {
    must(await api('POST', '/data/Activities/rows', { values: { Type: 'Task', Subject: s, Status: 'Open', Priority: prio, DueOn: new Date(Date.now() + due * 86400_000).toISOString() } }), `task ${s}`, 200)
  }
  const note = async (Subject, md, Category) => must(await api('POST', '/data/Activities/rows', { values: { Type: 'Note', Subject, Body: markdownToBody(md) || null, ...(Category ? { Category } : {}) } }), `note ${Subject}`, 200).data.row.id
  const homeNote = await note('Home', '# Home\nWhere my notes start. The garden is in [[Garden plan]]; books in [[Reading list]].\n\n## This week\n- [ ] Water the plants\n- [x] Buy seeds\n\n> Small steps, every day.', '')
  await note('Garden plan', '# Garden plan\nSeeds from the shop on the corner. Back to [[Home]].\n\n| Bed | Plant |\n|---|---|\n| 1 | Tomato |\n| 2 | Basil |', 'Projects')
  await note('Reading list', '- **Deep Work**\n- *The Overstory*\n\nSee also [[Garden plan]].', 'Personal')
  await note('Recipes', 'Tomato soup. Basil from [[Garden plan]].', 'Personal/Kitchen')
  // the community: I join, a second person (at the gateway) connects, we write
  must(await api('POST', '/personal/community/join', { handle: 'asha_pf', name: 'Asha Verma', headline: 'Small shop apps' }), 'join', 200, 201)
  const { pc } = await k.computer('personal-hero')
  const raviId = must(await k.send(pc, 'POST', '/v1/pf/account', { handle: 'ravi_pf', name: 'Ravi Kumar' }), 'the second account', 201).data?.account?.id
  const box = newBoxKey()
  must(await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) }), 'the second key', 200)
  must(await api('POST', '/personal/community/connections', { handle: 'ravi_pf' }), 'asking to connect', 200)
  must(await k.send(pc, 'POST', '/v1/pf/connections/accept', { handle: 'asha_pf' }), 'accepting', 200)
  const conv = must(await api('POST', '/personal/community/conversations', { handle: 'ravi_pf' }), 'the conversation', 200, 201).data.conversation.id
  const mine = async (text) => must(await api('POST', `/personal/community/conversations/${encodeURIComponent(conv)}/messages`, { text, clientId: newClientId() }), 'a message', 200, 201)
  await mine('Hello Ravi, did the stock list arrive?')
  // his answers, sealed with the conversation key my computer handed to his device (best effort: the screens do not need them)
  const theirs = async (text) => {
    const kk = await until(async () => {
      const st = (await k.send(pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
      const epoch = st?.conversation?.epoch
      if (typeof epoch !== 'number' || epoch < 1 || st.conversation.rekey || !st.mine) return null
      return { key: openKey(box, st.mine, { conversation: conv, epoch, device: deviceIdOf(pc.publicKey) }), epoch }
    }, 20_000, 1000)
    if (!kk || !raviId) return false
    const clientId = newClientId()
    const r = await k.send(pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: kk.epoch, body: sealMessage(kk.key, { conversation: conv, sender: raviId, epoch: kk.epoch, clientId }, { t: text }) })
    return r.status === 201
  }
  const answered = await theirs('Yes, thank you. I will send the March figures tonight.').catch(() => false)
  await mine('Great. Shall we meet on Friday to go through them?')
  if (answered) await theirs('Friday works. Ten in the morning?').catch(() => false)

  /* ---------------------------------------------------------------- helpers on the screen */
  const T = (id) => `[data-testid="${id}"]`
  const shot = async (name) => { await sleep(350); await page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {}) }
  const goTo = async (hash, sel) => { await page.evaluate((h) => { location.hash = h }, hash); return page.waitForSelector(sel, { timeout: 30_000 }).then(() => true, () => false) }
  const cdp = await page.createCDPSession()
  const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
  const setView = async (v) => { await page.setViewport(v); await sleep(600) }
  /** the facts of a page at phone width: sideways scroll, the outer block, the bar */
  const layout = (outer) => page.evaluate((outerSel) => {
    const W = window.innerWidth
    const main = document.querySelector('main > div')
    const sideways = [document.documentElement.scrollWidth > W + 1 ? `document ${document.documentElement.scrollWidth}` : '', main && main.scrollWidth > main.clientWidth + 1 ? `main ${main.scrollWidth}/${main.clientWidth}` : '',
      ...[...document.querySelectorAll('[data-screen-body]')].filter((b) => b.scrollWidth > b.clientWidth + 1 && getComputedStyle(b).display !== 'contents').map((b) => `screen body ${b.scrollWidth}/${b.clientWidth}`)].filter(Boolean)
    const o = document.querySelector(outerSel)?.getBoundingClientRect()
    const header = document.querySelector('[data-fab-top]')
    const bars = [...document.querySelectorAll('header')].filter((h) => h.getBoundingClientRect().height > 0)
    const slot = document.getElementById('page-bar')
    const vis = (e) => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden'
    // a heading the person wrote in a note is the note's text, not the page's title
    const titleInPage = [...document.querySelectorAll('main h1')].filter((h) => !h.closest('[data-testid="note-reading"]')).filter(vis).map((h) => h.textContent.trim())
    return {
      W, sideways, outer: o ? { left: Math.round(o.left * 10) / 10, width: Math.round(o.width * 10) / 10 } : null,
      bar: header ? Math.round(header.getBoundingClientRect().height) : 0, headers: bars.length,
      barTitle: slot?.querySelector('h1, h2')?.textContent?.trim() ?? '', back: vis(slot?.querySelector('[data-bar-back]')), menu: vis(document.querySelector('[data-testid="nav-toggle"]')),
      brand: vis(document.querySelector('[data-bar-brand]')) ? (document.querySelector('[data-bar-brand]')?.textContent?.trim() ?? '') : '',
      titleInPage,
    }
  }, outer)
  const phoneOk = (l, { title, back = false, brand = false }) => {
    const why = []
    if (l.sideways.length) why.push(`sideways: ${l.sideways.join(', ')}`)
    if (!l.outer || Math.abs(l.outer.left) > 0.5 || Math.abs(l.outer.width - l.W) > 1) why.push(`outer block ${JSON.stringify(l.outer)} in ${l.W}`)
    if (l.bar !== 48 || l.headers !== 1) why.push(`bar ${l.bar} px, ${l.headers} bars`)
    if (brand ? !l.brand.includes('PA Studio') || l.barTitle : !l.barTitle.includes(title)) why.push(`bar title "${l.barTitle}", brand "${l.brand}"`)
    if (back && (!l.back || l.menu)) why.push(`back ${l.back}, menu ${l.menu}`)
    if (!brand && l.titleInPage.length) why.push(`a second title in the page: ${l.titleInPage.join(', ')}`)
    return why
  }

  /* ================================================================ F: the pages at 390 x 844 */
  await page.goto(origin + '/#u-tasks', { waitUntil: 'domcontentloaded' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector(T('tasks-page'), { timeout: 60_000 })
  await page.evaluate(() => localStorage.removeItem('pa.fab.pos.v1'))
  await setView(PHONE)
  const openConversation = async () => {
    await goTo('#u-community', T('community-page'))
    await page.waitForSelector(T('community-tab-messages'))
    await page.click(T('community-tab-messages'))
    await page.waitForSelector(T('community-conversation-ravi_pf'))
    await page.click(T('community-conversation-ravi_pf'))
    await page.waitForSelector(T('community-composer'))
    await until(() => page.evaluate(() => document.querySelectorAll('[data-testid^="community-msg-"]').length >= 2), 15_000)
    await sleep(500)
  }
  {
    await openConversation()
    const l = await layout(T('community-page'))
    const box = await page.evaluate(() => { const m = document.querySelector('[data-testid="community-messages"]').getBoundingClientRect(); const form = document.querySelector('[data-testid="community-composer"]').closest('form'); const f = form.getBoundingClientRect(); const tabs = document.querySelector('[data-testid="community-tab-messages"]'); return { msgTop: Math.round(m.top), msgH: Math.round(m.height), formBottom: Math.round(f.bottom), H: window.innerHeight, tabs: !!tabs && tabs.getBoundingClientRect().height > 0, avoid: form.closest('[data-fab-avoid]') !== null } })
    await shot('chat-390')
    const why = phoneOk(l, { title: 'Ravi Kumar', back: true })
    if (box.tabs) why.push('the tab row shows over the conversation')
    if (box.formBottom < box.H - 2 || box.msgH < box.H * 0.5) why.push(`messages ${box.msgH} px high, composer ends at ${box.formBottom} of ${box.H}`)
    if (!box.avoid) why.push('the composer is not marked data-fab-avoid')
    record('F1', !why.length, 'Chat (a Community conversation) at 390 px: full screen, back and the name in the one bar, messages fill the height, the composer is the bottom bar', why.join('; ') || `bar "${l.barTitle}", messages ${box.msgH} px, composer to ${box.formBottom}/${box.H}${answered ? ', both people wrote' : ''}`)
  }
  {
    await goTo('#u-tasks', T('tasks-list'))
    const l = await layout(T('tasks-page'))
    const rows = await page.evaluate(() => [...document.querySelectorAll('[data-testid="task-row"]')].map((r) => { const b = r.getBoundingClientRect(); return { left: Math.round(b.left), width: Math.round(b.width), h: Math.round(b.height) } }))
    await shot('tasks-390')
    const why = phoneOk(l, { title: 'Tasks' })
    if (!rows.length || rows.some((r) => r.left !== 0 || r.width !== l.W || r.h < 56)) why.push(`rows ${JSON.stringify(rows.slice(0, 2))}`)
    record('F2', !why.length, 'Tasks at 390 px: full screen, "Tasks" in the one bar, rows edge to edge and 56 px tall', why.join('; ') || `${rows.length} rows, ${rows[0]?.h} px`)
  }
  {
    await goTo('#u-assistant', T('assistant-log'))
    await sleep(500)
    const l = await layout(T('assistant-page'))
    const a = await page.evaluate(() => ({ fab: !!document.querySelector('[data-testid="assistant-fab"]'), chats: !!document.querySelector('#page-bar [data-testid="assistant-chats-open"]'), line: !!document.querySelector('[data-testid="assistant-log"] [data-testid="assistant-usage"]'), composer: !!document.querySelector('[data-testid="assistant-text"]')?.closest('[data-fab-avoid]') }))
    await shot('assistant-390')
    await page.click(T('assistant-chats-open'))
    const sheet = await until(() => page.evaluate(() => { const s = document.querySelector('[data-testid="assistant-chats-sheet"]'); return s && s.getBoundingClientRect().width > 0 ? Math.round(s.getBoundingClientRect().width) : null }), 5000)
    await shot('assistant-390-chats')
    await page.keyboard.press('Escape')
    await sleep(300)
    const why = phoneOk(l, { title: 'Assistant' })
    if (!a.chats || !a.line || !a.composer || !sheet) why.push(JSON.stringify({ ...a, sheet }))
    record('F3', !why.length, 'Assistant at 390 px: no card, the log fills, the provider line on top, the composer is the bottom bar; the chat list is a left sheet from the bar', why.join('; ') || `chat list sheet ${sheet} px`)
    record('B8', !a.fab, 'the assistant button is hidden on the Assistant page at 390 px', a.fab ? 'it shows' : 'not shown')
  }
  {
    await page.evaluate((id) => { location.hash = `u-notes?n=${id}` }, homeNote)
    await page.waitForSelector(T('note-title'))
    await sleep(600)
    const l = await layout(T('notes-page'))
    await shot('notes-390')
    await page.click(T('notes-show-tree'))
    const tree = await until(() => page.evaluate(() => { const s = document.querySelector('[data-testid="notes-tree-sheet"]'); const r = s?.getBoundingClientRect(); return r && r.width > 0 && Math.abs(r.left) < 1 ? { w: Math.round(r.width), h: Math.round(r.height) } : null }), 5000)
    await sleep(300)
    await shot('notes-390-tree')
    await page.keyboard.press('Escape')
    await sleep(400)
    await page.click(T('notes-show-graph'))
    const graph = await until(() => page.evaluate(() => { const s = document.querySelector('[data-testid="notes-graph-sheet"]'); const r = s?.getBoundingClientRect(); const b = document.querySelector('[data-testid="notes-graph-back"]')?.getBoundingClientRect(); return r && Math.abs(r.left) < 1 && s.querySelector('svg') ? { w: Math.round(r.width), h: Math.round(r.height), back: b ? { x: Math.round(b.left), w: Math.round(b.width) } : null } : null }), 5000)
    await sleep(300)
    await shot('notes-390-graph')
    await page.click(T('notes-graph-back'))
    await sleep(400)
    const why = phoneOk(l, { title: 'Home' })
    const want = Math.min(Math.round(390 * 0.86), 340)
    if (!tree || Math.abs(tree.w - want) > 1 || tree.h !== 844) why.push(`tree sheet ${JSON.stringify(tree)}, want ${want} x 844`)
    if (!graph || graph.w !== 390 || graph.h !== 844 || !graph.back || graph.back.x > 16 || graph.back.w < 44) why.push(`graph sheet ${JSON.stringify(graph)}`)
    record('F4', !why.length, 'Notes at 390 px: the tree icon, the note title and the graph icon in the one bar; the tree a left sheet (86 vw, max 340 px), the graph a full-screen sheet with Back top-left', why.join('; ') || `tree ${tree.w} px, graph ${graph.w} x ${graph.h}`)
  }
  {
    await goTo('#home', T('page-home'))
    await sleep(500)
    const l = await layout(T('page-home'))
    const rows = await page.evaluate(() => ['new-app-button', 'start-with-data-button', 'import-package-button'].map((id) => { const r = document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect(); return { left: Math.round(r.left), width: Math.round(r.width) } }))
    await shot('home-390')
    const why = phoneOk(l, { brand: true })
    if (rows.some((r) => r.left !== 0 || r.width !== l.W)) why.push(`start rows ${JSON.stringify(rows)}`)
    record('F5', !why.length, 'Home at 390 px: the logo and "PA Studio" in the one bar, the start rows edge to edge', why.join('; ') || 'ok')
  }

  /* ================================================================ T: a tablet, as before */
  for (const [w, h] of [[768, 1024], [1024, 1366]]) {
    await setView({ width: w, height: h, isMobile: false, hasTouch: false, deviceScaleFactor: 1 })
    const tablet = () => page.evaluate(() => {
      const wrap = document.querySelector('[data-page-wrap]')
      const cs = wrap ? getComputedStyle(wrap) : null
      const slot = document.getElementById('page-bar')
      const vis = (e) => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none'
      return { pad: cs ? `${cs.paddingLeft} ${cs.paddingTop}` : null, slot: vis(slot), slotKids: slot?.childElementCount ?? 0, h1: [...document.querySelectorAll('main h1')].filter(vis).map((x) => x.textContent.trim()), sideways: document.documentElement.scrollWidth > window.innerWidth + 1 }
    })
    const why = []
    const want = '32px 28px'
    await openConversation()
    const chat = await tablet()
    const c = await page.evaluate(() => { const p = document.querySelector('[data-testid="community-conversation"] [data-slot="panel"]'); const m = document.querySelector('[data-testid="community-messages"]'); return { radius: getComputedStyle(p).borderTopLeftRadius, msgBorder: getComputedStyle(m).borderTopWidth, back: !!document.querySelector('main [data-testid="community-conversation-back"]'), tabs: (document.querySelector('[data-testid="community-tab-messages"]')?.getBoundingClientRect().height ?? 0) > 0 } })
    await shot(`chat-${w}`)
    if (chat.pad !== want || chat.slot || chat.slotKids || c.radius !== '12px' || c.msgBorder !== '1px' || !c.back || !c.tabs) why.push(`chat ${JSON.stringify({ ...chat, ...c })}`)
    await goTo('#u-tasks', T('tasks-list'))
    const tasks = await tablet()
    const add = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="task-quick-add"]').parentElement).borderTopLeftRadius)
    await shot(`tasks-${w}`)
    if (tasks.pad !== want || tasks.slot || !tasks.h1.includes('Tasks') || add !== '8px') why.push(`tasks ${JSON.stringify({ ...tasks, add })}`)
    await goTo('#u-assistant', T('assistant-composer'))
    await sleep(400)
    const asst = await tablet()
    // the assistant redesign: the page fills the area (no page padding), with its rail of parts and chats and the message box
    const a2 = await page.evaluate(() => { const vis = (e) => !!e && e.getBoundingClientRect().width > 0; return { rail: vis(document.querySelector('[data-testid="assistant-rail"]')), composer: vis(document.querySelector('[data-testid="assistant-composer"]')) } })
    await shot(`assistant-${w}`)
    if (asst.pad !== null || asst.slot || !a2.rail || !a2.composer) why.push(`assistant ${JSON.stringify({ ...asst, ...a2 })}`)
    await page.evaluate((id) => { location.hash = `u-notes?n=${id}` }, homeNote)
    await page.waitForSelector(T('note-title'))
    await sleep(500)
    const notes = await page.evaluate(() => ({ inPage: !!document.querySelector('main [data-testid="notes-show-tree"]'), slot: document.getElementById('page-bar')?.childElementCount ?? 0, layout: document.querySelector('[data-testid="notes-page"]')?.getAttribute('data-layout') }))
    await shot(`notes-${w}`)
    await page.click(T('notes-show-tree'))
    await sleep(500)
    await shot(`notes-${w}-tree`)
    await page.keyboard.press('Escape')
    await sleep(400)
    await page.click(T('notes-show-graph'))
    await sleep(500)
    const gw2 = await page.evaluate(() => { const g = document.querySelector('[data-testid="notes-graph-sheet"]'); return { w: Math.round(g?.getBoundingClientRect().width ?? 0), x: !!g?.querySelector('[data-slot="sheet-close"], button[class*="absolute"]'), back: !!g?.querySelector('[data-testid="notes-graph-back"]') } })
    await shot(`notes-${w}-graph`)
    await page.keyboard.press('Escape')
    await sleep(400)
    if (!notes.inPage || notes.slot || notes.layout !== 'narrow' || !(gw2.w > 0 && gw2.w < w - 100) || !gw2.x || gw2.back) why.push(`notes ${JSON.stringify({ ...notes, graph: gw2 })}`)
    await goTo('#home', T('page-home'))
    await sleep(400)
    const home = await tablet()
    const start = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="new-app-button"]')).borderTopLeftRadius)
    await shot(`home-${w}`)
    if (home.pad !== want || start !== '12px' || !home.h1.length) why.push(`home ${JSON.stringify({ ...home, start })}`)
    if ([chat, tasks, asst, home].some((x) => x.sideways)) why.push('sideways scroll')
    record(w === 768 ? 'T1' : 'T2', !why.length, `${w} x ${h}: the pages as before (32 px page padding, the title in the page, cards with radius, no bar slot)`, why.join('; ') || 'ok')
  }

  /* ================================================================ B: the assistant button */
  await setView(PHONE)
  await goTo('#u-tasks', T('tasks-list'))
  await page.waitForSelector(T('assistant-fab'))
  await sleep(400)
  const fab = () => page.evaluate(() => {
    const s = document.querySelector('[data-testid="assistant-fab-seat"]')
    if (!s) return null
    const r = s.getBoundingClientRect()
    const head = document.querySelector('[data-fab-top]')?.getBoundingClientRect().bottom ?? 0
    return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, state: s.getAttribute('data-state'), W: window.innerWidth, H: window.innerHeight, top: head, hidden: getComputedStyle(s).visibility === 'hidden' || getComputedStyle(s).display === 'none' }
  })
  const inside = (f) => !!f && f.x >= 8 - 0.5 && f.y >= f.top + 8 - 0.5 && f.x + f.w <= f.W - 8 + 0.5 && f.y + f.h <= f.H - 8 + 0.5
  const chatOpen = () => page.evaluate(() => { const s = document.querySelector('[data-testid="assistant-side-chat"]'); return !!s && s.getAttribute('data-state') === 'open' })
  const closeChat = async () => { if (await chatOpen()) { await page.keyboard.press('Escape'); await until(async () => !(await chatOpen()), 5000) } await sleep(300) }
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] })
  /** a finger from (x, y) by (dx, dy) in `steps` moves `every` ms apart; `rest` ms still before letting go */
  const swipe = async (x, y, dx, dy, steps, every, restMs = 0, before) => {
    await touch('touchStart', x, y)
    for (let i = 1; i <= steps; i++) { await sleep(every); await touch('touchMove', x + (dx * i) / steps, y + (dy * i) / steps) }
    if (restMs) await sleep(restMs)
    if (before) await before()
    await touch('touchEnd', 0, 0)
  }
  /** samples the button's place every frame for `ms` (started now, read later) */
  const sampleStart = (ms) => page.evaluate((ms) => {
    window.__fabSamples = []
    const seat = document.querySelector('[data-testid="assistant-fab-seat"]')
    const t0 = performance.now()
    const tick = (t) => { const r = seat.getBoundingClientRect(); window.__fabSamples.push({ t: Math.round(t - t0), x: Math.round(r.left * 10) / 10, y: Math.round(r.top * 10) / 10, s: seat.getAttribute('data-state') }); if (t - t0 < ms) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  }, ms)
  const samples = () => page.evaluate(() => window.__fabSamples)

  {
    const f = await fab()
    await touch('touchStart', f.cx, f.cy)
    await sleep(80)
    await touch('touchEnd', 0, 0)
    const opened = await until(chatOpen, 5000)
    await shot('fab-390-tap-chat')
    await closeChat()
    record('B1', !!opened && inside(f), 'a tap (real touch) opens the chat', `button at ${Math.round(f.x)},${Math.round(f.y)}; chat ${opened ? 'opened' : 'did not open'}`)
  }
  {
    const f0 = await fab()
    // 120 px to the left in 1.2 s (100 px/s), still for 150 ms, then let go
    await swipe(f0.cx, f0.cy, -120, 0, 40, 30, 150)
    await sleep(500)
    const f1 = await fab()
    const opened = await chatOpen()
    await shot('fab-390-dragged')
    record('B2', Math.abs(f1.x - (f0.x - 120)) < 3 && Math.abs(f1.y - f0.y) < 1 && !opened && f1.state === 'rest', 'a slow 120 px drag moves the button with the finger and opens nothing', `from ${Math.round(f0.x)} to ${Math.round(f1.x)} (want ${Math.round(f0.x - 120)}), chat ${opened ? 'OPENED' : 'shut'}, state ${f1.state}`)
  }
  {
    const f0 = await fab()
    // a fast flick to the left: 96 px in 4 quick steps (the debugging protocol adds its own delay to each), let go at once
    await swipe(f0.cx, f0.cy, -96, 0, 4, 4, 0, () => sampleStart(1800))
    const atRelease = (await samples())?.[0] ?? null
    await sleep(1900)
    const s = (await samples()) ?? []
    const f1 = await fab()
    const opened = await chatOpen()
    const xs = s.map((p) => p.x)
    const minAt = xs.indexOf(Math.min(...xs))
    const slid = s.some((p) => p.s === 'slide')
    const wentOn = atRelease && Math.min(...xs) < atRelease.x - 20
    const turned = minAt > 0 && minAt < xs.length - 1 && Math.max(...xs.slice(minAt)) > xs[minAt] + 10
    // the bounce falls between two frames: the lowest frame is near the edge (never past it), not on it
    const atEdge = Math.min(...xs) >= 8 - 0.5 && Math.min(...xs) < 8 + 24
    await shot('fab-390-flicked')
    record('B3', slid && wentOn && turned && atEdge && inside(f1) && !opened && f1.state === 'rest', 'a fast flick to the left slides on after the release, bounces off the edge (the direction turns within 24 px of x = 8, never past it) and rests inside the usable area; it opens nothing', `released at ${atRelease?.x}, lowest ${Math.min(...xs)} at frame ${minAt} of ${xs.length}, then up to ${Math.max(...xs.slice(minAt))}, rests at ${Math.round(f1.x)},${Math.round(f1.y)}; chat ${opened ? 'OPENED' : 'shut'}`)
  }
  {
    const before = await fab()
    const stored = await page.evaluate(() => localStorage.getItem('pa.fab.pos.v1'))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector(T('assistant-fab'), { timeout: 60_000 })
    await sleep(800)
    const after = await fab()
    record('B4', !!stored && Math.abs(after.x - before.x) < 2 && Math.abs(after.y - before.y) < 2, 'the place survives a reload (localStorage pa.fab.pos.v1, fractions)', `stored ${stored}; before ${Math.round(before.x)},${Math.round(before.y)}, after ${Math.round(after.x)},${Math.round(after.y)}`)
  }
  {
    await setView({ width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
    await sleep(400)
    const f = await fab()
    await shot('fab-844x390')
    record('B5', inside(f) && !f.hidden, 'after turning 390 x 844 to 844 x 390 the button is on screen, inside the usable area', `at ${Math.round(f.x)},${Math.round(f.y)} in ${f.W} x ${f.H}, bar ends at ${Math.round(f.top)}`)
    await setView(PHONE)
  }
  {
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    await sleep(400)
    const f0 = await fab()
    const dx = f0.x > 195 ? -96 : 96
    let released = null
    // sampled from the release on (the last finger step can paint a frame later): any slide would show as movement
    await swipe(f0.cx, f0.cy, dx, 0, 6, 10, 0)
    await sleep(50)
    await sampleStart(700)
    await sleep(800)
    const s = (await samples()) ?? []
    released = s[0]
    const f1 = await fab()
    const still = s.every((p) => Math.abs(p.x - released.x) < 0.6)
    const reducedOn = await page.evaluate(() => document.querySelector('[data-testid="assistant-fab-seat"]')?.hasAttribute('data-reduced'))
    record('B6', still && reducedOn && f1.state === 'rest' && Math.abs(f1.x - (f0.x + dx)) < 3, 'reduced motion: a flick does not slide; it stays where it was let go', `let go at ${released?.x}, ${s.length} frames after: ${still ? 'still' : 'MOVED'}, rests at ${Math.round(f1.x)} (moved ${Math.round(f1.x - f0.x)} with the finger)`)
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }])
    await sleep(300)
  }
  {
    await page.evaluate(() => document.querySelector('[data-testid="assistant-fab"]').focus())
    await page.keyboard.press('Home')
    await sleep(400)
    const home = await fab()
    await page.keyboard.press('ArrowLeft')
    await sleep(400)
    const left = await fab()
    const hint = await page.evaluate(() => { const b = document.querySelector('[data-testid="assistant-fab"]'); return document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent ?? '' })
    await page.keyboard.press('Enter')
    const opened = await until(chatOpen, 5000)
    await closeChat()
    const defX = home.W - 20 - 48
    record('B7', Math.abs(home.x - defX) < 1 && Math.abs(left.x - (home.x - 24)) < 1 && !!opened && /Drag to move/.test(hint), 'the keyboard: Home puts it back (bottom-right, 20 px in), ArrowLeft moves it 24 px, Enter opens the chat; the hint is read out', `Home ${Math.round(home.x)} (want ${defX}), ArrowLeft ${Math.round(left.x)}, Enter ${opened ? 'opened' : 'did NOT open'}; "${hint}"`)
  }
  {
    await setView({ width: 1360, height: 900, isMobile: false, hasTouch: false, deviceScaleFactor: 1 })
    await goTo('#u-tasks', T('tasks-list'))
    await sleep(500)
    const mouse = (type, x, y, buttons = 0) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
    const f0 = await fab()
    await mouse('mouseMoved', f0.cx, f0.cy)
    await mouse('mousePressed', f0.cx, f0.cy, 1)
    await sleep(60)
    await mouse('mouseReleased', f0.cx, f0.cy)
    const clicked = await until(chatOpen, 5000)
    await shot('fab-1360-click-chat')
    // the open side chat is taken off the right of the area
    const withChat = await fab()
    await closeChat()
    const f1 = await fab()
    await mouse('mousePressed', f1.cx, f1.cy, 1)
    for (let i = 1; i <= 40; i++) { await sleep(30); await mouse('mouseMoved', f1.cx - 3 * i, f1.cy, 1) }
    await sleep(150)
    await mouse('mouseReleased', f1.cx - 120, f1.cy)
    await sleep(500)
    const f2 = await fab()
    const dragOpened = await chatOpen()
    await page.keyboard.down('Alt')
    const ring = await until(() => page.evaluate(() => !!document.querySelector('[data-testid="quick-picker"]') && document.querySelectorAll('[data-testid^="quick-picker-item-"]').length > 0), 3000, 50)
    await shot('fab-1360-alt-ring')
    await page.keyboard.up('Alt')
    const shut = await until(() => page.evaluate(() => !document.querySelector('[data-testid="quick-picker"]')), 3000, 50)
    const why = []
    if (!clicked) why.push('a click did not open the chat')
    if (withChat.x + withChat.w > withChat.W - 448 - 8 + 0.5) why.push(`with the chat open the button is at ${Math.round(withChat.x)} (under the chat)`)
    if (Math.abs(f2.x - (f1.x - 120)) > 3 || dragOpened) why.push(`drag: ${Math.round(f1.x)} -> ${Math.round(f2.x)}, chat ${dragOpened ? 'OPENED' : 'shut'}`)
    if (!ring || !shut) why.push(`Alt ring ${ring ? 'opened' : 'did NOT open'}, ${shut ? 'closed' : 'still open'} after letting go`)
    record('B9', !why.length, '1360 px with the mouse: a click opens the chat (the button keeps off the open chat), a 120 px drag moves it and opens nothing, holding Alt still opens the ring', why.join('; ') || `drag ${Math.round(f1.x)} -> ${Math.round(f2.x)}`)
  }
  /* ================================================================ C: the pull shot from the border ring */
  const ringState = () => page.evaluate(() => {
    const s = document.querySelector('[data-testid="assistant-fab-seat"]')
    const b = document.querySelector('[data-testid="assistant-fab"]')
    const svg = document.querySelector('[data-testid="assistant-fab-aim"]')
    return {
      hover: s.hasAttribute('data-ring-hover'), state: s.getAttribute('data-state'), shadow: getComputedStyle(b).boxShadow, cursor: getComputedStyle(b).cursor,
      aim: svg ? { power: Number(svg.getAttribute('data-power') ?? 'NaN'), bounces: Number(svg.getAttribute('data-bounces') ?? '0'), rest: svg.getAttribute('data-rest'), path: svg.querySelector('[data-aim="path"]')?.getAttribute('points')?.split(' ').length ?? 0, band: !!svg.querySelector('[data-aim="band"]') } : null,
    }
  })
  const mouseC = (type, x, y, buttons = 0) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
  await setView({ width: 1360, height: 900, isMobile: false, hasTouch: false, deviceScaleFactor: 1 })
  await goTo('#u-tasks', T('tasks-list'))
  await page.evaluate(() => document.querySelector('[data-testid="assistant-fab"]').focus())
  await page.keyboard.press('Home')
  await page.evaluate(() => document.activeElement?.blur())
  await sleep(500)
  {
    const f = await fab()
    await mouseC('mouseMoved', f.cx, f.cy)
    await sleep(150)
    const mid = await ringState()
    await mouseC('mouseMoved', f.x - 4, f.cy)
    await sleep(200)
    const out = await ringState()
    await shot('fab-1360-ring-hover')
    await mouseC('mouseMoved', f.x + 3, f.cy)
    await sleep(150)
    const inner = await ringState()
    await mouseC('mouseMoved', f.x - 200, f.cy - 200)
    await sleep(150)
    const away = await ringState()
    const why = []
    if (mid.hover) why.push('the middle lights the ring')
    if (!out.hover || out.shadow === mid.shadow || out.cursor !== 'crosshair') why.push(`4 px outside: ${JSON.stringify({ hover: out.hover, cursor: out.cursor })}`)
    if (!inner.hover) why.push('3 px inside the edge does not light the ring')
    if (away.hover) why.push('the ring stays lit after the mouse left')
    record('C1', !why.length, 'the border ring lights up under the mouse (just outside and just inside the edge), not in the middle, and goes out when the mouse leaves', why.join('; ') || `ring: ${out.shadow.slice(0, 60)}...`)
  }
  {
    // pull to the right from the right edge: it goes left
    const f0 = await fab()
    const sx = f0.x + f0.w - 2
    const sy = f0.cy
    await mouseC('mouseMoved', sx, sy)
    await mouseC('mousePressed', sx, sy, 1)
    for (let i = 1; i <= 10; i++) { await sleep(20); await mouseC('mouseMoved', sx + 5 * i, sy, 1) }
    await sleep(100)
    const short = await ringState()
    for (let i = 11; i <= 30; i++) { await sleep(20); await mouseC('mouseMoved', sx + 5 * i, sy + 0.4 * (i - 10), 1) }
    await sleep(150)
    const long = await ringState()
    const still = await fab()
    await shot('fab-1360-aim')
    await sampleStart(2600)
    await mouseC('mouseReleased', sx + 150, sy + 8)
    await sleep(2500)
    const s = (await samples()) ?? []
    const f1 = await fab()
    const gone = !(await page.evaluate(() => !!document.querySelector('[data-testid="assistant-fab-aim"]')))
    const opened = await chatOpen()
    const [rx, ry] = (long.aim?.rest ?? 'NaN,NaN').split(',').map(Number)
    const why = []
    if (short.state !== 'aim' || !short.aim?.band || !(short.aim.power > 0 && short.aim.power < 0.4)) why.push(`50 px pull: ${JSON.stringify(short)}`)
    if (!long.aim || !(long.aim.power > short.aim?.power) || long.aim.path < 3) why.push(`150 px pull: ${JSON.stringify(long.aim)}`)
    if (Math.abs(still.x - f0.x) > 0.5 || Math.abs(still.y - f0.y) > 0.5) why.push('the button moved while aiming')
    if (!s.some((p) => p.s === 'slide') || !(Math.min(...s.map((p) => p.x)) < f0.x - 100)) why.push(`no slide to the left: ${JSON.stringify(s.slice(0, 3))}`)
    if (!inside(f1) || f1.state !== 'rest' || Math.abs(f1.x - rx) > 3 || Math.abs(f1.y - ry) > 3) why.push(`rest ${Math.round(f1.x)},${Math.round(f1.y)}, the line said ${long.aim?.rest}`)
    if (!gone) why.push('the aim line stayed')
    if (opened) why.push('the chat OPENED')
    record('C2', !why.length, 'the mouse pulls back from the ring: the aim line shows, a longer pull is more force, the button stays put; let go, it shoots the other way, bounces as the line showed and stops where it said; nothing opens', why.join('; ') || `power ${short.aim.power} -> ${long.aim.power}, ${long.aim.bounces} bounce(s); stopped at ${Math.round(f1.x)},${Math.round(f1.y)}, the line said ${long.aim.rest}`)
  }
  {
    // a click on the ring (no pull) opens; Escape while aiming is no shot
    let f = await fab()
    await mouseC('mouseMoved', f.x - 4, f.cy)
    await mouseC('mousePressed', f.x - 4, f.cy, 1)
    await sleep(60)
    await mouseC('mouseReleased', f.x - 4, f.cy)
    const opened = await until(chatOpen, 4000)
    await closeChat()
    f = await fab()
    await mouseC('mouseMoved', f.x - 4, f.cy)
    await mouseC('mousePressed', f.x - 4, f.cy, 1)
    for (let i = 1; i <= 10; i++) { await sleep(20); await mouseC('mouseMoved', f.x - 4 - 8 * i, f.cy, 1) }
    const aiming = (await ringState()).aim
    await page.keyboard.press('Escape')
    await sleep(100)
    const cancelled = await ringState()
    await mouseC('mouseReleased', f.x - 84, f.cy)
    await sleep(800)
    const f2 = await fab()
    const why = []
    if (!opened) why.push('a click on the ring did not open the chat')
    if (!aiming) why.push('no aim line while pulling')
    if (cancelled.aim || cancelled.state !== 'rest') why.push(`after Escape: ${JSON.stringify(cancelled)}`)
    if (Math.abs(f2.x - f.x) > 0.5 || (await chatOpen())) why.push(`after Escape and letting go: ${Math.round(f.x)} -> ${Math.round(f2.x)}`)
    record('C3', !why.length, 'a click on the ring without a pull opens the chat like a click; Escape while aiming puts the shot away', why.join('; ') || 'ok')
  }
  await setView(PHONE)
  await goTo('#u-tasks', T('tasks-list'))
  await sleep(500)
  {
    // a finger: the ring is wider (12 px outside the edge still takes it); a press in the middle is still a drag
    const f0 = await fab()
    await touch('touchStart', f0.x - 12, f0.cy)
    for (let i = 1; i <= 12; i++) { await sleep(25); await touch('touchMove', f0.x - 12 - 10 * i, f0.cy - 4 * i) }
    await sleep(100)
    const aim = (await ringState()).aim
    await shot('fab-390-aim')
    await sampleStart(2600)
    await touch('touchEnd', 0, 0)
    await sleep(2500)
    const s = (await samples()) ?? []
    const f1 = await fab()
    const opened = await chatOpen()
    // the middle: a drag as before
    await swipe(f1.cx, f1.cy, -60, 0, 20, 30, 150)
    await sleep(500)
    const f2 = await fab()
    const why = []
    if (!aim) why.push('no aim line from 12 px outside the edge')
    if (!s.some((p) => p.s === 'slide') || !inside(f1) || f1.state !== 'rest') why.push(`shot: ${JSON.stringify({ slid: s.some((p) => p.s === 'slide'), f1: { x: Math.round(f1.x), y: Math.round(f1.y), state: f1.state } })}`)
    if (!(Math.max(...s.map((p) => p.x)) > f0.x + 20)) why.push('it did not go right (away from the pull)')
    if (opened) why.push('the chat OPENED')
    if (Math.abs(f2.x - (f1.x - 60)) > 3) why.push(`a middle drag of 60 px: ${Math.round(f1.x)} -> ${Math.round(f2.x)}`)
    record('C4', !why.length, 'a finger takes the wider ring (12 px outside the edge), pulls left and up, and the button shoots right and down and rests inside; a press in the middle still drags', why.join('; ') || `power ${aim.power}, ${aim.bounces} bounce(s); rest ${Math.round(f1.x)},${Math.round(f1.y)}`)
  }
  {
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    await sleep(400)
    const f0 = await fab()
    const dir = f0.x > 170 ? 1 : -1
    const sx = dir > 0 ? f0.x + f0.w - 3 : f0.x + 3
    await touch('touchStart', sx, f0.cy)
    for (let i = 1; i <= 10; i++) { await sleep(25); await touch('touchMove', sx + dir * 10 * i, f0.cy) }
    await sleep(100)
    const aim = (await ringState()).aim
    await sampleStart(700)
    await touch('touchEnd', 0, 0)
    await sleep(800)
    const s = (await samples()) ?? []
    const f1 = await fab()
    const [rx, ry] = (aim?.rest ?? 'NaN,NaN').split(',').map(Number)
    const xs = [...new Set(s.map((p) => p.x))]
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }])
    const why = []
    if (!aim) why.push('no aim line')
    if (s.some((p) => p.s === 'slide')) why.push('it slid')
    if (xs.length > 2) why.push(`it moved through ${xs.length} places`)
    if (Math.abs(f1.x - rx) > 1 || Math.abs(f1.y - ry) > 1) why.push(`rest ${Math.round(f1.x)},${Math.round(f1.y)}, the line said ${aim?.rest}`)
    record('C5', !why.length, 'reduced motion: the pull shot does not slide or bounce; the button goes straight to where the line said it would stop', why.join('; ') || `to ${aim.rest}`)
  }

  record('Z1', !pageErrors.length, 'no uncaught error in the page in the whole run', pageErrors.slice(0, 3).join(' | ') || 'none')
} catch (e) {
  code = 1
  console.error(`STOPPED: ${e?.stack ?? e}`)
} finally {
  try { browser?.disconnect() } catch { /* gone */ }
  if (shell) { try { shell.kill('SIGKILL') } catch { /* gone */ } }
  const st = readState()
  if (st?.serverPid && pidAlive(st.serverPid)) { try { process.kill(st.serverPid) } catch { /* gone */ } }
  for (const c of closers.reverse()) await Promise.resolve().then(c).catch(() => {})
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections?.() })
  await licDb?.close().catch(() => {})
  await sleep(800)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((er) => console.error(`drop: ${er.message}`))
}
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length} of ${results.length} checks passed${code ? '; STOPPED BY AN ERROR' : ''}${failed.length ? `; FAILED: ${failed.map((r) => r.id).join(', ')}` : ''}. Pictures: ${OUT}`)
process.exit(code || failed.length ? 1 : 0)
