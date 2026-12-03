#!/usr/bin/env node
/**
 * Appbuilder Personal: the owner's licence commands, sent signed to the licence service on the host
 * (gateway/site/app/licensing.php gl_admin). The admin key comes from scripts/licence/keygen.mjs.
 *
 *   node scripts/licence/admin.mjs create --plan personal-free|personal-hero|personal-superhero [--note text] --out <licence file>
 *   node scripts/licence/admin.mjs stamp <licence id> --out <licence file>      another licence file (a new install key)
 *   node scripts/licence/admin.mjs plan <licence id> <plan>                      an upgrade
 *   node scripts/licence/admin.mjs updates <licence id> <YYYY-MM-DD | life>
 *   node scripts/licence/admin.mjs suspend|cancel <licence id> [--notice-days n] [--message text]
 *   node scripts/licence/admin.mjs resume <licence id>
 *   node scripts/licence/admin.mjs revoke <licence id> [--key <key id>]
 *   node scripts/licence/admin.mjs release <licence id> <install id>
 *   node scripts/licence/admin.mjs delete <licence id>                         the licence and all kept for it (also its sign-up address)
 *   node scripts/licence/admin.mjs show <licence id> | list [--limit n]
 *   node scripts/licence/admin.mjs reservations                                 founding places: counts and who holds them
 *   node scripts/licence/admin.mjs unreserve <reservation id>                   give a founding place back (rsv_...)
 *   node scripts/licence/admin.mjs orders                                       paid orders from Kelviq, newest first
 *   node scripts/licence/admin.mjs delete-order <order id>                      an order record removed (a test payment); not its licence or place
 *   node scripts/licence/admin.mjs stats [--days n]                            the dashboard numbers: totals and one row per day
 *   node scripts/licence/admin.mjs audit [--limit n]                           the owner's commands, newest first
 *   node scripts/licence/admin.mjs token-new --out <file> [--label text]    an owner token for POST /v1/owner, written to the file only
 *   node scripts/licence/admin.mjs token-list | token-revoke <tok_...>
 *   node scripts/licence/admin.mjs messages [--limit n]                         feedback and support requests, newest first
 *   node scripts/licence/admin.mjs mod-queue [--done] [--limit n] [--appeals]   community reports and appeals waiting for a decision (or decided);
 *                                                                               an appeal has "appeal": true and the person's text as "reason"; --appeals shows only those
 *   node scripts/licence/admin.mjs mod-resolve <report id> <dismiss|hide|restore|suspend|unsuspend> [--note text]
 *                                                                               on an appeal: restore or unsuspend grants it, dismiss keeps the decision; the person is told
 *   node scripts/licence/admin.mjs mod-account <handle>                         one community account: how it stands, reports about it
 *
 * Options: --url <https://...> (default: the address in gateway/deploy.local.json), --admin-key <file>.
 * A licence file holds an install key: give it only to the person it is for.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { signRequest } from '../../server/core/cloud/gateway-sign.ts'

const root = path.resolve(import.meta.dirname, '..', '..')
const argv = process.argv.slice(2)
const flags = {}
const pos = []
/** flags that stand alone (every other flag takes the word after it) */
const SWITCHES = ['done', 'appeals']
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = SWITCHES.includes(argv[i].slice(2)) ? true : argv[++i]
  else pos.push(argv[i])
}
const onlyAppeals = flags.appeals === true
const die = (s) => { console.error(`ERROR: ${s}`); process.exit(1) }
const [cmd, a1, a2] = pos
if (!cmd) die('Name a command: create, stamp, plan, updates, suspend, cancel, resume, revoke, release, delete, show, list.')

const url = (flags.url ?? (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'gateway', 'deploy.local.json'), 'utf8')).url } catch { return '' } })()).replace(/\/+$/, '')
if (!/^https:\/\/[^/]+$/.test(url) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) die('Give the licence service address with --url https://... (or set "url" in gateway/deploy.local.json).')
const keyFile = path.resolve(flags['admin-key'] ?? path.join(os.homedir(), '.appbuilder', 'licence-admin-key.json'))
let key
try { key = JSON.parse(fs.readFileSync(keyFile, 'utf8')) } catch { die(`The admin key ${keyFile} cannot be read. Make one with: node scripts/licence/keygen.mjs --admin-only`) }

const need = (v, what) => v || die(`Name the ${what}.`)
let body
switch (cmd) {
  case 'create': body = { cmd, plan: need(flags.plan, 'plan (--plan personal-free)'), note: flags.note }; need(flags.out, 'licence file to write (--out)'); break
  case 'stamp': body = { cmd, licenceId: need(a1, 'licence') }; need(flags.out, 'licence file to write (--out)'); break
  case 'plan': body = { cmd, licenceId: need(a1, 'licence'), plan: need(a2, 'plan') }; break
  case 'updates': {
    const v = need(a2, 'date (YYYY-MM-DD) or "life"')
    if (v !== 'life' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) die('Updates until YYYY-MM-DD, or "life".')
    body = { cmd, licenceId: need(a1, 'licence'), until: v === 'life' ? null : Date.parse(`${v}T23:59:59Z`) }
    break
  }
  case 'suspend': case 'cancel': body = { cmd, licenceId: need(a1, 'licence'), noticeDays: flags['notice-days'] ? Number(flags['notice-days']) : 0, message: flags.message }; break
  case 'resume': case 'show': case 'delete': body = { cmd, licenceId: need(a1, 'licence') }; break
  case 'revoke': body = { cmd, licenceId: need(a1, 'licence'), keyId: flags.key }; break
  case 'release': body = { cmd, licenceId: need(a1, 'licence'), installId: need(a2, 'install id') }; break
  case 'list': body = { cmd, limit: flags.limit ? Number(flags.limit) : undefined }; break
  case 'reservations': body = { cmd }; break
  case 'messages': body = { cmd, limit: flags.limit ? Number(flags.limit) : undefined }; break
  case 'mod-queue': body = { cmd, state: flags.done ? 'done' : 'new', limit: flags.limit ? Number(flags.limit) : undefined }; break
  case 'mod-resolve': body = { cmd, id: need(a1, 'report id'), action: need(a2, 'action'), note: flags.note }; break
  case 'mod-account': body = { cmd, handle: need(a1, 'handle') }; break
  case 'orders': body = { cmd }; break
  case 'unreserve': body = { cmd, reservationId: need(a1, 'reservation (rsv_...)') }; break
  case 'delete-order': body = { cmd, orderId: need(a1, 'order') }; break
  case 'stats': body = { cmd, days: flags.days ? Number(flags.days) : undefined }; break
  case 'audit': body = { cmd, limit: flags.limit ? Number(flags.limit) : undefined }; break
  case 'token-new': need(flags.out, '--out <file> (the token is written there, never printed)'); body = { cmd, label: flags.label ?? 'PA Studio' }; break
  case 'token-list': body = { cmd }; break
  case 'token-revoke': body = { cmd, tokenId: need(a1, 'token (tok_...)') }; break
  default: die(`Unknown command "${cmd}".`)
}

const text = JSON.stringify(body)
const headers = {
  ...signRequest(key, { audience: url, method: 'POST', uri: '/v1/admin', body: text }),
  'X-Ab-Device': 'adm_' + createHash('sha256').update(key.publicKey, 'utf8').digest('hex').slice(0, 24),
  'Content-Type': 'application/json',
}
const res = await fetch(`${url}/v1/admin`, { method: 'POST', headers, body: text, redirect: 'error' }).catch((e) => die(`The licence service cannot be reached: ${e.message}`))
const data = await res.json().catch(() => ({}))
if (!res.ok) die(`${res.status} ${data.error?.code ?? ''}: ${data.error?.message ?? 'no answer'}`)
if (data.licenceFile) {
  fs.writeFileSync(path.resolve(flags.out), JSON.stringify(data.licenceFile, null, 2) + '\n', { mode: 0o600 })
  delete data.licenceFile
  data.written = path.resolve(flags.out)
}
if (data.token) {
  // the owner token: into the file only (copy it into the PA Studio connection, then delete the file)
  fs.writeFileSync(path.resolve(flags.out), data.token + '\n', { mode: 0o600 })
  delete data.token
  data.written = path.resolve(flags.out)
}
if (cmd === 'mod-queue' && Array.isArray(data.reports)) {
  // appeals wait in the same queue: say how many, or show only them
  data.appealsShown = data.reports.filter((r) => r.appeal).length
  if (onlyAppeals) data.reports = data.reports.filter((r) => r.appeal)
}
console.log(JSON.stringify(data, null, 2))
