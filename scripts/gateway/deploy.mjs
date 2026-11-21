/**
 * Appbuilder Personal cloud gateway: put gateway/site on the PHP host by FTP.
 *
 *   node scripts/gateway/deploy.mjs            upload, then look at the result from outside
 *   node scripts/gateway/deploy.mjs --dry-run  only list what would be uploaded (reads no password)
 *   node scripts/gateway/deploy.mjs --check    only look at the result from outside
 *
 * Two files that are NEVER committed (.gitignore) and that only the owner fills in:
 *
 *   gateway/deploy.local.json   { "host": "ftp.example.com", "user": "...", "password": "...",
 *                                 "remoteDir": "/cloud.example.com", "url": "https://cloud.example.com" }
 *                               optional: "port": 21, "plainFtp": true (see below)
 *   gateway/config.local.php    the gateway's settings for the host (copy of gateway/site/config.sample.php with the
 *                               database name, user and password of the host, the address and the licence public key);
 *                               uploaded as config.php
 *
 * The password is handed to curl through its standard input, not on the command line, and is never printed.
 * FTP over TLS is required. A host that offers only plain FTP sends the password readable over the network: that
 * needs "plainFtp": true in the file, written there by the owner.
 *
 * After the upload the script asks the gateway from outside: /v1/health must answer, and config.php, cron.php and the
 * app folder must NOT be readable.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..', '..')
const site = path.join(root, 'gateway', 'site')
const args = new Set(process.argv.slice(2))
const fail = (m) => { console.error(m); process.exit(1) }

function files() {
  const out = []
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(dir, e.name), r)
      // the host's own settings are uploaded from config.local.php, never from the site folder
      else if (r !== 'config.php') out.push({ local: path.join(dir, e.name), remote: r })
    }
  }
  walk(site, '')
  return out
}

const list = files()
const localConfig = path.join(root, 'gateway', 'config.local.php')
if (args.has('--dry-run')) {
  for (const f of list) console.log(f.remote)
  console.log(fs.existsSync(localConfig) ? 'config.php  (from gateway/config.local.php)' : 'config.php  MISSING: gateway/config.local.php does not exist yet')
  process.exit(0)
}

const settingsFile = path.join(root, 'gateway', 'deploy.local.json')
if (!fs.existsSync(settingsFile)) fail('gateway/deploy.local.json is missing. See the head of scripts/gateway/deploy.mjs for what to put in it.')
let s
try { s = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) } catch { fail('gateway/deploy.local.json is not valid JSON.') }
for (const k of ['host', 'user', 'password', 'remoteDir', 'url']) if (typeof s[k] !== 'string' || !s[k]) fail(`gateway/deploy.local.json: "${k}" is missing.`)
if (!/^[A-Za-z0-9.-]+$/.test(s.host)) fail('gateway/deploy.local.json: "host" is a host name only (no ftp://, no path).')
if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(s.url)) fail('gateway/deploy.local.json: "url" is https://the.sub.domain without a path.')
if (/[\r\n]/.test(s.user + s.password + s.remoteDir)) fail('gateway/deploy.local.json: a value contains a line break.')
const remoteDir = '/' + s.remoteDir.replace(/^\/+|\/+$/g, '')
const port = Number.isInteger(s.port) ? s.port : 21

const run = (cmd, argv, input) => new Promise((resolve) => {
  const child = spawn(cmd, argv, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { err += d })
  child.once('error', (e) => resolve({ code: -1, out, err: String(e) }))
  child.once('exit', (code) => resolve({ code, out, err }))
  child.stdin.end(input ?? '')
})
// a value inside a curl config file: in double quotes, with \ and " escaped
const q = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const enc = (p) => p.split('/').map(encodeURIComponent).join('/')

async function upload() {
  if (!fs.existsSync(localConfig)) fail('gateway/config.local.php is missing: copy gateway/site/config.sample.php there and fill it in for the host.')
  const lint = await run('php', ['-l', localConfig])
  if (lint.code !== 0) fail('gateway/config.local.php is not valid PHP (php -l).')
  const all = [...list, { local: localConfig, remote: 'config.php' }]
  // Each file goes up under a temporary name and is renamed when it is complete, so the host never serves half a
  // file. The temporary name keeps the extension: a half-uploaded .php file is run by the host (and shows nothing),
  // never shown as text.
  const blocks = all.map((f) => {
    const slash = f.remote.lastIndexOf('/')
    const dir = slash < 0 ? '' : f.remote.slice(0, slash + 1)
    const name = f.remote.slice(slash + 1)
    const temp = 'tmp-upload-' + (name.startsWith('.') ? 'dot-' + name.slice(1) : name)
    return [
      `user = ${q(`${s.user}:${s.password}`)}`,
      s.plainFtp === true ? '' : 'ssl-reqd',
      'ftp-create-dirs', 'silent', 'show-error', 'fail', 'retry = 3', 'retry-delay = 4', 'connect-timeout = 30',
      `upload-file = ${q(f.local)}`,
      `url = ${q(`ftp://${s.host}:${port}${enc(remoteDir)}/${enc(dir)}${enc(temp)}`)}`,
      `quote = ${q(`-RNFR ${temp}`)}`,
      `quote = ${q(`-RNTO ${name}`)}`,
    ].filter(Boolean).join('\n')
  })
  if (s.plainFtp === true) console.log('WARNING: plain FTP ("plainFtp": true): the password travels readable over the network.')
  // --fail-early: stop at the first file that fails (without it curl reports only the last file's result)
  const r = await run('curl', ['--fail-early', '--config', '-'], blocks.join('\nnext\n') + '\n')
  if (r.code !== 0) {
    // curl's messages name the host and the file, never the password; cut anyway in case a server echoes the login
    fail(`The upload failed (curl ${r.code}): ${r.err.split(s.password).join('***').trim().slice(0, 600)}`)
  }
  console.log(`Uploaded ${all.length} files to ${s.host}${remoteDir}`)
}

async function check() {
  let bad = 0
  const say = (ok, text) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'FAIL '} ${text}`) }
  const get = async (p) => {
    try {
      const res = await fetch(s.url + p, { redirect: 'manual', signal: AbortSignal.timeout(20_000) })
      return { status: res.status, text: (await res.text()).slice(0, 2000) }
    } catch (e) {
      return { status: 0, text: String(e?.cause?.code ?? e?.message ?? e) }
    }
  }
  const h = await get('/v1/health')
  let health = null
  try { health = JSON.parse(h.text) } catch { /* not JSON */ }
  say(h.status === 200 && health?.app === 'appbuilder-gateway', `${s.url}/v1/health answers (${h.status}${health?.error ? ` ${health.error.code}` : ''}${h.status === 0 ? ` ${h.text}` : ''})`)
  // without a signature a call is refused by the gateway itself: proves that requests reach index.php and the database works
  const a = await get('/v1/account')
  say(a.status === 401 && a.text.includes('unsigned'), `an unsigned call is refused by the gateway (${a.status})`)
  for (const p of ['/config.php', '/config.sample.php', '/cron.php', '/app/bootstrap.php', '/app/db.php', '/app/', '/.htaccess']) {
    const r = await get(p)
    // readable would mean: PHP source or settings come back. A refusal, or the gateway's own JSON answer, is fine.
    const leaked = r.status === 200 && (r.text.includes('<?php') || r.text.includes('db_password') || r.text.includes('RewriteRule'))
    const ran = r.status === 200 && !r.text.trim().startsWith('{')
    say(!leaked && !ran, `${p} is not readable from outside (${r.status})`)
  }
  if (bad) fail(`${bad} check(s) failed.`)
  console.log('The gateway is up and its files are not readable from outside.')
}

if (!args.has('--check')) await upload()
await check()
