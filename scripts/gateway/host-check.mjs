/**
 * Appbuilder Personal cloud gateway: run signed requests against the gateway ON THE HOST (its real PHP and MariaDB).
 *
 *   node scripts/gateway/host-check.mjs
 *
 * The gateway accepts only licence answers signed by a key in its settings. For the time of this check a key made
 * here is added to gateway/config.local.php and uploaded; its private half never leaves this process. Afterwards the
 * key is taken out again, the settings are uploaded again, and the check proves that the key is no longer accepted.
 * Everything the check registered is deleted through the gateway's own "delete the account" call.
 *
 * Reads the address from gateway/deploy.local.json; never prints a password.
 */
import { spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { keyIdOf } from '../../server/core/update/release.ts'
import { newNonce, signAnswer, trustedLicenceKey } from '../../server/core/licence/answer.ts'
import { acceptAnswer, fetchTransport } from '../../server/core/licence/client.ts'
import { verifyStamp } from '../../server/core/personal/stamp.ts'
import { bindingNonce, deviceIdOf, newDeviceKey, signRequest } from '../../server/core/cloud/gateway-sign.ts'
import { newSyncKey, openMail, sealMail } from '../../server/core/cloud/mail-seal.ts'
import WebSocket from 'ws'

const root = path.resolve(import.meta.dirname, '..', '..')
const configFile = path.join(root, 'gateway', 'config.local.php')
const AUD = JSON.parse(fs.readFileSync(path.join(root, 'gateway', 'deploy.local.json'), 'utf8')).url
const MARK = '/*host-check-key*/'
const results = []
const record = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'PASS ' : 'FAIL '} ${name}  (${detail})`) }

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const licenceKey = { key: privateKey, keyId: keyIdOf(publicKey) }
const pem = publicKey.export({ type: 'spki', format: 'pem' })
// the licence service on the host: checked with a throw-away signing key and admin key, but only while the host has no
// signing key of its own (afterwards the real key signs, and this check leaves the licence service alone)
const testSeed = randomBytes(32)
const testLicencePub = createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), testSeed]), format: 'der', type: 'pkcs8' })).export({ type: 'spki', format: 'pem' })
const testAdmin = newDeviceKey()
let testLicensing = false

function deploy() {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'gateway', 'deploy.mjs')], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`deploy failed: ${(r.stdout + r.stderr).trim().split('\n').slice(-4).join(' | ')}`)
}
function withoutTestKey(text) {
  let s = text
  for (;;) {
    const a = s.indexOf(MARK)
    if (a < 0) return s
    const b = s.indexOf(MARK, a + MARK.length)
    if (b < 0) throw new Error('config.local.php has a half test-key mark; repair it by hand.')
    s = s.slice(0, a) + s.slice(b + MARK.length)
  }
}
function addTestKey() {
  const s = withoutTestKey(fs.readFileSync(configFile, 'utf8'))
  const re = /('licence_public_keys'\s*=>\s*\[)/
  if (!re.test(s)) throw new Error("config.local.php: the 'licence_public_keys' => [ line was not found.")
  let out = s.replace(re, `$1${MARK}${JSON.stringify(pem)},${MARK}`)
  testLicensing = !/^\s*'licence_signing_seed'\s*=>/m.test(out)
  if (testLicensing) {
    // at the END of the settings, so that these win over anything above them
    const end = out.lastIndexOf('];')
    if (end < 0) throw new Error('config.local.php: the closing "];" was not found.')
    out = out.slice(0, end) + `${MARK}'licence_signing_seed' => '${testSeed.toString('base64')}', 'admin_public_keys' => ['${testAdmin.publicKey}'],${MARK}
` + out.slice(end)
  }
  fs.writeFileSync(configFile, out)
}
function removeTestKey() {
  fs.writeFileSync(configFile, withoutTestKey(fs.readFileSync(configFile, 'utf8')))
}

const RUN = Date.now().toString(36).padStart(8, '0').slice(-8)
function answerFor(device, o = {}) {
  const issued = Date.now() - (o.issuedAgoMs ?? 0)
  return signAnswer({
    v: 1, licenceId: o.licenceId, installId: o.installId, status: o.status ?? 'active', plan: o.plan === undefined ? 'personal-hero' : o.plan, kind: 'lifetime',
    seats: { full: 1, operator: 0, external: 0 }, paidUntil: null, maintenanceUntil: null, noticeDays: 0, readOnlyFrom: null, message: '',
    issuedAt: new Date(issued).toISOString(), validUntil: new Date(issued + 7 * 86400_000).toISOString(), serverTime: new Date(issued).toISOString(), nonce: bindingNonce(device.publicKey),
  }, licenceKey)
}
async function send(device, method, uri, json, tweak = {}) {
  const body = json === undefined ? '' : JSON.stringify(json)
  const headers = device ? signRequest(device, { audience: tweak.audience ?? AUD, method, uri, body, nowMs: tweak.nowMs, nonce: tweak.nonce }) : {}
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(AUD + uri, { method, headers, body: body || undefined, signal: AbortSignal.timeout(30_000) })
  const text = await res.text()
  let data = null
  try { data = JSON.parse(text) } catch { data = { raw: text.slice(0, 200) } }
  return { status: res.status, data, code: `${res.status} ${data?.error?.code ?? 'ok'}`, headers: res.headers }
}

const registered = []
let code = 0
try {
  addTestKey()
  deploy()
  const lic = { licenceId: `lic_hostcheck${RUN}`.slice(0, 36), installId: `ins_hostcheck${RUN}`.slice(0, 44) }
  const pc = newDeviceKey()
  const phone = newDeviceKey()

  // the host's clock against this computer's (a request is accepted within 5 minutes)
  const h = await send(null, 'GET', '/v1/health')
  const skew = Math.round((Date.parse(h.data?.time) - Date.now()) / 1000)
  record('the host answers and its clock is close to this computer\'s', h.status === 200 && Math.abs(skew) < 60, `health ${h.status}; clock difference ${skew} s; ${h.headers.get('x-powered-by') ?? 'PHP version not shown'}`)

  // the licence check sends "Authorization: Bearer <install key>": some hosts drop that header before PHP sees it
  const bearer = await fetch(AUD + '/v1/health', { headers: { Authorization: 'Bearer abl_hostcheck' }, signal: AbortSignal.timeout(30_000) }).then((r) => r.json()).catch(() => null)
  record('an "Authorization: Bearer" header reaches PHP (licence checks carry the install key in it)', bearer?.bearerArrives === true,
    `arrives: ${bearer?.bearerArrives === true}; this host answers licence checks: ${bearer?.licences === true ? 'yes' : 'not yet (no signing key: scripts/licence/keygen.mjs)'}`)

  if (testLicensing) {
    const admin = async (body) => {
      const text = JSON.stringify(body)
      const headers = { ...signRequest(testAdmin, { audience: AUD, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(testAdmin.publicKey, 'utf8').digest('hex').slice(0, 24), 'Content-Type': 'application/json' }
      const res = await fetch(AUD + '/v1/admin', { method: 'POST', headers, body: text, signal: AbortSignal.timeout(30_000) })
      return { status: res.status, data: await res.json().catch(() => null) }
    }
    const trusted = [trustedLicenceKey(testLicencePub)]
    const made = await admin({ cmd: 'create', plan: 'personal-hero', note: `host check ${RUN}` })
    const stamp = made.status === 200 ? verifyStamp(made.data.licenceFile, trusted) : { ok: false, problem: `create ${made.status} ${made.data?.error?.code}` }
    let active = 'not run', refused = 'not run', again = 'not run', gone = 'not run'
    if (stamp.ok) {
      const req = { v: 1, licenceId: stamp.stamp.licenceId, installId: `ins_hostcheck${RUN}`.slice(0, 44), version: '0.0.0-hostcheck', nonce: newNonce(), seats: { full: 1, operator: 0, external: 0 } }
      const a = acceptAnswer(await fetchTransport(30_000)(AUD, req, stamp.stamp.installKey), req, trusted)
      active = a.ok ? `${a.payload.status} ${a.payload.plan}` : a.error
      const r2 = { ...req, nonce: newNonce() }
      const b = acceptAnswer(await fetchTransport(30_000)(AUD, r2, 'abl_' + randomBytes(32).toString('base64url')), r2, trusted)
      refused = b.ok ? 'accepted' : b.refused ? 'refused' : b.error
      const r3 = { ...req, nonce: newNonce() }
      const c = acceptAnswer(await fetchTransport(30_000)(AUD, r3, stamp.stamp.installKey), r3, trusted)
      again = c.ok ? c.payload.status : c.error
      const del = await admin({ cmd: 'delete', licenceId: stamp.stamp.licenceId })
      gone = del.status === 200 && (await admin({ cmd: 'show', licenceId: stamp.stamp.licenceId })).status === 404 ? 'deleted' : `delete ${del.status}`
    }
    record('the licence service on the host (MariaDB): a licence made by an admin command, its licence file accepted by the product, checked active, a wrong key refused, then deleted',
      stamp.ok && active === 'active personal-hero' && refused === 'refused' && again === 'active' && gone === 'deleted',
      `licence file: ${stamp.ok ? 'accepted' : stamp.problem}; check: ${active}; wrong key: ${refused}; again: ${again}; test licence: ${gone}`)
  } else {
    console.log('SKIP  the licence service: this host signs with its own key, so this check does not make test licences there.')
  }

  // since the community (2 Dec 2026) a Free licence registers too, for an account only: no cloud flows. It uses a
  // licence and a device of its own (its answer must not count as a newer answer for the Hero licence below), and is
  // deleted at once.
  const freeDev = newDeviceKey()
  const freeLic = { licenceId: `lic_hostcheckf${RUN}`.slice(0, 36), installId: `ins_hostcheckf${RUN}`.slice(0, 44) }
  const free = await send(freeDev, 'POST', '/v1/register', { answer: answerFor(freeDev, { ...freeLic, plan: 'personal-free' }), publicKey: freeDev.publicKey, name: 'Host check Free' })
  if (free.status === 200) registered.push(freeDev)
  const freeGone = free.status === 200 ? await send(freeDev, 'DELETE', '/v1/account') : null
  if (freeGone?.status === 200) registered.splice(registered.indexOf(freeDev), 1)
  const reg = await send(pc, 'POST', '/v1/register', { answer: answerFor(pc, { ...lic, issuedAgoMs: 60_000 }), publicKey: pc.publicKey, name: 'Host check äन\u{1F4BB}' })
  if (reg.status === 200) registered.push(pc)
  const acc = await send(pc, 'GET', '/v1/account')
  record('a computer registers with a Hero licence (8 cloud flows; Free registers for an account with none); MariaDB keeps what was stored, a name with other alphabets included',
    free.code === '200 ok' && free.data.licence?.plan === 'personal-free' && free.data.limits?.cloudFlows === 0 && freeGone?.data?.deleted === true
      && reg.code === '200 ok' && reg.data.limits?.cloudFlows === 8 && acc.data?.device?.name === 'Host check äन\u{1F4BB}' && acc.data?.devices?.length === 1,
    `Free: ${free.code}, ${free.data?.limits?.cloudFlows} cloud flows, deleted ${freeGone?.status ?? '-'}; register: ${reg.code}, ${reg.data?.limits?.cloudFlows} cloud flows; account: ${acc.code}, name stored as sent: ${acc.data?.device?.name === 'Host check äन\u{1F4BB}'}`)

  // the community doorbell (docs/plan/community-realtime.md): the host signs a token, Supabase takes it for the own
  // topic only, and a connection request rings through the host's own PHP. Skipped when the host has no doorbell set.
  {
    const tag = RUN.slice(-6)
    const mine = await send(pc, 'POST', '/v1/pf/account', { handle: `hostchk_a${tag}`, name: 'Host check' })
    const bell = await send(pc, 'POST', '/v1/pf/realtime', {})
    if (bell.status === 200 && bell.data?.on === false) console.log('SKIP  the community doorbell: not set up on this host.')
    else {
      const t = bell.data ?? {}
      const join = (topic) => new Promise((resolve) => {
        const ws = new WebSocket(`${String(t.url).replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(t.apikey)}&vsn=2.0.0`)
        const got = []
        const done = (status) => resolve({ ws, status, got })
        ws.on('open', () => ws.send(JSON.stringify(['1', '1', `realtime:${topic}`, 'phx_join', { config: { broadcast: { ack: false, self: false }, presence: { enabled: false, key: '' }, postgres_changes: [], private: true }, access_token: t.token }])))
        ws.on('message', (raw) => {
          const [, ref, , event, payload] = JSON.parse(String(raw))
          if (event === 'phx_reply' && ref === '1') done(payload?.status === 'ok' ? 'ok' : `refused: ${payload?.response?.reason ?? ''}`.slice(0, 120))
          else if (event === 'system' && payload?.status === 'error') done(`refused: ${payload?.message ?? ''}`.slice(0, 120))
          else if (event === 'broadcast') got.push({ at: Date.now(), payload })
        })
        ws.on('error', (e) => done(`socket: ${e.message}`))
        setTimeout(() => done('timeout'), 10_000)
      })
      const own = await join(t.topic)
      const asker = newDeviceKey()
      const askerLic = { licenceId: `lic_hostcheckr${RUN}`.slice(0, 36), installId: `ins_hostcheckr${RUN}`.slice(0, 44) }
      const ar = await send(asker, 'POST', '/v1/register', { answer: answerFor(asker, { ...askerLic, plan: 'personal-free' }), publicKey: asker.publicKey, name: 'Host check ring' })
      if (ar.status === 200) registered.push(asker)
      const theirs = await send(asker, 'POST', '/v1/pf/account', { handle: `hostchk_b${tag}`, name: 'Host check' })
      const other = await join(`pf:${theirs.data?.account?.id}`)
      const t0 = Date.now()
      const asked = await send(asker, 'POST', '/v1/pf/connections', { handle: `hostchk_a${tag}` })
      for (let i = 0; i < 150 && own.got.length === 0; i++) await new Promise((r) => setTimeout(r, 20))
      const ringMs = own.got.length ? own.got[0].at - t0 : null
      const onlyNumber = own.got.every((g) => g.payload?.event === 'ring' && JSON.stringify(g.payload.payload) === JSON.stringify({ s: g.payload.payload?.s }))
      for (const x of [own, other]) { try { x.ws.close() } catch { /* gone */ } }
      const askerGone = ar.status === 200 ? await send(asker, 'DELETE', '/v1/account') : null
      if (askerGone?.status === 200) registered.splice(registered.indexOf(asker), 1)
      record('the community doorbell: the host signs a token Supabase takes for the own topic only, and a request rings through the host within 2 s, with only a number',
        mine.status === 201 && bell.code === '200 ok' && t.on === true && own.status === 'ok' && other.status.startsWith('refused') && asked.status === 201 && ringMs !== null && ringMs < 2000 && onlyNumber && other.got.length === 0,
        `account ${mine.code}; token ${bell.code}; own topic ${own.status}; other topic ${other.status}; request ${asked.code}; ring after ${ringMs ?? 'NEVER'} ms; only the number: ${onlyNumber}`)
    }
  }

  const fixed = { nowMs: Date.now(), nonce: 'AbCdEfGhIjKlMnOpQrStUv' }
  const once = await send(pc, 'GET', '/v1/account', undefined, fixed)
  const twice = await send(pc, 'GET', '/v1/account', undefined, fixed)
  // MariaDB compares text without regard to case unless told otherwise: a nonce that differs only in case is another nonce
  const otherCase = await send(pc, 'GET', '/v1/account', undefined, { nowMs: fixed.nowMs, nonce: 'abcdefghijklmnopqrstuv' })
  const oldClock = await send(pc, 'GET', '/v1/account', undefined, { nowMs: Date.now() - 6 * 60_000 })
  const otherGateway = await send(pc, 'GET', '/v1/account', undefined, { audience: 'https://another.example' })
  const stranger = await send(newDeviceKey(), 'GET', '/v1/account')
  record('a signed request counts once, in its time, for this gateway; nonces are compared exactly',
    once.status === 200 && twice.code === '401 replayed' && otherCase.status === 200 && oldClock.code === '401 clock' && otherGateway.code === '401 bad_signature' && stranger.code === '401 bad_signature',
    `first ${once.status}, again ${twice.code}, same letters in another case ${otherCase.status}, old clock ${oldClock.code}, another gateway ${otherGateway.code}, unknown device ${stranger.code}`)

  const added = await send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })
  const asPhone = await send(phone, 'GET', '/v1/account')
  const phoneAdds = await send(phone, 'POST', '/v1/devices', { publicKey: newDeviceKey().publicKey, name: 'X' })
  const removed = await send(pc, 'DELETE', `/v1/devices/${deviceIdOf(phone.publicKey)}`)
  const phoneAfter = await send(phone, 'GET', '/v1/account')
  const addedAgain = await send(pc, 'POST', '/v1/devices', { publicKey: phone.publicKey, name: 'Phone' })
  record('the computer adds and removes a phone; the phone can do less; removed, it is out',
    added.status === 201 && asPhone.data?.device?.kind === 'phone' && phoneAdds.code === '403 computer_only' && removed.status === 200 && phoneAfter.code === '401 bad_signature' && addedAgain.status === 201,
    `add ${added.status}, as phone ${asPhone.code}, phone adds ${phoneAdds.code}, remove ${removed.status}, phone afterwards ${phoneAfter.code}`)

  // the mailbox (part G2) on the host's MariaDB
  {
    const pcId = deviceIdOf(pc.publicKey)
    const phId = deviceIdOf(phone.publicKey)
    const sync = newSyncKey()
    const piece = (seq, content) => sealMail(sync, { from: phId, to: pcId, seq }, content)
    const big = { blob: 'x'.repeat(200_000) }
    const s1 = await send(phone, 'POST', `/v1/mail/${pcId}`, { seq: 1, body: piece(1, { row: 'one \u0928' }) })
    const s2 = await send(phone, 'POST', `/v1/mail/${pcId}`, { seq: 2, body: piece(2, big) })
    const again = await send(phone, 'POST', `/v1/mail/${pcId}`, { seq: 2, body: piece(2, { other: true }) })
    const ahead = await send(phone, 'POST', `/v1/mail/${pcId}`, { seq: 9, body: piece(9, {}) })
    const waiting = await send(pc, 'GET', '/v1/mail')
    let opened = []
    try { opened = (waiting.data.mail ?? []).map((m) => openMail(sync, { from: m.from, to: pcId, seq: m.seq }, m.body)) } catch (e) { opened = [String(e.message)] }
    const ack1 = await send(pc, 'POST', '/v1/mail/ack', { from: phId, upTo: 1 })
    const left = await send(pc, 'GET', '/v1/mail')
    const ack2 = await send(pc, 'POST', '/v1/mail/ack', { from: phId, upTo: 2 })
    const empty = await send(pc, 'GET', '/v1/mail')
    const status = await send(phone, 'GET', '/v1/mail/status')
    const reply = await send(pc, 'POST', `/v1/mail/${phId}`, { seq: 1, body: sealMail(sync, { from: pcId, to: phId, seq: 1 }, { outcome: 'applied' }) })
    const forPhone = await send(phone, 'GET', '/v1/mail')
    record('the mailbox on the host: mail arrives in order and once, a large sealed piece comes back unchanged, confirmed mail is gone',
      s1.status === 201 && s2.status === 201 && again.status === 200 && again.data.stored === false && ahead.code === '409 out_of_order' && ahead.data.expected === 3
        && waiting.data.mail?.length === 2 && opened[0]?.row === 'one \u0928' && opened[1]?.blob?.length === 200_000
        && ack1.data.ackedSeq === 1 && left.data.mail?.length === 1 && left.data.mail[0].seq === 2 && ack2.data.ackedSeq === 2 && empty.data.mail?.length === 0
        && status.data.receivers?.[0]?.ackedSeq === 2 && reply.status === 201 && forPhone.data.mail?.length === 1 && forPhone.data.mail[0].from === pcId,
      `sent ${s1.status}, ${s2.status}; number 2 again: ${again.status} stored ${again.data?.stored}; number 9: ${ahead.code} (expected ${ahead.data?.expected}); waiting ${waiting.data?.mail?.length}, opened ${opened.length === 2 && opened[1]?.blob?.length === 200_000}; after confirming 1: ${left.data?.mail?.length} left; after 2: ${empty.data?.mail?.length}; the other way: ${reply.status}, ${forPhone.data?.mail?.length} for the phone`)
  }

  const stale = await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, issuedAgoMs: 120_000, plan: 'personal-superhero' }) })
  const up = await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, issuedAgoMs: 30_000, plan: 'personal-superhero' }) })
  const cancelled = await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, { ...lic, issuedAgoMs: 10_000, status: 'cancelled' }) })
  const afterCancel = await send(phone, 'GET', '/v1/account')
  const back = await send(pc, 'POST', '/v1/licence', { answer: answerFor(pc, lic) })
  record('the gateway follows the licence: Super Hero gives 40 cloud flows, an old answer changes nothing, cancelled ends the use, active again restores it',
    stale.code === '409 stale_answer' && up.data?.limits?.cloudFlows === 40 && cancelled.status === 200 && afterCancel.code === '403 licence_not_active' && back.status === 200,
    `old answer ${stale.code}; Super Hero: ${up.data?.limits?.cloudFlows} flows; cancelled ${cancelled.status}, the phone then ${afterCancel.code}; active again ${back.status}`)

  const second = newDeviceKey()
  const olderInstall = await send(second, 'POST', '/v1/register', { answer: answerFor(second, { licenceId: lic.licenceId, installId: `ins_hostcheck2${RUN}`.slice(0, 44), issuedAgoMs: 300_000 }), publicKey: second.publicKey })
  record('another install of the same licence with an older answer does not take over', olderInstall.code === '409 install_replaced' && (await send(pc, 'GET', '/v1/account')).status === 200, olderInstall.code)

  const del = await send(pc, 'DELETE', '/v1/account')
  if (del.status === 200) registered.splice(registered.indexOf(pc), 1)
  const afterDel = [await send(pc, 'GET', '/v1/account'), await send(phone, 'GET', '/v1/account')].map((r) => r.code)
  record('deleting the account ends it for the computer and the phone', del.data?.deleted === true && afterDel.every((c) => c === '401 bad_signature'), `delete ${del.status}; afterwards ${afterDel.join(', ')}`)
} catch (e) {
  code = 1
  console.error(`ERROR: ${e?.message ?? e}`)
} finally {
  // nothing of this check stays: what it registered, and the key it added
  for (const d of registered) await send(d, 'DELETE', '/v1/account').catch(() => {})
  try {
    removeTestKey()
    deploy()
    // the upload blocked this process for a while: the connection kept open from before is dead; open a fresh one
    await send(null, 'GET', '/v1/health').catch(() => {})
    // the host may go on using the old settings for a moment: ask until the key is refused, and say how long it took
    const started = Date.now()
    let last = ''
    let accepted = 0
    for (;;) {
      const late = newDeviceKey()
      const r = await send(late, 'POST', '/v1/register', { answer: answerFor(late, { licenceId: `lic_hostchecklate${RUN}`.slice(0, 36), installId: `ins_hostchecklate${RUN}`.slice(0, 44) }), publicKey: late.publicKey })
      last = r.code
      if (r.status !== 200) break
      accepted++
      await send(late, 'DELETE', '/v1/account').catch(() => {})
      if (Date.now() - started > 180_000) break
      await new Promise((res) => setTimeout(res, 5000))
    }
    record('the key of this check is out of the settings of the gateway again: its answers are refused at once', last === '403 licence_refused' && accepted === 0 && !fs.readFileSync(configFile, 'utf8').includes(MARK),
      `${last}; still accepted ${accepted} time(s), for about ${Math.round((Date.now() - started) / 1000)} s after the upload`)
  } catch (e) {
    code = 1
    console.error(`ERROR while taking the test key out again: ${e?.message ?? e}. Run this script again, or remove the lines between ${MARK} in gateway/config.local.php and deploy.`)
  }
}
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length} of ${results.length} checks passed${code ? '; STOPPED BY AN ERROR' : ''}${failed.length ? `; FAILED: ${failed.length}` : ''}.`)
process.exit(code || failed.length ? 1 : 0)
