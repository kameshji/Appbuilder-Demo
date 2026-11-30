/**
 * Desktop updates of Appbuilder Personal (personal/updates.ts, release-build.ts; decision D91): a release built with
 * the release code and a key made for the test, served by a local web server, found, offered by edition, downloaded,
 * checked and unpacked; and refused when anything about it is not right.
 */
import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CoreServices } from '../services.ts'
import { trustedKeyEntry } from '../update/release.ts'
import { buildRelease } from './release-build.ts'
import { androidAppView, checkForUpdate, entitledTo, manifestBytes, startUpdates, updatesView, verifyManifest, type Entitlement, type UpdateManifest } from './updates.ts'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-updates-'))
const keyPair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { pem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, entry: trustedKeyEntry(publicKey, 'test') }
}
const owner = keyPair()
const stranger = keyPair()

/** a packaged program folder (a few files stand in for Electron, the server and PostgreSQL) */
function programFolder(dir: string, marker: string): string {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'resources', 'app', 'server'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'Appbuilder Personal.exe'), `exe ${marker}`)
  fs.writeFileSync(path.join(dir, 'resources', 'app', 'server', 'main.ts'), `// ${marker}\n`)
  fs.writeFileSync(path.join(dir, 'resources', 'app', 'big.bin'), Buffer.alloc(300_000, marker.length))
  return dir
}

let server: http.Server
let base = ''
const served = new Map<string, Buffer>()
let installed = ''
let updates = ''
let next: { zipFile: string; manifestFile: string; manifest: UpdateManifest }

function serve(dir: string): void {
  served.clear()
  for (const f of fs.readdirSync(dir)) served.set('/' + f, fs.readFileSync(path.join(dir, f)))
}

const ent = (e: Partial<Entitlement> = {}): Entitlement => ({ edition: 'superhero', activated: true, updatesUntil: null, updatesForLife: true, ...e })

function start(entitlement = ent()): CoreServices {
  const services = {} as CoreServices
  startUpdates(services, {
    env: { APPBUILDER_PRODUCT: 'personal', APPBUILDER_UPDATE_URL: base, APPBUILDER_PROGRAM_DIR: installed, APPBUILDER_UPDATES_DIR: updates },
    firstCheckMs: 3_600_000, entitlement: () => entitlement,
  })
  return services
}

async function downloaded(services: CoreServices): Promise<ReturnType<typeof updatesView>> {
  const { personalUpdateRoutes } = await import('./updates.ts')
  let post: (() => Promise<unknown>) | null = null
  personalUpdateRoutes({ add: (m: string, p: string, fn: () => Promise<unknown>) => { if (m === 'POST' && p === '/personal/updates/download') post = fn } } as never, services)
  await post!()
  for (let i = 0; i < 200; i++) {
    const v = updatesView(services)
    if (v.download.state === 'ready' || v.download.state === 'failed') return v
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('the download did not finish')
}

describe('Appbuilder Personal desktop updates', () => {
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const b = served.get(decodeURIComponent((req.url ?? '').split('?')[0]))
      if (!b) { res.writeHead(404); res.end(); return }
      res.writeHead(200, { 'Content-Length': b.length })
      res.end(b)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    // the installed copy: version 1.0.0, trusting the owner's key
    installed = programFolder(path.join(tmp, 'app'), 'one')
    buildRelease({ folder: installed, version: '1.0.0', trustedKeys: [owner.entry], privatePem: owner.pem, notes: 'first', outDir: path.join(tmp, 'out-1') })
    updates = path.join(tmp, 'updates')
    // the next version, published
    next = buildRelease({ folder: programFolder(path.join(tmp, 'build-2'), 'two'), version: '1.1.0', trustedKeys: [owner.entry], privatePem: owner.pem, notes: '- Faster tables\n- A new whiteboard pen', outDir: path.join(tmp, 'out-2') })
    serve(path.join(tmp, 'out-2'))
  })
  afterAll(() => { server?.close(); fs.rmSync(tmp, { recursive: true, force: true }) })

  it('a release is signed: its manifest verifies with the owner key only', () => {
    const raw = JSON.parse(fs.readFileSync(next.manifestFile, 'utf8'))
    expect(verifyManifest(raw, [owner.entry])).toMatchObject({ ok: true, manifest: { version: '1.1.0', product: 'appbuilder-personal' } })
    expect(verifyManifest(raw, [stranger.entry])).toMatchObject({ ok: false, error: expect.stringMatching(/does not trust/) })
    const bytes = Buffer.from(raw.manifest, 'base64').toString('utf8').replace('1.1.0', '9.9.9')
    expect(verifyManifest({ ...raw, manifest: Buffer.from(bytes).toString('base64') }, [owner.entry])).toMatchObject({ ok: false, error: expect.stringMatching(/not valid/) })
    expect(() => buildRelease({ folder: path.join(tmp, 'build-2'), version: '1.1.1', trustedKeys: [owner.entry], privatePem: stranger.pem, notes: '', outDir: path.join(tmp, 'x') })).toThrow(/not in the release keys/)
  })

  it('who gets a version: Super Hero always; Hero what came out before its updates ended; Free after its day; a security fix everybody', () => {
    const m = next.manifest
    const t = Date.parse(m.releasedAt)
    expect(entitledTo(m, ent(), t).ok).toBe(true)
    expect(entitledTo(m, ent({ edition: 'hero', updatesForLife: false, updatesUntil: new Date(t + 86400_000).toISOString() }), t).ok).toBe(true)
    expect(entitledTo(m, ent({ edition: 'hero', updatesForLife: false, updatesUntil: new Date(t - 86400_000).toISOString() }), t)).toMatchObject({ ok: false, reason: expect.stringMatching(/updates ended/) })
    expect(entitledTo(m, ent({ edition: 'free', updatesForLife: false }), t)).toMatchObject({ ok: false, reason: expect.stringMatching(/Free edition on/) })
    expect(entitledTo(m, ent({ edition: 'free', updatesForLife: false }), Date.parse(m.freeFrom)).ok).toBe(true)
    expect(entitledTo({ ...m, security: true }, ent({ edition: 'hero', updatesForLife: false, updatesUntil: '2000-01-01T00:00:00.000Z' }), t).ok).toBe(true)
    expect(entitledTo(m, ent({ activated: false }), t).ok).toBe(false)
  })

  it('found, offered, downloaded, checked and unpacked; ready for the restart', async () => {
    const services = start()
    const v = await checkForUpdate(services)
    expect(v).toMatchObject({ available: true, current: '1.0.0', latest: { version: '1.1.0', notes: expect.stringContaining('whiteboard') }, offered: true, error: null })
    const d = await downloaded(services)
    expect(d.download).toMatchObject({ state: 'ready', version: '1.1.0', received: next.manifest.file.size })
    const ready = JSON.parse(fs.readFileSync(path.join(updates, 'ready.json'), 'utf8'))
    expect(ready.version).toBe('1.1.0')
    expect(fs.readFileSync(path.join(ready.dir, 'Appbuilder Personal.exe'), 'utf8')).toBe('exe two')
    // the downloaded ZIP is not kept once it is unpacked and checked
    expect(fs.readdirSync(updates).filter((f) => f.endsWith('.zip'))).toEqual([])
  })

  it('not offered beyond the licence: the reason is shown and the download is refused', async () => {
    const services = start(ent({ edition: 'hero', updatesForLife: false, updatesUntil: '2001-01-01T00:00:00.000Z' }))
    const v = await checkForUpdate(services)
    expect([v.offered, v.reason]).toEqual([false, expect.stringMatching(/updates ended on 2001-01-01/)])
    await expect(downloaded(services)).rejects.toMatchObject({ status: 409 })
  })

  it('refused: a manifest signed by another key, a ZIP that is not the published one, a release signed by another key', async () => {
    // 1. the manifest of a stranger
    const evil = buildRelease({ folder: programFolder(path.join(tmp, 'build-evil'), 'evil'), version: '2.0.0', trustedKeys: [stranger.entry], privatePem: stranger.pem, notes: 'evil', outDir: path.join(tmp, 'out-evil') })
    serve(path.join(tmp, 'out-evil'))
    let v = await checkForUpdate(start())
    expect([v.latest, v.error]).toEqual([null, expect.stringMatching(/does not trust/)])
    // 2. the owner's manifest, but another ZIP under its name
    fs.rmSync(updates, { recursive: true, force: true })
    serve(path.join(tmp, 'out-2'))
    served.set('/' + next.manifest.file.name, fs.readFileSync(evil.zipFile).subarray(0, next.manifest.file.size))
    let s = start()
    await checkForUpdate(s)
    v = await downloaded(s)
    expect([v.download.state, v.download.error]).toEqual(['failed', expect.stringMatching(/checksum|not complete|larger/)])
    expect(fs.existsSync(path.join(updates, 'ready.json'))).toBe(false)
    // 3. the owner signed the manifest, but the release INSIDE the ZIP is signed by a stranger: the installed keys decide
    const resigned = buildRelease({ folder: programFolder(path.join(tmp, 'build-mixed'), 'mixed'), version: '1.2.0', trustedKeys: [stranger.entry], privatePem: stranger.pem, notes: '', outDir: path.join(tmp, 'out-mixed') })
    const zip = fs.readFileSync(resigned.zipFile)
    const m: UpdateManifest = { ...resigned.manifest, file: { ...resigned.manifest.file, size: zip.length, sha256: createHash('sha256').update(zip).digest('hex') } }
    const bytes = manifestBytes(m)
    const ownerKey = createPrivateKey(owner.pem)
    served.clear()
    served.set('/latest.json', Buffer.from(JSON.stringify({ alg: 'ed25519', keyId: owner.entry.id, manifest: bytes.toString('base64'), signature: sign(null, bytes, ownerKey).toString('base64') })))
    served.set('/' + m.file.name, zip)
    s = start()
    expect((await checkForUpdate(s)).latest?.version).toBe('1.2.0')
    v = await downloaded(s)
    expect([v.download.state, v.download.error]).toEqual(['failed', expect.stringMatching(/not signed by a key this copy trusts/)])
    expect(fs.existsSync(path.join(updates, 'staged'))).toBe(false)
  })

  it('a copy that is not an installed release does not update itself, and says why', async () => {
    const services = {} as CoreServices
    startUpdates(services, { env: { APPBUILDER_PRODUCT: 'personal', APPBUILDER_UPDATE_URL: base }, entitlement: () => ent() })
    expect(updatesView(services)).toMatchObject({ available: false, unavailable: expect.stringMatching(/not an installed release/) })
    const plain = {} as CoreServices
    startUpdates(plain, { env: { APPBUILDER_PRODUCT: 'personal', APPBUILDER_UPDATE_URL: 'http://example.com', APPBUILDER_PROGRAM_DIR: installed, APPBUILDER_UPDATES_DIR: updates }, entitlement: () => ent() })
    expect(updatesView(plain)).toMatchObject({ available: false, unavailable: expect.stringMatching(/no address/) })
  })

  it('the phone page gets the phone app address from its signed notice (and nothing from a stranger)', async () => {
    const notice = (pem: string, keyId: string, m: object) => {
      const bytes = Buffer.from(JSON.stringify(m))
      return Buffer.from(JSON.stringify({ alg: 'ed25519', keyId, manifest: bytes.toString('base64'), signature: sign(null, bytes, createPrivateKey(pem)).toString('base64') }))
    }
    const m = { v: 1, product: 'appbuilder-personal-android', platform: 'android', version: '1.2.0', versionCode: 4, file: { name: 'pa-studio-1.2.0.apk', size: 5_000_000, sha256: 'a'.repeat(64) } }
    served.set('/android/latest.json', notice(owner.pem, owner.entry.id, m))
    const a = await androidAppView(start())
    expect(a).toMatchObject({ url: `${base}/android/pa-studio-1.2.0.apk`, version: '1.2.0', size: 5_000_000, reason: null })
    expect(a.qrSvg).toMatch(/^<svg/)
    served.set('/android/latest.json', notice(stranger.pem, stranger.entry.id, m))
    expect(await androidAppView(start())).toMatchObject({ url: null, reason: expect.stringMatching(/does not trust/) })
    served.set('/android/latest.json', notice(owner.pem, owner.entry.id, { ...m, file: { ...m.file, name: 'evil.exe' } }))
    expect(await androidAppView(start())).toMatchObject({ url: null, reason: expect.stringMatching(/not complete/) })
    served.delete('/android/latest.json')
    expect(await androidAppView(start())).toMatchObject({ url: null, reason: expect.stringMatching(/could not be fetched/) })
    expect(await androidAppView({} as CoreServices)).toMatchObject({ url: null, reason: expect.stringMatching(/licence e-mail/) })
  })
})
