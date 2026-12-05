#!/usr/bin/env node
/**
 * DEVELOPER TOOL (sandbox values only): starts a fresh PA Studio test copy for the sample apps and their tutorials, and
 * keeps it running. The real Electron shell in a test window (off the screen, never takes the focus), its own database
 * on the sandbox server (port 5436 by default), a licence service of this run with a Super Hero test licence, and a
 * remote-debugging port so the other scripts in this folder can drive it with Puppeteer.
 *
 *   npm run build
 *   TRY_DB_PASSWORD=... node scripts/personal/samples/boot.mjs      (Ctrl+C or closing the window stops it)
 *
 * Writes OUT/state.json (origin, debug port, the made-up person's sign-in) for the other scripts; OUT is
 * .sandbox/samples by default. The person's real PA Studio, the real licence server and the real clipboard are not used.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const E = process.env
const DB = { host: E.TRY_DB_HOST || '127.0.0.1', port: Number(E.TRY_DB_PORT || 5436), user: E.TRY_DB_USER || 'abdev', password: E.TRY_DB_PASSWORD || '', database: E.TRY_DB_NAME || 'appbuilder_samples' }
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'samples'))
if ([5174, 5433].includes(DB.port)) { console.error('That port belongs to the real install.'); process.exit(2) }
if (!DB.password) { console.error('Set TRY_DB_PASSWORD (the sandbox database password).'); process.exit(2) }
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('Build the app first (npm run build).'); process.exit(2) }

const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
async function maint(sql) { const c = new pg.Client({ ...DB, database: E.TRY_MAINT_DB || 'postgres' }); await c.connect(); try { await c.query(sql) } finally { await c.end() } }

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
const LIC_DB = `${DB.database}_lic`
for (const d of [DB.database, LIC_DB]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }
const KEY_PASS = `s-${randomBytes(12).toString('hex')}`
const KEY = generateLicenceKey(KEY_PASS)
const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(DB.user)}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${LIC_DB}` }
const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
await cli('migrate')
const licenceId = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Samples', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-superhero'))[1]
const installKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', licenceId))[1]
const licServer = await listen(createHandler({ db: openDb(svcEnv), key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })

const debugPort = await freePort()
const userData = path.join(OUT, 'user-data')
fs.writeFileSync(path.join(OUT, 'clipboard.json'), '[]')
let out = ''
const shell = spawn(createRequire(import.meta.url)('electron'), [path.join(root, 'desktop', 'main.mjs'), `--remote-debugging-port=${debugPort}`], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_TEST_CLIPBOARD: path.join(OUT, 'clipboard.json'),
    APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: path.join(OUT, 'workspace'), APPBUILDER_SHORTCUT_DIR: path.join(OUT, 'shortcuts'),
    APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
    APPBUILDER_LICENCE_URL: `http://127.0.0.1:${licServer.address().port}`, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem,
  },
})
shell.stdout.on('data', (d) => { out += d })
shell.stderr.on('data', (d) => { out += d })
shell.once('exit', (code) => { console.log(`The window closed (${code}).`); licServer.close(); process.exit(0) })
process.on('SIGINT', () => shell.kill())

let origin = ''
for (let i = 0; i < 600 && !origin; i++) {
  try { const s = JSON.parse(fs.readFileSync(path.join(userData, 'desktop-state.json'), 'utf8')); origin = s.origin && s.serverPid ? s.origin : '' } catch { /* not yet */ }
  if (!origin) await sleep(200)
}
if (!origin) { console.error(`The shell did not start its server.\n${out.slice(-2000)}`); shell.kill(); process.exit(1) }
let setupCode = ''
for (let i = 0; i < 150 && !setupCode; i++) { setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(out)?.[1] ?? '').replace(/-/g, ''); if (!setupCode) await sleep(200) }
// a made-up person; the password is made for this run and only written to the sandbox folder
const ME = { name: 'Meera Joshi', email: 'meera@example.test', password: `Sm-${randomBytes(9).toString('base64url')}` }
let cookie = ''
const call = async (method, p, body) => {
  const r = await fetch(`${origin}/api/v1${p}`, { method, headers: { 'X-Appbuilder': '1', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const set = r.headers.getSetCookie?.() ?? []
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ')
  return { status: r.status, data: await r.json().catch(() => null) }
}
const setup = setupCode ? await call('POST', '/setup/admin', { setupCode, ...ME }) : { status: 0 }
const login = await call('POST', '/auth/login', { email: ME.email, password: ME.password })
const act = await call('POST', '/personal/activate', { licenceId, installKey })
fs.writeFileSync(path.join(OUT, 'state.json'), JSON.stringify({ origin, debugPort, email: ME.email, password: ME.password, pid: shell.pid }, null, 2))
console.log(`READY ${origin} debug ${debugPort} (setup ${setup.status}, sign-in ${login.status}, activation ${act.status})`)
if (act.status !== 200) console.log(JSON.stringify(act.data))
