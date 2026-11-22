#!/usr/bin/env node
/**
 * Puts the Pothipath PA Studio page (pastudio-site/dist, built by build.mjs) on the owner's host by FTP, with the FTP
 * login of gateway/deploy.local.json and its folder "pastudioDir" (the folder of the subdomain, for example
 * "public_html/pastudio"; the owner adds that line). Each file goes up under a temporary name and is renamed when it is
 * complete. Never prints the password.
 *
 *   node pastudio-site/build.mjs && node pastudio-site/deploy.mjs
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const dist = path.join(import.meta.dirname, 'dist')
const die = (m) => { console.error(`ERROR: ${m}`); process.exit(1) }
if (!fs.existsSync(path.join(dist, 'index.html'))) die('Build it first: node pastudio-site/build.mjs')
const s = JSON.parse(fs.readFileSync(path.join(root, 'gateway', 'deploy.local.json'), 'utf8'))
if (typeof s.pastudioDir !== 'string' || !s.pastudioDir.trim()) die('Add "pastudioDir": "<folder of the pastudio subdomain on the host>" to gateway/deploy.local.json.')
const cfg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'site.config.json'), 'utf8'))
const remoteDir = '/' + s.pastudioDir.replace(/^\/+|\/+$/g, '')
const port = Number.isInteger(s.port) ? s.port : 21
const q = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const enc = (p) => p.split('/').map(encodeURIComponent).join('/')
const files = []
const walk = (dir, rel) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(path.join(dir, e.name), r); else files.push({ local: path.join(dir, e.name), remote: r }) } }
walk(dist, '')
// index.html last: the page appears only when what it shows is there
files.sort((a, b) => (a.remote === 'index.html') - (b.remote === 'index.html'))
const blocks = files.map((f) => {
  const slash = f.remote.lastIndexOf('/')
  const dir = slash < 0 ? '' : f.remote.slice(0, slash + 1)
  const name = f.remote.slice(slash + 1)
  const temp = `tmp-upload-${name}`
  return [
    `user = ${q(`${s.user}:${s.password}`)}`, s.plainFtp === true ? '' : 'ssl-reqd', 'ftp-create-dirs', 'silent', 'show-error', 'fail', 'retry = 3', 'connect-timeout = 30',
    `upload-file = ${q(f.local)}`, `url = ${q(`ftp://${s.host}:${port}${enc(remoteDir)}/${enc(dir)}${enc(temp)}`)}`, `quote = ${q(`-RNFR ${temp}`)}`, `quote = ${q(`-RNTO ${name}`)}`,
  ].filter(Boolean).join('\n')
})
const r = await new Promise((resolve) => {
  const c = spawn('curl', ['--fail-early', '--config', '-'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let err = ''
  c.stderr.on('data', (d) => { err += d })
  c.once('exit', (code) => resolve({ code, err: err.split(s.password).join('***') }))
  c.stdin.end(blocks.join('\nnext\n') + '\n')
})
if (r.code !== 0) die(`The upload failed (curl ${r.code}): ${r.err.trim().slice(0, 400)}`)
console.log(`Uploaded ${files.length} files to ${s.host}${remoteDir}`)
const res = await fetch(cfg.url + '/', { cache: 'no-store' }).catch((e) => ({ ok: false, status: e.message }))
const text = res.ok ? await res.text() : ''
console.log(`${res.ok && text.includes(cfg.name) ? 'OK  ' : 'FAIL'} ${cfg.url}/ answers ${res.status}${res.ok && !text.includes(cfg.name) ? ' but is not this page' : ''}`)
