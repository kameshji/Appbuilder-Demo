#!/usr/bin/env node
/**
 * DEVELOPER TOOL (sandbox values only): starts PA Studio from this checkout in a window, to try a change by hand.
 * Its own user-data folder and database, and a licence service of its own (in this process, a signing key made for
 * this run, a Super Hero test licence). The person's real PA Studio, its data and the real licence server are not used.
 *
 *   npm run build
 *   node scripts/personal/try-local.mjs        (keeps running; close the window or press Ctrl+C to stop)
 *
 * The sign-in (a test address and a password made at each run) is written to OUT/LOGIN.txt.
 * Settings: TRY_DB_HOST (127.0.0.1), TRY_DB_PORT (5436), TRY_DB_USER (abdev), TRY_DB_PASSWORD, TRY_MAINT_DB
 * (appbuilder_test), OUT (.sandbox/try-local). The databases appbuilder_try and appbuilder_try_lic are made new each run.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const E = process.env
const DB = { host: E.TRY_DB_HOST || '127.0.0.1', port: Number(E.TRY_DB_PORT || 5436), user: E.TRY_DB_USER || 'abdev', password: E.TRY_DB_PASSWORD || '', database: 'appbuilder_try' }
const LIC_DB = `${DB.database}_lic`
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'try-local'))
if ([5174, 5433].includes(DB.port)) { console.error('Port 5433 belongs to the real install; choose another.'); process.exit(2) }
if (!DB.password) { console.error('Set TRY_DB_PASSWORD (the sandbox database password).'); process.exit(2) }
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('Build the app first (npm run build).'); process.exit(2) }

const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const KEY_PASS = `try-${randomBytes(12).toString('hex')}`
const KEY = generateLicenceKey(KEY_PASS)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function maint(sql) {
  const c = new pg.Client({ ...DB, database: E.TRY_MAINT_DB || 'appbuilder_test' })
  await c.connect()
  try { await c.query(sql) } finally { await c.end() }
}

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
for (const d of [DB.database, LIC_DB]) {
  await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`)
  await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`)
}
const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(DB.user)}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${LIC_DB}` }
const cli = async (...argv) => {
  const lines = []
  const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) })
  if (c !== 0) throw new Error(`licence-service ${argv.join(' ')}: ${lines.join('\n')}`)
  return lines.join('\n')
}
await cli('migrate')
const licenceId = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Try person', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-superhero'))[1]
const installKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', licenceId))[1]
const licServer = await listen(createHandler({ db: openDb(svcEnv), key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })
const licenceUrl = `http://127.0.0.1:${licServer.address().port}`

const userData = path.join(OUT, 'user-data')
let out = ''
const shell = spawn(createRequire(import.meta.url)('electron'), [path.join(root, 'desktop', 'main.mjs')], {
  cwd: root, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...E, APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: path.join(OUT, 'workspace'),
    APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
    APPBUILDER_LICENCE_URL: licenceUrl, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem, APPBUILDER_SHORTCUT_DIR: path.join(OUT, 'shortcuts'),
  },
})
shell.stdout.on('data', (d) => { out += d })
shell.stderr.on('data', (d) => { out += d })
shell.once('exit', (code) => { console.log(`The window closed (${code}).`); licServer.close(); process.exit(0) })
process.on('SIGINT', () => shell.kill())

// the shell's server, then the first person and the activation (the same calls the screens make)
let origin = ''
for (let i = 0; i < 450 && !origin; i++) {
  try { origin = JSON.parse(fs.readFileSync(path.join(userData, 'desktop-state.json'), 'utf8')).origin ?? '' } catch { /* not yet */ }
  if (!origin) await sleep(200)
}
if (!origin) { console.error(`The shell did not start its server.\n${out.slice(-2000)}`); shell.kill(); process.exit(1) }
let setupCode = ''
for (let i = 0; i < 150 && !setupCode; i++) { setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(out)?.[1] ?? '').replace(/-/g, ''); if (!setupCode) await sleep(200) }
const ME = { name: 'Try person', email: 'me@example.test', password: `Try-${randomBytes(9).toString('base64url')}` }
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
fs.writeFileSync(path.join(OUT, 'LOGIN.txt'), `PA Studio test copy (sandbox only)\nAddress: ${origin}\nE-mail: ${ME.email}\nPassword: ${ME.password}\nLicence: Super Hero test licence ${licenceId} (made for this run)\n`)
console.log(`PA Studio is running at ${origin} (setup ${setup.status}, sign-in ${login.status}, activation ${act.status}). Sign-in: ${path.join(OUT, 'LOGIN.txt')}`)
if (act.status !== 200) console.log(JSON.stringify(act.data))
