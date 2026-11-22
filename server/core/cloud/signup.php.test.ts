/**
 * Sign-up for the Free edition (gateway/site/app/signup.php, D90) under PHP's own web server: the mailed link, the
 * licence file it gives (checked with the product's own code), one licence per address, the limits. Mail is written to
 * files instead of being sent. Skipped without php.
 */
import { spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { acceptAnswer, fetchTransport } from '../licence/client.ts'
import { newNonce, trustedLicenceKey, type TrustedLicenceKey } from '../licence/answer.ts'
import { verifyStamp, type LicenceStamp } from '../personal/stamp.ts'
import { newDeviceKey, signRequest } from './gateway-sign.ts'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('signup.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const seed = randomBytes(32)
const publicPem = createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' })).export({ type: 'spki', format: 'pem' }) as string
const admin = newDeviceKey()
const mailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-signup-mail-'))
let gw: TestGateway
let off: TestGateway
let trusted: TrustedLicenceKey[]

const form = (url: string, fields: Record<string, string>, base = gw.base) =>
  fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' })
const mails = () => fs.readdirSync(mailDir).sort().map((f) => fs.readFileSync(path.join(mailDir, f), 'utf8'))
const linkIn = (mail: string) => /\/signup\/confirm\?t=([A-Za-z0-9_-]{43})/.exec(mail)?.[1] ?? null

async function signUp(email: string): Promise<string> {
  const before = mails().length
  const r = await form('/signup', { email, agree: '1', website: '' })
  expect(r.status).toBe(200)
  const after = mails()
  expect(after.length).toBe(before + 1)
  return linkIn(after[after.length - 1])!
}
async function licenceFile(token: string): Promise<{ res: Response; stamp: LicenceStamp | null }> {
  const res = await form('/signup/confirm', { t: token })
  if (res.status !== 200) return { res, stamp: null }
  const v = verifyStamp(JSON.parse(await res.clone().text()), trusted)
  return { res, stamp: v.ok ? v.stamp : null }
}
async function status(s: LicenceStamp): Promise<string> {
  const r = { v: 1 as const, licenceId: s.licenceId, installId: 'ins_signuptest0001', version: '1.0.0', nonce: newNonce(), seats: { full: 1, operator: 0, external: 0 } }
  const a = acceptAnswer(await fetchTransport()(gw.base, r, s.installKey), r, trusted)
  return a.ok ? a.payload.status : a.refused ? 'refused' : a.error
}
const sql = (statement: string) => spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec($argv[2]);', gw.databaseFile, statement], { encoding: 'utf8' })

describe.skipIf(!havePhp)('sign-up for the Free edition (PHP)', () => {
  beforeAll(async () => {
    gw = await startTestGateway([
      `'signup' => true`, `'mail_transport' => 'file:${mailDir.replace(/\\/g, '/')}'`, `'licence_signing_seed' => '${seed.toString('base64')}'`,
      `'admin_public_keys' => ['${admin.publicKey}']`, `'download_url' => 'https://example.com/download'`, `'signup_rate_address' => 6`,
    ], { licencePublicKey: '' })
    off = await startTestGateway([`'licence_signing_seed' => '${seed.toString('base64')}'`], { licencePublicKey: '' })
    trusted = [trustedLicenceKey(publicPem)]
  })
  afterAll(() => { gw?.stop(); off?.stop(); fs.rmSync(mailDir, { recursive: true, force: true }) })

  it('the form is a plain page with a strict content policy; sign-up that is not opened answers 404', async () => {
    const r = await fetch(gw.base + '/signup')
    expect([r.status, r.headers.get('content-type')]).toEqual([200, 'text/html; charset=utf-8'])
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await r.text()).toContain('name="email"')
    expect((await fetch(off.base + '/signup')).status).toBe(404)
  })

  it('an address gets a link; opening it uses nothing up; the button gives a Free licence file that activates', async () => {
    const t = await signUp('Person.One@Example.com')
    expect(mails().at(-1)).toMatch(/^To: person\.one@example\.com/)
    const page = await fetch(gw.base + `/signup/confirm?t=${t}`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('https://example.com/download')
    const { res, stamp } = await licenceFile(t)
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="personal-licence.json"')
    expect(stamp?.edition).toBe('free')
    expect(await status(stamp!)).toBe('active')
    // the link works once
    expect((await form('/signup/confirm', { t })).status).toBe(410)
  })

  it('the same address later: a new file for the SAME licence, and the earlier file stops working', async () => {
    const first = (await licenceFile(await signUp('two@example.com'))).stamp!
    const second = (await licenceFile(await signUp('TWO@example.com'))).stamp!
    expect(second.licenceId).toBe(first.licenceId)
    expect([await status(first), await status(second)]).toEqual(['refused', 'active'])
  })

  it('a robot that fills the hidden field, a wrong address and no agreement send nothing', async () => {
    const n = mails().length
    expect((await form('/signup', { email: 'bot@example.com', agree: '1', website: 'http://spam' })).status).toBe(200)
    expect(await (await form('/signup', { email: 'not an address', agree: '1' })).text()).toContain('valid e-mail address')
    expect(await (await form('/signup', { email: 'x@example.com' })).text()).toContain('agree')
    expect(mails().length).toBe(n)
  })

  it('a link older than 24 hours cannot be used', async () => {
    const t = await signUp('late@example.com')
    sql(`UPDATE lic_signup_links SET created_at = created_at - ${25 * 3600_000}`)
    expect((await form('/signup/confirm', { t })).status).toBe(410)
  })

  it('limits: 3 links a day per address, then nothing more is sent; from one network address 6 sign-ups an hour', async () => {
    // so far from this address: 1 + 2 + 1 = 4 sign-ups counted
    await signUp('limit@example.com')
    const n = mails().length
    expect((await form('/signup', { email: 'limit@example.com', agree: '1' })).status).toBe(200)
    expect(mails().length).toBe(n + 1) // the 2nd link for this address today (the 6th sign-up from here)
    expect((await form('/signup', { email: 'limit@example.com', agree: '1' })).status).toBe(429)
  })

  it('deleting the licence removes the address and its links', async () => {
    const s = (await licenceFile(await signUpFresh('gone@example.com'))).stamp!
    const text = JSON.stringify({ cmd: 'delete', licenceId: s.licenceId })
    const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
    expect((await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })).status).toBe(200)
    const left = spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); foreach (["lic_signups", "lic_signup_links"] as $t) { $q = $p->prepare("SELECT COUNT(*) FROM $t WHERE email = ?"); $q->execute(["gone@example.com"]); echo $q->fetchColumn(); }', gw.databaseFile], { encoding: 'utf8' }).stdout
    expect(left).toBe('00')
  })
})

/** a sign-up after the per-network limit was reached in the test before: the counter of this hour is reset first */
async function signUpFresh(email: string): Promise<string> {
  sql(`DELETE FROM gw_rate WHERE bucket LIKE 'su:%'`)
  return signUp(email)
}
