// PA Studio: the logo button's Alt picker with REAL key presses in a visible window (Windows only). DEVELOPER TOOL.
// Docs: src/portal/quick/QuickAssistant.tsx. The screen check (personal-c8.mjs, check Q1) sends its keys through the
// debugging protocol, which never reaches Windows; this one presses Alt, the arrows, Backspace and F24, and moves the
// pointer, through Windows itself (real-keys.ps1), so the window menu and Windows' own Alt shortcuts take part.
//
//   npm run build
//   $env:TRY_DB_PASSWORD = <sandbox password>; $env:PUPPETEER_CORE = <puppeteer-core folder>
//   node scripts/exit-check/personal-alt-keys.mjs nomenu     (the window as an installed copy has it: no menu)
//   node scripts/exit-check/personal-alt-keys.mjs menu       (as npm run desktop has it: the window menu)
//
// It takes the screen for about a minute: a PA Studio window comes to the front and keys are pressed in it. Every key
// press is refused unless that window is in front (so nothing is typed elsewhere); Alt is always let go at the end.
// A test copy of its own: the databases appbuilder_try_alt and appbuilder_try_alt_lic (made new each run, on
// TRY_DB_PORT, default 5436), a licence service in this process with a key made for the run, a test account.
// Results: .sandbox/alt-real-<mode>/result-<mode>.json and two pictures. ALT_DEBUG=1 logs every key the page sees.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const MODE = process.argv[2] === 'menu' ? 'menu' : 'nomenu'
const PUP = process.env.PUPPETEER_CORE || ''
const OUT = path.join(ROOT, '.sandbox', `alt-real-${MODE}`)
if (process.platform !== 'win32' || !PUP) { console.error('Windows only; set PUPPETEER_CORE.'); process.exit(2) }
const req = createRequire(path.join(ROOT, 'package.json'))
const pg = req('pg')
const electronExe = req('electron')
const puppeteer = (await import(pathToFileURL(path.join(PUP, 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
const mod = (...p) => import(pathToFileURL(path.join(ROOT, ...p)).href)
const E = process.env
const DB = { host: '127.0.0.1', port: Number(E.TRY_DB_PORT || 5436), user: 'abdev', password: E.TRY_DB_PASSWORD, database: 'appbuilder_try_alt' }
if ([5174, 5433].includes(DB.port) || !DB.password) { console.error('bad db settings'); process.exit(2) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const note = (k, v) => { results.push([k, v]); console.log(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`) }

const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const KEY_PASS = `alt-${randomBytes(12).toString('hex')}`
const KEY = generateLicenceKey(KEY_PASS)

async function maint(sql) { const c = new pg.Client({ ...DB, database: 'appbuilder_test' }); await c.connect(); try { await c.query(sql) } finally { await c.end() } }
fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
for (const d of [DB.database, `${DB.database}_lic`]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }
const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${DB.user}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${DB.database}_lic` }
const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
await cli('migrate')
const licenceId = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Alt test', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-superhero'))[1]
const installKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', licenceId))[1]
const licServer = await listen(createHandler({ db: openDb(svcEnv), key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })

// "nomenu": the window as a packaged copy has it (no application menu); "menu": as `npm run desktop` has it
let entry = path.join(ROOT, 'desktop', 'main.mjs')
if (MODE === 'nomenu') {
  entry = path.join(OUT, 'entry-nomenu.mjs')
  fs.writeFileSync(entry, `import { Menu } from 'electron'\nconst set = Menu.setApplicationMenu.bind(Menu)\nMenu.setApplicationMenu = () => set(null)\nawait import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'desktop', 'main.mjs')).href)})\n`)
}
const debugPort = 9300 + Math.floor(Math.random() * 500)
const userData = path.join(OUT, 'user-data')
let out = ''
const shell = spawn(electronExe, [entry, `--remote-debugging-port=${debugPort}`], {
  cwd: ROOT, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...E, APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: path.join(OUT, 'workspace'),
    APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
    APPBUILDER_LICENCE_URL: `http://127.0.0.1:${licServer.address().port}`, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem, APPBUILDER_SHORTCUT_DIR: path.join(OUT, 'shortcuts'),
  },
})
shell.stdout.on('data', (d) => { out += d })
shell.stderr.on('data', (d) => { out += d })

const keys = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts', 'exit-check', 'real-keys.ps1'), '-TargetPid', String(shell.pid)], { stdio: ['pipe', 'pipe', 'inherit'] })
const lines = readline.createInterface({ input: keys.stdout })
const waiting = []
lines.on('line', (l) => waiting.shift()?.(l.trim()))
const k = (cmd) => new Promise((resolve) => { waiting.push(resolve); keys.stdin.write(cmd + '\n') })
const must = async (cmd) => { const r = await k(cmd); if (r !== 'ok') throw new Error(`${cmd}: ${r} (the PA Studio window was not in front)`); return r }

let code = 0
let browser = null
try {
  let origin = ''
  for (let i = 0; i < 450 && !origin; i++) { try { origin = JSON.parse(fs.readFileSync(path.join(userData, 'desktop-state.json'), 'utf8')).origin ?? '' } catch { } if (!origin) await sleep(200) }
  if (!origin) throw new Error(`no server\n${out.slice(-1500)}`)
  let setupCode = ''
  for (let i = 0; i < 150 && !setupCode; i++) { setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(out)?.[1] ?? '').replace(/-/g, ''); if (!setupCode) await sleep(200) }
  const ME = { name: 'Alt test', email: 'alt@example.test', password: `Alt-${randomBytes(9).toString('base64url')}` }
  let cookie = ''
  const call = async (method, p, body) => {
    const r = await fetch(`${origin}/api/v1${p}`, { method, headers: { 'X-Appbuilder': '1', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined })
    const set = r.headers.getSetCookie?.() ?? []
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ')
    return r.status
  }
  note('setup, sign-in, activation', [await call('POST', '/setup/admin', { setupCode, ...ME }), await call('POST', '/auth/login', { email: ME.email, password: ME.password }), await call('POST', '/personal/activate', { licenceId, installKey })])
  for (let i = 0; i < 100 && !browser; i++) { try { browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }) } catch { await sleep(300) } }
  let page = null
  for (let i = 0; i < 100 && !page; i++) { for (const p of await browser.pages()) if (p.url().startsWith(origin)) page = p; if (!page) await sleep(300) }
  const session = /ab_session=([^;]+)/.exec(cookie)?.[1]
  await page.setCookie({ name: 'ab_session', value: session, url: origin })
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="assistant-fab"]', { timeout: 30_000 })
  await sleep(1200)
  const home = page.url()
  note('mode', MODE)

  const view = () => page.evaluate(() => ({
    open: !!document.querySelector('[data-testid="quick-picker"]'),
    active: document.querySelector('[data-testid^="quick-picker-item-"][data-active="true"]')?.getAttribute('data-testid')?.replace('quick-picker-item-', '') ?? null,
    url: location.pathname + location.hash,
    inner: innerHeight,
    focus: document.hasFocus(),
    arrow: !!document.querySelector('[data-testid="quick-picker-arrow"] svg'),
    activeEl: document.activeElement ? `${document.activeElement.tagName}${document.activeElement.getAttribute('data-testid') ? '#' + document.activeElement.getAttribute('data-testid') : ''}` : '',
  }))
  // whether the page still gets the keyboard: count the keys it sees
  const probe = async () => {
    await page.evaluate(() => { window.__keys = []; if (!window.__probe) { window.__probe = true; window.addEventListener('keydown', (e) => window.__keys.push(e.key), true) } })
    await must('tap 87') // F24: no meaning anywhere
    await sleep(250)
    return page.evaluate(() => window.__keys.join(','))
  }
  const backHome = async () => { await page.goto(home, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('[data-testid="assistant-fab"]'); await sleep(800) }

  note('in front', await k('fg'))
  await must('center')
  if (E.ALT_DEBUG === '1') {
    const install = () => page.evaluate(() => {
      window.__log = []
      const t0 = performance.now()
      const L = (s) => window.__log.push(`${Math.round(performance.now() - t0)} ${s}`)
      for (const ty of ['keydown', 'keyup']) window.addEventListener(ty, (e) => L(`${ty} ${e.key} ${e.code} rep=${e.repeat} alt=${e.altKey}`), true)
      window.addEventListener('pointermove', (e) => L(`move ${e.clientX},${e.clientY}`), true)
      window.addEventListener('pointerover', (e) => L(`over ${e.target?.getAttribute?.('data-testid') ?? e.target?.tagName}`), true)
      window.addEventListener('blur', () => L('blur'))
      new MutationObserver(() => {
        const a = document.querySelector('[data-testid^="quick-picker-item-"][data-active="true"]')?.getAttribute('data-testid')
        if (a !== window.__lastA) { window.__lastA = a; L(`lit ${a}`) }
      }).observe(document.body, { subtree: true, attributes: true, childList: true })
      L(`viewport ${innerWidth}x${innerHeight} dpr=${devicePixelRatio}`)
    })
    await install()
    note('cursor', await k('pos'))
    await must('down 12'); await sleep(600)
    await must('tap 27'); await sleep(300)
    await must('tap 27'); await sleep(300)
    await k('up 12'); await sleep(600)
    note('log A (hold, right, right, let go)', await page.evaluate(() => window.__log.splice(0)))
    await backHome(); await install()
    await must('down 12'); await sleep(600)
    await must('tap 1B'); await sleep(500)
    note('in front after Alt+Esc', await k('pos'))
    await k('up 12'); await sleep(400)
    note('log B (hold, Esc)', await page.evaluate(() => window.__log.splice(0)))
    throw new Error('debug done')
  }
  const v0 = await view()
  note('0 start', v0)
  note('0 page gets keys', await probe())

  // 1. a tap of Alt: the picker stays shut (the window menu keeps its normal meaning)
  await must('down 12'); await sleep(60); await k('up 12'); await sleep(500)
  const v1 = await view()
  note('1 tap: picker', v1.open ? 'OPEN (wrong)' : 'shut')
  note('1 tap: menu bar shown', v1.inner !== v0.inner)
  note('1 tap: page gets keys after', await probe())
  // leave whatever the tap started (the menu): Esc, and Alt again if the bar is still there
  await must('tap 1B'); await sleep(300)
  if ((await view()).inner !== v0.inner) { await must('tap 12'); await sleep(300); await must('tap 1B'); await sleep(300) }
  note('1 after cleanup', await view())

  // 2. hold Alt, two arrows right, let go: New task runs
  await must('down 12'); await sleep(600)
  const v2a = await view()
  note('2 hold: picker', v2a.open ? 'open' : 'SHUT (wrong)')
  await must('tap 27'); await sleep(150); await must('tap 27'); await sleep(200)
  const v2b = await view()
  note('2 two arrows: lit', [v2b.active, v2b.arrow ? 'arrow drawn' : 'NO ARROW'])
  await sleep(450); await page.screenshot({ path: path.join(OUT, `picker-arrows-${MODE}.png`) })
  note('2 the shadow (from the middle of the window)', await page.evaluate(() => {
    const el = document.querySelector('[data-testid="quick-picker"]')?.firstElementChild
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2 - innerWidth / 2), y: Math.round(r.top + r.height / 2 - innerHeight / 2), w: Math.round(r.width), h: Math.round(r.height), transform: getComputedStyle(el).transform }
  }))
  await k('up 12'); await sleep(900)
  const v2c = await view()
  note('2 let go: result', { open: v2c.open, url: v2c.url, activeEl: v2c.activeEl })
  note('2 let go: menu bar shown', v2c.inner !== v0.inner)
  note('2 page gets keys after', await probe())
  await backHome()

  // 3. hold Alt and move the pointer right: the action to the right lights; let go runs it
  await must('center'); await sleep(200)
  await must('down 12'); await sleep(600)
  const v3a = await view()
  note('3 hold: picker', v3a.open ? 'open' : 'SHUT (wrong)')
  await must('move 180 0'); await sleep(250)
  const v3b = await view()
  note('3 pointer right: lit', v3b.active)
  await sleep(450); await page.screenshot({ path: path.join(OUT, `picker-pointer-${MODE}.png`) })
  await must('move 0 160'); await sleep(250)
  note('3 pointer then down: lit', (await view()).active)
  await k('up 12'); await sleep(900)
  const v3c = await view()
  note('3 let go: result', { open: v3c.open, url: v3c.url, activeEl: v3c.activeEl })
  note('3 let go: menu bar shown', v3c.inner !== v0.inner)
  note('3 page gets keys after', await probe())
  await backHome()

  // 4. hold, an arrow, Backspace, then let go: nothing is lit, nothing runs, the window stays in front
  await must('down 12'); await sleep(600)
  await must('tap 27'); await sleep(150)
  const lit4 = (await view()).active
  await must('tap 08'); await sleep(200)
  note('4 arrow then Backspace: lit', [lit4, (await view()).active])
  await k('up 12'); await sleep(700)
  const v4 = await view()
  note('4 let go after Backspace: result', { open: v4.open, url: v4.url, menuBar: v4.inner !== v0.inner })
  note('4 page gets keys after', await probe())
  if (v4.inner !== v0.inner) { await must('tap 1B'); await sleep(300) }
  await backHome()

  // 5. hold with nothing chosen, let go: nothing runs, the picker shuts
  await must('down 12'); await sleep(900)
  await k('up 12'); await sleep(700)
  const v5 = await view()
  note('5 hold, no choice: result', { open: v5.open, url: v5.url, menuBar: v5.inner !== v0.inner })
  note('5 page gets keys after', await probe())

  // 6. Alt+Right at once (a shortcut, not a hold): the picker never opens
  await must('down 12'); await sleep(30); await must('tap 27'); await sleep(400)
  const v6a = await view()
  await k('up 12'); await sleep(500)
  note('6 Alt+Right at once: picker during', v6a.open ? 'OPEN (wrong)' : 'shut')
  note('6 after', { url: (await view()).url, menuBar: (await view()).inner !== v0.inner })
  note('6 page gets keys after', await probe())
} catch (e) {
  code = 1
  console.error(e.stack || e)
} finally {
  await k('up 12').catch(() => {})
  keys.stdin.end()
  fs.writeFileSync(path.join(OUT, `result-${MODE}.json`), JSON.stringify(results, null, 1))
  try { await browser?.disconnect() } catch { }
  shell.kill()
  await sleep(1500)
  licServer.close()
  process.exit(code)
}
