/**
 * The bundled PostgreSQL of Appbuilder Personal (desktop/postgres.mjs, desktop/pg-supervisor.mjs) with REAL PostgreSQL
 * programs: a cluster created in a temporary folder, started, used, stopped, killed and recovered.
 *   APPBUILDER_PG_BIN=<folder with initdb, pg_ctl, postgres, psql, ...> npx vitest run desktop
 * Skipped without APPBUILDER_PG_BIN. Nothing outside the temporary folder is touched; ports are chosen free.
 */
import { fork } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { DB_NAME, DB_USER, binariesProblem, bringUp, clusterExists, ensureCluster, isRunning, newPassword, serverArgs, serverOptions, stopPostgres } from './postgres.mjs'

const BIN = process.env.APPBUILDER_PG_BIN ?? ''
const here = path.dirname(fileURLToPath(import.meta.url))
if (!BIN) process.stderr.write('[desktop/postgres] skipped: set APPBUILDER_PG_BIN to a folder with the PostgreSQL programs\n')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab pg tést '))
const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await stopPostgres({ binDir: BIN, dataDir: d }).catch(() => {})
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
}, 120_000)

const client = async (port: number, password: string) => {
  const c = new pg.Client({ host: '127.0.0.1', port, user: DB_USER, password, database: DB_NAME })
  // a server that is stopped or killed under an open connection reports it here: the tests do that on purpose
  c.on('error', () => {})
  await c.connect()
  return c
}
/** the server process itself, from the first line of postmaster.pid */
const postmasterPid = (dataDir: string) => Number(fs.readFileSync(path.join(dataDir, 'postmaster.pid'), 'utf8').split(/\r?\n/)[0])

describe('settings', () => {
  it('every start names loopback, durable writes and password sign-in on the command line', () => {
    const o = serverOptions(40123)
    for (const s of ['-p 40123', '-c listen_addresses=127.0.0.1', '-c fsync=on', '-c full_page_writes=on', '-c synchronous_commit=on', '-c password_encryption=scram-sha-256']) expect(o, s).toContain(s)
    expect(serverArgs(40123).slice(0, 4)).toEqual(['-p', '40123', '-c', 'listen_addresses=127.0.0.1'])
  })
  it('missing or incomplete programs are named instead of failing later', () => {
    expect(binariesProblem('')).toMatch(/missing/)
    expect(binariesProblem(path.join(tmp, 'nowhere'))).toMatch(/missing/)
    const partial = path.join(tmp, 'partial')
    fs.mkdirSync(partial)
    expect(binariesProblem(partial)).toMatch(/incomplete: initdb/)
  })
  it('passwords are long and different each time', () => {
    expect(newPassword()).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(newPassword()).not.toBe(newPassword())
  })
})

describe.skipIf(!BIN)('a real cluster (in a folder with a space and a non-ASCII letter)', () => {
  const dataDir = path.join(tmp, 'pgdata')
  const logFile = path.join(tmp, 'logs', 'postgres.log')
  const password = newPassword()
  let port = 0
  dirs.push(dataDir)

  it('first run: creates the cluster and the database, loopback only, password required', async () => {
    expect(binariesProblem(BIN)).toBeNull()
    const r = await bringUp({ binDir: BIN, dataDir, password, logFile })
    port = r.port
    expect(r).toMatchObject({ created: true, user: DB_USER, name: DB_NAME })
    // as a child of this process (it ends with it); through pg_ctl only where PostgreSQL refuses administrator rights
    expect(typeof r.attached).toBe('boolean')
    expect(clusterExists(dataDir)).toBe(true)
    expect(await isRunning({ binDir: BIN, dataDir })).toBe(true)
    const c = await client(port, password)
    const s = Object.fromEntries((await c.query(`SELECT name, setting FROM pg_settings WHERE name IN ('listen_addresses','fsync','server_encoding','password_encryption','port')`)).rows.map((x) => [x.name, x.setting]))
    expect(s).toMatchObject({ listen_addresses: '127.0.0.1', fsync: 'on', server_encoding: 'UTF8', password_encryption: 'scram-sha-256', port: String(port) })
    // upper/lower work beyond ASCII (ICU), and byte order is there where the product asks for it
    expect((await c.query(`SELECT lower('ÀÉÎ') AS l, 'a' < 'B' COLLATE "C" AS byte_order`)).rows[0]).toEqual({ l: 'àéî', byte_order: false })
    await c.query(`CREATE TABLE kept (id int PRIMARY KEY, note text)`)
    await c.query(`INSERT INTO kept VALUES (1, 'first run')`)
    await c.end()
    // a wrong password and no password are refused
    await expect(client(port, 'not-the-password')).rejects.toThrow(/password authentication failed/)
    await expect(client(port, '')).rejects.toThrow()
    // the password file of initdb is gone
    expect(fs.readdirSync(tmp).filter((f) => f.startsWith('.pw-'))).toEqual([])
  }, 240_000)

  it('stop is clean; the next start finds the data, keeps the port when it is free, and creates nothing', async () => {
    expect(await stopPostgres({ binDir: BIN, dataDir })).toBe(true)
    expect(await isRunning({ binDir: BIN, dataDir })).toBe(false)
    await expect(client(port, password)).rejects.toThrow()
    const r = await bringUp({ binDir: BIN, dataDir, password, port, logFile })
    expect(r).toMatchObject({ created: false, port })
    const c = await client(port, password)
    expect((await c.query('SELECT note FROM kept')).rows).toEqual([{ note: 'first run' }])
    await c.end()
  }, 120_000)

  it('a start while a server from a dead shell still runs on the folder: that one is stopped, the new one works', async () => {
    const r = await bringUp({ binDir: BIN, dataDir, password, port, logFile })
    expect(await isRunning({ binDir: BIN, dataDir })).toBe(true)
    const c = await client(r.port, password)
    expect((await c.query('SELECT count(*)::int AS n FROM kept')).rows[0].n).toBe(1)
    await c.end()
    port = r.port
  }, 120_000)

  it('the server killed in the middle of writing, 5 times: every start recovers and no committed row is lost', async () => {
    let committed = 1
    for (let round = 0; round < 5; round++) {
      const c = await client(port, password)
      c.on('error', () => {})
      for (let i = 0; i < 40; i++) {
        await c.query('INSERT INTO kept VALUES ($1, $2)', [committed + 1, `round ${round}`])
        committed++
      }
      // more writes are under way when the process dies (no clean shutdown, no checkpoint)
      const pending = Promise.allSettled(Array.from({ length: 50 }, (_x, i) => c.query('INSERT INTO kept VALUES ($1, $2)', [100_000 + round * 1000 + i, 'in flight'])))
      process.kill(postmasterPid(dataDir), 'SIGKILL')
      await pending
      await c.end().catch(() => {})
      const r = await bringUp({ binDir: BIN, dataDir, password, port, logFile })
      port = r.port
      const d = await client(port, password)
      const n = (await d.query('SELECT count(*)::int AS n FROM kept WHERE id < 100000')).rows[0].n
      await d.query('DELETE FROM kept WHERE id >= 100000')
      await d.end()
      expect(n, `round ${round}`).toBe(committed)
    }
  }, 300_000)

  it('started through pg_ctl (the way for a process with administrator rights): works the same, detached', async () => {
    await stopPostgres({ binDir: BIN, dataDir })
    const r = await bringUp({ binDir: BIN, dataDir, password, port, logFile, direct: false })
    expect(r).toMatchObject({ attached: false, created: false })
    port = r.port
    const c = await client(port, password)
    expect((await c.query('SELECT count(*)::int AS n FROM kept')).rows[0].n).toBeGreaterThan(100)
    await c.end()
  }, 120_000)

  it('the stored password is the only way in: another one is reported, the server is not left running', async () => {
    await stopPostgres({ binDir: BIN, dataDir })
    await expect(bringUp({ binDir: BIN, dataDir, password: 'another-password', port, logFile })).rejects.toThrow(/does not accept the stored sign-in/)
    expect(await isRunning({ binDir: BIN, dataDir })).toBe(false)
  }, 120_000)

  it('a folder that is not empty and not a database is left untouched', async () => {
    const odd = path.join(tmp, 'documents')
    fs.mkdirSync(odd)
    fs.writeFileSync(path.join(odd, 'thesis.txt'), 'important')
    await expect(ensureCluster({ binDir: BIN, dataDir: odd, password })).rejects.toThrow(/not empty and is not a database/)
    expect(fs.readdirSync(odd)).toEqual(['thesis.txt'])
  })
})

describe.skipIf(!BIN)('the supervisor process', () => {
  const dataDir = path.join(tmp, 'pgdata2')
  const password = newPassword()
  dirs.push(dataDir)
  const start = (port?: number) => {
    const child = fork(path.join(here, 'pg-supervisor.mjs'), [], {
      env: { ...process.env, AB_PG_BIN: BIN, AB_PG_DATA: dataDir, AB_PG_LOG: path.join(tmp, 'logs', 'pg2.log'), AB_PG_PASSWORD: password, ...(port ? { AB_PG_PORT: String(port) } : {}) },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    const ready = new Promise<{ ready?: boolean; port?: number; created?: boolean; error?: string }>((resolve) => { child.once('message', (m) => resolve(m as never)); child.once('exit', () => resolve({ error: 'exited' })) })
    const exited = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)))
    return { child, ready, exited }
  }
  const downWithin = async (ms: number) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (!(await isRunning({ binDir: BIN, dataDir }))) return true
      await new Promise((r) => setTimeout(r, 300))
    }
    return false
  }

  it('creates and starts the database, says the port, and stops it when asked', async () => {
    const s = start()
    const m = await s.ready
    expect(m).toMatchObject({ ready: true, created: true })
    const c = await client(m.port!, password)
    await c.query('CREATE TABLE t (id int)')
    await c.end()
    s.child.send('shutdown')
    expect(await s.exited).toBe(0)
    expect(await isRunning({ binDir: BIN, dataDir })).toBe(false)
  }, 240_000)

  it('the shell disappears (IPC channel closes): the database is stopped all the same', async () => {
    const s = start()
    const m = await s.ready
    expect(m).toMatchObject({ ready: true, created: false })
    expect(await isRunning({ binDir: BIN, dataDir })).toBe(true)
    s.child.disconnect()
    expect(await downWithin(30_000)).toBe(true)
    await s.exited
  }, 120_000)

  it('the shell is killed while it reads the supervisor output (broken pipes): the database is stopped all the same', async () => {
    const child = fork(path.join(here, 'pg-supervisor.mjs'), [], {
      env: { ...process.env, AB_PG_BIN: BIN, AB_PG_DATA: dataDir, AB_PG_LOG: path.join(tmp, 'logs', 'pg2.log'), AB_PG_PASSWORD: password },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    const m = await new Promise<{ ready?: boolean }>((resolve) => child.once('message', (x) => resolve(x as never)))
    expect(m).toMatchObject({ ready: true })
    // what a killed parent leaves behind: nobody reads the pipes, the channel is gone
    child.stdout!.destroy()
    child.stderr!.destroy()
    child.disconnect()
    expect(await downWithin(30_000)).toBe(true)
    await new Promise((resolve) => (child.exitCode !== null ? resolve(null) : child.once('exit', resolve)))
  }, 120_000)

  it('without its settings it reports an error and exits', async () => {
    const child = fork(path.join(here, 'pg-supervisor.mjs'), [], { env: { ...process.env, AB_PG_BIN: '', AB_PG_DATA: '', AB_PG_PASSWORD: '' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    const m = await new Promise((resolve) => child.once('message', resolve))
    expect(m).toMatchObject({ error: expect.stringMatching(/without its settings/) })
    expect(await new Promise((resolve) => child.once('exit', resolve))).toBe(1)
  }, 30_000)
})
