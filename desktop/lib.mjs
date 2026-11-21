/**
 * Appbuilder Personal desktop shell: the parts that need no Electron (docs/dev/personal.md). Plain Node, so they are
 * tested with vitest (desktop/lib.test.ts) and reused by desktop/main.mjs.
 *
 * The shell starts the existing server (server/main.ts) as a child process on this device: 127.0.0.1, a free port
 * chosen at start, APPBUILDER_PRODUCT=personal. The server is stopped with the IPC message "shutdown" (a clean stop
 * on every operating system) and stops by itself when the shell's IPC channel closes.
 */
import { fork } from 'node:child_process'
import net from 'node:net'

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
export function serverEnv({ base = process.env, port, workspaceDir }) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || RESERVED_PORTS.has(port)) throw new Error(`Port ${port} cannot be used by the desktop shell.`)
  if (!workspaceDir) throw new Error('The desktop shell needs a workspace folder.')
  const env = { ...base }
  for (const k of STRIPPED_ENV) delete env[k]
  env.PORT = String(port)
  env.APPBUILDER_HOST = '127.0.0.1'
  env.APPBUILDER_WORKSPACE = workspaceDir
  env.APPBUILDER_PRODUCT = 'personal'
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

/** permissions a page of the shell's own server may get; everything else, and every other origin, is refused */
export const ALLOWED_PERMISSIONS = new Set(['notifications', 'clipboard-read', 'clipboard-sanitized-write', 'media', 'fullscreen'])
export const permissionAllowed = (permission, requestingUrl, origin) => sameOrigin(requestingUrl, origin) && ALLOWED_PERMISSIONS.has(permission)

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
