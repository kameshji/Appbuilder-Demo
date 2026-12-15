#!/usr/bin/env node
/**
 * Appbuilder Personal on the phone: build the release APK, sign its update manifest and (optionally) publish both on
 * the owner's host (decision D91). Run by the OWNER: it needs his app signing key and his release key.
 *
 *   node scripts/personal/release-android.mjs --version 1.0.0 --version-code 2 --key <release key file> --notes <notes.txt>
 *        [--out release-personal/android] [--security] [--publish | --publish-only]
 *
 * 1. Builds phone/android with Gradle: `assembleRelease`, signed with the app signing key named in
 *    phone/android/keystore.properties (never committed: storeFile, storePassword, keyAlias, keyPassword), with the
 *    update address <url of gateway/deploy.local.json>/updates/personal/android built in, and the release keys of
 *    scripts/release/release-keys.json.
 * 2. Checks the APK's signature with Android's apksigner when it is found (ANDROID_HOME build-tools).
 * 3. Writes appbuilder-personal-<version>.apk and latest.json (signed with the release key) into --out.
 * 4. --publish: uploads the APK, then latest.json, to <remoteDir>/updates/personal/android/ by FTP.
 *    --publish-only uploads the release made before (in --out) without building or signing again, e.g. after an
 *    upload broke off.
 *
 * --version-code must be higher than the one before (Android refuses to update to a lower one). The first install on
 * a phone is this APK too (from the download page); later ones come through the app's update notice.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { keyIdOf } from '../../server/core/update/release.ts'

const root = path.resolve(import.meta.dirname, '..', '..')
const android = path.join(root, 'phone', 'android')
const args = process.argv.slice(2)
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
const has = (n) => args.includes(`--${n}`)
const die = (m) => { console.error(`ERROR: ${m}`); process.exit(1) }

const version = opt('version') ?? die('--version is required (for example 1.0.0).')
if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,30})?$/.test(version)) die('--version is like 1.0.0.')
const versionCode = Number(opt('version-code') ?? die('--version-code is required (a whole number, higher than the last release).'))
if (!Number.isInteger(versionCode) || versionCode < 1) die('--version-code is a whole number from 1.')
const keyFile = path.resolve(opt('key') ?? die('--key <release key file> is required.'))
const rel = path.relative(root, keyFile)
if (!rel.startsWith('..') && !path.isAbsolute(rel) && !rel.startsWith('.sandbox')) die('The release key must live outside the project folder.')
const notes = fs.readFileSync(path.resolve(opt('notes') ?? die('--notes <file> is required.')), 'utf8').trim().slice(0, 20_000)
const out = path.resolve(opt('out') ?? path.join(root, 'release-personal', 'android'))
if (!fs.existsSync(path.join(android, 'keystore.properties'))) die('phone/android/keystore.properties is missing: it names your app signing key (see the head of this script).')
const trusted = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'release', 'release-keys.json'), 'utf8')).keys ?? []
if (!trusted.length) die('scripts/release/release-keys.json lists no release key yet.')
const deploy = JSON.parse(fs.readFileSync(path.join(root, 'gateway', 'deploy.local.json'), 'utf8'))
const updateUrl = `${String(deploy.url).replace(/\/+$/, '')}/updates/personal/android`

const ask = (q) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s) }
  rl.question(q, (v) => { rl.close(); process.stdout.write('\n'); resolve(v) })
})
const publishOnly = has('publish-only')
let name
if (publishOnly) {
  // the release made before: its APK and the signed latest.json in --out, for this version
  const manifestFile = path.join(out, 'latest.json')
  if (!fs.existsSync(manifestFile)) die(`${manifestFile} is missing: make the release first (without --publish-only).`)
  const manifest = JSON.parse(Buffer.from(JSON.parse(fs.readFileSync(manifestFile, 'utf8')).manifest, 'base64').toString('utf8'))
  if (manifest.version !== version || manifest.versionCode !== versionCode) die(`${manifestFile} is version ${manifest.version} (${manifest.versionCode}), not ${version} (${versionCode}).`)
  name = manifest.file.name
  const apkFile = path.join(out, name)
  if (!fs.existsSync(apkFile) || fs.statSync(apkFile).size !== manifest.file.size) die(`${apkFile} is missing or not the size latest.json names.`)
  console.log(`Release ${version} (${versionCode}) made before: ${apkFile}`)
} else {
const passphrase = process.env.APPBUILDER_RELEASE_KEY_PASSPHRASE ?? await ask('Passphrase of the release key: ')
const key = createPrivateKey({ key: fs.readFileSync(keyFile, 'utf8'), passphrase })
const keyId = keyIdOf(createPublicKey(key))
if (!trusted.some((k) => k.id === keyId)) die(`The release key ${keyId} is not in scripts/release/release-keys.json.`)

console.log('Building the release APK ...')
// by name, in its own folder: a project path with spaces would be split by a shell
const gradleArgs = ['assembleRelease', '--console=plain', `-PabVersionCode=${versionCode}`, `-PabVersionName=${version}`, `-PabUpdateUrl=${updateUrl}`]
const g = process.platform === 'win32'
  ? spawnSync('cmd.exe', ['/d', '/c', path.join(android, 'gradlew.bat'), ...gradleArgs], { cwd: android, stdio: 'inherit' })
  : spawnSync('./gradlew', gradleArgs, { cwd: android, stdio: 'inherit' })
if (g.status !== 0) die('The Gradle build failed.')
const built = path.join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
if (!fs.existsSync(built)) die('No signed release APK was built (app-release.apk). Check keystore.properties.')

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk')
const tools = fs.existsSync(path.join(sdk, 'build-tools')) ? fs.readdirSync(path.join(sdk, 'build-tools')).sort().reverse() : []
const apksigner = tools.map((v) => path.join(sdk, 'build-tools', v, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner')).find((f) => fs.existsSync(f))
if (apksigner) {
  // apksigner.bat runs through cmd: quote the whole line ourselves, the project path has spaces
  const v = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `""${apksigner}" verify --print-certs "${built}""`], { encoding: 'utf8', windowsVerbatimArguments: true })
    : spawnSync(apksigner, ['verify', '--print-certs', built], { encoding: 'utf8' })
  if (v.status !== 0) die(`apksigner does not accept the APK: ${v.stdout}${v.stderr}`)
  if (/CN=Android Debug/.test(v.stdout)) die('The APK is signed with the debug key, not your app signing key.')
  console.log((v.stdout.split('\n').find((l) => /SHA-256 digest/.test(l)) ?? '').trim())
} else {
  console.log('apksigner was not found: the signature was not checked here.')
}

fs.mkdirSync(out, { recursive: true })
name = `pa-studio-${version}.apk`
const apk = fs.readFileSync(built)
fs.writeFileSync(path.join(out, name), apk)
const manifest = {
  v: 1, product: 'appbuilder-personal-android', platform: 'android', version, versionCode, releasedAt: new Date().toISOString(), security: has('security'), notes,
  file: { name, size: apk.length, sha256: createHash('sha256').update(apk).digest('hex') },
}
const bytes = Buffer.from(JSON.stringify(manifest), 'utf8')
fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify({ alg: 'ed25519', keyId, manifest: bytes.toString('base64'), signature: sign(null, bytes, key).toString('base64') }, null, 2) + '\n')
console.log(`Release ${version} (${versionCode}): ${path.join(out, name)}, ${Math.round(apk.length / 1024)} KB; update address built in: ${updateUrl}`)
if (!has('publish')) { console.log('Not published. Add --publish to upload it.'); process.exit(0) }
}

const remoteDir = '/' + deploy.remoteDir.replace(/^\/+|\/+$/g, '') + '/updates/personal/android'
const port = Number.isInteger(deploy.port) ? deploy.port : 21
const q = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const enc = (p) => p.split('/').map(encodeURIComponent).join('/')
for (const file of [name, 'latest.json']) {
  const temp = `tmp-upload-${file}`
  const cfg = [
    `user = ${q(`${deploy.user}:${deploy.password}`)}`, deploy.plainFtp === true ? '' : 'ssl-reqd', 'ftp-create-dirs', 'silent', 'show-error', 'fail', 'retry = 3', 'connect-timeout = 30',
    `upload-file = ${q(path.join(out, file))}`, `url = ${q(`ftp://${deploy.host}:${port}${enc(remoteDir)}/${enc(temp)}`)}`, `quote = ${q(`-RNFR ${temp}`)}`, `quote = ${q(`-RNTO ${file}`)}`,
  ].filter(Boolean).join('\n')
  const r = await new Promise((resolve) => {
    const c = spawn('curl', ['--config', '-'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let err = ''
    c.stderr.on('data', (d) => { err += d })
    c.once('exit', (code) => resolve({ code, err: err.split(deploy.password).join('***') }))
    c.stdin.end(cfg + '\n')
  })
  if (r.code !== 0) die(`The upload of ${file} failed (curl ${r.code}): ${r.err.trim().slice(0, 400)}`)
  console.log(`Uploaded ${file}`)
}
