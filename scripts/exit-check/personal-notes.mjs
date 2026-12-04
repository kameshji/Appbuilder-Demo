#!/usr/bin/env node
/**
 * PA Studio's Notes page (markdown notes in folders, [[links]], the tree and the graph) in the REAL Electron shell with
 * the real server, a licence service of this run (Hero) and a database of its own. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build
 *   EXIT_DB_PORT=5436 EXIT_DB_PASSWORD=... PUPPETEER_CORE=... node scripts/exit-check/personal-notes.mjs
 *
 *  N1. a full desktop width: the tree, the note and the graph side by side;
 *  N2. a note made before folders (rich text, no folder) is at the top of the tree and opens as markdown;
 *  N3. a [[link]] opens the note it names; that note lists the first under "Linked from";
 *  N4. a dot of the graph opens its note;
 *  N5. the tree: a new folder, renamed in place; a note moved into it with "Move to...";
 *  N6. renaming a note by its title: the links to it in other notes follow;
 *  N7. writing: "[[" offers notes to link; what is written is saved as markdown lines;
 *  N8. a tablet width (1024 px upright): only the note; the two buttons open the tree and the graph;
 *  N9. a phone width: the same, nothing wider than the screen;
 *  Z1. no console error and no failed write in the whole run.
 *
 * Writes .sandbox/notes-check/*.png and prints PASS/FAIL lines. Ports 5433 and 5174 are never used.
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
const DB = { host: '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: 'appbuilder_exit_notes' }
if ([5433, 5174].includes(DB.port)) throw new Error('That port belongs to the real install.')
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Build the app first (npm run build).')
const OUT = path.join(root, '.sandbox', 'notes-check')
const electronExe = createRequire(import.meta.url)('electron')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(E.PUPPETEER_CORE || path.join(root, '.sandbox', 'tools', 'shim'), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const { markdownToBody, bodyToMarkdown } = await mod('src', 'notes', 'vault.ts')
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
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Notes', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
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
  const writes = []
  page.on('response', (r) => { if (['PATCH', 'POST'].includes(r.request().method()) && /\/data\/|\/notes\//.test(r.url())) writes.push(`${r.request().method()} ${r.url().replace(/^.*\/api\/v1/, '')} ${r.status()}`) })
  await page.setViewport({ width: 1440, height: 900 })
  const api = (m, p, b) => page.evaluate(async (m, p, b) => { const r = await fetch('/api/v1' + p, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json() } catch {} return { status: r.status, data: d } }, m, p, b)
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(output)?.[1] ?? '').replace(/-/g, '')
  const admin = { name: 'Asha Verma', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  await api('POST', '/setup/admin', { setupCode, ...admin })
  await api('POST', '/auth/login', { email: admin.email, password: admin.password })
  const act = await api('POST', '/personal/activate', { licenceId: lic, installKey: licKey })
  if (act.status !== 200) throw new Error(`activate ${act.status} ${JSON.stringify(act.data)}`)

  // notes: one from before folders (rich text, no folder), and markdown ones in folders, linked
  const note = async (Subject, md, Category, html) => {
    const r = await api('POST', '/data/Activities/rows', { values: { Type: 'Note', Subject, Body: html ?? (markdownToBody(md) || null), ...(Category ? { Category } : {}) } })
    if (r.status !== 200) throw new Error(`note ${Subject}: ${r.status} ${JSON.stringify(r.data)}`)
    return r.data.row.id
  }
  const ids = {}
  ids.old = await note('Ideas from last year', '', '', '<h2>Ideas</h2><ul><li>Grow tomatoes</li><li>Read more</li></ul><p>See [[Home]] for the plan.</p>')
  ids.home = await note('Home', '# Home\nWhere my notes start. The garden is in [[Garden plan]]; books in [[Reading list|my reading list]].\n\n## This week\n- [ ] Water the plants\n- [x] Buy seeds\n\n> Small steps, every day.', '')
  ids.garden = await note('Garden plan', '# Garden plan\nSeeds from the shop on the corner. Back to [[Home]].\n\n| Bed | Plant |\n|---|---|\n| 1 | Tomato |\n| 2 | Basil |\n\nIdeas: [[Ideas from last year]]', 'Projects')
  ids.reading = await note('Reading list', '- **Deep Work**\n- *The Overstory*\n- `code` and ==highlight==\n\nSee also [[Garden plan#Garden plan]].', 'Personal')
  ids.recipes = await note('Recipes', 'Tomato soup. Basil from [[Garden plan]].', 'Personal/Kitchen')
  ids.loose = await note('Loose thought', 'Nothing linked yet.', '')
  const mdOf = async (id) => bodyToMarkdown((await api('GET', `/notes/${id}`)).data.note.Body ?? '')
  const vault = async () => (await api('GET', '/notes/vault')).data
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
  const visible = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }, sel)
  const clickText = (sel, text) => page.evaluate((s, t) => { const e = [...document.querySelectorAll(s)].find((x) => x.textContent?.trim() === t); e?.click(); return !!e }, sel, text)
  const openTitle = () => page.evaluate(() => document.querySelector('[data-testid="note-title"]')?.value ?? null)
  const waitTitle = (t) => until(async () => (await openTitle()) === t, 15_000)
  /** the elements of the page that reach past the right edge of the window (a table that scrolls inside itself aside) */
  const widerThanScreen = () => {
    const out = []
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`document ${document.documentElement.scrollWidth}`)
    const frame = document.querySelector('[data-testid="app-frame"] > div')
    if (frame && frame.scrollWidth > frame.clientWidth + 1) out.push(`frame ${frame.scrollWidth}/${frame.clientWidth}`)
    for (const e of document.querySelectorAll('[data-testid="notes-page"] *')) {
      const r = e.getBoundingClientRect()
      if (r.width && r.right > window.innerWidth + 1 && !e.closest('.overflow-x-auto') && getComputedStyle(e).position !== 'fixed') out.push(`${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? '#' + e.getAttribute('data-testid') : ''}:${Math.round(r.right)}`)
      if (out.length > 6) break
    }
    return out
  }

  await page.goto(state.origin + '/#u-notes', { waitUntil: 'domcontentloaded' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="notes-page"]', { timeout: 60_000 })
  await page.waitForSelector('[data-testid="tree-note"]', { timeout: 30_000 })

  /* N1, N2 */
  const layout = await page.evaluate(() => document.querySelector('[data-testid="notes-page"]')?.getAttribute('data-layout'))
  const tree = await visible('[data-testid="notes-tree"]')
  const graph = await visible('[data-testid="notes-graph"] svg')
  const nodes = await page.$$eval('[data-testid="graph-node"]', (e) => e.length)
  const rootNotes = await page.evaluate(() => [...document.querySelectorAll('[role="tree"] > div > [data-testid="tree-note"]')].map((e) => e.textContent?.trim()))
  await page.evaluate((id) => document.querySelector(`[data-testid="tree-note"][data-key="${id}"]`)?.click(), ids.old)
  await waitTitle('Ideas from last year')
  await page.waitForSelector('[data-testid="note-reading"] h2', { timeout: 10_000 })
  const oldShown = await page.evaluate(() => ({ h: document.querySelector('[data-testid="note-reading"] h2')?.textContent, li: document.querySelectorAll('[data-testid="note-reading"] li').length, link: document.querySelector('[data-testid="note-wikilink"]')?.textContent }))
  await shot('n1-desktop-old-note')
  record('N1', layout === 'wide' && tree && graph && nodes === 6, 'a full desktop width shows the tree, the note and the graph side by side', `layout ${layout}, tree ${tree}, graph ${graph}, dots ${nodes}`)
  record('N2', rootNotes.includes('Ideas from last year') && oldShown.h === 'Ideas' && oldShown.li === 2 && oldShown.link === 'Home', 'a note from before folders is at the top of the tree and opens as markdown', `top: ${rootNotes.join(', ')}; heading "${oldShown.h}", ${oldShown.li} items, link "${oldShown.link}"`)

  /* N3 */
  await page.evaluate(() => document.querySelector('[data-testid="note-wikilink"]')?.click())
  const toHome = await waitTitle('Home')
  await page.waitForSelector('[data-testid="note-reading"]', { timeout: 10_000 })
  const back = await page.$$eval('[data-testid="note-backlink"]', (e) => e.map((x) => x.textContent?.trim()))
  await clickText('[data-testid="note-wikilink"]', 'Garden plan')
  const toGarden = await waitTitle('Garden plan')
  await page.waitForSelector('[data-testid="note-reading"] table', { timeout: 10_000 }).catch(() => null)
  await sleep(400)
  await shot('n3-desktop-linked-note')
  const gardenBack = await page.$$eval('[data-testid="note-backlink"]', (e) => e.map((x) => x.textContent?.trim()))
  record('N3', !!toHome && !!toGarden && back.some((b) => b.startsWith('Ideas from last year')) && back.some((b) => b.startsWith('Garden plan')) && gardenBack.some((b) => b.startsWith('Recipes')),
    'a [[link]] opens the note it names; "Linked from" lists the notes that link to it', `Home linked from: ${back.join(' / ')}; Garden plan linked from: ${gardenBack.join(' / ')}`)

  /* N4 */
  await page.evaluate((id) => {
    const g = document.querySelector(`[data-testid="graph-node"][data-id="${id}"]`)
    g?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }, ids.reading)
  const toReading = await waitTitle('Reading list')
  const open = await page.evaluate(() => document.querySelector('[data-testid="graph-node"][data-open="true"]')?.getAttribute('data-id'))
  await shot('n4-desktop-graph-click')
  record('N4', !!toReading && open === ids.reading, 'a dot of the graph opens its note (and is marked as the open one)', `title ${await openTitle()}, marked ${open === ids.reading}`)

  /* N5 */
  await page.click('[data-testid="tree-new-folder"]')
  const box = await page.waitForSelector('[data-testid="tree-rename"]', { timeout: 10_000 })
  await sleep(100)
  await box.evaluate((e) => e.select())
  await page.keyboard.type('Archive')
  await page.keyboard.press('Enter')
  const made = await until(async () => (await vault()).folders.includes('Archive'), 10_000)
  const looseRow = await page.$(`[data-testid="tree-note"][data-key="${ids.loose}"]`)
  await looseRow.hover()
  await page.evaluate((id) => document.querySelector(`[data-testid="tree-note"][data-key="${id}"] [data-testid="tree-row-menu"]`)?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })), ids.loose)
  await page.waitForSelector('[role="menuitem"]', { timeout: 5000 })
  await clickText('[role="menuitem"]', 'Move to...')
  await page.waitForSelector('[data-testid="notes-move"]', { timeout: 5000 })
  await shot('n5-desktop-move-dialog')
  await page.click('[data-testid="move-target"][data-path="Archive"]')
  const moved = await until(async () => (await vault()).notes.find((n) => n.id === ids.loose)?.folder === 'Archive', 10_000)
  await sleep(500)
  const inArchive = await page.evaluate((id) => !!document.querySelector(`[data-testid="tree-folder"][data-key="Archive"]`)?.parentElement?.querySelector(`[data-testid="tree-note"][data-key="${id}"]`), ids.loose)
  await shot('n5-desktop-folder-moved')
  record('N5', !!made && !!moved && inArchive, 'a new folder, named in place; a note moved into it with "Move to..."', `folder ${!!made}, moved ${!!moved}, shown inside ${inArchive}`)

  /* N6 */
  await page.evaluate((id) => document.querySelector(`[data-testid="tree-note"][data-key="${id}"]`)?.click(), ids.garden)
  await waitTitle('Garden plan')
  const title = await page.$('[data-testid="note-title"]')
  await title.click({ clickCount: 3 })
  await page.keyboard.type('Garden 2027')
  await page.evaluate(() => document.querySelector('[data-testid="note-title"]')?.blur())
  const relinked = await until(async () => (await mdOf(ids.home)).includes('[[Garden 2027]]') && (await mdOf(ids.recipes)).includes('[[Garden 2027]]'), 15_000)
  const homeMd = await mdOf(ids.home)
  const readingMd = await mdOf(ids.reading)
  record('N6', !!relinked && homeMd.includes('[[Reading list|my reading list]]') && readingMd.includes('[[Garden 2027#Garden plan]]'), 'renaming a note by its title: links to it in other notes follow (alias and heading kept)', `Home: ${/\[\[Garden[^\]]*\]\]/.exec(homeMd)?.[0]}; Reading list: ${/\[\[Garden[^\]]*\]\]/.exec(readingMd)?.[0]}`)

  /* N7 */
  // Recipes is in a closed folder: found with the tree's own filter
  await page.type('[data-testid="tree-filter"]', 'recip')
  await page.waitForSelector(`[data-testid="tree-note"][data-key="${ids.recipes}"]`, { timeout: 5000 })
  await page.click(`[data-testid="tree-note"][data-key="${ids.recipes}"]`)
  if (!(await waitTitle('Recipes'))) throw new Error('Recipes did not open from the filtered tree.')
  await page.click('[data-testid="tree-filter"]', { clickCount: 3 })
  await page.keyboard.press('Backspace')
  await page.click('[data-testid="note-mode"]')
  const ed = await page.waitForSelector('[data-testid="note-editor"]', { timeout: 5000 })
  await ed.click()
  await page.keyboard.down('Control'); await page.keyboard.press('End'); await page.keyboard.up('Control')
  await page.keyboard.type('\n- [ ] Ask about [[Rea')
  const offered = await until(() => page.evaluate(() => [...document.querySelectorAll('[data-testid="note-suggest"] [role="option"]')].map((e) => e.textContent?.trim())), 5000)
  await shot('n7-desktop-editing-suggest')
  const val = () => page.evaluate(() => { const t = document.querySelector('[data-testid="note-editor"]'); return JSON.stringify([t?.value, t?.selectionStart]) })
  if (E.DEBUG) console.log('before enter', await val())
  await page.keyboard.press('Enter')
  if (E.DEBUG) console.log('after enter', await val())
  await page.keyboard.type(' today')
  if (E.DEBUG) { console.log('after today', await val()); await sleep(3000); console.log('3s later', await val()) }
  const saved = await until(async () => (await mdOf(ids.recipes)).endsWith('- [ ] Ask about [[Reading list]] today'), 15_000)
  const stored = (await api('GET', `/notes/${ids.recipes}`)).data.note.Body
  await page.click('[data-testid="note-mode"]')
  await sleep(300)
  await shot('n7-desktop-saved-reading')
  record('N7', (offered ?? []).some((t) => t.startsWith('Reading list')) && !!saved && /^<p>/.test(stored) && !/<ul/.test(stored), '"[[" offers notes to link; the text is saved as markdown lines', `offered: ${(offered ?? []).join(', ')}; saved ${!!saved}; ends ${JSON.stringify((await mdOf(ids.recipes)).slice(-45))}`)

  /* N8 tablet (a large tablet upright: the shell itself is at least 900 px wide from 768 px up, so narrower ones scroll sideways on every page) */
  await page.setViewport({ width: 1024, height: 1366 })
  await sleep(600)
  const tLayout = await page.evaluate(() => document.querySelector('[data-testid="notes-page"]')?.getAttribute('data-layout'))
  const tAside = await page.$$eval('[data-testid="notes-page"] > aside', (e) => e.length)
  const tWider = await page.evaluate(widerThanScreen)
  await shot('n8-tablet-note')
  await page.click('[data-testid="notes-show-tree"]')
  const tTree = await until(() => visible('[data-testid="notes-tree-sheet"] [data-testid="notes-tree"]'), 5000)
  await sleep(400)
  await shot('n8-tablet-tree')
  await page.evaluate((id) => document.querySelector(`[data-testid="notes-tree-sheet"] [data-testid="tree-note"][data-key="${id}"]`)?.click(), ids.home)
  const tOpened = await waitTitle('Home')
  const sheetClosed = await until(async () => !(await page.$('[data-testid="notes-tree-sheet"]')), 5000)
  await page.click('[data-testid="notes-show-graph"]')
  const tGraph = await until(() => visible('[data-testid="notes-graph-sheet"] svg'), 5000)
  await sleep(400)
  await shot('n8-tablet-graph')
  await page.keyboard.press('Escape')
  await sleep(300)
  record('N8', tLayout === 'narrow' && tAside === 0 && !tWider.length && !!tTree && !!tOpened && !!sheetClosed && !!tGraph, 'a tablet width shows the note only; the buttons open the tree and the graph', `layout ${tLayout}, side panes ${tAside}, wider than the screen: ${tWider.join(' ') || 'nothing'}, tree ${!!tTree}, opened from it ${!!tOpened}, graph ${!!tGraph}`)

  /* N9 phone */
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await sleep(700)
  const wider = (await page.evaluate(widerThanScreen)).join(' ')
  await shot('n9-phone-note')
  await page.click('[data-testid="notes-show-tree"]')
  const pTree = await until(() => visible('[data-testid="notes-tree-sheet"] [data-testid="notes-tree"]'), 5000)
  await sleep(400)
  await shot('n9-phone-tree')
  await page.keyboard.press('Escape')
  await sleep(300)
  await page.click('[data-testid="notes-show-graph"]')
  const pGraph = await until(() => visible('[data-testid="notes-graph-sheet"] svg'), 5000)
  await sleep(400)
  await shot('n9-phone-graph')
  await page.keyboard.press('Escape')
  record('N9', !wider && !!pTree && !!pGraph, 'a phone width: only the note, nothing wider than the screen; the tree and the graph open from their buttons', `wider than the screen: ${wider || 'nothing'}, tree ${!!pTree}, graph ${!!pGraph}`)

  await page.setViewport({ width: 1440, height: 900 })
  // known and not of this page: the single-file build inlines the IBM Plex font as a data: URL, which the page's CSP refuses
  const known = (e) => /favicon|ResizeObserver loop|^Loading the font 'data:font\/woff2/.test(e)
  const errs = [...errors.filter((e) => !known(e)), ...writes.filter((w) => !/ 200$/.test(w))]
  record('Z1', !errs.length, 'no console error and no failed write in the whole run (the known font message aside)', errs.slice(0, 3).map((e) => e.slice(0, 160)).join(' | ') || `none (${errors.length - errs.length} known)`)
} finally {
  try { browser?.disconnect() } catch {}
  try { shell?.kill() } catch {}
  await new Promise((r) => (licServer ? licServer.close(() => r()) : r()))
  await licDb?.close().catch(() => {})
}
console.log(`${results.filter(Boolean).length} of ${results.length} checks passed.`)
process.exit(results.length && results.every(Boolean) ? 0 : 1)
