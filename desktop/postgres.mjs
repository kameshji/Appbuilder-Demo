/**
 * Appbuilder Personal: the PostgreSQL that ships with the desktop product (docs/plan/personal-spec.md 4.1, package P2).
 * Plain Node (no Electron), used by desktop/pg-supervisor.mjs and tested by desktop/postgres.test.ts.
 *
 * One cluster per Windows user, in the user-data folder: created at first run (initdb), listening on 127.0.0.1 only,
 * password authentication (scram-sha-256) with a password generated on the device, fsync on. The settings that matter
 * are given on the command line at every start, so an edited postgresql.conf cannot open it to the network.
 */
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const EXE = process.platform === 'win32' ? '.exe' : ''
export const tool = (binDir, name) => path.join(binDir, name + EXE)
export const TOOLS = ['initdb', 'pg_ctl', 'postgres', 'psql', 'createdb', 'pg_isready', 'pg_dump', 'pg_restore']

/** the bundled binaries are usable: every tool the product needs is there */
export function binariesProblem(binDir) {
  if (!binDir || !fs.existsSync(binDir)) return `The database programs are missing (${binDir || 'no folder'}).`
  const missing = TOOLS.filter((t) => !fs.existsSync(tool(binDir, t)))
  return missing.length ? `The database programs are incomplete: ${missing.join(', ')} missing in ${binDir}.` : null
}

export const DB_USER = 'appbuilder'
export const DB_NAME = 'appbuilder'
export const newPassword = () => randomBytes(24).toString('base64url')
const NAME_RE = /^[a-z][a-z0-9_]{0,30}$/

function run(file, args, { env, timeoutMs = 120_000, input } = {}) {
  return new Promise((resolve) => {
    const child = execFile(file, args, { env: { ...process.env, ...env }, timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout), stderr: String(stderr), error })
    })
    // pg_ctl start leaves the server holding the pipes: never wait for them
    if (input !== undefined) child.stdin?.end(input)
  })
}

export const clusterExists = (dataDir) => fs.existsSync(path.join(dataDir, 'PG_VERSION'))

/** creates the cluster when there is none; returns true when it was created now */
export async function ensureCluster({ binDir, dataDir, user = DB_USER, password }) {
  if (clusterExists(dataDir)) return false
  if (!NAME_RE.test(user)) throw new Error('The database user name is not valid.')
  if (!password) throw new Error('A new database needs a password.')
  if (fs.existsSync(dataDir) && fs.readdirSync(dataDir).length) throw new Error(`The database folder ${dataDir} is not empty and is not a database. It was left untouched.`)
  fs.mkdirSync(path.dirname(dataDir), { recursive: true })
  const pwFile = path.join(path.dirname(dataDir), `.pw-${randomBytes(6).toString('hex')}`)
  fs.writeFileSync(pwFile, password + '\n', { mode: 0o600 })
  try {
    // UTF-8, byte order where the product asks for COLLATE "C", and ICU for upper/lower of every script
    const r = await run(tool(binDir, 'initdb'), ['-D', dataDir, '-U', user, `--pwfile=${pwFile}`, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C', '--locale-provider=icu', '--icu-locale=und', '--no-instructions'], { timeoutMs: 300_000 })
    if (r.code !== 0 || !clusterExists(dataDir)) throw new Error(`The database could not be created: ${(r.stderr || r.stdout).trim().split(/\r?\n/).slice(-3).join(' ')}`)
  } finally {
    fs.rmSync(pwFile, { force: true })
  }
  return true
}

/** is a server running on this data folder? (pg_ctl status: 0 running, 3 not running) */
export async function isRunning({ binDir, dataDir }) {
  if (!clusterExists(dataDir)) return false
  return (await run(tool(binDir, 'pg_ctl'), ['status', '-D', dataDir], { timeoutMs: 20_000 })).code === 0
}

export async function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
  })
}
export async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
  })
}

/** the settings given at every start: loopback only, durable writes, small footprint for one person */
export const serverArgs = (port) => [
  '-p', String(port), '-c', 'listen_addresses=127.0.0.1', '-c', 'fsync=on', '-c', 'full_page_writes=on', '-c', 'synchronous_commit=on',
  '-c', 'max_connections=40', '-c', 'shared_buffers=128MB', '-c', 'password_encryption=scram-sha-256', '-c', 'logging_collector=off',
]
export const serverOptions = (port) => {
  const a = serverArgs(port)
  const out = []
  for (let i = 0; i < a.length; i += 2) out.push(`${a[i]} ${a[i + 1]}`)
  return out.join(' ')
}

/** accepting connections (pg_isready: 0), not merely listening while it recovers after a crash */
const accepts = async (binDir, port) => (await run(tool(binDir, 'pg_isready'), ['-h', '127.0.0.1', '-p', String(port), '-t', '2'], { timeoutMs: 10_000 })).code === 0

/**
 * The server as a CHILD of this process: when this process is killed together with the shell (Windows ends the whole
 * tree), the database goes with it instead of staying behind; the next start recovers as after a power cut. Returns
 * true when it accepts connections. False when it ended at once: PostgreSQL refuses to run with administrator rights,
 * and then the caller starts it through pg_ctl, which drops those rights (and detaches it).
 */
async function startDirect({ binDir, dataDir, port, logFile }) {
  const log = fs.openSync(logFile, 'a')
  let exited = false
  try {
    const c = spawn(tool(binDir, 'postgres'), ['-D', dataDir, ...serverArgs(port)], { stdio: ['ignore', log, log], windowsHide: true })
    c.once('exit', () => { exited = true })
    c.once('error', () => { exited = true })
    const end = Date.now() + 90_000
    while (Date.now() < end && !exited) {
      if ((await accepts(binDir, port)) && (await isRunning({ binDir, dataDir }))) return true
      await new Promise((r) => setTimeout(r, 150))
    }
    if (!exited) c.kill()
    return false
  } finally {
    fs.closeSync(log)
  }
}

/** through pg_ctl: works with administrator rights too; the server is detached from this process */
function startDetached({ binDir, dataDir, port, logFile }) {
  // no pipes: the server inherits the handles of pg_ctl and would keep them open for as long as it runs
  return new Promise((resolve) => {
    const c = spawn(tool(binDir, 'pg_ctl'), ['start', '-D', dataDir, '-w', '-t', '90', '-l', logFile, '-o', serverOptions(port)], { stdio: 'ignore', windowsHide: true })
    const timer = setTimeout(() => { c.kill(); resolve(false) }, 120_000)
    c.once('error', () => { clearTimeout(timer); resolve(false) })
    c.once('exit', (x) => { clearTimeout(timer); resolve(x === 0) })
  })
}

/**
 * Starts the server and waits until it accepts connections. A server left running on this folder by a shell that died
 * is stopped first. `port`: the one used last time; when it is taken now, another free one is chosen.
 * Returns { port, attached }: attached false means it was started through pg_ctl and does not end with this process.
 */
export async function startPostgres({ binDir, dataDir, port, logFile, direct = true }) {
  if (await isRunning({ binDir, dataDir })) await stopPostgres({ binDir, dataDir })
  let p = Number.isInteger(port) && port > 1023 && (await portFree(port)) ? port : await freePort()
  fs.mkdirSync(path.dirname(logFile), { recursive: true })
  for (let attempt = 0; ; attempt++) {
    if (direct && (await startDirect({ binDir, dataDir, port: p, logFile }))) return { port: p, attached: true }
    if (await isRunning({ binDir, dataDir })) await stopPostgres({ binDir, dataDir }).catch(() => {})
    if ((await startDetached({ binDir, dataDir, port: p, logFile })) && (await isRunning({ binDir, dataDir }))) return { port: p, attached: false }
    if (attempt >= 2) throw new Error(`The database did not start (see ${logFile}).`)
    await stopPostgres({ binDir, dataDir }).catch(() => {})
    p = await freePort()
  }
}

/** a clean stop ("fast": open connections are closed, everything is written); true when it is down afterwards */
export async function stopPostgres({ binDir, dataDir, timeoutSec = 30 }) {
  if (!clusterExists(dataDir)) return true
  await run(tool(binDir, 'pg_ctl'), ['stop', '-D', dataDir, '-m', 'fast', '-w', '-t', String(timeoutSec)], { timeoutMs: (timeoutSec + 15) * 1000 })
  if (!(await isRunning({ binDir, dataDir }))) return true
  // still there: the last resort that never loses committed data (crash recovery runs at the next start)
  await run(tool(binDir, 'pg_ctl'), ['stop', '-D', dataDir, '-m', 'immediate', '-w', '-t', '15'], { timeoutMs: 30_000 })
  return !(await isRunning({ binDir, dataDir }))
}

/** creates the product's database when the cluster has none; returns true when it was created now */
export async function ensureDatabase({ binDir, port, user = DB_USER, password, name = DB_NAME }) {
  if (!NAME_RE.test(name) || !NAME_RE.test(user)) throw new Error('The database name is not valid.')
  const env = { PGPASSWORD: password, PGCONNECT_TIMEOUT: '10', PGCLIENTENCODING: 'UTF8' }
  const base = ['-h', '127.0.0.1', '-p', String(port), '-U', user]
  const has = await run(tool(binDir, 'psql'), [...base, '-d', 'postgres', '-w', '-Atc', `SELECT 1 FROM pg_database WHERE datname = '${name}'`], { env, timeoutMs: 30_000 })
  if (has.code !== 0) throw new Error(`The database does not accept the stored sign-in: ${has.stderr.trim().split(/\r?\n/).slice(-1)[0] ?? ''}`)
  if (has.stdout.trim() === '1') return false
  const made = await run(tool(binDir, 'createdb'), [...base, '-w', '-E', 'UTF8', '-T', 'template0', name], { env, timeoutMs: 60_000 })
  if (made.code !== 0) throw new Error(`The database "${name}" could not be created: ${made.stderr.trim().split(/\r?\n/).slice(-1)[0] ?? ''}`)
  return true
}

/**
 * The whole first-run and every-run sequence: cluster, server, database. `password` is used only when the cluster is
 * created now; afterwards the caller must give the one it stored then.
 */
export async function bringUp({ binDir, dataDir, port, password, logFile, user = DB_USER, name = DB_NAME, direct = true }) {
  const problem = binariesProblem(binDir)
  if (problem) throw new Error(problem)
  const created = await ensureCluster({ binDir, dataDir, user, password })
  const started = await startPostgres({ binDir, dataDir, port, logFile, direct })
  try {
    await ensureDatabase({ binDir, port: started.port, user, password, name })
  } catch (e) {
    await stopPostgres({ binDir, dataDir }).catch(() => {})
    throw e
  }
  return { port: started.port, attached: started.attached, created, user, name }
}
