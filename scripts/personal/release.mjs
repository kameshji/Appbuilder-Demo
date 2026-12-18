#!/usr/bin/env node
/**
 * Appbuilder Personal: make a release of the packaged program and (optionally) publish it on the owner's host, where
 * every installed copy finds it (decision D91). Run by the OWNER: it needs his release key.
 *
 *   npm run build
 *   node scripts/personal/package.mjs --pg <PostgreSQL 16 folder> --licence-url https://cloud.example.com
 *   node scripts/personal/release.mjs --version 1.0.0 --key <release key file> --notes <notes.txt>
 *        [--folder "release-personal/PA Studio"] [--out release-personal/updates] [--security]
 *        [--free-after-days 7] [--publish | --publish-only]
 *   --publish-only uploads the release made before (in --out) without signing again, e.g. after an upload broke off.
 *
 * It writes release.json, release-keys.json (scripts/release/release-keys.json), SHA256SUMS and its signature into
 * the program folder, then pa-studio-<version>-win-x64.zip and latest.json into --out. The ZIP is also
 * what new people download (unpack it, start "Appbuilder Personal.exe"; it offers to install itself).
 *
 * --publish uploads the ZIP and then latest.json by FTP (gateway/deploy.local.json) to <remoteDir>/updates/personal/,
 * so a copy never sees a version whose ZIP is not there yet, and then install.ps1 (the one-line install:
 * `irm <url>/updates/personal/install.ps1 | iex`, see docs/plan/install-signing.md).
 *
 * The release key: `npm run release:keygen -- --out <folder outside the project>`, then put the printed entry into
 * scripts/release/release-keys.json and commit that. The passphrase comes from APPBUILDER_RELEASE_KEY_PASSPHRASE or
 * is asked for. Keep the key and its passphrase safe: a copy trusts only updates signed with a key it already has.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { buildRelease } from '../../server/core/personal/release-build.ts'

const root = path.resolve(import.meta.dirname, '..', '..')
const args = process.argv.slice(2)
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
const has = (n) => args.includes(`--${n}`)
const die = (m) => { console.error(`ERROR: ${m}`); process.exit(1) }

const version = opt('version') ?? die('--version is required (for example 1.0.0).')
const keyFile = path.resolve(opt('key') ?? process.env.APPBUILDER_RELEASE_KEY ?? die('--key <release key file> is required.'))
const inside = (f) => { const r = path.relative(root, f); return !r.startsWith('..') && !path.isAbsolute(r) }
if (inside(keyFile) && !path.relative(root, keyFile).startsWith('.sandbox')) die('The release key must live outside the project folder.')
const notesFile = opt('notes') ?? die('--notes <file> is required: what is new in this version, a line each (lines starting with "- " become a list).')
const folder = path.resolve(opt('folder') ?? path.join(root, 'release-personal', 'PA Studio'))
const out = path.resolve(opt('out') ?? path.join(root, 'release-personal', 'updates'))
const trusted = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'release', 'release-keys.json'), 'utf8')).keys ?? []
if (!trusted.length) die('scripts/release/release-keys.json lists no release key. Make one: npm run release:keygen -- --out <folder outside the project>.')

const ask = (q) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s) }
  rl.question(q, (v) => { rl.close(); process.stdout.write('\n'); resolve(v) })
})
// --publish-only: upload a release made before (its ZIP and latest.json in --out), for example after an upload broke off
const made = () => {
  const manifestFile = path.join(out, 'latest.json')
  if (!fs.existsSync(manifestFile)) die(`${manifestFile} is missing: make the release first (without --publish-only).`)
  const manifest = JSON.parse(Buffer.from(JSON.parse(fs.readFileSync(manifestFile, 'utf8')).manifest, 'base64').toString('utf8'))
  if (manifest.version !== version) die(`${manifestFile} is version ${manifest.version}, not ${version}.`)
  const zipFile = path.join(out, manifest.file.name)
  if (!fs.existsSync(zipFile) || fs.statSync(zipFile).size !== manifest.file.size) die(`${zipFile} is missing or not the size latest.json names.`)
  return { manifest, manifestFile, zipFile, files: '(made before)' }
}
const publishOnly = has('publish-only')
const passphrase = publishOnly ? '' : process.env.APPBUILDER_RELEASE_KEY_PASSPHRASE ?? await ask('Passphrase of the release key: ')

if (!publishOnly) console.log('Listing and signing every file, then making the ZIP: this takes a few minutes and prints nothing meanwhile ...')
const r = publishOnly ? made() : buildRelease({
  folder, version, trustedKeys: trusted, privatePem: fs.readFileSync(keyFile, 'utf8'), passphrase,
  notes: fs.readFileSync(path.resolve(notesFile), 'utf8'), security: has('security'),
  freeAfterDays: opt('free-after-days') === undefined ? undefined : Number(opt('free-after-days')), outDir: out,
})
console.log(`Release ${version}: ${r.files} files, ${Math.round(r.manifest.file.size / 1048576)} MB`)
console.log(`  ${r.zipFile}`)
console.log(`  ${r.manifestFile}  (Free edition from ${r.manifest.freeFrom.slice(0, 10)}${r.manifest.security ? '; a security fix: everybody at once' : ''})`)
if (!has('publish') && !publishOnly) {
  console.log('Not published. Add --publish to upload it to the host.')
  process.exit(0)
}

/* ------------------------------------------------------------------ publish by FTP (as scripts/gateway/deploy.mjs) */
const settings = JSON.parse(fs.readFileSync(path.join(root, 'gateway', 'deploy.local.json'), 'utf8'))
for (const k of ['host', 'user', 'password', 'remoteDir', 'url']) if (typeof settings[k] !== 'string' || !settings[k]) die(`gateway/deploy.local.json: "${k}" is missing.`)
const remoteDir = '/' + settings.remoteDir.replace(/^\/+|\/+$/g, '') + '/updates/personal'
const port = Number.isInteger(settings.port) ? settings.port : 21
const q = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const enc = (p) => p.split('/').map(encodeURIComponent).join('/')
const block = (local, name) => {
  const temp = `tmp-upload-${name}`
  return [
    `user = ${q(`${settings.user}:${settings.password}`)}`, settings.plainFtp === true ? '' : 'ssl-reqd',
    'ftp-create-dirs', 'silent', 'show-error', 'fail', 'retry = 3', 'retry-delay = 4', 'connect-timeout = 30',
    // a long upload leaves the control connection quiet for minutes: keep it alive so the host does not drop it
    'keepalive-time = 15',
    `upload-file = ${q(local)}`, `url = ${q(`ftp://${settings.host}:${port}${enc(remoteDir)}/${enc(temp)}`)}`,
    `quote = ${q(`-RNFR ${temp}`)}`, `quote = ${q(`-RNTO ${name}`)}`,
  ].filter(Boolean).join('\n')
}
const curl = (config) => new Promise((resolve) => {
  const c = spawn('curl', ['--fail-early', '--config', '-'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let err = ''
  c.stderr.on('data', (d) => { err += d })
  c.once('exit', (code) => resolve({ code, err: err.split(settings.password).join('***') }))
  c.stdin.end(config + '\n')
})
// the one-line install (scripts/personal/install.ps1) goes next to latest.json; it must trust this release's key
const installer = path.join(root, 'scripts', 'personal', 'install.ps1')
const signedBy = JSON.parse(fs.readFileSync(r.manifestFile, 'utf8')).keyId
if (!fs.readFileSync(installer, 'utf8').includes(`id = '${signedBy}'`)) die(`scripts/personal/install.ps1 does not list the release key ${signedBy}: add it between BEGIN and END RELEASE KEYS.`)
for (const [local, name] of [[r.zipFile, path.basename(r.zipFile)], [r.manifestFile, 'latest.json'], [installer, 'install.ps1']]) {
  console.log(`Uploading ${name} ...`)
  const u = await curl(block(local, name))
  if (u.code !== 0) die(`The upload of ${name} failed (curl ${u.code}): ${u.err.trim().slice(0, 400)}`)
}
// what an installed copy will see
const base = `${settings.url.replace(/\/+$/, '')}/updates/personal`
const seen = await fetch(`${base}/latest.json`, { cache: 'no-store' }).then((x) => x.json()).catch(() => null)
const head = await fetch(`${base}/${encodeURIComponent(path.basename(r.zipFile))}`, { method: 'HEAD' }).catch(() => null)
const okManifest = seen?.signature === JSON.parse(fs.readFileSync(r.manifestFile, 'utf8')).signature
const okZip = head?.ok && Number(head.headers.get('content-length')) === r.manifest.file.size
console.log(`${okManifest ? 'OK  ' : 'FAIL'} ${base}/latest.json is this release`)
console.log(`${okZip ? 'OK  ' : 'FAIL'} the ZIP is there with its full size`)
process.exit(okManifest && okZip ? 0 : 1)
