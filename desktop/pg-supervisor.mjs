/**
 * Appbuilder Personal: the process that owns the bundled PostgreSQL (package P2). The desktop shell forks it with an
 * IPC channel (Electron's own Node). It creates the database at first run, starts it, tells the shell the port, and
 * stops it cleanly when the shell says "shutdown" OR when the shell disappears (IPC disconnect): a shell that is
 * killed must not leave a database server running.
 *
 * Environment: AB_PG_BIN, AB_PG_DATA, AB_PG_LOG, AB_PG_PORT (the port used last time, optional), AB_PG_PASSWORD.
 * Messages to the shell: { ready: true, port, created } or { error: '<one sentence>' }.
 */
import { bringUp, stopPostgres } from './postgres.mjs'

const E = process.env
const binDir = E.AB_PG_BIN
const dataDir = E.AB_PG_DATA
const password = E.AB_PG_PASSWORD
// the password is not left in this process's environment for children to inherit
delete process.env.AB_PG_PASSWORD

// the shell reads this process's output through pipes; when the shell is killed they break. A line that cannot be
// written must never end this process before the database is stopped.
for (const s of [process.stdout, process.stderr]) s.on('error', () => {})
const say = (line) => { try { console.log(line) } catch { /* nobody is listening */ } }

let stopping = null
function stop(why) {
  if (stopping) return stopping
  stopping = (async () => {
    say(`database: stopping (${why})`)
    try {
      const down = await stopPostgres({ binDir, dataDir })
      say(down ? 'database: stopped' : 'database: STILL RUNNING after stop')
    } catch (e) {
      say(`database: stop failed: ${e instanceof Error ? e.message : String(e)}`)
    }
    process.exit(0)
  })()
  return stopping
}

process.on('message', (m) => { if (m === 'shutdown') void stop('shutdown message') })
process.on('disconnect', () => void stop('parent process gone'))
process.on('SIGINT', () => void stop('SIGINT'))
process.on('SIGTERM', () => void stop('SIGTERM'))
// whatever goes wrong in here, the database is stopped before this process ends
process.on('uncaughtException', (e) => void stop(`error: ${e?.message ?? e}`))
process.on('unhandledRejection', (e) => void stop(`error: ${e?.message ?? e}`))

try {
  if (!binDir || !dataDir || !password) throw new Error('The database supervisor was started without its settings.')
  const r = await bringUp({ binDir, dataDir, password, port: Number(E.AB_PG_PORT) || undefined, logFile: E.AB_PG_LOG || `${dataDir}.log` })
  console.log(`database: ready on 127.0.0.1:${r.port}${r.created ? ' (created now)' : ''}${r.attached ? '' : ' (started through pg_ctl: it does not end with this process)'}`)
  if (process.connected) process.send({ ready: true, port: r.port, created: r.created, attached: r.attached, user: r.user, name: r.name })
  else void stop('parent process gone')
  // stay alive: the IPC channel keeps the event loop running until the shell goes
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e)
  console.error(`database: ${msg}`)
  if (process.connected) process.send({ error: msg })
  await stopPostgres({ binDir, dataDir }).catch(() => {})
  process.exit(1)
}
