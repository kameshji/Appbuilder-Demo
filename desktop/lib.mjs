/**
 * Appbuilder Personal desktop shell: the parts that need no Electron (docs/dev/personal.md). Plain Node, so they are
 * tested with vitest (desktop/lib.test.ts) and reused by desktop/main.mjs.
 *
 * The shell starts the existing server (server/main.ts) as a child process on this device: 127.0.0.1, a free port
 * chosen at start, APPBUILDER_PRODUCT=personal. The server is stopped with the IPC message "shutdown" (a clean stop
 * on every operating system) and stops by itself when the shell's IPC channel closes.
 */
import { fork } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

/** ports of an Appbuilder install that may already run on this computer: the shell never takes them */
export const RESERVED_PORTS = new Set([5174, 5432, 5433])

/** a free loopback port chosen by the operating system */
export async function freePort(reserved = RESERVED_PORTS) {
  for (let i = 0; i < 20; i++) {
    const port = await new Promise((resolve, reject) => {
      const s = net.createServer()
      s.once('error', reject)
      s.listen(0, '127.0.0.1', () => {
        const p = s.address().port
        s.close(() => resolve(p))
      })
    })
    if (!reserved.has(port)) return port
  }
  throw new Error('No free port found on this computer.')
}

/**
 * Settings that would make the server reachable from outside this device, or change what kind of install it is. The
 * shell removes them from the environment it hands to the server: a desktop install listens on loopback only.
 */
export const STRIPPED_ENV = [
  'APPBUILDER_HOSTED', 'APPBUILDER_SOCKET', 'APPBUILDER_PUBLIC_URL', 'APPBUILDER_ALLOWED_HOSTS', 'APPBUILDER_TRUST_PROXY', 'APPBUILDER_SECURE_COOKIE',
  'APPBUILDER_ENV_FILE', 'APPBUILDER_SETUP', 'APPBUILDER_INSTANCE_DIR', 'APPBUILDER_READ_ONLY',
  // Electron's own switches must not reach the server process
  'ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE',
]

/** the environment of the server child process */
export function serverEnv({ base = process.env, port, workspaceDir, extra = {}, clean = false }) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || RESERVED_PORTS.has(port)) throw new Error(`Port ${port} cannot be used by the desktop shell.`)
  if (!workspaceDir) throw new Error('The desktop shell needs a workspace folder.')
  const env = { ...base }
  for (const k of STRIPPED_ENV) delete env[k]
  // a packaged copy takes NO product setting from the environment it was started in: not the licence service, not the
  // licence key it trusts, not the licence file, not the database, and nothing that loads code into Node
  if (clean) for (const k of Object.keys(env)) if (/^(APPBUILDER_|NODE_|ELECTRON_)/i.test(k)) delete env[k]
  env.PORT = String(port)
  env.APPBUILDER_HOST = '127.0.0.1'
  env.APPBUILDER_WORKSPACE = workspaceDir
  env.APPBUILDER_PRODUCT = 'personal'
  // what the shell decides (the bundled database, the licence in this copy, the setup-code file) wins over the caller's environment
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null) delete env[k]
    else env[k] = String(v)
  }
  return env
}

export const serverOrigin = (port) => `http://127.0.0.1:${port}`

/** is `url` a page of the shell's own server? (scheme, host and port all equal) */
export function sameOrigin(url, origin) {
  try {
    return new URL(url).origin === new URL(origin).origin
  } catch {
    return false
  }
}

/** links the shell hands to the system browser: web and mail addresses only (never file:, javascript:, custom schemes) */
export function externalAllowed(url) {
  try {
    return ['https:', 'http:', 'mailto:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

/**
 * permissions a page of the shell's own server may get; everything else, and every other origin, is refused.
 * Camera, microphone ('media') and location ('geolocation') are asked by the app's UI components when a feature first
 * needs them (src/devices/permissions.ts); 'media' covers the camera and the microphone only, never the screen.
 */
export const ALLOWED_PERMISSIONS = new Set(['notifications', 'clipboard-read', 'clipboard-sanitized-write', 'media', 'geolocation', 'fullscreen'])
const MEDIA_TYPES = new Set(['video', 'audio'])
export const permissionAllowed = (permission, requestingUrl, origin, details = {}) =>
  sameOrigin(requestingUrl, origin) && ALLOWED_PERMISSIONS.has(permission)
  && (permission !== 'media' || (details.mediaTypes ?? []).every((t) => MEDIA_TYPES.has(t)))

/**
 * Waits until the server answers GET /api/v1/status as Appbuilder. Rejects when `alive()` turns false (the server
 * process ended) or after timeoutMs.
 */
export async function waitForServer(origin, { timeoutMs = 60_000, intervalMs = 150, alive = () => true, fetchImpl = fetch } = {}) {
  const until = Date.now() + timeoutMs
  let last = 'no answer yet'
  for (;;) {
    if (!alive()) throw new Error('The server stopped while starting.')
    try {
      const res = await fetchImpl(`${origin}/api/v1/status`, { headers: { 'X-Appbuilder': '1' }, signal: AbortSignal.timeout(5000) })
      const body = await res.json().catch(() => null)
      if (res.ok && body && body.app === 'appbuilder') return body
      last = `HTTP ${res.status}`
    } catch (e) {
      last = e instanceof Error ? e.message : String(e)
    }
    if (Date.now() >= until) throw new Error(`The server did not answer within ${Math.round(timeoutMs / 1000)} seconds (${last}).`)
    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

/**
 * Starts the server as a child process with an IPC channel. `execPath` is the Node that runs it: Electron's own binary
 * (fork sets ELECTRON_RUN_AS_NODE inside Electron) or node in tests.
 * Returns { child, alive(), stop(), lastLines() }. stop() asks for a clean shutdown and kills after graceMs.
 */
export function startServer({ entry, env, execPath = process.execPath, cwd, onLine = () => {}, graceMs = 10_000 }) {
  const child = fork(entry, [], { env, execPath, cwd, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true })
  let exited = false
  const lines = []
  const keep = (stream) => (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!line) continue
      lines.push(line)
      if (lines.length > 200) lines.shift()
      onLine(line, stream)
    }
  }
  child.stdout?.on('data', keep('out'))
  child.stderr?.on('data', keep('err'))
  const done = new Promise((resolve) => child.once('exit', (code, signal) => { exited = true; resolve({ code, signal }) }))
  child.once('error', () => { exited = true })
  let stopping = null
  return {
    child,
    done,
    alive: () => !exited,
    lastLines: (n = 30) => lines.slice(-n),
    stop() {
      if (stopping) return stopping
      stopping = (async () => {
        if (exited) return
        try {
          if (child.connected) child.send('shutdown')
          else child.kill()
        } catch {
          child.kill()
        }
        const timer = setTimeout(() => { if (!exited) child.kill('SIGKILL') }, graceMs)
        await done
        clearTimeout(timer)
      })()
      return stopping
    },
  }
}

/* ------------------------------------------------------------------ package P2: the bundled database and first run */

/**
 * Where the bundled database listens and its password, kept in <user data>/database.json. The password is sealed by
 * the operating system for this Windows user (Electron safeStorage: DPAPI); `sealer` is { seal(text), unseal(text) }.
 */
export function loadDbSettings(file, sealer, readFile = (f) => fs.readFileSync(f, 'utf8')) {
  let o
  try {
    o = JSON.parse(readFile(file))
  } catch {
    return null
  }
  if (!o || typeof o !== 'object' || typeof o.passwordSealed !== 'string') return null
  let password
  try {
    password = sealer.unseal(o.passwordSealed)
  } catch {
    return null
  }
  if (!password) return null
  return { port: Number.isInteger(o.port) ? o.port : undefined, password }
}

export function saveDbSettings(file, { port, password }, sealer) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, port, passwordSealed: sealer.seal(password) }, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}

/** the sealer over Electron's safeStorage; refuses to store a database password unprotected */
export function safeStorageSealer(safeStorage) {
  return {
    seal(text) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot protect the database password (no operating system key store).')
      return safeStorage.encryptString(text).toString('base64')
    },
    unseal(sealed) {
      return safeStorage.decryptString(Buffer.from(sealed, 'base64'))
    },
  }
}

/** the first-run setup code from the server's setup-code file ("ABCD-EFGH" on the first line), or '' */
export function setupCodeFrom(text) {
  const m = /^\s*([A-Z0-9]{4})-?([A-Z0-9]{4})\s*$/m.exec(String(text ?? '').split(/\r?\n/)[0] ?? '')
  return m ? m[1] + m[2] : ''
}

/**
 * Starts the database supervisor (desktop/pg-supervisor.mjs) with an IPC channel and waits for its first message.
 * Returns { child, ready: Promise<{ port, created }>, alive(), stop(), lastLines() }. ready rejects with the
 * supervisor's own sentence when the database cannot be brought up.
 */
export function startDatabase({ entry, binDir, dataDir, logFile, port, password, execPath = process.execPath, onLine = () => {}, graceMs = 60_000 }) {
  const env = { ...process.env, AB_PG_BIN: binDir, AB_PG_DATA: dataDir, AB_PG_LOG: logFile, AB_PG_PASSWORD: password, AB_PG_PORT: port ? String(port) : '' }
  for (const k of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE']) delete env[k]
  const child = fork(entry, [], { env, execPath, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true })
  let exited = false
  const lines = []
  const keep = (stream) => (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!line) continue
      lines.push(line)
      if (lines.length > 100) lines.shift()
      onLine(line, stream)
    }
  }
  child.stdout?.on('data', keep('out'))
  child.stderr?.on('data', keep('err'))
  const done = new Promise((resolve) => child.once('exit', (code) => { exited = true; resolve(code) }))
  const ready = new Promise((resolve, reject) => {
    child.once('message', (m) => (m && m.ready ? resolve({ port: m.port, created: !!m.created }) : reject(new Error(m?.error || 'The database did not start.'))))
    child.once('exit', () => reject(new Error(lines.slice(-1)[0] || 'The database process ended.')))
    child.once('error', (e) => reject(e))
  })
  ready.catch(() => {})
  let stopping = null
  return {
    child, ready, done,
    alive: () => !exited,
    lastLines: (n = 20) => lines.slice(-n),
    stop() {
      if (stopping) return stopping
      stopping = (async () => {
        if (exited) return
        try {
          if (child.connected) child.send('shutdown')
          else child.kill()
        } catch {
          child.kill()
        }
        const timer = setTimeout(() => { if (!exited) child.kill('SIGKILL') }, graceMs)
        await done
        clearTimeout(timer)
      })()
      return stopping
    },
  }
}
