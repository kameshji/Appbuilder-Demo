#!/usr/bin/env node
/**
 * Appbuilder Personal, phone app update check (decision D91) on an EMULATOR only (own adb server on port 5097, serial
 * emulator-5580, its device definition in .sandbox/avd). No real phone is touched: this script refuses any other
 * serial. DEVELOPER TOOL (a release key made for the run; the APKs are debug builds, signed with the debug key).
 *
 *   node scripts/exit-check/personal-u2-android.mjs        (OUT=.sandbox/personal-u2, ANDROID_SDK_ROOT)
 *
 *  A1  version 1 of the app, an update address and the run's release key built in; the owner's signed manifest for
 *      version 2: the app shows "Appbuilder Personal 0.9.1 is available" with the notes
 *  A2  "Update" without the permission to install apps: the app explains it and opens nothing else by itself
 *  A3  with the permission: downloaded, checked, handed to Android's installer, which asks; after "Update" there the
 *      phone has version 2 (Android accepted it: same app signing key)
 *  A4  a manifest signed with another key: no notice
 *  A5  the owner's manifest with an APK that is not the published one: refused with the reason, nothing installed
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..', '..')
const E = process.env
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-u2'))
const SDK = E.ANDROID_SDK_ROOT || path.join(E.LOCALAPPDATA ?? '', 'Android', 'Sdk')
const exe = (n) => (process.platform === 'win32' ? `${n}.exe` : n)
const ADB = path.join(SDK, 'platform-tools', exe('adb'))
const SERIAL = 'emulator-5580'
const APP = 'com.appbuilder.personal.phone'
const androidEnv = { ...E, ANDROID_ADB_SERVER_PORT: '5097', ANDROID_AVD_HOME: path.join(root, '.sandbox', 'avd'), ANDROID_SDK_ROOT: SDK }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (s) => console.log(s)
const results = []
const record = (n, name, ok, note = '') => { results.push({ ok }); log(`${ok ? 'PASS' : 'FAIL'}  ${n}. ${name}${note ? `  (${note})` : ''}`) }
async function until(fn, ms, step = 1000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(step) } }
const adb = (...a) => { const o = spawnSync(ADB, ['-s', SERIAL, ...a], { env: androidEnv, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 }); return `${o.stdout ?? ''}${o.stderr ?? ''}` }
const online = () => new RegExp(`${SERIAL}\\s+device`).test(spawnSync(ADB, ['devices'], { env: androidEnv, encoding: 'utf8', timeout: 60_000 }).stdout ?? '')
/** everything on the emulator's screen (the emulator only: the installer of Android is another app) */
const screen = () => [...adb('exec-out', 'uiautomator', 'dump', '/dev/tty').matchAll(/<node [^>]*>/g)].map((m) => {
  const at = (k) => (new RegExp(` ${k}="([^"]*)"`).exec(m[0])?.[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#10;/g, '\n')
  const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(at('bounds'))
  return { text: at('text'), x: b ? (Number(b[1]) + Number(b[3])) / 2 : 0, y: b ? (Number(b[2]) + Number(b[4])) / 2 : 0 }
})
/** the emulator's own "... isn't responding" dialog (a slow cold boot) can cover the app: answer it with Wait */
const dismissSystem = (nodes) => { if (nodes.some((n) => /isn.t responding/.test(n.text))) { const w = nodes.find((n) => /^Wait$/.test(n.text)); if (w) tap(w); return true } return false }
const find = (re, ms = 60_000) => until(async () => { const nodes = screen(); if (dismissSystem(nodes)) return null; return nodes.find((n) => re.test(n.text)) ?? null }, ms)
const tap = (n) => adb('shell', 'input', 'tap', String(Math.round(n.x)), String(Math.round(n.y)))
const shot = (name) => { const png = spawnSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { env: androidEnv, maxBuffer: 64 * 1024 * 1024 }).stdout; if (png?.length) fs.writeFileSync(path.join(OUT, name), png) }
const versionCode = () => Number(/versionCode=(\d+)/.exec(adb('shell', 'dumpsys', 'package', APP))?.[1] ?? 0)
const events = () => adb('logcat', '-d', '-s', 'AppbuilderUpdate:I').split('\n').filter((l) => /AppbuilderUpdate/.test(l)).map((l) => l.replace(/^.*AppbuilderUpdate:\s*/, '').trim())
const start = () => { adb('shell', 'am', 'force-stop', APP); adb('logcat', '-c'); return adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`, '--ez', 'checkUpdates', 'true') }

let code = 0
let server = null
let emulator = null
try {
  fs.mkdirSync(OUT, { recursive: true })
  const freePort = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
  const owner = generateKeyPairSync('ed25519')
  const stranger = generateKeyPairSync('ed25519')
  const spki = (k) => k.publicKey.export({ type: 'spki', format: 'der' })
  const keyId = (k) => createHash('sha256').update(spki(k)).digest('hex').slice(0, 16)
  const signed = (k, m) => { const b = Buffer.from(JSON.stringify(m)); return JSON.stringify({ alg: 'ed25519', keyId: keyId(k), manifest: b.toString('base64'), signature: sign(null, b, k.privateKey).toString('base64') }) }
  const manifest = (versionName, vc, apk) => ({ v: 1, product: 'appbuilder-personal-android', platform: 'android', version: versionName, versionCode: vc, releasedAt: new Date().toISOString(), security: false, notes: 'What is new:\n- The update check of this run', file: { name: `appbuilder-personal-${versionName}.apk`, size: apk.length, sha256: createHash('sha256').update(apk).digest('hex') } })

  /* ---------------------------------------------------------------- two builds of the app */
  // by name, in its own folder: the path of this project has spaces, which a shell would split
  const gradle = (argv) => process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/c', path.join(root, 'phone', 'android', 'gradlew.bat'), ...argv], { cwd: path.join(root, 'phone', 'android'), stdio: 'inherit' })
    : spawnSync('./gradlew', argv, { cwd: path.join(root, 'phone', 'android'), stdio: 'inherit' })
  const build = (vc, vn) => {
    const g = gradle(['assembleDebug', '--console=plain', '-q', `-PabVersionCode=${vc}`, `-PabVersionName=${vn}`, `-PabUpdateUrl=http://127.0.0.1:${freePort}`, `-PabReleaseKeys=${spki(owner).toString('base64')}`])
    if (g.status !== 0) throw new Error(`gradle ${vc} failed`)
    const f = path.join(OUT, `v${vc}.apk`)
    fs.copyFileSync(path.join(root, 'phone', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), f)
    return f
  }
  log('Building versions 1 and 2 of the app ...')
  const v1 = build(1, '0.9.0')
  const v2 = build(2, '0.9.1')
  // the ordinary debug build again, so the folder holds what the other checks expect
  gradle(['assembleDebug', '--console=plain', '-q'])
  const apk2 = fs.readFileSync(v2)
  let files = { '/latest.json': Buffer.from(signed(owner, manifest('0.9.1', 2, apk2))), '/appbuilder-personal-0.9.1.apk': apk2 }
  server = http.createServer((req, res) => { const b = files[(req.url ?? '').split('?')[0]]; if (!b) { res.writeHead(404); res.end(); return } res.writeHead(200, { 'Content-Length': b.length }); res.end(b) })
  await new Promise((r) => server.listen(freePort, '127.0.0.1', r))

  /* ---------------------------------------------------------------- the emulator */
  if (!fs.existsSync(ADB)) throw new Error(`adb not found at ${ADB}`)
  if (!online()) {
    log('Starting the emulator ...')
    emulator = spawn(path.join(SDK, 'emulator', exe('emulator')), ['-avd', 'abp', '-port', '5580', '-no-window', '-no-audio', '-no-snapshot', '-no-boot-anim', '-gpu', 'swiftshader_indirect'], { env: androidEnv, stdio: 'ignore', windowsHide: true })
  }
  if (!(await until(async () => (online() && adb('shell', 'getprop', 'sys.boot_completed').trim() === '1') || null, 10 * 60_000, 3000))) throw new Error('The emulator did not start.')
  adb('shell', 'input', 'keyevent', '82')
  // a cold boot goes on working for a while (the launcher may not answer yet): let it settle
  await sleep(30_000)
  dismissSystem(screen())
  adb('uninstall', APP)
  if (!/Success/.test(adb('install', '-r', v1))) throw new Error('Version 1 did not install.')
  adb('reverse', `tcp:${freePort}`, `tcp:${freePort}`)
  // THIS EMULATOR ONLY: Google Play Protect's check of apps from outside the store is off, so that the test APK is not
  // sent to Google for a scan. On a person's phone Play Protect asks first ("App scan recommended"); see
  // docs/install/android.md.
  adb('shell', 'settings', 'put', 'global', 'package_verifier_enable', '0')
  adb('shell', 'settings', 'put', 'global', 'verifier_verify_adb_installs', '0')
  // the Play Store app runs Play Protect's scan: off on THIS EMULATOR for the run, on again at the end
  adb('shell', 'pm', 'disable-user', '--user', '0', 'com.android.vending')
  // the permission to install apps is off at first (as on a new phone)
  adb('shell', 'appops', 'set', APP, 'REQUEST_INSTALL_PACKAGES', 'default')

  /* ---------------------------------------------------------------- A1 */
  start()
  const notice = await find(/Appbuilder Personal 0\.9\.1 is available/)
  const notesShown = !!screen().find((n) => /The update check of this run/.test(n.text))
  shot('a1-notice.png')
  record('A1', 'the owner\'s signed manifest for version 2: the app shows the notice with the notes', !!notice && notesShown && versionCode() === 1, `notice: ${!!notice}; notes: ${notesShown}; events: ${events().join(' | ')}`)

  /* ---------------------------------------------------------------- A2 */
  const upd = await find(/^Update$/i, 20_000)
  if (upd) tap(upd)
  const explain = await find(/Allow updates/, 20_000)
  shot('a2-permission.png')
  const later = await find(/^Later$/i, 10_000)
  if (later) tap(later)
  record('A2', '"Update" without the permission to install apps: the app explains it first', !!explain && versionCode() === 1, `${events().slice(-1)[0] ?? ''}`)

  /* ---------------------------------------------------------------- A3 */
  adb('shell', 'appops', 'set', APP, 'REQUEST_INSTALL_PACKAGES', 'allow')
  start()
  const again = await find(/^Update$/i)
  if (again) tap(again)
  // Android's own installer asks: its button says Update (or Install on some versions)
  const confirm = await until(async () => { const nodes = screen(); return nodes.some((n) => /is available/.test(n.text)) ? null : nodes.find((n) => /^(Update|Install)$/i.test(n.text)) ?? null }, 120_000)
  shot('a3-installer.png')
  // Android's installer keeps its button off for a moment (against taps hidden under another window): tap again until it took
  const updated = await until(async () => {
    if (versionCode() === 2) return true
    const b = screen().find((n) => /^(Update|Install)$/i.test(n.text))
    if (b && !screen().some((n) => /is available/.test(n.text))) { await sleep(1500); tap(b) }
    return null
  }, 120_000, 3000)
  const left3 = screen().map((n) => n.text).filter(Boolean).join(' / ').slice(0, 300)
  const pkgLog = adb('logcat', '-d', '-t', '400').split('\n').filter((l) => /PackageInstaller|InstallInstalling|INSTALL_FAILED/i.test(l)).slice(-6).join(' || ').slice(0, 900)
  shot('a3-after.png')
  record('A3', 'downloaded, checked, handed to Android\'s installer, which asks; the phone has version 2 afterwards', !!updated, `version code ${versionCode()}; events: ${events().join(' | ')}; screen: ${left3}; installer: ${pkgLog}`)

  /* ---------------------------------------------------------------- A4 */
  const apk3 = fs.readFileSync(v1)
  files = { '/latest.json': Buffer.from(signed(stranger, manifest('0.9.2', 3, apk3))), '/appbuilder-personal-0.9.2.apk': apk3 }
  start()
  await sleep(8000)
  const ev4 = events()
  const shown4 = screen().some((n) => /is available/.test(n.text))
  record('A4', 'a manifest signed with another key: no notice', !shown4 && ev4.some((e) => /not signed by a key this app trusts/.test(e)), ev4.join(' | '))

  /* ---------------------------------------------------------------- A5 */
  const real = Buffer.from(apk3)
  const other = Buffer.from(fs.readFileSync(v2))
  files = { '/latest.json': Buffer.from(signed(owner, manifest('0.9.2', 3, real))), '/appbuilder-personal-0.9.2.apk': other.subarray(0, Math.min(other.length, real.length)) }
  start()
  const n5 = await find(/^Update$/i)
  if (n5) tap(n5)
  const failed = await find(/The update did not work/, 60_000)
  shot('a5-refused.png')
  record('A5', 'the owner\'s manifest with an APK that is not the published one: refused, nothing installed', !!failed && versionCode() === 2, events().slice(-1)[0] ?? '')
} catch (e) {
  code = 1
  console.error(`ERROR: ${e?.stack ?? e}`)
} finally {
  server?.close()
  if (online()) { adb('shell', 'am', 'force-stop', APP); adb('reverse', '--remove-all'); adb('shell', 'pm', 'enable', 'com.android.vending'); adb('shell', 'settings', 'put', 'global', 'package_verifier_enable', '1') }
  if (emulator) { adb('emu', 'kill'); await sleep(3000); try { emulator.kill() } catch { /* gone */ } }
}
const failed = results.filter((r) => !r.ok).length
log(code ? 'STOPPED BY AN ERROR' : `${results.length - failed} of ${results.length} checks passed.`)
process.exit(code || failed ? 1 : 0)
