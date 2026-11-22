#!/usr/bin/env node
/**
 * Appbuilder Personal, install and update check (decision D91), with the REAL packaged program, the REAL licence
 * service in PHP (gateway/site under PHP's own web server, SQLite) and the release code, all inside .sandbox.
 * DEVELOPER TOOL (throw-away keys only), not part of the product.
 *
 *   npm run build
 *   node scripts/exit-check/personal-u1.mjs        (PG=<PostgreSQL 16 folder>, PUPPETEER_CORE=..., OUT=.sandbox/personal-u1)
 *
 *  U1  the release ZIP is a whole, signed program: unpacked like a download, every file matches, the signature holds
 *  U2  its first start offers to install; "Install": copied for this Windows user, a shortcut made, the installed copy
 *      starts by itself and is the one running
 *  U3  first start of the installed copy: the activation screen asks for the licence file; the file from the licence
 *      service (Free) is chosen in the real file chooser and activates
 *  U4  the update is found with its notes; Free is told when it gets it; after an upgrade (a new licence file in
 *      Settings > Edition) it is offered, downloaded and checked
 *  U5  "Restart and update": the program closes, the folders are swapped, the new version starts by itself; the
 *      data, the licence and the sign-in are still there; the version before is kept
 *  U6  an update signed with another key is refused
 *  U7  uninstall removes the program and the shortcut; the user's data stays
 *
 * Nothing here touches the real Start menu, desktop or registry (APPBUILDER_DESKTOP_TEST=1 and test folders).
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { puppeteerCorePath } from './browser-env.mjs'

const root = path.resolve(import.meta.dirname, '..', '..')
const E = process.env
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-u1'))
const PG = path.resolve(E.PG || path.join(root, '..', '..', '..', '.sandbox', 'pg', 'pgsql'))
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default ?? null
const { buildRelease } = await mod('server', 'core', 'personal', 'release-build.ts')
const { manifestBytes } = await mod('server', 'core', 'personal', 'updates.ts')
const { trustedKeyEntry, verifyTree, checkSignature, readTrustedKeys } = await mod('server', 'core', 'update', 'release.ts')
const { extractZip } = await mod('server', 'core', 'update', 'zip.ts')
const { startTestGateway } = await mod('server', 'core', 'cloud', 'gateway-testkit.ts')
const { signRequest, newDeviceKey } = await mod('server', 'core', 'cloud', 'gateway-sign.ts')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (s) => console.log(s)
const results = []
const record = (n, name, ok, note = '') => { results.push({ n, name, ok }); log(`${ok ? 'PASS' : 'FAIL'}  ${n}. ${name}${note ? `  (${note})` : ''}`) }
async function until(fn, ms, step = 300) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(step) } }
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) }) })
const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const exePathOf = (pid) => spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue).Path`], { encoding: 'utf8' }).stdout.trim()

const dirs = {
  pkg: path.join(OUT, 'pkg'), downloads: path.join(OUT, 'Downloads'), installRoot: path.join(OUT, 'Programs', 'Appbuilder Personal'),
  shortcuts: path.join(OUT, 'shortcuts'), userData: path.join(OUT, 'user-data'), rel1: path.join(OUT, 'release-1'), rel2: path.join(OUT, 'release-2'), relEvil: path.join(OUT, 'release-evil'),
}
const stateFile = path.join(dirs.userData, 'desktop-state.json')
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }

let code = 0
let gw = null
let updServer = null
let browser = null
const children = []
try {
  if (!puppeteer) throw new Error('puppeteer-core not found (set PUPPETEER_CORE).')
  if (!fs.existsSync(path.join(PG, 'bin', 'postgres.exe'))) throw new Error(`No PostgreSQL 16 at ${PG} (set PG).`)
  // programs a run before left behind in this check's own folder (only there): stopped before the folders go
  spawnSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith(${JSON.stringify(OUT + path.sep).replace(/"/g, "'")}, [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force`], { stdio: 'ignore' })
  await sleep(2000)
  for (const d of Object.values(dirs)) if (d !== dirs.pkg) fs.rmSync(d, { recursive: true, force: true })

  /* ---------------------------------------------------------------- the licence service (PHP) and keys of this run */
  const seed = randomBytes(32)
  const licencePub = (await import('node:crypto')).createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' }))
  const admin = newDeviceKey()
  gw = await startTestGateway([`'licence_signing_seed' => '${seed.toString('base64')}'`, `'admin_public_keys' => ['${admin.publicKey}']`], { licencePublicKey: '' })
  const adminCmd = async (body) => {
    const text = JSON.stringify(body)
    const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24), 'Content-Type': 'application/json' }
    const r = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
    const data = await r.json()
    if (!r.ok) throw new Error(`admin ${body.cmd}: ${r.status} ${JSON.stringify(data)}`)
    return data
  }
  const release = (() => { const { privateKey, publicKey } = generateKeyPairSync('ed25519'); return { pem: privateKey.export({ type: 'pkcs8', format: 'pem' }), entry: trustedKeyEntry(publicKey, 'u1 check') } })()
  const stranger = (() => { const { privateKey, publicKey } = generateKeyPairSync('ed25519'); return { pem: privateKey.export({ type: 'pkcs8', format: 'pem' }), entry: trustedKeyEntry(publicKey, 'stranger') } })()

  /* ---------------------------------------------------------------- the packaged program, two releases of it */
  // a package from an earlier run is used only when it is complete (a run that stopped half-way leaves Electron alone)
  const pkgApp = path.join(dirs.pkg, 'PA Studio', 'resources', 'app')
  const complete = fs.existsSync(path.join(pkgApp, 'desktop', 'vendor', 'pgsql', 'bin', 'postgres.exe')) && fs.existsSync(path.join(pkgApp, 'node_modules')) && fs.existsSync(path.join(pkgApp, 'dist', 'index.html'))
  if (!complete || E.REPACKAGE === '1') {
    log('Packaging (this takes a few minutes) ...')
    const p = spawnSync(process.execPath, [path.join(root, 'scripts', 'personal', 'package.mjs'), '--pg', PG, '--out', dirs.pkg], { stdio: 'inherit' })
    if (p.status !== 0) throw new Error('package.mjs failed')
  }
  const updPort = await freePort()
  const updates = `http://127.0.0.1:${updPort}`
  const prepare = (dir, version, marker) => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.cpSync(path.join(dirs.pkg, 'PA Studio'), path.join(dir, 'program'), { recursive: true })
    const app = path.join(dir, 'program', 'resources', 'app')
    // this run's licence service and its key, and this run's update address (what package.mjs --licence-url writes)
    fs.writeFileSync(path.join(app, 'desktop', 'licence', 'service.json'), JSON.stringify({ url: gw.base, updates }) + '\n')
    fs.writeFileSync(path.join(app, 'server', 'core', 'licence', 'licence-keys.json'), JSON.stringify({ keys: [{ id: 'u1', publicKey: licencePub.export({ type: 'spki', format: 'der' }).toString('base64'), comment: 'u1 check' }] }) + '\n')
    if (marker) fs.writeFileSync(path.join(app, 'u1-marker.txt'), marker)
    return path.join(dir, 'program')
  }
  // the first version carries the program file name from before the rename (Appbuilder Personal.exe), the second the
  // new one (PA Studio.exe): the update must move from one to the other
  const rel1Folder = prepare(dirs.rel1, '9.9.0')
  fs.renameSync(path.join(rel1Folder, 'PA Studio.exe'), path.join(rel1Folder, 'Appbuilder Personal.exe'))
  const r1 = buildRelease({ folder: rel1Folder, version: '9.9.0', trustedKeys: [release.entry], privatePem: release.pem, notes: 'first', outDir: path.join(dirs.rel1, 'out') })
  const r2 = buildRelease({ folder: prepare(dirs.rel2, '9.9.1', 'the new version'), version: '9.9.1', trustedKeys: [release.entry], privatePem: release.pem, notes: 'What is new:\n- A test marker file\n- Faster start', outDir: path.join(dirs.rel2, 'out') })
  let served = path.join(dirs.rel2, 'out')
  updServer = http.createServer((req, res) => {
    const f = path.join(served, path.basename(decodeURIComponent((req.url ?? '').split('?')[0])))
    if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return }
    const b = fs.readFileSync(f)
    res.writeHead(200, { 'Content-Length': b.length, 'Content-Type': 'application/octet-stream' })
    res.end(b)
  })
  await new Promise((r) => updServer.listen(updPort, '127.0.0.1', r))

  /* ---------------------------------------------------------------- U1. the ZIP is a whole, signed program */
  const downloaded = path.join(dirs.downloads, 'PA Studio')
  extractZip(fs.readFileSync(r1.zipFile), downloaded)
  const tree = verifyTree(downloaded)
  const sig = checkSignature(downloaded, readTrustedKeys(downloaded))
  record('U1', 'the release ZIP is a whole, signed program (unpacked like a download)', tree.ok && sig.state === 'valid' && fs.existsSync(path.join(downloaded, 'Appbuilder Personal.exe')),
    `${tree.files} files, ${Math.round(r1.manifest.file.size / 1048576)} MB; signature ${sig.state}`)

  /* ---------------------------------------------------------------- U2. first start offers to install */
  const env = {
    ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: dirs.userData, APPBUILDER_INSTALL_ROOT: dirs.installRoot, APPBUILDER_SHORTCUT_DIR: dirs.shortcuts,
    APPBUILDER_DESKTOP_TEST_INSTALL: 'yes', // 0: a free port of its own for every copy (the downloaded one, the installed one, the updated one); Chromium writes it
    // into DevToolsActivePort in the user-data folder
    APPBUILDER_DESKTOP_TEST_DEBUG_PORT: '0',
  }
  for (const k of Object.keys(env)) if (/^(APPBUILDER_(LICENCE|DB|WORKSPACE|UPDATE)|ELECTRON_RUN_AS_NODE)/.test(k)) delete env[k]
  const first = spawn(path.join(downloaded, 'Appbuilder Personal.exe'), [], { env, stdio: 'ignore', windowsHide: true })
  children.push(first)
  const firstExit = await new Promise((resolve) => { const t = setTimeout(() => resolve('still running'), 180_000); first.once('exit', (c) => { clearTimeout(t); resolve(c) }) })
  const installedExe = path.join(dirs.installRoot, 'app', 'Appbuilder Personal.exe')
  const shortcut = path.join(dirs.shortcuts, 'PA Studio.lnk')
  const running = await until(async () => { const s = readState(); return s?.origin && s.serverPid && s.pid !== first.pid && pidAlive(s.pid) ? s : null }, 180_000, 1000)
  const runningPath = running ? exePathOf(running.pid) : ''
  record('U2', 'first start offers to install; installed for this Windows user with a shortcut; the installed copy starts by itself',
    firstExit === 0 && fs.existsSync(installedExe) && fs.existsSync(shortcut) && path.resolve(runningPath).toLowerCase() === path.resolve(installedExe).toLowerCase(),
    `downloaded copy ended: ${firstExit}; installed: ${fs.existsSync(installedExe)}; shortcut: ${fs.existsSync(shortcut)}; running: ${runningPath || 'none'}`)
  if (!running) throw new Error('The installed copy did not start.')

  /* ---------------------------------------------------------------- U3. the licence file at first start */
  const connect = async () => {
    const portFile = path.join(dirs.userData, 'DevToolsActivePort')
    const b = await until(async () => {
      const port = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0])
      return port ? puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null }) : null
    }, 90_000, 1000)
    if (!b) throw new Error('No debugging port.')
    return b
  }
  const pageAt = (b, origin) => until(async () => { for (const p of await b.pages()) { const u = await p.evaluate(() => location.href).catch(() => ''); if (u.startsWith(origin)) return p } return null }, 90_000, 1000)
  browser = await connect()
  let origin = running.origin
  let page = await pageAt(browser, origin)
  if (!page) throw new Error('No window on the server origin.')
  const inPage = (pg, method, p, body) => pg.evaluate(async (m, pth, b) => {
    const r = await fetch('/api/v1' + pth, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    let data = null
    try { data = await r.json() } catch { /* not JSON */ }
    return { status: r.status, data }
  }, method, p, body)
  // the first administrator: the code the server wrote for the shell (desktop/main.mjs passes it to the setup screen)
  const setupText = (() => { try { return fs.readFileSync(path.join(dirs.userData, 'setup-code.txt'), 'utf8') } catch { return '' } })()
  const setupCode = (/^\s*([A-Z0-9]{4})-?([A-Z0-9]{4})/m.exec(setupText) ?? []).slice(1).join('') || (/[?&]setup=([A-Z0-9]+)/.exec(page.url())?.[1] ?? '')
  const ADMIN = { name: 'Asha', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  const setup = await inPage(page, 'POST', '/setup/admin', { setupCode, ...ADMIN })
  const login = await inPage(page, 'POST', '/auth/login', { email: ADMIN.email, password: ADMIN.password })
  if (setup.status !== 200 || login.status !== 200) throw new Error(`setup ${setup.status} ${JSON.stringify(setup.data)}, login ${login.status}`)
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  const made = await adminCmd({ cmd: 'create', plan: 'personal-free', note: 'u1' })
  const licFile = path.join(OUT, 'personal-licence.json')
  fs.writeFileSync(licFile, JSON.stringify(made.licenceFile, null, 2))
  const chooser = await page.waitForSelector('[data-testid="licence-file-input"]', { timeout: 60_000 }).catch(() => null)
  const offeredFile = !!chooser && !!(await page.$('[data-testid="licence-file"]'))
  if (chooser) await chooser.uploadFile(licFile)
  const opened = !!(await page.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 90_000 }).catch(() => null))
  const p3 = (await inPage(page, 'GET', '/personal')).data
  record('U3', 'the installed copy asks for the licence file; the file from the licence service is chosen and activates',
    offeredFile && opened && p3?.activated === true && p3?.edition === 'free' && fs.existsSync(path.join(dirs.userData, 'licence', 'personal-licence.json')),
    `file chooser: ${offeredFile}; opened: ${opened}; edition ${p3?.edition}; kept next to the user's data: ${fs.existsSync(path.join(dirs.userData, 'licence', 'personal-licence.json'))}`)

  // something of the person's own, to find again after the update
  const table = await inPage(page, 'POST', '/tables', { displayName: 'Kept over the update', name: 'KeptU1', columns: [{ displayName: 'Title', type: 'text' }] })

  /* ---------------------------------------------------------------- U4. found, Free told when, upgraded, offered, downloaded */
  await page.goto(origin + '/#settings-updates', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="updates-section"]', { timeout: 60_000 })
  await page.click('[data-testid="updates-check"]')
  const latest = await page.waitForSelector('[data-testid="updates-latest"][data-version="9.9.1"]', { timeout: 60_000 }).catch(() => null)
  const notes = latest ? await page.$eval('[data-testid="updates-notes"]', (n) => n.textContent) : ''
  const freeReason = await page.$eval('[data-testid="updates-reason"]', (n) => n.textContent).catch(() => '')
  const noButtonForFree = !(await page.$('[data-testid="updates-download"]'))
  // the upgrade: the owner's command, then the new licence file in Settings > Edition
  await adminCmd({ cmd: 'plan', licenceId: made.licence.licenceId, plan: 'personal-superhero' })
  const upFile = path.join(OUT, 'personal-licence-upgrade.json')
  fs.writeFileSync(upFile, JSON.stringify((await adminCmd({ cmd: 'stamp', licenceId: made.licence.licenceId })).licenceFile, null, 2))
  await page.goto(origin + '/#settings-edition', { waitUntil: 'domcontentloaded' })
  const upInput = await page.waitForSelector('[data-testid="edition-licence-file-input"]', { timeout: 60_000 })
  await upInput.uploadFile(upFile)
  await until(async () => (await inPage(page, 'GET', '/personal')).data?.edition === 'superhero', 60_000, 1000)
  await page.goto(origin + '/#settings-updates', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="updates-section"]', { timeout: 60_000 })
  await page.click('[data-testid="updates-check"]')
  const dl = await page.waitForSelector('[data-testid="updates-download"]', { timeout: 60_000 }).catch(() => null)
  if (dl) await dl.click()
  const ready = await page.waitForSelector('[data-testid="updates-restart"]', { timeout: 600_000 }).catch(() => null)
  const banner = await page.$('[data-testid="update-banner"]')
  record('U4', 'the update is found with its notes; Free is told when it gets it; after the upgrade file it is downloaded and checked',
    !!latest && /marker file/.test(notes) && /Free edition on/.test(freeReason) && noButtonForFree && !!dl && !!ready,
    `notes: ${JSON.stringify(notes.slice(0, 60))}; Free: ${JSON.stringify(freeReason.slice(0, 70))}; download button for Super Hero: ${!!dl}; ready: ${!!ready}; banner: ${!!banner}`)

  /* ---------------------------------------------------------------- U5. restart and update */
  const oldPid = running.pid
  await page.click('[data-testid="updates-restart"]')
  browser.disconnect()
  browser = null
  const after = await until(async () => { const s = readState(); return s?.origin && s.serverPid && s.pid !== oldPid && pidAlive(s.pid) ? s : null }, 240_000, 1000)
  const renamedRuns = after ? path.basename(exePathOf(after.pid)) : ''
  const swapped = (() => { try { return fs.readFileSync(path.join(dirs.installRoot, 'app', 'resources', 'app', 'u1-marker.txt'), 'utf8').trim() === 'the new version' } catch { return false } })()
  let p5 = null, view5 = null, tables5 = null
  if (after) {
    origin = after.origin
    browser = await connect()
    page = await pageAt(browser, origin)
    if (page) {
      await inPage(page, 'POST', '/auth/login', { email: ADMIN.email, password: ADMIN.password })
      p5 = (await inPage(page, 'GET', '/personal')).data
      view5 = (await inPage(page, 'GET', '/personal/updates')).data
      tables5 = (await inPage(page, 'GET', '/workspace')).data
    }
  }
  const kept = JSON.stringify(tables5 ?? '').includes('KeptU1')
  const previous = (() => { try { return JSON.parse(fs.readFileSync(path.join(dirs.installRoot, 'app.previous', 'release.json'), 'utf8')).version } catch { return null } })()
  record('U5', '"Restart and update": the folders are swapped and the new version starts by itself; data, licence and sign-in kept; the version before kept',
    !!after && renamedRuns === 'PA Studio.exe' && swapped && view5?.current === '9.9.1' && p5?.activated === true && p5?.edition === 'superhero' && table.status === 200 && kept && previous === '9.9.0',
    `new process: ${!!after} (${renamedRuns}); marker: ${swapped}; version ${view5?.current}; edition ${p5?.edition}; table made: ${table.status} ${table.status === 200 ? '' : JSON.stringify(table.data).slice(0, 120)}, kept: ${kept} (${JSON.stringify(tables5 ?? '').slice(0, 80)}); app.previous ${previous}; log: ${(() => { try { return fs.readFileSync(path.join(dirs.installRoot, 'updates', 'update.log'), 'utf8').trim().split('\n').pop() } catch { return 'none' } })()}`)

  /* ---------------------------------------------------------------- U6. an update signed with another key */
  const evil = buildRelease({ folder: prepare(dirs.relEvil, '9.9.2', 'evil'), version: '9.9.2', trustedKeys: [stranger.entry], privatePem: stranger.pem, notes: 'evil', outDir: path.join(dirs.relEvil, 'out') })
  served = path.join(dirs.relEvil, 'out')
  const v6 = page ? (await inPage(page, 'POST', '/personal/updates/check', {})).data : null
  record('U6', 'an update signed with another key is refused', !!v6 && v6.latest?.version !== '9.9.2' && /does not trust/.test(v6.error ?? ''), `latest ${v6?.latest?.version}; ${v6?.error}`)
  void evil, void manifestBytes, void sign

  /* ---------------------------------------------------------------- U7. uninstall */
  if (browser) { browser.disconnect(); browser = null }
  const cur = readState()
  if (cur?.pid && pidAlive(cur.pid)) { process.kill(cur.pid); await until(async () => !pidAlive(cur.pid), 60_000, 500) }
  await sleep(3000)
  // after the update the installed program file carries the new name
  const un = spawn(path.join(dirs.installRoot, 'app', 'PA Studio.exe'), ['--uninstall'], { env: { ...env, APPBUILDER_DESKTOP_TEST_UNINSTALL: 'yes', APPBUILDER_DESKTOP_TEST_DEBUG_PORT: '' }, stdio: 'ignore', windowsHide: true })
  await new Promise((r) => un.once('exit', r))
  const gone = await until(async () => !fs.existsSync(dirs.installRoot), 90_000, 1000)
  record('U7', 'uninstall removes the program and the shortcut; the user\'s data stays',
    !!gone && !fs.existsSync(shortcut) && fs.existsSync(path.join(dirs.userData, 'licence', 'personal-licence.json')) && fs.existsSync(path.join(dirs.userData, 'pgdata')),
    `program folder gone: ${!!gone}; shortcut gone: ${!fs.existsSync(shortcut)}; user data kept: ${fs.existsSync(path.join(dirs.userData, 'pgdata'))}`)
} catch (e) {
  code = 1
  console.error(`ERROR: ${e?.stack ?? e}`)
} finally {
  try { browser?.disconnect() } catch { /* gone */ }
  const s = readState()
  if (s?.pid && pidAlive(s.pid)) { try { process.kill(s.pid) } catch { /* gone */ } }
  for (const c of children) { try { c.kill() } catch { /* gone */ } }
  updServer?.close()
  gw?.stop()
}
const failed = results.filter((r) => !r.ok).length
log(code ? 'STOPPED BY AN ERROR' : `${results.length - failed} of ${results.length} checks passed.`)
process.exit(code || failed ? 1 : 0)
