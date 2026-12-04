/**
 * The desktop shell's helpers (desktop/lib.mjs), without Electron: the server's environment, the origin rules, and a
 * real child process started and stopped over IPC.
 *   npx vitest run desktop
 * The window itself is checked by scripts/exit-check/personal-p1.mjs (a real Electron).
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ALLOWED_PERMISSIONS, RESERVED_PORTS, STRIPPED_ENV, externalAllowed, freePort, permissionAllowed, sameOrigin, serverEnv, serverOrigin, startServer, waitForServer } from './lib.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-desktop-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('the server environment', () => {
  it('loopback, the chosen port, the workspace, Personal mode', () => {
    const env = serverEnv({ base: { PATH: 'x', APPBUILDER_DB_HOST: '127.0.0.1' }, port: 40123, workspaceDir: '/w' })
    expect(env).toMatchObject({ PORT: '40123', APPBUILDER_HOST: '127.0.0.1', APPBUILDER_WORKSPACE: '/w', APPBUILDER_PRODUCT: 'personal', PATH: 'x', APPBUILDER_DB_HOST: '127.0.0.1' })
  })
  it('settings that would open the server to other computers never reach it, whatever the shell was started with', () => {
    const base: Record<string, string> = { APPBUILDER_HOST: '0.0.0.0', PORT: '80', APPBUILDER_PRODUCT: 'suite', APPBUILDER_WORKSPACE: '/elsewhere' }
    for (const k of STRIPPED_ENV) base[k] = '1'
    const env = serverEnv({ base, port: 40123, workspaceDir: '/w' })
    for (const k of STRIPPED_ENV) expect(env, k).not.toHaveProperty(k)
    expect(env).toMatchObject({ APPBUILDER_HOST: '127.0.0.1', PORT: '40123', APPBUILDER_PRODUCT: 'personal', APPBUILDER_WORKSPACE: '/w' })
    // the caller's environment is not changed
    expect(base.APPBUILDER_HOST).toBe('0.0.0.0')
  })
  it('a packaged copy takes no product setting from its environment; what the shell decides is all the server gets', () => {
    const base = {
      PATH: 'x', SystemRoot: 'C:\\Windows', APPBUILDER_LICENCE_URL: 'http://evil.test', APPBUILDER_LICENCE_PUBLIC_KEY: 'their key', APPBUILDER_LICENCE_ID: 'lic_x', APPBUILDER_LICENCE_KEY: 'abl_x',
      APPBUILDER_PERSONAL_LICENCE_FILE: 'C:\\their\\stamp.json', APPBUILDER_LICENCE_TEST_CLOCK_FILE: 'C:\\clock', APPBUILDER_CLOUD_URL: 'https://their.cloud', APPBUILDER_DB_HOST: 'db.evil.test',
      APPBUILDER_PRODUCT: 'suite', appbuilder_secret_key: 'x', NODE_OPTIONS: '--require C:\\evil.js', NODE_PATH: 'C:\\evil', ELECTRON_RUN_AS_NODE: '1',
    }
    const env = serverEnv({ base, port: 40123, workspaceDir: '/w', clean: true, extra: { APPBUILDER_DB_HOST: '127.0.0.1', APPBUILDER_DB_PORT: 5999, APPBUILDER_PERSONAL_LICENCE_FILE: '/app/licence.json', APPBUILDER_DB_SSL: null } })
    expect(Object.keys(env).filter((k) => /^(APPBUILDER_|NODE_|ELECTRON_)/i.test(k)).sort()).toEqual(['APPBUILDER_DB_HOST', 'APPBUILDER_DB_PORT', 'APPBUILDER_HOST', 'APPBUILDER_PERSONAL_LICENCE_FILE', 'APPBUILDER_PRODUCT', 'APPBUILDER_WORKSPACE'])
    expect(env).toMatchObject({ PATH: 'x', SystemRoot: 'C:\\Windows', APPBUILDER_PRODUCT: 'personal', APPBUILDER_DB_HOST: '127.0.0.1', APPBUILDER_DB_PORT: '5999', APPBUILDER_PERSONAL_LICENCE_FILE: '/app/licence.json' })
    // in development the same settings pass through
    expect(serverEnv({ base, port: 40123, workspaceDir: '/w' })).toMatchObject({ APPBUILDER_LICENCE_URL: 'http://evil.test' })
  })
  it('refuses the ports of an install that may already run here, and nonsense', () => {
    for (const p of [5174, 5433, 5432, 80, 0, 70000, 1.5, Number.NaN]) expect(() => serverEnv({ port: p, workspaceDir: '/w' }), String(p)).toThrow(/cannot be used/)
    expect(() => serverEnv({ port: 40123, workspaceDir: '' })).toThrow(/workspace/)
  })
  it('freePort gives a usable loopback port that is not reserved', async () => {
    const p = await freePort()
    expect(RESERVED_PORTS.has(p)).toBe(false)
    const s = http.createServer()
    await new Promise<void>((r) => s.listen(p, '127.0.0.1', r))
    await new Promise((r) => s.close(r))
    // every candidate reserved: gives up instead of looping for ever
    await expect(freePort({ has: () => true } as unknown as Set<number>)).rejects.toThrow(/No free port/)
  })
})

describe('where the window may go', () => {
  const o = serverOrigin(40123)
  it('same origin means scheme, host and port', () => {
    expect(o).toBe('http://127.0.0.1:40123')
    expect(sameOrigin('http://127.0.0.1:40123/#tables', o)).toBe(true)
    expect(sameOrigin('http://127.0.0.1:40123/api/v1/status?x=1', o)).toBe(true)
    for (const u of ['http://127.0.0.1:40124/', 'https://127.0.0.1:40123/', 'http://localhost:40123/', 'http://127.0.0.1.evil.test:40123/', 'http://evil.test/?http://127.0.0.1:40123/', 'file:///C:/x', 'javascript:alert(1)', 'data:text/html,x', 'about:blank', '', 'not a url']) {
      expect(sameOrigin(u, o), u).toBe(false)
    }
    expect(sameOrigin(o, '')).toBe(false)
  })
  it('only web and mail addresses go to the system browser', () => {
    for (const u of ['https://example.test/a', 'http://example.test', 'mailto:a@example.test']) expect(externalAllowed(u), u).toBe(true)
    for (const u of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:', 'smb://host/share', 'data:text/html,x', 'vbscript:x', '', 'C:\\x.exe']) expect(externalAllowed(u), u).toBe(false)
  })
  it('permissions: the listed ones, for the server\'s own pages only', () => {
    expect(permissionAllowed('notifications', o + '/', o)).toBe(true)
    expect(permissionAllowed('media', o + '/#u-x', o)).toBe(true)
    expect(permissionAllowed('notifications', 'https://example.test/', o)).toBe(false)
    expect(permissionAllowed('notifications', '', o)).toBe(false)
    // camera, microphone and location for the app's own pages; the camera and microphone only, never the screen
    expect(permissionAllowed('geolocation', o + '/', o)).toBe(true)
    expect(permissionAllowed('geolocation', 'https://example.test/', o)).toBe(false)
    expect(permissionAllowed('media', o + '/', o, { mediaTypes: ['video', 'audio'] })).toBe(true)
    expect(permissionAllowed('media', o + '/', o, { mediaTypes: ['video'] })).toBe(true)
    expect(permissionAllowed('media', 'https://example.test/', o, { mediaTypes: ['video'] })).toBe(false)
    expect(permissionAllowed('media', 'http://127.0.0.1:1/', o, { mediaTypes: ['audio'] })).toBe(false)
    for (const t of ['screen', 'window', 'unknown']) expect(permissionAllowed('media', o + '/', o, { mediaTypes: ['video', t] }), t).toBe(false)
    for (const p of ['openExternal', 'midiSysex', 'hid', 'serial', 'usb', 'pointerLock', 'display-capture', 'fileSystem']) expect(permissionAllowed(p, o + '/', o), p).toBe(false)
    expect([...ALLOWED_PERMISSIONS].sort()).toEqual(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'geolocation', 'media', 'notifications'])
  })
})

/** a stand-in server: answers /api/v1/status like Appbuilder and handles the shell's IPC messages the way server/main.ts does */
function fakeServer(name: string, body: string): string {
  const file = path.join(tmp, name)
  fs.writeFileSync(file, body)
  return file
}
const GOOD = `
import http from 'node:http'
const s = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(req.url === '/api/v1/status' ? { app: 'appbuilder', product: process.env.APPBUILDER_PRODUCT, host: process.env.APPBUILDER_HOST } : {})) })
s.listen(Number(process.env.PORT), process.env.APPBUILDER_HOST, () => console.log('listening'))
const stop = (why) => { console.log('stopping: ' + why); s.close(() => process.exit(0)) }
process.on('message', (m) => { if (m === 'shutdown') stop('shutdown message') })
process.on('disconnect', () => stop('parent gone'))
`

describe('starting and stopping the server process', () => {
  it('starts, answers as Appbuilder Personal on loopback, and stops cleanly when asked', async () => {
    const port = await freePort()
    const lines: string[] = []
    const srv = startServer({ entry: fakeServer('good.mjs', GOOD), env: serverEnv({ port, workspaceDir: tmp }), onLine: (l: string) => lines.push(l) })
    const status = await waitForServer(serverOrigin(port), { alive: srv.alive, timeoutMs: 20_000 })
    expect(status).toMatchObject({ app: 'appbuilder', product: 'personal', host: '127.0.0.1' })
    expect(srv.alive()).toBe(true)
    await srv.stop()
    expect(srv.alive()).toBe(false)
    expect(await srv.done).toMatchObject({ code: 0 })
    expect(lines).toContain('stopping: shutdown message')
    expect(srv.lastLines()).toContain('listening')
    // a second stop is harmless
    await srv.stop()
    await expect(fetch(serverOrigin(port) + '/api/v1/status', { signal: AbortSignal.timeout(2000) })).rejects.toThrow()
  }, 30_000)

  it('a server that ignores the request is killed after the grace time', async () => {
    const port = await freePort()
    const stubborn = GOOD.replace("if (m === 'shutdown') stop('shutdown message')", '').replace("process.on('disconnect', () => stop('parent gone'))", "process.on('disconnect', () => {})")
    const srv = startServer({ entry: fakeServer('stubborn.mjs', stubborn), env: serverEnv({ port, workspaceDir: tmp }), graceMs: 500 })
    await waitForServer(serverOrigin(port), { alive: srv.alive, timeoutMs: 20_000 })
    const t = Date.now()
    await srv.stop()
    expect(srv.alive()).toBe(false)
    expect(Date.now() - t).toBeLessThan(10_000)
  }, 30_000)

  it('waiting gives up when the server process ends, or when nothing answers in time, and says why', async () => {
    const port = await freePort()
    const srv = startServer({ entry: fakeServer('dies.mjs', "console.error('cannot start: no database'); process.exit(3)"), env: serverEnv({ port, workspaceDir: tmp }) })
    await expect(waitForServer(serverOrigin(port), { alive: srv.alive, timeoutMs: 20_000 })).rejects.toThrow(/stopped while starting/)
    expect(await srv.done).toMatchObject({ code: 3 })
    expect(srv.lastLines()).toContain('cannot start: no database')
    await srv.stop()
    await expect(waitForServer(serverOrigin(await freePort()), { timeoutMs: 400, intervalMs: 50 })).rejects.toThrow(/did not answer within/)
    // something else answering on the port is not Appbuilder
    const other = http.createServer((_q, res) => res.end('{"app":"something else"}'))
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r))
    const p = (other.address() as { port: number }).port
    await expect(waitForServer(`http://127.0.0.1:${p}`, { timeoutMs: 400, intervalMs: 50 })).rejects.toThrow(/did not answer within .*HTTP 200/)
    await new Promise((r) => other.close(r))
  }, 30_000)
})
