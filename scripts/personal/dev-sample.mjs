#!/usr/bin/env node
/**
 * A sample copy of PA Studio for looking at UI changes as they are made: the Vite dev server (live reload) with the
 * API, in Personal mode, against the sandbox database and a licence service of its own. DEVELOPER TOOL, never the
 * real install (ports 5174 and 5433 are refused).
 *
 *   node scripts/personal/dev-sample.mjs            (port 5181; SAMPLE_PORT changes it, EXIT_DB_PORT the database)
 *   open http://127.0.0.1:5181/__sample-login       (signs the browser in as the sample person, then opens Today)
 *
 * The first run makes the databases, a test licence, the sample person (test values only, kept in
 * .sandbox/sample/state.json, which git ignores) and four tables of made-up data. Later runs reuse them;
 * SAMPLE_RESET=1 starts again from nothing.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import pg from 'pg'

const root = path.resolve(import.meta.dirname, '..', '..')
const E = process.env
const PORT = Number(E.SAMPLE_PORT || 5181)
const DB = { host: '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: 'appbuilder_sample' }
if ([5433, 5174].includes(DB.port) || [5433, 5174].includes(PORT)) throw new Error('That port belongs to the real install.')
const HOME = path.join(root, '.sandbox', 'sample')
const STATE = path.join(HOME, 'state.json')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')

async function maint(sql) { const c = new pg.Client({ ...DB, database: 'postgres' }); await c.connect(); try { return await c.query(sql) } finally { await c.end() } }

const TABLES = [
  { name: 'Client follow-ups', csv: 'Client,Company,Phone,Next step,Follow up on,Status,Deal value\nPriya Nair,Nair Interiors,98260 11223,Send revised quote,2026-12-15,Proposal,45000\nRohan Mehta,Mehta Traders,98930 44511,Call about delivery,2026-12-14,Active,120000\nSara Khan,Bloom Bakery,91790 22094,Demo of the order form,2026-12-18,Lead,18000\nAmit Joshi,Joshi Clinic,99260 77810,Collect signed contract,2026-12-16,Proposal,60000\nNeha Gupta,Gupta Exports,97520 63308,Quarterly review,2026-12-22,Active,95000\nVikram Rao,Rao Logistics,98270 50916,First meeting,2026-12-19,Lead,30000' },
  { name: 'Stock and reorder', csv: 'Item,SKU,On hand,Reorder at,Supplier,Unit cost\nCotton thread 40s,TH-40,120,50,Shree Mills,18\nBrass buttons 15mm,BB-15,35,100,Gupta Hardware,4\nLabel tags,LT-01,800,300,PrintPoint,1.5\nCanvas roll 1m,CR-1M,14,20,Shree Mills,240\nZip 20cm,ZP-20,260,150,Gupta Hardware,9\nPacking boxes M,PB-M,48,60,BoxCo,22' },
  { name: 'Field service log', csv: 'Customer,Address,Job,Visit date,Technician,Status,Charge\nKapoor Residence,"12 MP Nagar, Bhopal",AC not cooling,2026-12-15,Imran,Scheduled,800\nSunrise Cafe,"4 New Market, Bhopal",Fridge service,2026-12-15,Deepak,In progress,1500\nVerma Clinic,"88 Arera Colony, Bhopal",Inverter check,2026-12-16,Imran,Scheduled,600\nGreen Valley School,"Kolar Road, Bhopal",Water purifier,2026-12-12,Deepak,Done,2200\nLake View Hotel,"VIP Road, Bhopal",Kitchen exhaust,2026-12-17,Ravi,Scheduled,3500' },
  { name: 'Production board', csv: 'Order,Product,Quantity,Stage,Due,Line\nPO-1041,Tote bag (canvas),300,Cutting,2026-12-20,Line 1\nPO-1042,Laptop sleeve,120,Stitching,2026-12-18,Line 2\nPO-1043,Apron,500,Packing,2026-12-16,Line 1\nPO-1044,Pouch set,240,Cutting,2026-12-23,Line 3\nPO-1045,Tote bag (printed),180,Quality check,2026-12-17,Line 2' },
]

// ---- state: made once, reused ----
if (E.SAMPLE_RESET === '1') fs.rmSync(HOME, { recursive: true, force: true })
fs.mkdirSync(HOME, { recursive: true })
let state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : null
const exists = async (d) => (await maint(`SELECT 1 FROM pg_database WHERE datname = '${d}'`)).rowCount > 0
if (state && !((await exists(DB.database)) && (await exists(`${DB.database}_lic`)))) state = null
const fresh = !state
const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${DB.user}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${DB.database}_lic` }
const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }
if (fresh) {
  fs.rmSync(path.join(HOME, 'workspace'), { recursive: true, force: true })
  fs.rmSync(path.join(HOME, 'instance'), { recursive: true, force: true })
  for (const d of [DB.database, `${DB.database}_lic`]) { await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`); await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`) }
  const keyPass = `s-${randomBytes(12).toString('hex')}`
  const key = generateLicenceKey(keyPass)
  await cli('migrate')
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Sample', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
  const licKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', lic))[1]
  state = { keyPass, privatePem: key.privatePem, publicPem: key.publicPem, lic, licKey, admin: { name: 'Asha Verma', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }, seeded: false }
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2), { mode: 0o600 })
}

// ---- the licence service of this copy ----
const licDb = openDb(svcEnv)
const licServer = await listen(createHandler({ db: licDb, key: loadSigningKey(state.privatePem, state.keyPass) }), { host: '127.0.0.1', port: 0 })

// ---- the server's settings, read by the API on its first request ----
Object.assign(process.env, {
  APPBUILDER_PRODUCT: 'personal', APPBUILDER_HOST: '127.0.0.1',
  APPBUILDER_WORKSPACE: path.join(HOME, 'workspace'), APPBUILDER_INSTANCE_DIR: path.join(HOME, 'instance'),
  APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
  APPBUILDER_LICENCE_URL: `http://127.0.0.1:${licServer.address().port}`, APPBUILDER_LICENCE_PUBLIC_KEY: state.publicPem,
})

// the first-run setup code is printed by the server: keep it for the setup below, and keep it out of the log
let setupCode = ''
const write = process.stdout.write.bind(process.stdout)
process.stdout.write = (chunk, ...rest) => {
  const s = String(chunk)
  const m = /SETUP CODE:\s+([A-Z0-9]{4}-?[A-Z0-9]{4})/.exec(s)
  if (m) { setupCode = m[1].replace('-', ''); return write('[sample] setup code taken for the sample person\n', ...rest) }
  return write(chunk, ...rest)
}

const origin = `http://127.0.0.1:${PORT}`
const api = async (method, p, body, cookie = '') => {
  const r = await fetch(origin + '/api/v1' + p, { method, headers: { 'X-Appbuilder': '1', Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  let data = null
  try { data = await r.json() } catch {}
  return { status: r.status, data, cookies: r.headers.getSetCookie?.() ?? [] }
}
const cookieOf = (list) => list.map((c) => c.split(';')[0]).join('; ')

// GET /__sample-login: signs this browser in as the sample person and opens Today (dev tool only)
const sampleLogin = {
  name: 'pa-sample-login',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith('/__sample-login')) return next()
      try {
        const r = await api('POST', '/auth/login', { email: state.admin.email, password: state.admin.password })
        if (r.status !== 200) { res.statusCode = 500; res.end(`sign-in failed: ${r.status}`); return }
        res.statusCode = 302
        res.setHeader('Set-Cookie', r.cookies)
        res.setHeader('Location', '/#home')
        res.end()
      } catch (e) { next(e) }
    })
  },
}

const { createServer } = await import('vite')
const server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), plugins: [sampleLogin], server: { host: '127.0.0.1', port: PORT, strictPort: true } })
await server.listen()
console.log(`[sample] PA Studio sample copy on ${origin}  (sign in: ${origin}/__sample-login)`)

// ---- first run: the person, the licence, the made-up tables ----
if (!state.seeded) {
  await api('GET', '/status')
  for (let i = 0; i < 100 && !setupCode; i++) await new Promise((r) => setTimeout(r, 200))
  const setup = await api('POST', '/setup/admin', { setupCode, ...state.admin })
  if (setup.status !== 200 && setup.status !== 201) throw new Error(`setup ${setup.status} ${JSON.stringify(setup.data)}`)
  const login = await api('POST', '/auth/login', { email: state.admin.email, password: state.admin.password })
  const cookie = cookieOf(login.cookies)
  const act = await api('POST', '/personal/activate', { licenceId: state.lic, installKey: state.licKey }, cookie)
  if (act.status !== 200) throw new Error(`activate ${act.status} ${JSON.stringify(act.data)}`)
  for (const t of TABLES) {
    const r = await api('POST', '/tables/from-csv', { displayName: t.name, csv: t.csv }, cookie)
    console.log(`[sample] table ${t.name}: ${r.status}`)
  }
  state.seeded = true
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2), { mode: 0o600 })
  console.log('[sample] sample person, licence and tables ready')
}

const stop = async () => { await server.close().catch(() => {}); licServer.close(); await licDb.close().catch(() => {}); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
