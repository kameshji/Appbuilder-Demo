/**
 * scripts/personal/install.ps1, the one-line install: its release keys are the project's, and on Windows the real
 * script installs a throw-away release (signed with a test key, served on 127.0.0.1) into throw-away folders, and
 * refuses a manifest with a wrong signature, a ZIP that is not the signed one, and a key it does not trust.
 */
import { spawn } from 'node:child_process'
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildRelease } from '../../server/core/personal/release-build.ts'
import { trustedKeyEntry } from '../../server/core/update/release.ts'

const here = import.meta.dirname
const script = fs.readFileSync(path.join(here, 'install.ps1'), 'utf8')
const win = process.platform === 'win32'

/** the keys between the BEGIN/END RELEASE KEYS lines */
const keysIn = (text: string) => [...text.split('# BEGIN RELEASE KEYS')[1].split('# END RELEASE KEYS')[0].matchAll(/id = '([0-9a-f]{16})'; publicKey = '([A-Za-z0-9+/=]+)'/g)].map((x) => ({ id: x[1], publicKey: x[2] }))
const withKeys = (keys: { id: string; publicKey: string }[]) => script.replace(/# BEGIN RELEASE KEYS[\s\S]*# END RELEASE KEYS/,
  `# BEGIN RELEASE KEYS\n$TrustedKeys = @(\n${keys.map((k) => `  @{ id = '${k.id}'; publicKey = '${k.publicKey}' }`).join(",\n")}\n)\n# END RELEASE KEYS`)

describe('install.ps1', () => {
  it('trusts exactly the release keys of the project', () => {
    const project = JSON.parse(fs.readFileSync(path.join(here, '..', 'release', 'release-keys.json'), 'utf8')).keys as { id: string; publicKey: string }[]
    expect(keysIn(script)).toEqual(project.map((k) => ({ id: k.id, publicKey: k.publicKey })))
  })
})

describe.runIf(win)('install.ps1 on Windows (throw-away folders, a local server)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-install-ps1-'))
  const { privateKey } = generateKeyPairSync('ed25519')
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const testKey = trustedKeyEntry(createPublicKey(createPrivateKey(pem)), 'test')
  const files = new Map<string, Buffer>()
  let server: http.Server
  let base = ''

  function release(version: string) {
    const folder = path.join(tmp, `build-${version}`)
    fs.mkdirSync(path.join(folder, 'resources', 'app', 'desktop'), { recursive: true })
    fs.copyFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe'), path.join(folder, 'PA Studio.exe'))
    fs.writeFileSync(path.join(folder, 'resources', 'marker.txt'), version)
    const out = path.join(tmp, `out-${version}`)
    const r = buildRelease({ folder, version, trustedKeys: [testKey], privatePem: pem, notes: 'test', security: false, outDir: out })
    files.set(path.basename(r.zipFile), fs.readFileSync(r.zipFile))
    files.set('latest.json', fs.readFileSync(r.manifestFile))
    return r
  }

  function run(keys = [testKey]): Promise<{ code: number | null; out: string }> {
    const file = path.join(tmp, `install-${Date.now()}.ps1`)
    fs.writeFileSync(file, withKeys(keys))
    // as the one line does: the script's text piped into Invoke-Expression
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `$ErrorActionPreference='Stop'; Get-Content -Raw -LiteralPath '${file}' | Invoke-Expression`], {
      windowsHide: true,
      env: { ...process.env, PA_STUDIO_UPDATE_BASE: base, PA_STUDIO_INSTALL_ROOT: path.join(tmp, 'root'), PA_STUDIO_SHORTCUT_DIR: path.join(tmp, 'shortcuts'), PA_STUDIO_NO_REGISTRY: '1', PA_STUDIO_NO_START: '1' },
    })
    let out = ''
    ps.stdout.on('data', (d) => { out += d })
    ps.stderr.on('data', (d) => { out += d })
    return new Promise((resolve) => ps.once('exit', (code) => resolve({ code, out })))
  }

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const body = files.get(decodeURIComponent((req.url ?? '').split('?')[0].replace(/^\/updates\/personal\//, '')))
      if (!body) { res.writeHead(404).end(); return }
      res.writeHead(200, { 'Content-Length': body.length }).end(body)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/updates/personal`
  })
  afterAll(() => { server?.close(); fs.rmSync(tmp, { recursive: true, force: true }) })

  const app = () => path.join(tmp, 'root', 'app')

  it('installs the signed release, with its shortcut', { timeout: 120_000 }, async () => {
    release('1.2.0')
    const r = await run()
    expect(r.out).toContain('PA Studio 1.2.0 is installed')
    expect(r.code).toBe(0)
    expect(fs.readFileSync(path.join(app(), 'resources', 'marker.txt'), 'utf8')).toBe('1.2.0')
    expect(fs.existsSync(path.join(tmp, 'shortcuts', 'PA Studio.lnk'))).toBe(true)
    expect(fs.existsSync(path.join(tmp, 'root', 'app.installing'))).toBe(false)
  })

  it('installs a newer one over it and keeps the one before', { timeout: 120_000 }, async () => {
    release('1.3.0')
    const r = await run()
    expect(r.code).toBe(0)
    expect(fs.readFileSync(path.join(app(), 'resources', 'marker.txt'), 'utf8')).toBe('1.3.0')
    expect(fs.readFileSync(path.join(tmp, 'root', 'app.previous', 'resources', 'marker.txt'), 'utf8')).toBe('1.2.0')
  })

  it('refuses a manifest whose signature does not match', { timeout: 120_000 }, async () => {
    const good = files.get('latest.json')!
    const signed = JSON.parse(good.toString('utf8'))
    const m = JSON.parse(Buffer.from(signed.manifest, 'base64').toString('utf8'))
    m.version = '9.9.9'
    files.set('latest.json', Buffer.from(JSON.stringify({ ...signed, manifest: Buffer.from(JSON.stringify(m)).toString('base64') })))
    const r = await run()
    files.set('latest.json', good)
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('signature of the update information is not valid')
    expect(fs.readFileSync(path.join(app(), 'resources', 'marker.txt'), 'utf8')).toBe('1.3.0')
  })

  it('refuses a ZIP that is not the signed one', { timeout: 120_000 }, async () => {
    const name = [...files.keys()].find((k) => k.includes('1.3.0'))!
    const good = files.get(name)!
    const bad = Buffer.from(good); bad[bad.length - 30] ^= 1
    files.set(name, bad)
    const r = await run()
    files.set(name, good)
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('SHA-256 differs')
    expect(fs.readFileSync(path.join(app(), 'resources', 'marker.txt'), 'utf8')).toBe('1.3.0')
  })

  it('refuses a release signed by a key it does not trust', { timeout: 120_000 }, async () => {
    const r = await run(keysIn(script))
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('signed by a key this installer does not trust')
  })
})
