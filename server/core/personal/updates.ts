/**
 * Updates of Appbuilder Personal on the desktop (decision D91).
 *
 * The owner publishes a release with scripts/personal/release.mjs: the program folder as a ZIP (every file listed in
 * SHA256SUMS, signed with his release key) and `latest.json`, a manifest signed with the same key that names the
 * version, its release notes, who gets it when, and the ZIP's size and SHA-256. Both lie on his host
 * (APPBUILDER_UPDATE_URL, https).
 *
 * This copy:
 *   - asks for latest.json a few minutes after start and then twice a day (and when the person asks); trusts it only
 *     when it is signed by a key of the INSTALLED copy (its release-keys.json), and for this product and platform;
 *   - offers a newer version only as far as the licence includes it: Super Hero always; Hero what was released before
 *     its updates ended; Free from the manifest's `freeFrom` day (after the paid editions); a security fix to everybody;
 *   - downloads on request into <user data>/updates, checks size and SHA-256, unpacks it, checks every file against
 *     its SHA256SUMS and that signature again against the INSTALLED keys, and only then says "ready";
 *   - the shell (desktop/main.mjs, desktop/install.mjs) restarts into it: it swaps the program folders while the
 *     program is closed and keeps the previous one for going back.
 *
 *   GET  /api/v1/personal/updates            administrators: what is installed, what is offered and why, the download
 *   POST /api/v1/personal/updates/check      ask the host now
 *   POST /api/v1/personal/updates/download   start the download of the offered version (the page asks GET for progress)
 *   GET  /api/v1/personal/android-app        the download address of the phone app (its signed notice in <update address>/android)
 *
 * The user's data is not part of an update and stays where it is (<user data>/workspace, pgdata, licence).
 */
import { createHash, createPrivateKey, createPublicKey, verify } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { Router } from '../contracts.ts'
import { HttpError } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { errText, log } from '../util.ts'
import { checkSignature, compareVersions, keyIdOf, publicKeyFromText, readTrustedKeys, verifyTree, type TrustedKey } from '../update/release.ts'
import { extractZip } from '../update/zip.ts'
import { personalFor, type Edition } from './edition.ts'
import { personalMode } from './mode.ts'
import { qrSvg } from '../identity/qr.ts'

export const PRODUCT = 'appbuilder-personal'
export const PLATFORM = 'win32-x64'
export const MANIFEST_FILE = 'latest.json'
/** the release metadata at the top of the program folder */
export const PERSONAL_RELEASE_FILE = 'release.json'
const DAY = 86_400_000
const FIRST_CHECK_MS = 3 * 60_000
const CHECK_EVERY_MS = 12 * 3600_000
const MAX_MANIFEST_BYTES = 64 * 1024
const MAX_ZIP_BYTES = 1024 * 1024 * 1024

export interface UpdateManifest {
  v: 1
  product: typeof PRODUCT
  platform: typeof PLATFORM
  version: string
  /** ISO day and time the owner published it */
  releasedAt: string
  /** a security fix: offered to every edition at once, also after Hero's updates ended */
  security: boolean
  /** ISO: the Free edition gets it from then on */
  freeFrom: string
  /** what is new, plain text (lines starting with "- " are shown as a list) */
  notes: string
  file: { name: string; size: number; sha256: string }
}
export interface SignedManifest { alg: 'ed25519'; keyId: string; manifest: string; signature: string }

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,30})?$/
const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))

/** the manifest, when it is signed by one of these keys and well formed; never throws */
export function verifyManifest(raw: unknown, trusted: readonly TrustedKey[]): { ok: true; manifest: UpdateManifest; keyId: string } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'The update information is not readable.' }
  const s = raw as Partial<SignedManifest>
  if (s.alg !== 'ed25519' || typeof s.keyId !== 'string' || typeof s.manifest !== 'string' || typeof s.signature !== 'string' || s.manifest.length > MAX_MANIFEST_BYTES) return { ok: false, error: 'The update information is not readable.' }
  const k = trusted.find((t) => t.id === s.keyId)
  if (!k) return { ok: false, error: 'The update information is signed by a key this copy does not trust.' }
  const bytes = Buffer.from(s.manifest, 'base64')
  let good = false
  try {
    const pub = publicKeyFromText(k.publicKey)
    good = keyIdOf(pub) === k.id && verify(null, bytes, pub, Buffer.from(s.signature, 'base64'))
  } catch {
    good = false
  }
  if (!good) return { ok: false, error: 'The signature of the update information is not valid.' }
  let m: Record<string, unknown>
  try {
    m = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
  } catch {
    return { ok: false, error: 'The update information is not readable.' }
  }
  const f = (m.file ?? {}) as Record<string, unknown>
  if (m.v !== 1 || m.product !== PRODUCT || m.platform !== PLATFORM || typeof m.version !== 'string' || !VERSION_RE.test(m.version) || !isIso(m.releasedAt) || !isIso(m.freeFrom)
    || typeof m.security !== 'boolean' || typeof m.notes !== 'string' || m.notes.length > 20_000
    || typeof f.name !== 'string' || !/^[A-Za-z0-9._-]{1,120}\.zip$/.test(f.name) || !Number.isInteger(f.size) || (f.size as number) <= 0 || (f.size as number) > MAX_ZIP_BYTES
    || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) {
    return { ok: false, error: 'The update information is for another product or not complete.' }
  }
  return { ok: true, keyId: k.id, manifest: m as unknown as UpdateManifest }
}

/** release script: the signed manifest (the private key is the owner's release key) */
export function manifestBytes(m: UpdateManifest): Buffer {
  return Buffer.from(JSON.stringify(m), 'utf8')
}

export interface Entitlement { edition: Edition; activated: boolean; updatesUntil: string | null; updatesForLife: boolean }

/** may this licence have this version now? (the rules of the spec, 3.6, with the defaults of O-U) */
export function entitledTo(m: UpdateManifest, e: Entitlement, now: number): { ok: true } | { ok: false; reason: string } {
  if (!e.activated) return { ok: false, reason: 'Updates are offered once PA Studio is activated.' }
  if (m.security) return { ok: true }
  if (e.edition === 'superhero' || e.updatesForLife) return { ok: true }
  if (e.edition === 'hero') {
    if (e.updatesUntil && Date.parse(m.releasedAt) > Date.parse(e.updatesUntil)) {
      return { ok: false, reason: `Your updates ended on ${e.updatesUntil.slice(0, 10)}; version ${m.version} came out after that. The version you have keeps working.` }
    }
    return { ok: true }
  }
  if (now < Date.parse(m.freeFrom)) return { ok: false, reason: `Version ${m.version} comes to the Free edition on ${m.freeFrom.slice(0, 10)}, after Hero and Super Hero.` }
  return { ok: true }
}

/* ------------------------------------------------------------------ the state of one server */

export interface UpdateSettings {
  /** https base address where latest.json and the ZIPs lie (http only for 127.0.0.1, for tests) */
  url: string | null
  /** the installed program folder (release.json, release-keys.json, SHA256SUMS) */
  programDir: string | null
  /** <user data>/updates */
  updatesDir: string | null
}

export function updateSettings(env: NodeJS.ProcessEnv): UpdateSettings {
  const raw = env.APPBUILDER_UPDATE_URL?.trim() || ''
  let url: string | null = null
  try {
    const u = new URL(raw)
    if (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1')) url = raw.replace(/\/+$/, '')
  } catch { /* none */ }
  return { url, programDir: env.APPBUILDER_PROGRAM_DIR?.trim() || null, updatesDir: env.APPBUILDER_UPDATES_DIR?.trim() || null }
}

/** the installed version: the program folder's release.json */
export function installedVersion(programDir: string | null): string | null {
  if (!programDir) return null
  try {
    const r = JSON.parse(fs.readFileSync(path.join(programDir, PERSONAL_RELEASE_FILE), 'utf8')) as { name?: unknown; version?: unknown }
    return r.name === PRODUCT && typeof r.version === 'string' && VERSION_RE.test(r.version) ? r.version : null
  } catch {
    return null
  }
}

export type DownloadState = 'idle' | 'downloading' | 'checking' | 'ready' | 'failed'
interface UpdateRun {
  settings: UpdateSettings
  fetch: typeof fetch
  now: () => number
  checkedAt: number | null
  manifest: UpdateManifest | null
  error: string | null
  download: { state: DownloadState; version: string | null; received: number; total: number; error: string | null }
  timer: NodeJS.Timeout | null
  entitlement: () => Entitlement
}
const runs = new WeakMap<object, UpdateRun>()

export interface UpdatesView {
  /** this copy can update itself (an installed packaged copy with an update address) */
  available: boolean
  /** why not, when it cannot */
  unavailable: string | null
  current: string | null
  latest: { version: string; releasedAt: string; notes: string; size: number; security: boolean } | null
  /** a newer version that this licence includes now */
  offered: boolean
  reason: string | null
  checkedAt: string | null
  error: string | null
  download: { state: DownloadState; version: string | null; received: number; total: number; error: string | null }
}

function unavailableReason(s: UpdateSettings): string | null {
  if (!s.programDir || !installedVersion(s.programDir)) return 'This copy is not an installed release, so it does not update itself.'
  if (!s.updatesDir) return 'This copy has no folder for updates.'
  if (!s.url) return 'This build has no address for updates.'
  return null
}

function entitlementOf(services: CoreServices): Entitlement {
  const p = personalFor(services)
  return { edition: p.edition, activated: p.activated, updatesUntil: p.updatesUntil, updatesForLife: p.updatesForLife }
}

export function updatesView(services: CoreServices): UpdatesView {
  const r = runs.get(services)
  const s = r?.settings ?? { url: null, programDir: null, updatesDir: null }
  const current = installedVersion(s.programDir)
  const m = r?.manifest ?? null
  const newer = !!(m && current && compareVersions(m.version, current) > 0)
  const ent = m && newer ? entitledTo(m, r!.entitlement(), r!.now()) : null
  return {
    available: !!r && !unavailableReason(s), unavailable: unavailableReason(s), current,
    latest: m ? { version: m.version, releasedAt: m.releasedAt, notes: m.notes, size: m.file.size, security: m.security } : null,
    offered: !!ent?.ok, reason: ent && !ent.ok ? ent.reason : null,
    checkedAt: r?.checkedAt ? new Date(r.checkedAt).toISOString() : null, error: r?.error ?? null,
    download: r?.download ?? { state: 'idle', version: null, received: 0, total: 0, error: null },
  }
}

/** asks the host for latest.json; keeps it only when it is signed by a key of the installed copy */
export async function checkForUpdate(services: CoreServices): Promise<UpdatesView> {
  const r = runs.get(services)
  if (!r || unavailableReason(r.settings)) return updatesView(services)
  try {
    const res = await r.fetch(`${r.settings.url}/${MANIFEST_FILE}`, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`the update address answered ${res.status}`)
    const text = await res.text()
    if (text.length > MAX_MANIFEST_BYTES * 2) throw new Error('the update information is too large')
    const v = verifyManifest(JSON.parse(text) as unknown, readTrustedKeys(r.settings.programDir!))
    if (!v.ok) throw new Error(v.error)
    r.manifest = v.manifest
    r.error = null
  } catch (e) {
    r.error = `Updates could not be checked: ${errText(e).slice(0, 200)}`
  }
  r.checkedAt = r.now()
  return updatesView(services)
}

const readyFile = (s: UpdateSettings) => path.join(s.updatesDir!, 'ready.json')
const stagedDir = (s: UpdateSettings) => path.join(s.updatesDir!, 'staged')

/** downloads, checks and unpacks the offered version; the shell restarts into it */
async function download(services: CoreServices, r: UpdateRun, m: UpdateManifest): Promise<void> {
  const s = r.settings
  const dir = s.updatesDir!
  fs.mkdirSync(dir, { recursive: true })
  fs.rmSync(readyFile(s), { force: true })
  const zipFile = path.join(dir, m.file.name)
  const part = zipFile + '.part'
  r.download = { state: 'downloading', version: m.version, received: 0, total: m.file.size, error: null }
  try {
    const res = await r.fetch(`${s.url}/${encodeURIComponent(m.file.name)}`, { redirect: 'error', signal: AbortSignal.timeout(60 * 60_000) })
    if (!res.ok || !res.body) throw new Error(`the update address answered ${res.status}`)
    const hash = createHash('sha256')
    const out = fs.createWriteStream(part)
    try {
      for await (const chunk of Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>)) {
        const b = chunk as Buffer
        r.download.received += b.length
        if (r.download.received > m.file.size) throw new Error('the download is larger than announced')
        hash.update(b)
        if (!out.write(b)) await new Promise<void>((ok) => out.once('drain', () => ok()))
      }
    } finally {
      await new Promise<void>((ok) => out.end(() => ok()))
    }
    if (r.download.received !== m.file.size) throw new Error('the download is not complete')
    if (hash.digest('hex') !== m.file.sha256) throw new Error('the download is not the published file (its checksum differs)')
    fs.renameSync(part, zipFile)
    r.download.state = 'checking'
    const staged = stagedDir(s)
    fs.rmSync(staged, { recursive: true, force: true })
    extractZip(fs.readFileSync(zipFile), staged, { maxTotalBytes: 3 * MAX_ZIP_BYTES })
    // every file as the release lists it, and the list signed by a key of the INSTALLED copy
    const tree = verifyTree(staged)
    if (!tree.ok) throw new Error(`the unpacked files do not match the release (${[...tree.missing, ...tree.changed, ...tree.extra].slice(0, 3).join(', ')})`)
    const sig = checkSignature(staged, readTrustedKeys(s.programDir!))
    if (sig.state !== 'valid') throw new Error(`the release is not signed by a key this copy trusts (${sig.state})`)
    if (installedVersion(staged) !== m.version) throw new Error('the release inside is another version than announced')
    fs.rmSync(zipFile, { force: true })
    fs.writeFileSync(readyFile(s), JSON.stringify({ v: 1, version: m.version, dir: staged, from: installedVersion(s.programDir) }, null, 2) + '\n')
    r.download.state = 'ready'
    log('info', `update ${m.version} downloaded and checked; it is installed when the program restarts`)
  } catch (e) {
    fs.rmSync(part, { force: true })
    fs.rmSync(zipFile, { force: true })
    fs.rmSync(stagedDir(s), { recursive: true, force: true })
    r.download = { ...r.download, state: 'failed', error: `The update could not be downloaded: ${errText(e).slice(0, 200)}` }
    log('warn', r.download.error!)
  }
}

export interface StartUpdatesOptions {
  env?: NodeJS.ProcessEnv; fetch?: typeof fetch; now?: () => number; firstCheckMs?: number
  /** tests: what the licence includes (otherwise the edition of this server) */
  entitlement?: () => Entitlement
}

/** Personal only: the update check for this server (main.ts); returns the function that stops it */
export function startUpdates(services: CoreServices, o: StartUpdatesOptions = {}): () => void {
  const env = o.env ?? process.env
  if (!personalMode(env)) return () => {}
  const r: UpdateRun = {
    settings: updateSettings(env), fetch: o.fetch ?? fetch, now: o.now ?? Date.now, checkedAt: null, manifest: null, error: null,
    download: { state: 'idle', version: null, received: 0, total: 0, error: null }, timer: null,
    entitlement: o.entitlement ?? (() => entitlementOf(services)),
  }
  runs.set(services, r)
  if (unavailableReason(r.settings)) return () => {}
  // an update that was installed: what was kept for it is not needed any more
  try {
    const ready = JSON.parse(fs.readFileSync(readyFile(r.settings), 'utf8')) as { version?: string }
    const current = installedVersion(r.settings.programDir)
    if (ready.version && current && compareVersions(ready.version, current) <= 0) {
      fs.rmSync(readyFile(r.settings), { force: true })
      fs.rmSync(stagedDir(r.settings), { recursive: true, force: true })
    } else if (ready.version) {
      r.download = { state: 'ready', version: ready.version, received: 0, total: 0, error: null }
    }
  } catch { /* nothing ready */ }
  const tick = () => { void checkForUpdate(services).catch(() => {}) }
  const first = setTimeout(() => {
    tick()
    r.timer = setInterval(tick, CHECK_EVERY_MS)
    r.timer.unref?.()
  }, o.firstCheckMs ?? FIRST_CHECK_MS)
  first.unref?.()
  return () => { clearTimeout(first); if (r.timer) clearInterval(r.timer) }
}

/** the phone app (Android): its release notice lies next to the desktop one, in <update address>/android (release-android.mjs) */
export const ANDROID_PRODUCT = 'appbuilder-personal-android'
export interface AndroidAppView {
  /** where the phone can download the newest phone app, when this copy knows it */
  url: string | null
  version: string | null
  size: number | null
  /** a QR code of the address, for the phone's camera */
  qrSvg: string | null
  /** why there is no address */
  reason: string | null
}

/** the phone app's notice, when it is signed by a key of the installed copy and names an .apk; never throws */
export function verifyAndroidManifest(raw: unknown, trusted: readonly TrustedKey[]): { ok: true; version: string; file: { name: string; size: number } } | { ok: false; error: string } {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<SignedManifest>
  if (s.alg !== 'ed25519' || typeof s.keyId !== 'string' || typeof s.manifest !== 'string' || typeof s.signature !== 'string' || s.manifest.length > MAX_MANIFEST_BYTES) return { ok: false, error: 'The phone app information is not readable.' }
  const k = trusted.find((t) => t.id === s.keyId)
  if (!k) return { ok: false, error: 'The phone app information is signed by a key this copy does not trust.' }
  const bytes = Buffer.from(s.manifest, 'base64')
  try {
    const pub = publicKeyFromText(k.publicKey)
    if (keyIdOf(pub) !== k.id || !verify(null, bytes, pub, Buffer.from(s.signature, 'base64'))) return { ok: false, error: 'The signature of the phone app information is not valid.' }
    const m = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
    const f = (m.file ?? {}) as Record<string, unknown>
    if (m.v !== 1 || m.product !== ANDROID_PRODUCT || typeof m.version !== 'string' || !VERSION_RE.test(m.version)
      || typeof f.name !== 'string' || !/^[A-Za-z0-9._-]{1,120}\.apk$/.test(f.name) || !Number.isInteger(f.size) || (f.size as number) <= 0) return { ok: false, error: 'The phone app information is not complete.' }
    return { ok: true, version: m.version, file: { name: f.name, size: f.size as number } }
  } catch {
    return { ok: false, error: 'The phone app information is not readable.' }
  }
}

const androidCache = new WeakMap<object, { at: number; view: AndroidAppView }>()
const ANDROID_CACHE_MS = 3600_000

/** the download address of the phone app (asked of the host at most once an hour) */
export async function androidAppView(services: CoreServices): Promise<AndroidAppView> {
  const r = runs.get(services)
  const none = (reason: string): AndroidAppView => ({ url: null, version: null, size: null, qrSvg: null, reason })
  if (!r?.settings.url || !r.settings.programDir || !installedVersion(r.settings.programDir)) return none('This copy has no address for the phone app. Use the link in your licence e-mail.')
  const hit = androidCache.get(services)
  if (hit && r.now() - hit.at < ANDROID_CACHE_MS && hit.view.url) return hit.view
  const base = `${r.settings.url}/android`
  let view: AndroidAppView
  try {
    const res = await r.fetch(`${base}/${MANIFEST_FILE}`, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = await res.text()
    if (text.length > MAX_MANIFEST_BYTES * 2) throw new Error('too large')
    const v = verifyAndroidManifest(JSON.parse(text) as unknown, readTrustedKeys(r.settings.programDir))
    if (!v.ok) view = none(v.error)
    else {
      const url = `${base}/${v.file.name}`
      view = { url, version: v.version, size: v.file.size, qrSvg: qrSvg(url, { label: 'Download address of the phone app' }), reason: null }
    }
  } catch (e) {
    view = none(`The phone app information could not be fetched (${errText(e)}). Use the link in your licence e-mail.`)
  }
  androidCache.set(services, { at: r.now(), view })
  return view
}

export function personalUpdateRoutes(router: Router, services: CoreServices): void {
  const opts = { auth: 'admin' as const, noEnvironment: true }
  const need = () => {
    const r = runs.get(services)
    if (!r) throw new HttpError(404, 'not-found', 'Unknown API route.')
    return r
  }
  router.add('GET', '/personal/updates', async () => { need(); return updatesView(services) }, opts)
  router.add('GET', '/personal/android-app', async () => androidAppView(services), { auth: 'user' as const, noEnvironment: true })
  router.add('POST', '/personal/updates/check', async () => { need(); return checkForUpdate(services) }, opts)
  router.add('POST', '/personal/updates/download', async () => {
    const r = need()
    const v = updatesView(services)
    if (!v.available) throw new HttpError(409, 'conflict', v.unavailable ?? 'Updates are not available.')
    if (!v.offered || !r.manifest) throw new HttpError(409, 'conflict', v.reason ?? 'There is no newer version for this licence.')
    if (r.download.state === 'downloading' || r.download.state === 'checking') return v
    if (r.download.state === 'ready' && r.download.version === r.manifest.version) return v
    void download(services, r, r.manifest)
    return updatesView(services)
  }, opts)
}

/** for the record: the day the Free edition gets a version published now (release script) */
export const freeFromDefault = (releasedAt: number, days = 7): string => new Date(releasedAt + days * DAY).toISOString()

/** release script and tests: the public key text of a PEM private key */
export const publicKeyOf = (privatePem: string, passphrase?: string): string =>
  createPublicKey(createPrivateKey(passphrase === undefined ? privatePem : { key: privatePem, passphrase })).export({ type: 'spki', format: 'pem' }) as string
