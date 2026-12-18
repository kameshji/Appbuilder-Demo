#!/usr/bin/env node
/**
 * PA Studio, package C7 part 2, the check that was missing: the Android phone app (phone/android) against a REAL
 * gateway, end to end, on an EMULATED Android. DEVELOPER TOOL. Re-runnable.
 *
 *   npm run build                (the pages; this check does not build them)
 *   node scripts/exit-check/personal-c7-android.mjs
 *
 * What is real here: the PHP gateway (gateway/site, under PHP's own web server with a throw-away SQLite file, started
 * as the *.php.test.ts tests start it), a real Electron as the computer with a real server and licence service, the
 * phone app on an emulator, and https between the app and the gateway with a certificate the app checks.
 *
 * THE CERTIFICATE. The app takes the gateway only over https with a certificate from an authority, and the computer
 * takes only an https address. So this check makes an authority for this run (scripts/gateway/test-gateway.mjs; its
 * private key is never written anywhere), puts a small https server with a certificate of that authority in front of
 * the PHP gateway, and makes two things trust that ONE authority, both for tests only:
 *  - the computer's test copy, by NODE_EXTRA_CA_CERTS;
 *  - a DEBUG build of the app made by this check (-PabTestGatewayRes, phone/android/app/build.gradle): the debug
 *    build's network rules get <debug-overrides> naming the authority's certificate. Nothing of it is committed: the
 *    folder is made in .sandbox. The RELEASE build cannot be given it; check T2 builds the release resources with the
 *    same switch and looks.
 * The emulator reaches the gateway at https://127.0.0.1:<port> through `adb reverse`, like the computer's phone door:
 * the computer and the phone must use the SAME address (every request is signed for it), and this computer cannot
 * reach 10.0.2.2, the emulator's own name for it. The certificate names 127.0.0.1 and 10.0.2.2.
 *
 * THE PHONE IS THE EMULATOR, serial emulator-5580, its own adb server on port 5097. Every adb command names that
 * serial, and any other serial is refused: a real phone connected to this computer is never touched.
 *
 *  T1. the test gateway answers over https with the certificate of the run's authority; without that authority Node
 *      refuses it;
 *  T2. the debug build made for this check carries the authority, inside debug-overrides; the release build's
 *      resources, built with the same switch, carry no certificate and the strict rules;
 *  H1. at home: the computer (Free edition) joins the community at the test gateway; the app pairs, and registers
 *      itself for the community through the computer, which gives it the gateway's address and the ids, no key;
 *  A1. the phone is cut off from the computer, not from the gateway: the Community page opens away from home, and
 *      what it shows was asked of the gateway by the phone itself, with the phone's own device key;
 *  A2. a message written on the phone is sealed with a key the phone made, and a second account (a second device key
 *      in this script, connected to the first) opens it with its own copy of that key;
 *  A3. a message sent from that second account is read on the phone;
 *  A4. nothing readable lies at the gateway or on the phone;
 *  R1. the community doorbell with the app in front, away from home: the phone joins its own topic at the stand-in for
 *      Supabase Realtime (server/core/community/fake-realtime.ts) and the open conversation is answered from memory
 *      until a ring; a message of the second account still arrives at once;
 *  R2. "New messages when the app is closed": the switch starts the background service; with the app closed a message
 *      of the second account becomes a notification "Ravi Kumar / New message" (no text of the message);
 *  R3. a tap on that notification opens the conversation;
 *  R4. the stand-in for Supabase away: the open conversation reads the gateway every second again (the old way);
 *  A5. another authority's certificate at the same address: the app does not talk to it.
 *
 * Settings: EXIT_DB_* (EXIT_DB_PORT, EXIT_DB_PASSWORD ...), PUPPETEER_CORE, KEEP, ANDROID_SDK_ROOT as
 * personal-p7-android.mjs; OUT defaults to .sandbox/personal-c7-android; EXIT_DB_NAME to appbuilder_exit_personalc7.
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { puppeteerCorePath } from './browser-env.mjs'
import { httpsGet, makeTestAuthority, startHttpsFront } from '../gateway/test-gateway.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const E = process.env
const DB = { host: E.EXIT_DB_HOST || '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5435), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only', database: E.EXIT_DB_NAME || 'appbuilder_exit_personalc7' }
const LIC_DB = `${DB.database}_lic`
const MAINT = E.EXIT_MAINT_DB || 'appbuilder_test'
const OUT = path.resolve(E.OUT || path.join(root, '.sandbox', 'personal-c7-android'))
const SERIAL = 'emulator-5580'
if (new Set([5174, 5433]).has(DB.port)) { console.error('Port 5433 belongs to the real install; choose another.'); process.exit(2) }
if (!/^appbuilder_exit/.test(DB.database)) { console.error('The database name must start with appbuilder_exit (it is dropped).'); process.exit(2) }
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('Build the app first (npm run build).'); process.exit(2) }
if (E.ANDROID_SERIAL && E.ANDROID_SERIAL !== SERIAL) { console.error(`This check runs on the emulator ${SERIAL} only. A real phone is never used for it.`); process.exit(2) }
if (!path.relative(path.join(root, '.sandbox'), OUT) || path.relative(path.join(root, '.sandbox'), OUT).startsWith('..')) { console.error('OUT must be a folder inside .sandbox (it is deleted, and it holds the test authority).'); process.exit(2) }

const electronExe = createRequire(import.meta.url)('electron')
const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default ?? null
// the licence service of this run: the product's own code, a signing key made here (never a real key)
const { generateLicenceKey, loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
// the gateway as the tests start it, and the product's own signing and sealing for the second account
const { gatewayKit, havePhp, startTestGateway } = await mod('server', 'core', 'cloud', 'gateway-testkit.ts')
const { deviceIdOf } = await mod('server', 'core', 'cloud', 'gateway-sign.ts')
const { newBoxKey, newClientId, openKey, openMessage, sealMessage, signBoxKey } = await mod('server', 'core', 'community', 'seal.ts')
const { startFakeRealtime } = await mod('server', 'core', 'community', 'fake-realtime.ts')
const KEY_PASS = `exit-${randomBytes(12).toString('hex')}`
const KEY = generateLicenceKey(KEY_PASS)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (s) => console.log(s)
const results = []
const record = (n, name, ok, note = '') => { results.push({ n, name, ok, note }); log(`${ok ? 'PASS' : 'FAIL'}  ${n}. ${name}${note ? `  (${note})` : ''}`) }

async function maint(sql) {
  const c = new pg.Client({ ...DB, database: MAINT })
  await c.connect()
  try { await c.query(sql) } finally { await c.end() }
}
async function freePort() {
  for (;;) {
    const p = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)) }) })
    if (p !== 5174 && p !== 5433) return p
  }
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
async function until(fn, ms, step = 200) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) return null
    await sleep(step)
  }
}

const userData = path.join(OUT, 'user-data')
const stateFile = path.join(userData, 'desktop-state.json')
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }
const closers = []
let licenceUrl = ''
let gatewayUrl = ''
let authorityFile = ''

function launch(debugPort) {
  let out = ''
  const child = spawn(electronExe, [path.join(root, 'desktop', 'main.mjs'), `--remote-debugging-port=${debugPort}`], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...E, APPBUILDER_DESKTOP_TEST: '1', APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_WORKSPACE: path.join(OUT, 'workspace'),
      APPBUILDER_DB_HOST: DB.host, APPBUILDER_DB_PORT: String(DB.port), APPBUILDER_DB_NAME: DB.database, APPBUILDER_DB_USER: DB.user, APPBUILDER_DB_PASSWORD: DB.password,
      APPBUILDER_LICENCE_URL: licenceUrl, APPBUILDER_LICENCE_PUBLIC_KEY: KEY.publicPem,
      // the test gateway of this run, and the one authority its certificate comes from (this test copy only)
      APPBUILDER_CLOUD_URL: gatewayUrl, NODE_EXTRA_CA_CERTS: authorityFile,
      // the phone door of this run listens on this computer only, never on its network
      APPBUILDER_PHONE_BIND: '127.0.0.1',
    },
  })
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { out += d })
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)))
  return { child, exited, output: () => out }
}
async function connect(debugPort) {
  const browser = await until(async () => { try { return await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null }) } catch { return null } }, 30_000)
  if (!browser) throw new Error('Electron did not open its debugging port.')
  return browser
}
const portalPage = (browser, origin) => until(async () => {
  for (const p of await browser.pages()) {
    const url = await Promise.race([p.evaluate(() => location.href).catch(() => ''), sleep(3000).then(() => '')])
    if (url.startsWith(origin)) return p
  }
  return null
}, 60_000)

/** gradle in phone/android, offline; returns { ok, tail } */
function gradle(...args) {
  const dir = path.join(root, 'phone', 'android')
  const all = [...args, '--offline', '--console=plain']
  const r = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `""${path.join(dir, 'gradlew.bat')}" ${all.map((a) => `"${a}"`).join(' ')}"`], { cwd: dir, encoding: 'utf8', windowsVerbatimArguments: true, maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60_000 })
    : spawnSync(path.join(dir, 'gradlew'), all, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60_000 })
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`
  return { ok: r.status === 0, tail: text.split(/\r?\n/).filter(Boolean).slice(-15).join('\n') }
}

let code = 0
let shell = null
let licServer = null
let licDb = null
let gw = null
let front = null
let fake = null
let builtWithAuthority = false
try {
  if (!puppeteer) throw new Error('puppeteer-core not found (set PUPPETEER_CORE).')
  if (!havePhp) throw new Error('php (8.1 or newer, with sodium and pdo_sqlite) is not on the PATH: the gateway cannot be started.')
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  for (const d of [DB.database, LIC_DB]) {
    await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`)
    await maint(`CREATE DATABASE "${d}" ENCODING 'UTF8' TEMPLATE template0`)
  }
  log(`PA Studio C7 part 2 (the phone app against a real gateway) exit check: database ${DB.database}, Electron ${electronExe}`)

  /* ---------------------------------------------------------------- the authority of this run, the gateway, https in front of it */
  const authority = makeTestAuthority({ addresses: ['127.0.0.1', '10.0.2.2'] })
  const authorityDir = path.join(OUT, 'test-authority')
  fs.mkdirSync(authorityDir, { recursive: true })
  authorityFile = path.join(authorityDir, 'authority.pem')
  // only the authority's CERTIFICATE is written (the computer's test copy and the app's debug build read it); no key is
  fs.writeFileSync(authorityFile, authority.caPem)
  const frontPort = await freePort()
  gatewayUrl = `https://127.0.0.1:${frontPort}`
  // the stand-in for Supabase Realtime, with test keys of this run only; the gateway signs its tokens and rings it
  const rtKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const rtKid = randomUUID()
  const rtSecret = 'sb_secret_run_' + randomBytes(8).toString('hex')
  const rtPublishable = 'sb_publishable_run_' + randomBytes(8).toString('hex')
  fake = await startFakeRealtime({ secretKey: rtSecret, publishableKey: rtPublishable, publicKeyPem: rtKeys.publicKey, kid: rtKid })
  closers.push(() => fake?.close())
  gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'max_phones' => 2`, `'audience' => '${gatewayUrl}'`,
    `'realtime_url' => '${fake.url}'`, `'realtime_publishable_key' => '${rtPublishable}'`, `'realtime_secret_key' => '${rtSecret}'`,
    `'realtime_jwt_kid' => '${rtKid}'`, `'realtime_jwt_private' => '${rtKeys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')}'`,
  ], { licencePublicKey: KEY.publicPem, ownKeyToo: true })
  closers.push(() => gw.stop())
  front = await startHttpsFront({ target: gw.base, port: frontPort, ...authority })
  closers.push(() => front?.stop())
  // the second account talks to the gateway itself (plain http on this computer), signing for the gateway's address
  const k = gatewayKit(() => ({ ...gw, audience: gatewayUrl }))
  const trusted = await httpsGet(`${gatewayUrl}/v1/health`, authority.caPem)
  const untrusted = await httpsGet(`${gatewayUrl}/v1/health`)
  const plain = await new Promise((resolve) => { const c = net.connect(frontPort, '127.0.0.1', () => c.write('GET /v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')); let buf = ''; c.on('data', (d) => { buf += d }); c.on('close', () => resolve(/^HTTP\/1\.[01] 200/.test(buf))); c.on('error', () => resolve(false)); setTimeout(() => { c.destroy(); resolve(false) }, 5000) })
  const written = fs.readdirSync(authorityDir)
  record('T1', 'the test gateway (the real PHP gateway) answers over https with a certificate of the authority made for this run; without that authority Node refuses it; plain http is not answered; only the authority\'s certificate is written, no key',
    trusted.status === 200 && !!untrusted.error && !plain && written.join() === 'authority.pem' && !/PRIVATE KEY/.test(fs.readFileSync(authorityFile, 'utf8')),
    `${gatewayUrl} -> PHP at ${gw.base}; with the authority: ${trusted.status ?? trusted.error}; without it: ${untrusted.error ?? untrusted.status}; plain http answered: ${plain}; written: ${written.join(', ')}; the authority ends ${authority.until}`)
  if (trusted.status !== 200) throw new Error('The test gateway does not answer over https.')

  /* ---------------------------------------------------------------- T2. the debug build of this check, and the release build's resources */
  const resDir = path.join(OUT, 'test-gateway-res')
  const debugRes = path.join(root, 'phone', 'android', 'app', 'src', 'debug', 'res')
  fs.cpSync(debugRes, resDir, { recursive: true })
  fs.mkdirSync(path.join(resDir, 'raw'), { recursive: true })
  fs.writeFileSync(path.join(resDir, 'raw', 'test_gateway_ca.pem'), authority.caPem)
  const rulesFile = path.join(resDir, 'xml', 'network.xml')
  const committedRules = fs.readFileSync(rulesFile, 'utf8')
  fs.writeFileSync(rulesFile, committedRules.replace('</network-security-config>', '    <!-- made by scripts/exit-check/personal-c7-android.mjs for one run: the test gateway\'s authority, in an app that can be debugged only -->\n    <debug-overrides>\n        <trust-anchors>\n            <certificates src="@raw/test_gateway_ca" />\n        </trust-anchors>\n    </debug-overrides>\n</network-security-config>'))
  log('Building the debug app for this check and the release build\'s resources (gradle, offline)...')
  const built = gradle('assembleDebug', 'mergeReleaseResources', `-PabTestGatewayRes=${resDir.replace(/\\/g, '/')}`)
  builtWithAuthority = true
  if (!built.ok) throw new Error(`gradle failed:\n${built.tail}`)
  const builtApk = path.join(root, 'phone', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
  const APK = path.join(OUT, 'app-debug-test-gateway.apk')
  fs.copyFileSync(builtApk, APK)
  const merged = (variant) => path.join(root, 'phone', 'android', 'app', 'build', 'intermediates', 'merged_res', variant, `merge${variant[0].toUpperCase()}${variant.slice(1)}Resources`)
  const flat = (variant, name) => { try { return fs.readFileSync(path.join(merged(variant), name)).toString('latin1') } catch { return '' } }
  const apkText = fs.readFileSync(APK).toString('latin1')
  const debugRules = flat('debug', 'xml_network.xml.flat')
  const releaseFiles = fs.existsSync(merged('release')) ? fs.readdirSync(merged('release')) : []
  const releaseRules = flat('release', 'xml_network.xml.flat')
  const mainRules = fs.readFileSync(path.join(root, 'phone', 'android', 'app', 'src', 'main', 'res', 'xml', 'network.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, '')
  const releaseStrict = releaseFiles.length > 0 && !releaseFiles.some((f) => /^raw_|test_gateway|\.pem/i.test(f)) && releaseRules.includes('trust-anchors') && releaseRules.includes('system')
    && !/debug-overrides|test_gateway|127\.0\.0\.1|domain-config/.test(releaseRules)
    && mainRules === '<?xmlversion="1.0"encoding="utf-8"?><network-security-config><base-configcleartextTrafficPermitted="false"><trust-anchors><certificatessrc="system"/></trust-anchors></base-config></network-security-config>'
  const untouched = spawnSync('git', ['status', '--porcelain', '--', 'phone/android/app/src/debug', 'phone/android/app/src/main/res', 'phone/android/app/src/main/AndroidManifest.xml'], { cwd: root, encoding: 'utf8' }).stdout.trim()
  record('T2', 'the debug build made for this check carries the run\'s authority inside debug-overrides; the release build\'s resources, built with the same switch, carry no certificate and the strict rules (the system\'s authorities, https only); no committed file was changed for it',
    apkText.includes('res/raw/test_gateway_ca.pem') && debugRules.includes('debug-overrides') && debugRules.includes('test_gateway_ca') && releaseStrict && untouched === '' && !committedRules.includes('debug-overrides'),
    `debug APK has res/raw/test_gateway_ca.pem: ${apkText.includes('res/raw/test_gateway_ca.pem')}; its rules name debug-overrides: ${debugRules.includes('debug-overrides')}; release resources: ${releaseFiles.length} files, a raw file or certificate among them: ${releaseFiles.some((f) => /^raw_|test_gateway|\.pem/i.test(f))}, its rules mention debug-overrides or the test authority: ${/debug-overrides|test_gateway/.test(releaseRules)}; committed files changed: ${untouched || 'none'}`)

  /* ---------------------------------------------------------------- the licence service of this run */
  const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(DB.user)}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/${LIC_DB}` }
  const cli = async (...argv) => {
    const lines = []
    const c = await runLicenceCli(argv, svcEnv, { out: (s) => { lines.push(s) }, err: (s) => { lines.push(s) } })
    if (c !== 0) throw new Error(`licence-service ${argv.join(' ')}: ${lines.join('\n')}`)
    return lines.join('\n')
  }
  await cli('migrate')
  licDb = openDb(svcEnv)
  const licId = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Exit person', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-free'))[1]
  const LIC = { id: licId, key: /^(abl_\S+)$/m.exec(await cli('key', 'issue', licId))[1] }
  licServer = await listen(createHandler({ db: licDb, key: loadSigningKey(KEY.privatePem, KEY_PASS) }), { host: '127.0.0.1', port: 0 })
  licenceUrl = `http://127.0.0.1:${licServer.address().port}`

  /* ---------------------------------------------------------------- the computer: a test copy pointed at the test gateway */
  const debugPort = await freePort()
  shell = launch(debugPort)
  const state = await until(() => { const s = readState(); return s?.origin && s.serverPid ? s : null }, 90_000)
  if (!state || state.error) throw new Error(`The shell did not start its server: ${state?.error ?? 'no state file'}\n${shell.output().slice(-2000)}`)
  const origin = state.origin
  const port = Number(new URL(origin).port)
  if (port === 5174 || port === 5433) throw new Error('The shell took a port that is not for tests.')
  const browser = await connect(debugPort)
  const page = await portalPage(browser, origin)
  if (!page) throw new Error('No window on the server origin.')
  const setupCode = (/SETUP CODE:\s+([A-Z0-9-]+)/.exec(shell.output())?.[1] ?? '').replace(/-/g, '')
  const ADMIN = { name: 'Asha', email: 'asha@example.test', password: `Pw-${randomBytes(12).toString('base64url')}` }
  const inPage = (method, p, body) => page.evaluate(async (m, pth, b) => {
    const r = await fetch('/api/v1' + pth, { method: m, headers: { 'X-Appbuilder': '1', ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })
    let data = null
    try { data = await r.json() } catch { /* not JSON */ }
    return { status: r.status, data }
  }, method, p, body)
  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel)
  const fill = (sel, value) => page.evaluate((s, v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, sel, value)
  const setup = await inPage('POST', '/setup/admin', { setupCode, ...ADMIN })
  const login = await inPage('POST', '/auth/login', { email: ADMIN.email, password: ADMIN.password })
  if (setup.status !== 200 || login.status !== 200) throw new Error(`setup ${setup.status} ${JSON.stringify(setup.data)}, login ${login.status}`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="activation-screen"]', { timeout: 60_000 })
  await click('[data-testid="activation-by-hand"]')
  await fill('[data-testid="activation-licence"]', LIC.id)
  await fill('[data-testid="activation-key"]', LIC.key)
  await click('[data-testid="activation-submit"]')
  const opened = !!(await page.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 60_000 }).catch(() => null))
  if (!opened) throw new Error('The product did not open after activation.')
  const edition = (await inPage('GET', '/personal')).data?.edition

  // joining: the computer registers at the test gateway with its licence answer and makes the account
  const joined = await inPage('POST', '/personal/community/join', { handle: 'asha_rao', name: 'Asha Rao' })
  if (joined.status !== 200) throw new Error(`The computer could not join the community at the test gateway: ${joined.status} ${JSON.stringify(joined.data).slice(0, 300)}`)
  const asha = joined.data.account.id
  const computerDevice = front.seen.find((r) => r.method === 'POST' && r.path === '/v1/pf/account' && r.status === 201)?.device ?? ''

  // somebody else: a computer of their own with an account and an encryption key, straight at the gateway
  const { pc: raviKey } = await k.computer('personal-free')
  const raviMade = await k.send(raviKey, 'POST', '/v1/pf/account', { handle: 'ravi_k', name: 'Ravi Kumar' })
  if (raviMade.status !== 201) throw new Error(`the second account: ${raviMade.status} ${JSON.stringify(raviMade.data)}`)
  const ravi = { pc: raviKey, id: raviMade.data.account.id, device: deviceIdOf(raviKey.publicKey), box: newBoxKey() }
  const must = (r, what, ...ok) => { if (!ok.includes(r.status)) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r }
  must(await k.send(ravi.pc, 'POST', '/v1/pf/boxkey', { key: ravi.box.publicKey, signature: signBoxKey(ravi.pc, ravi.box.publicKey) }), 'the second account\'s encryption key', 200)
  // connected: the person asks on the computer, the other accepts; the other opens a conversation, which has no key yet
  must(await inPage('POST', '/personal/community/connections', { handle: 'ravi_k' }), 'asking to connect', 200)
  must(await k.send(ravi.pc, 'POST', '/v1/pf/connections/accept', { handle: 'asha_rao' }), 'accepting', 200)
  const conv = must(await k.send(ravi.pc, 'POST', '/v1/pf/conversations', { handle: 'asha_rao' }), 'opening the conversation', 200, 201).data.conversation.id
  const epochBefore = (await k.send(ravi.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.conversation.epoch

  /* ================================================================ the Android app on the emulator */
  const SDK = E.ANDROID_SDK_ROOT || path.join(E.LOCALAPPDATA ?? '', 'Android', 'Sdk')
  const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name)
  const ADB = path.join(SDK, 'platform-tools', exe('adb'))
  const APP = 'com.appbuilder.personal.phone'
  const androidEnv = { ...E, ANDROID_ADB_SERVER_PORT: '5097', ANDROID_AVD_HOME: E.C7_AVD_HOME || path.join(root, '.sandbox', 'avd'), ANDROID_SDK_ROOT: SDK }
  delete androidEnv.ANDROID_SERIAL
  if (!fs.existsSync(ADB)) throw new Error(`adb not found at ${ADB} (set ANDROID_SDK_ROOT).`)
  /** adb for THE EMULATOR ONLY: every command names its serial */
  const adb = (...args) => {
    const out = spawnSync(ADB, ['-s', SERIAL, ...args], { env: androidEnv, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 })
    return `${out.stdout ?? ''}${out.stderr ?? ''}`
  }
  const adbBytes = (...args) => spawnSync(ADB, ['-s', SERIAL, ...args], { env: androidEnv, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }).stdout
  const online = () => new RegExp(`${SERIAL}\\s+device`).test(spawnSync(ADB, ['devices'], { env: androidEnv, encoding: 'utf8', timeout: 60_000 }).stdout ?? '')
  if (!online()) {
    log('Starting the emulator (a cold boot takes a few minutes)...')
    const started = spawn(path.join(SDK, 'emulator', exe('emulator')), ['-avd', 'abp', '-port', '5580', '-no-window', '-no-audio', '-no-snapshot', '-no-boot-anim', '-gpu', 'swiftshader_indirect'], { env: androidEnv, stdio: 'ignore', windowsHide: true })
    closers.push(async () => { adb('emu', 'kill'); await sleep(3000); try { started.kill() } catch { /* gone */ } })
  }
  const booted = await until(() => (online() && adb('shell', 'getprop', 'sys.boot_completed').trim() === '1' ? true : null), 10 * 60_000, 3000)
  if (!booted) throw new Error('The emulator did not start (create it with avdmanager as described in docs/dev/personal.md).')
  const android = { release: adb('shell', 'getprop', 'ro.build.version.release').trim(), model: `${adb('shell', 'getprop', 'ro.product.manufacturer').trim()} ${adb('shell', 'getprop', 'ro.product.model').trim()}`, emulator: adb('shell', 'getprop', 'ro.kernel.qemu').trim() === '1' || adb('shell', 'getprop', 'ro.boot.qemu').trim() === '1' }
  if (!android.emulator) throw new Error(`${SERIAL} does not say it is an emulator. Nothing was done on it.`)
  log(`Emulator: ${android.model}, Android ${android.release}`)

  const inFront = () => adb('shell', 'dumpsys window').split('\n').some((l) => /mCurrentFocus/.test(l) && l.includes(APP))
  const screen = () => {
    if (!inFront()) return []
    const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
    return [...xml.matchAll(/<node [^>]*>/g)].map((m) => {
      const at = (name) => (new RegExp(` ${name}="([^"]*)"`).exec(m[0])?.[1] ?? '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/&#10;/g, '\n')
      const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(at('bounds'))
      return { text: at('text'), desc: at('content-desc'), cls: at('class'), x: b ? (Number(b[1]) + Number(b[3])) / 2 : 0, y: b ? (Number(b[2]) + Number(b[4])) / 2 : 0 }
    })
  }
  const onScreen = (pred, ms = 40_000) => until(() => { const nodes = screen(); const n = nodes.find(pred); return n ? { n, nodes } : null }, ms, 1000)
  const tap = (n) => adb('shell', 'input', 'tap', String(Math.round(n.x)), String(Math.round(n.y)))
  const shot = (name) => { if (!inFront()) return; const png = adbBytes('exec-out', 'screencap', '-p'); if (png?.length) fs.writeFileSync(path.join(OUT, name), png) }
  const startApp = (extras = {}) => {
    adb('shell', 'am', 'force-stop', APP)
    return adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`, ...Object.entries(extras).flatMap(([key, v]) => ['--es', key, `'${String(v).replace(/'/g, '')}'`]))
  }
  let forwardPort = 0
  let inspector = null
  const appPage = async (doorUrl) => {
    if (inspector) { await inspector.disconnect().catch(() => {}); inspector = null }
    return until(async () => {
      const name = /@(webview_devtools_remote_\d+)/.exec(adb('shell', 'cat /proc/net/unix'))?.[1]
      if (!name) return null
      if (!forwardPort) forwardPort = await freePort()
      adb('forward', `tcp:${forwardPort}`, `localabstract:${name}`)
      try {
        inspector = await puppeteer.connect({ browserURL: `http://127.0.0.1:${forwardPort}`, defaultViewport: null })
        for (const p of await inspector.pages()) {
          const url = await Promise.race([p.evaluate(() => location.href).catch(() => ''), sleep(3000).then(() => '')])
          if (url.startsWith(doorUrl)) return p
        }
        await inspector.disconnect().catch(() => {})
        inspector = null
      } catch { /* not ready yet */ }
      return null
    }, 90_000, 1500)
  }
  closers.push(async () => {
    if (inspector) await inspector.disconnect().catch(() => {})
    adb('forward', '--remove-all')
    adb('reverse', '--remove-all')
    // the build with the test authority does not stay on the emulator
    adb('shell', 'am', 'force-stop', APP)
    if (!E.KEEP_APP) adb('uninstall', APP)
  })

  // the computer: phone access on (the door of this run is on this computer only); the app installed fresh
  const access = await inPage('PUT', '/devices/access', { on: true })
  if (access.status !== 200 || !access.data.listening) throw new Error(`phone access: ${access.status} ${JSON.stringify(access.data)}`)
  const door = access.data.listening
  const doorPort = new URL(door.url).port
  // two ways from the phone to this computer: the computer's door, and the gateway. They are taken away separately.
  adb('reverse', `tcp:${doorPort}`, `tcp:${doorPort}`)
  adb('reverse', `tcp:${frontPort}`, `tcp:${frontPort}`)
  // the stand-in for Supabase at the same address on the phone (the gateway hands out its address)
  const rtPort = new URL(fake.url).port
  adb('reverse', `tcp:${rtPort}`, `tcp:${rtPort}`)
  adb('uninstall', APP)
  const installed = adb('install', '-r', APK)
  if (!/Success/.test(installed)) throw new Error(`install: ${installed}`)
  const debuggable = /DEBUGGABLE/.test(adb('shell', 'dumpsys', 'package', APP))

  /* ---------------------------------------------------------------- H1. at home: pairing, and the phone registers itself for the community */
  const pairingCode = (await inPage('POST', '/devices/pairing', {})).data.code
  startApp({ address: `127.0.0.1:${doorPort}`, code: pairingCode, name: 'Emulated phone' })
  const first = await onScreen((n) => n.text === 'Connect')
  if (!first) throw new Error(`The app did not show its first screen: ${JSON.stringify(screen().map((n) => n.text).filter(Boolean)).slice(0, 400)}`)
  tap(first.n)
  const compare = await onScreen((n) => n.text === 'They are the same')
  if (!compare) { shot('c7-failed.png'); throw new Error(`The app did not reach the computer: ${JSON.stringify(screen().map((n) => n.text).filter(Boolean)).slice(0, 400)}`) }
  tap(compare.n)
  await onScreen((n) => n.text === 'Confirm on the computer')
  const pend = await until(async () => (await inPage('GET', '/devices')).data.pending[0] ?? null, 30_000)
  if (!pend) throw new Error('The computer was not asked about the phone.')
  await inPage('POST', `/devices/pending/${pend.id}`, { confirm: true })
  const DOOR_ON_PHONE = `https://127.0.0.1:${doorPort}`
  const app = await appPage(DOOR_ON_PHONE)
  if (!app) { shot('c7-failed.png'); throw new Error(`The app did not show the computer's pages: ${JSON.stringify(screen().map((n) => n.text).filter(Boolean)).slice(0, 500)}`) }
  const inside = !!(await app.waitForSelector('[data-testid="portal-root"][data-product="personal"]', { timeout: 90_000 }).catch(() => null))
  const session = await app.evaluate(async () => (await fetch('/api/v1/auth/session', { headers: { 'X-Appbuilder': '1' } })).json()).catch(() => null)
  // the app asked the computer to register it (POST /personal/community/phone); the computer wrote down which device it is
  const phonesFile = path.join(OUT, 'workspace', 'community-phones.json')
  const phoneDevice = await until(() => { try { return Object.values(JSON.parse(fs.readFileSync(phonesFile, 'utf8')))[0] ?? null } catch { return null } }, 90_000, 1000)
  const prefs = () => adb('shell', `run-as ${APP} cat shared_prefs/pairing.xml`)
  const kept = await until(() => { const x = prefs(); return /name="community\.account"/.test(x) && /name="cloud\.device"/.test(x) ? x : null }, 60_000, 1500) ?? prefs()
  const registered = front.seen.filter((r) => r.method === 'POST' && r.path === '/v1/devices' && r.status === 201)
  const atGateway = phoneDevice ? JSON.parse(k.sql(`SELECT COUNT(*) FROM gw_devices WHERE device_id = '${phoneDevice}'`) || '[[0]]')[0][0] : 0
  // what the phone asked of the gateway: its signed requests name its device; a read with a ticket names nobody, and
  // only the phone reads this conversation through the https front (the second account talks to the PHP gateway itself)
  const seenAtFront = front.seen
  const phoneAsked = () => seenAtFront.filter((r) => r.device === phoneDevice)
  const phoneReads = () => seenAtFront.filter((r) => r.ticket && !r.device && r.path.startsWith('/v1/pf/conversations/') && r.path.includes('/messages') && r.status === 200)
  const askedAtHome = phoneAsked().length
  await sleep(1000)
  shot('c7-home.png')
  record('H1', 'at home: the computer (Free edition) joins the community at the test gateway; the app pairs and registers itself for the community through the computer, which gives it the gateway\'s address and the ids; the phone keeps its own key only encrypted',
    edition === 'free' && !!asha && !!computerDevice && inside && session?.device === true && /^dev_[0-9a-f]{24}$/.test(phoneDevice ?? '') && phoneDevice !== computerDevice && registered.length === 1 && registered[0].device === computerDevice && Number(atGateway) === 1
      && kept.includes(gatewayUrl) && kept.includes(phoneDevice) && /name="cloud\.seed"/.test(kept) && /asha_rao/.test(kept) && debuggable,
    `${android.model}, Android ${android.release}; edition ${edition}; account ${asha} (@asha_rao); the computer is ${computerDevice}, the phone ${phoneDevice}; registered at the gateway by the computer: ${registered.length} (a device there: ${atGateway}); on the phone: the gateway's address ${kept.includes(gatewayUrl)}, its device id ${kept.includes(phoneDevice ?? '-')}, its key as an encrypted entry ${/name="cloud\.seed"/.test(kept)}; the app is a debug build: ${debuggable}`)
  if (!phoneDevice) throw new Error('The phone was not registered for the community.')

  /* ---------------------------------------------------------------- A1. away from home: the computer cannot be reached, the gateway can */
  adb('reverse', '--remove', `tcp:${doorPort}`)
  // taking the tunnel away does not close a connection that is already open: wait until one has gone idle and closed
  const gone = await until(async () => {
    await sleep(8000)
    return (await app.evaluate(() => fetch('/api/v1/status', { cache: 'no-store' }).then(() => false, () => true)).catch(() => true)) ? true : null
  }, 90_000, 100)
  if (!gone) throw new Error('The connection to the computer could not be taken away.')
  const reverses = adb('reverse', '--list')
  await app.evaluate(() => { location.hash = '#u-community' })
  const onPhone = !!(await app.waitForSelector('[data-testid="community-on-phone"]', { timeout: 90_000 }).catch(() => null))
  const awayLine = await until(() => app.evaluate(() => document.querySelector('[data-testid="community-away"]')?.textContent ?? null).catch(() => null), 60_000, 500)
  const row = await until(() => app.evaluate(() => !!document.querySelector('[data-testid="community-conversation-ravi_k"]')).catch(() => false), 60_000, 500)
  const facts = await app.evaluate(async () => ({
    tabs: [...document.querySelectorAll('[data-testid^="community-tab-"]')].map((t) => t.getAttribute('data-testid').replace('community-tab-', '')),
    text: (document.querySelector('[data-testid="community-on-phone"]')?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 300),
    computer: await fetch('/api/v1/status', { cache: 'no-store' }).then(() => true, () => false),
    bridge: typeof window.AppbuilderPhone?.cloud,
  })).catch(() => null)
  await sleep(800)
  shot('c7-away-community.png')
  const asked1 = phoneAsked()
  const account1 = asked1.find((r) => r.method === 'GET' && r.path === '/v1/pf/account' && r.status === 200)
  const list1 = asked1.find((r) => r.method === 'GET' && r.path === '/v1/pf/conversations' && r.status === 200)
  record('A1', 'the phone is cut off from the computer, not from the gateway: the Community page opens away from home, and what it shows was asked of the gateway by the phone itself, signed with the phone\'s own device key, over https checked against the run\'s authority',
    askedAtHome === 0 && !reverses.includes(`tcp:${doorPort}`) && reverses.includes(`tcp:${frontPort}`) && onPhone && !!awayLine && !!row && facts?.computer === false && facts.bridge === 'function' && !!account1 && !!list1,
    `the phone's ways to this computer now: ${reverses.trim().replace(/\s+/g, ' ') || 'none'}; the computer answers the page: ${facts?.computer}; page open: ${onPhone}; it says: "${awayLine ?? 'NOTHING'}"; tabs: ${facts?.tabs.join(', ')}; the conversation is listed: ${!!row}; requests of the phone at the gateway: ${asked1.length} (before leaving home: ${askedAtHome}), its account ${account1?.status ?? 'NOT ASKED'}, its conversations ${list1?.status ?? 'NOT ASKED'}`)

  /* ---------------------------------------------------------------- A2. written on the phone, opened by the second account's key */
  const FROM_PHONE = `Written on the phone ${randomBytes(4).toString('hex')}: see you at ten.`
  const FROM_RAVI = `Sent by Ravi ${randomBytes(4).toString('hex')}: ten is fine.`
  await app.evaluate(() => document.querySelector('[data-testid="community-conversation-ravi_k"]')?.click())
  const composer = !!(await app.waitForSelector('[data-testid="community-composer"]', { timeout: 60_000 }).catch(() => null))
  if (!composer) { shot('c7-failed.png'); throw new Error(`The conversation did not open on the phone: ${await app.evaluate(() => (document.querySelector('[data-testid="community-on-phone"]')?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 400)).catch(() => '')}`) }
  await app.evaluate((v) => {
    const el = document.querySelector('[data-testid="community-composer"]')
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, FROM_PHONE)
  await sleep(300)
  await app.evaluate(() => document.querySelector('[data-testid="community-send"]').click())
  const raviReads = async () => (await k.read(await k.ticket(ravi.pc), `/v1/pf/conversations/${conv}/messages?after=0`)).data.messages ?? []
  const arrived = await until(async () => { const l = await raviReads(); return l.length >= 1 ? l : null }, 90_000, 1500)
  const st = (await k.send(ravi.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
  const keyRows = JSON.parse(k.sql(`SELECT device_id, by_device FROM pf_conv_keys WHERE conv_id = '${conv}' ORDER BY device_id`) || '[]')
  const keyHolders = keyRows.map((r) => r[0])
  const allByPhone = keyRows.length > 0 && keyRows.every((r) => r[1] === phoneDevice)
  let convKey = null
  let openedByRavi = null
  let whyNot = ''
  try {
    convKey = openKey(ravi.box, st.mine, { conversation: conv, epoch: st.conversation.epoch, device: ravi.device })
    const m = arrived[0]
    openedByRavi = openMessage(convKey, { conversation: conv, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body)
  } catch (e) { whyNot = String(e?.message ?? e) }
  // and nobody else's key opens it: a key of the same kind made here does not
  let openedByAnother = false
  try { if (arrived) { openMessage(randomBytes(32), { conversation: conv, sender: arrived[0].sender, epoch: arrived[0].epoch, clientId: arrived[0].clientId }, arrived[0].body); openedByAnother = true } } catch { /* as it should be */ }
  const sentByPhone = phoneAsked().find((r) => r.method === 'POST' && r.path === `/v1/pf/conversations/${conv}/messages` && r.status === 201)
  const madeByPhone = phoneAsked().find((r) => r.method === 'POST' && r.path === `/v1/pf/conversations/${conv}/keys` && r.status >= 200 && r.status < 300)
  const shownOnPhone = await until(() => app.evaluate((t) => (document.querySelector('[data-testid="community-messages"]')?.innerText ?? '').includes(t), FROM_PHONE).catch(() => false), 30_000, 500)
  record('A2', 'a message written on the phone away from home is sealed with a key the phone made, and the second account opens it with its own copy of that key (the gateway was never given the key)',
    epochBefore === 0 && !!arrived && arrived.length === 1 && arrived[0].sender === asha && st.conversation.epoch === 1 && !!madeByPhone && allByPhone && !!sentByPhone && keyHolders.includes(phoneDevice) && keyHolders.includes(ravi.device) && openedByRavi?.t === FROM_PHONE && !openedByAnother && !!shownOnPhone,
    `the conversation had no key (epoch ${epochBefore}); the phone made one (epoch ${st.conversation?.epoch}) and sealed copies for ${keyHolders.length} device(s), every copy handed in by the phone: ${allByPhone}; holders: the phone ${keyHolders.includes(phoneDevice)}, the second account ${keyHolders.includes(ravi.device)}; sent by the phone: ${sentByPhone?.status ?? 'NO'}; at the gateway: ${arrived?.length ?? 0} message(s) from ${arrived?.[0]?.sender === asha ? 'the phone\'s account' : arrived?.[0]?.sender}; the second account opens: "${openedByRavi?.t ?? `NOT OPENED ${whyNot}`}"; another key opens it: ${openedByAnother}; shown on the phone: ${!!shownOnPhone}`)

  /* ---------------------------------------------------------------- A3. sent from the second account, read on the phone */
  let replied = { status: 0 }
  if (convKey) {
    const clientId = newClientId()
    replied = await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: st.conversation.epoch, body: sealMessage(convKey, { conversation: conv, sender: ravi.id, epoch: st.conversation.epoch, clientId }, { t: FROM_RAVI }) })
  }
  const readOnPhone = await until(() => app.evaluate((t) => (document.querySelector('[data-testid="community-messages"]')?.innerText ?? '').includes(t), FROM_RAVI).catch(() => false), 90_000, 500)
  const view = await app.evaluate(() => ({
    messages: [...document.querySelectorAll('[data-testid^="community-msg-"]')].map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 80)),
    name: document.querySelector('[data-testid="community-conversation-name"]')?.textContent ?? '',
    locked: !!document.querySelector('[data-testid="community-locked"]'),
  })).catch(() => null)
  const stillAway = await app.evaluate(() => fetch('/api/v1/status', { cache: 'no-store' }).then(() => false, () => true)).catch(() => true)
  await sleep(800)
  shot('c7-away-conversation.png')
  const readByTicket = phoneReads().filter((r) => r.path.startsWith(`/v1/pf/conversations/${conv}/messages`)).length
  const tickets = phoneAsked().filter((r) => r.method === 'POST' && r.path === '/v1/pf/ticket' && r.status === 200).length
  record('A3', 'a message sent from the second account (sealed in this script with its copy of the key) is read on the phone, still away from home',
    replied.status === 201 && !!readOnPhone && stillAway && view?.locked === false && view.messages.length === 2 && readByTicket > 0 && tickets >= 1,
    `sent by the second account: ${replied.status}; on the phone: ${JSON.stringify(view?.messages ?? [])} in the conversation with "${view?.name}"; the computer still out of reach: ${stillAway}; the phone asked for ${tickets} ticket(s) with its device key and read the conversation ${readByTicket} time(s) with it`)

  /* ---------------------------------------------------------------- R1. the doorbell with the app in front */
  const topic = `pf:${asha}`
  const raviSays = async (t) => {
    const s2 = (await k.send(ravi.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    const key = openKey(ravi.box, s2.mine, { conversation: conv, epoch: s2.conversation.epoch, device: ravi.device })
    const clientId = newClientId()
    return k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: s2.conversation.epoch, body: sealMessage(key, { conversation: conv, sender: ravi.id, epoch: s2.conversation.epoch, clientId }, { t }) })
  }
  const shownText = (t) => app.evaluate((x) => (document.querySelector('[data-testid="community-messages"]')?.innerText ?? '').includes(x), t).catch(() => false)
  // the computer of the same account is joined too; the phone says so itself in its log
  const bellLog = () => adb('logcat', '-d', '-s', 'PAStudioBell:I').split('\n').filter((l) => l.includes('PAStudioBell')).map((l) => l.replace(/^.*PAStudioBell\s*:\s*/, '').trim())
  const liveOnPhone = await until(() => bellLog().includes('state live') && fake.joined(topic) >= 2, 60_000, 500)
  await sleep(2500)
  const readsBefore1 = phoneReads().length
  await sleep(6000)
  const quietReads = phoneReads().length - readsBefore1
  const LIVE_TEXT = `Live from Ravi ${randomBytes(4).toString('hex')}`
  const t1 = Date.now()
  const sent1 = await raviSays(LIVE_TEXT)
  const arrived1 = await until(() => shownText(LIVE_TEXT), 20_000, 100)
  const ms1 = Date.now() - t1
  record('R1', 'the community doorbell with the app in front, away from home: the phone joins its own topic, the open conversation is answered from memory until a ring, and a message of the second account still arrives at once',
    !!liveOnPhone && quietReads <= 2 && sent1.status === 201 && !!arrived1 && ms1 <= 3000,
    `joined at the stand-in for Supabase: ${fake.joined(topic)} socket(s) on ${topic} (the computer and the phone); reads of the open conversation at the gateway in 6 s while nothing rang: ${quietReads} (about 6 without the doorbell); sent by the second account: ${sent1.status}; on the phone's screen after ${ms1} ms; the doorbell on the phone: ${bellLog().join(', ')}`)

  /* ---------------------------------------------------------------- R2. the app closed: a notification */
  adb('shell', 'pm', 'grant', APP, 'android.permission.POST_NOTIFICATIONS')
  // the list of conversations (the switch is at its top): the open conversation is closed first
  await app.evaluate(() => document.querySelector('[data-testid="community-conversation-back"]')?.click())
  const switchShown = await until(() => app.evaluate(() => !!document.querySelector('[data-testid="community-background"]')).catch(() => false), 30_000, 300)
  await app.evaluate(() => window.AppbuilderPhone.setBackgroundMessages(true))
  const switchOn = await until(() => app.evaluate(() => document.querySelector('[data-testid="community-background"] [role="switch"]')?.getAttribute('aria-checked') === 'true').catch(() => false), 15_000, 300)
  const serviceUp = await until(() => /ServiceRecord/.test(adb('shell', 'dumpsys', 'activity', 'services', `${APP}/.BellService`)), 15_000, 500)
  // another page, then the app goes to the background (Home): only the service holds the doorbell now
  await app.evaluate(() => { location.hash = '#u-tasks' })
  await sleep(1000)
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
  const closed = await until(() => !inFront(), 10_000, 300)
  await sleep(3000)
  const stillJoined = fake.joined(topic)
  const notes = () => adb('shell', 'dumpsys', 'notification', '--noredact')
  const HIDDEN_TEXT = `Closed-app message ${randomBytes(4).toString('hex')}`
  const t2 = Date.now()
  const sent2 = await raviSays(HIDDEN_TEXT)
  const told = await until(() => { const n = notes(); return /android\.title=String \(Ravi Kumar\)/.test(n) && /android\.text=String \(New message\)/.test(n) ? n : null }, 30_000, 250)
  const ms2 = Date.now() - t2
  const lasting = /channel=messages-on|messages-on/.test(told ?? notes())
  shot('c7-notification.png')
  adb('shell', 'cmd', 'statusbar', 'expand-notifications')
  await sleep(1200)
  const png = adbBytes('exec-out', 'screencap', '-p')
  if (png?.length) fs.writeFileSync(path.join(OUT, 'c7-notification.png'), png)
  adb('shell', 'cmd', 'statusbar', 'collapse')
  record('R2', '"New messages when the app is closed": the switch starts the background service, and with the app closed a message of the second account becomes a notification "Ravi Kumar / New message"; the message\'s text is not in it',
    !!switchShown && !!switchOn && !!serviceUp && !!closed && stillJoined >= 2 && sent2.status === 201 && !!told && !told.includes(HIDDEN_TEXT) && lasting,
    `the switch on the page: ${!!switchShown}, on: ${!!switchOn}; the service runs: ${!!serviceUp}; the app in the background: ${!!closed}, still joined: ${stillJoined}; sent: ${sent2.status}; the notification after ${ms2} ms: ${told ? 'Ravi Kumar / New message' : 'NONE'}; the text in it: ${!!told && told.includes(HIDDEN_TEXT)}; the lasting notification of the service: ${lasting}; the doorbell on the phone: ${bellLog().slice(-8).join(', ')}`)

  /* ---------------------------------------------------------------- R3. a tap opens the conversation */
  // what a tap on the notification starts: the app with that conversation (the same intent as Background.tell)
  adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`, '-f', '0x24000000', '--es', 'conversation', conv)
  const tapOpened = await until(() => app.evaluate(() => ({ name: document.querySelector('[data-testid="community-conversation-name"]')?.textContent ?? '', hash: location.hash })).then((v) => (v.name ? v : null)).catch(() => null), 30_000, 300)
  const shownAfterTap = await until(() => shownText(HIDDEN_TEXT), 15_000, 300)
  const notesAfter = notes()
  record('R3', 'a tap on that notification opens the conversation (with the new message), and the message notifications go when the app is in front',
    !!tapOpened && /Ravi Kumar/.test(tapOpened.name) && tapOpened.hash === '#u-community' && !!shownAfterTap && !/android\.text=String \(New message\)/.test(notesAfter),
    `the conversation shown: "${tapOpened?.name ?? 'NONE'}" at ${tapOpened?.hash}; the new message on screen: ${!!shownAfterTap}; a message notification left: ${/android\.text=String \(New message\)/.test(notesAfter)}`)

  /* ---------------------------------------------------------------- R4. the stand-in for Supabase away */
  fake.setDown(true)
  await sleep(3000)
  const readsBefore4 = phoneReads().length
  await sleep(6000)
  const readsDown = phoneReads().length - readsBefore4
  record('R4', 'the stand-in for Supabase away: the open conversation reads the gateway about once a second again (the way without the doorbell)',
    readsDown >= 3, `reads of the open conversation at the gateway in 6 s: ${readsDown}`)
  await app.evaluate(() => window.AppbuilderPhone.setBackgroundMessages(false)).catch(() => {})

  /* ---------------------------------------------------------------- A4. nothing readable at the gateway or on the phone */
  const dbText = fs.readFileSync(gw.databaseFile).toString('latin1')
  const prefs4 = prefs()
  const keyText = convKey ? convKey.toString('base64url') : 'no-key'
  const pageKeeps = await app.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).catch(() => '')
  record('A4', 'nothing readable lies at the gateway (neither message, no key) and the phone keeps its keys only encrypted; a page never gets a key',
    !dbText.includes(FROM_PHONE) && !dbText.includes(FROM_RAVI) && !dbText.includes(LIVE_TEXT) && !dbText.includes(HIDDEN_TEXT) && !dbText.includes('see you at ten') && !dbText.includes(keyText) && /name="community\.keys"/.test(prefs4) && /name="community\.box"/.test(prefs4) && !prefs4.includes(keyText) && !prefs4.includes(FROM_PHONE) && !prefs4.includes(FROM_RAVI) && !pageKeeps.includes(keyText),
    `in the gateway's database: the phone's message ${dbText.includes(FROM_PHONE)}, the other's ${dbText.includes(FROM_RAVI)}, the conversation key ${dbText.includes(keyText)}; on the phone: entries for its encryption key ${/name="community\.box"/.test(prefs4)} and the conversation keys ${/name="community\.keys"/.test(prefs4)}, the conversation key in the clear ${prefs4.includes(keyText)}, a message in the clear ${prefs4.includes(FROM_PHONE) || prefs4.includes(FROM_RAVI)}; the key in what the page keeps: ${pageKeeps.includes(keyText)}`)

  /* ---------------------------------------------------------------- A5. another authority's certificate at the same address */
  // the open conversation asks about once a second: with the real certificate requests keep coming ...
  const before5 = phoneReads().length
  await sleep(6000)
  const coming = phoneReads().length - before5
  await front.stop()
  front = null
  // ... then the same address answers with a certificate of ANOTHER authority made now
  const other = makeTestAuthority({ addresses: ['127.0.0.1', '10.0.2.2'], label: 'Another TEST authority (not the one the debug build was made for)' })
  const impostor = await startHttpsFront({ target: gw.base, port: frontPort, ...other })
  closers.push(() => impostor.stop())
  const probe = await httpsGet(`${gatewayUrl}/v1/health`, other.caPem)
  const seenAfterProbe = impostor.seen.length
  const brokenBefore = impostor.refusedByClient()
  await sleep(12_000)
  const reached = impostor.seen.length - seenAfterProbe
  const brokenOff = impostor.refusedByClient() - brokenBefore
  const pageSays = await app.evaluate(() => (document.querySelector('[data-testid="community-on-phone"]')?.innerText ?? '').replace(/\s+/g, ' ')).catch(() => '')
  const said = /No connection|cannot be reached|not reach|paused|Try again/i.exec(pageSays)?.[0] ?? ''
  await sleep(500)
  shot('c7-away-other-authority.png')
  record('A5', 'another authority\'s certificate at the same address: the app does not talk to it (the debug build trusts the run\'s ONE authority, not any certificate)',
    coming >= 2 && probe.status === 200 && reached === 0 && brokenOff >= 1,
    `requests of the phone in 6 s with the real certificate: ${coming}; the other gateway answers those who trust it: ${probe.status ?? probe.error}; in 12 s the phone tried ${brokenOff} time(s) and broke off each time when it saw the certificate; requests that reached that gateway: ${reached}; the page says: "${said || pageSays.slice(0, 120)}"`)

  const cdp = await browser.target().createCDPSession()
  await cdp.send('Browser.close').catch(() => {})
  await Promise.race([shell.exited, sleep(30_000)])
  shell = null
} catch (e) {
  code = 1
  console.error(`ERROR: ${e?.stack ?? e}`)
} finally {
  if (shell) { try { shell.child.kill('SIGKILL') } catch { /* gone */ } }
  const st = readState()
  if (st?.serverPid && pidAlive(st.serverPid)) { try { process.kill(st.serverPid) } catch { /* gone */ } }
  for (const c of closers.reverse()) await Promise.resolve().then(c).catch(() => {})
  if (licServer) await new Promise((r) => { licServer.close(() => r()); licServer.closeAllConnections() })
  await licDb?.close().catch(() => {})
  await sleep(500)
  if (!E.KEEP) for (const d of [DB.database, LIC_DB]) await maint(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`).catch((e) => console.error(`drop: ${e.message}`))
  // the debug APK in phone/android/app/build is the ordinary one again (no test authority in it)
  if (builtWithAuthority) {
    const again = gradle('assembleDebug')
    const apk = path.join(root, 'phone', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
    const clean = again.ok && fs.existsSync(apk) && !fs.readFileSync(apk).toString('latin1').includes('test_gateway_ca')
    if (!clean) { code = 1; console.error(`ERROR: the debug APK in phone/android/app/build may still carry the test authority. Build it again: gradlew assembleDebug\n${again.tail}`) }
  }
}
fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
const failed = results.filter((r) => !r.ok)
log(`\n${results.length - failed.length} of ${results.length} checks passed${code ? '; STOPPED BY AN ERROR before the remaining checks' : ''}${failed.length ? `; FAILED: ${failed.map((r) => r.n).join(', ')}` : ''}. Report: ${path.join(OUT, 'report.json')}`)
process.exit(code || failed.length ? 1 : 0)
