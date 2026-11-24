/**
 * Kelviq orders (gateway/site/app/kelviq.php) under PHP's own web server: Kelviq's signature, a paid order becomes a
 * licence with its founding place and the buyer's link to the file, a Free address is upgraded, events count once,
 * a full refund goes back to Free and frees the place. Events are signed as Kelviq's docs describe
 * (HMAC-SHA256 over "id.timestamp.body", hex, "v1,"). Mail is written to files. Skipped without php.
 */
import { spawnSync } from 'node:child_process'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('kelviq.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const SECRET = 'kq_whsec_' + randomBytes(16).toString('hex')
const mailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-kelviq-mail-'))
let gw: TestGateway

const mails = () => fs.readdirSync(mailDir).sort().map((f) => fs.readFileSync(path.join(mailDir, f), 'utf8'))
const sql = (q: string): unknown[] => {
  const r = spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); echo json_encode($p->query($argv[2])->fetchAll(PDO::FETCH_ASSOC));', gw.databaseFile, q], { encoding: 'utf8' })
  return JSON.parse(r.stdout || '[]')
}
const places = async () => (await (await fetch(gw.base + '/v1/places')).json()).places

/** a Kelviq event, signed (or not) */
async function send(type: string, object: object, o: { secret?: string; age?: number; id?: string; test?: boolean } = {}) {
  const id = o.id ?? randomUUID()
  const body = JSON.stringify({ id, type, created_at: new Date().toISOString(), test: o.test ?? false, data: { object } })
  const ts = String(Math.floor(Date.now() / 1000) - (o.age ?? 0))
  const sig = createHmac('sha256', o.secret ?? SECRET).update(`${id}.${ts}.${body}`).digest('hex')
  const r = await fetch(gw.base + '/v1/kelviq/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` }, body })
  return { status: r.status, body: await r.json().catch(() => null) as { result?: string; duplicate?: boolean } | null, id }
}
const order = (orderId: string, email: string, plan: string, status = 'COMPLETE') => ({
  id: orderId, status, amount_total: plan === 'hero' ? '29.99' : '69.99', currency: 'USD',
  customer: { name: 'Asha Verma', email }, plan: { identifier: plan, name: plan, version: 1 }, product: { id: 'p', name: 'PA Studio' },
})
const linkIn = (mail: string) => /\/signup\/confirm\?t=([A-Za-z0-9_-]{43})/.exec(mail)?.[1] ?? null
const licenceOf = (email: string) => (sql(`SELECT l.licence_id, l.plan, l.maintenance_until FROM lic_signups s JOIN lic_licences l ON l.licence_id = s.licence_id WHERE s.email = '${email}'`)[0] ?? null) as { licence_id: string; plan: string; maintenance_until: number | null } | null

describe.skipIf(!havePhp)('Kelviq orders (PHP)', () => {
  beforeAll(async () => {
    gw = await startTestGateway([
      `'signup' => true`, `'mail_transport' => 'file:${mailDir.replace(/\\/g, '/')}'`, `'licence_signing_seed' => '${randomBytes(32).toString('base64')}'`,
      `'sales_email' => 'owner@example.com'`, `'kelviq_webhook_secret' => '${SECRET}'`, `'signup_rate_address' => 50`,
      `'cap_free' => 5`, `'cap_hero' => 3`, `'cap_superhero' => 2`,
    ], { licencePublicKey: '' })
  })
  afterAll(() => { gw?.stop(); fs.rmSync(mailDir, { recursive: true, force: true }) })

  it('refuses what Kelviq did not sign: another secret, an old timestamp, no signature', async () => {
    expect((await send('order.created', order('ORD-X1', 'x@example.com', 'hero'), { secret: 'kq_whsec_other' })).status).toBe(400)
    expect((await send('order.created', order('ORD-X1', 'x@example.com', 'hero'), { age: 600 })).status).toBe(400)
    const r = await fetch(gw.base + '/v1/kelviq/webhook', { method: 'POST', body: '{}' })
    expect(r.status).toBe(400)
    expect(sql('SELECT * FROM lic_orders')).toHaveLength(0)
  })

  it('a paid Hero order: a new licence, the founding place, the buyer gets the link to the file, the owner is told', async () => {
    const n = mails().length
    const r = await send('order.created', order('ORD-1', 'Buyer@Example.com', 'hero'))
    expect([r.status, r.body?.result]).toEqual([200, 'licensed'])
    const l = licenceOf('buyer@example.com')!
    expect(l.plan).toBe('personal-hero')
    expect(l.maintenance_until).toBeGreaterThan(Date.now() + 700 * 86400000) // two years of updates
    expect((await places()).hero).toEqual({ cap: 3, taken: 1, left: 2 })
    expect((await places()).free.taken).toBe(0) // a buyer holds no Free place
    const sent = mails().slice(n)
    const buyer = sent.find((m) => m.startsWith('To: buyer@example.com'))!
    expect(buyer).toContain('Subject: Your PA Studio Hero licence')
    expect(buyer).toContain('founding Hero place 1')
    expect(sent.some((m) => m.startsWith('To: owner@example.com') && m.includes('ORD-1') && m.includes(l.licence_id))).toBe(true)
    // the link gives the licence file of that licence
    const file = await (await fetch(gw.base + '/signup/confirm', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `t=${linkIn(buyer)}` })).json()
    expect(JSON.parse(Buffer.from(file.payload, 'base64').toString('utf8'))).toMatchObject({ licenceId: l.licence_id, edition: 'hero' })
  })

  it('each event counts once; the same order sent again changes nothing', async () => {
    const n = mails().length
    const first = await send('order.created', order('ORD-2', 'twice@example.com', 'superhero'))
    expect(first.body?.result).toBe('licensed')
    expect((await send('order.created', order('ORD-2', 'twice@example.com', 'superhero'), { id: first.id })).body).toMatchObject({ duplicate: true })
    expect((await send('order.created', order('ORD-2', 'twice@example.com', 'superhero'))).body?.result).toBe('known')
    expect(mails().length).toBe(n + 2) // the buyer and the owner, once
    expect((await places()).superhero.taken).toBe(1)
  })

  it('a Free user who buys is upgraded on the same licence; reserving first keeps that place; never down', async () => {
    // sign up Free, then reserve and confirm a Super Hero place, then buy
    await fetch(gw.base + '/signup', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=free@example.com&agree=1' })
    await fetch(gw.base + '/signup/confirm', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `t=${linkIn(mails().at(-1)!)}` })
    const before = licenceOf('free@example.com')!
    expect(before.plan).toBe('personal-free')
    expect((await places()).free.taken).toBe(1)
    await fetch(gw.base + '/reserve', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'edition=superhero&name=Free+Person&email=free@example.com&agree=1' })
    const t = /\/reserve\/confirm\?t=([A-Za-z0-9_-]{43})/.exec(mails().at(-1)!)![1]
    await fetch(gw.base + '/reserve/confirm', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `t=${t}` })
    expect((await places()).superhero.taken).toBe(2)
    expect((await send('order.created', order('ORD-3', 'free@example.com', 'super-hero'))).body?.result).toBe('licensed')
    const after = licenceOf('free@example.com')!
    expect([after.licence_id, after.plan, after.maintenance_until]).toEqual([before.licence_id, 'personal-superhero', null])
    expect((await places()).superhero.taken).toBe(2) // the reserved place, not a second one
    expect((await places()).free.taken).toBe(0) // the Free place is given back
    // buying Hero later does not take Super Hero away
    expect((await send('order.created', order('ORD-4', 'free@example.com', 'hero'))).body?.result).toBe('licensed')
    expect(licenceOf('free@example.com')!.plan).toBe('personal-superhero')
  })

  it('a full refund: back to what is still paid for (Free if nothing), and the place is free again; a partial one only tells the owner', async () => {
    expect((await places()).hero.taken).toBe(2)
    const n = mails().length
    expect((await send('order.refunded', { ...order('ORD-1', 'buyer@example.com', 'hero'), status: 'PARTIAL_REFUND' })).body?.result).toBe('partial')
    expect(licenceOf('buyer@example.com')!.plan).toBe('personal-hero')
    expect((await send('order.refunded', { ...order('ORD-1', 'buyer@example.com', 'hero'), status: 'REFUNDED' })).body?.result).toBe('refunded')
    expect(licenceOf('buyer@example.com')!.plan).toBe('personal-free')
    expect((await places()).hero.taken).toBe(1)
    expect(mails().slice(n).filter((m) => m.startsWith('To: owner@example.com'))).toHaveLength(2)
    // refunding the Hero order of a Super Hero keeps Super Hero
    expect((await send('order.refunded', { ...order('ORD-4', 'free@example.com', 'hero'), status: 'REFUNDED' })).body?.result).toBe('refunded')
    expect(licenceOf('free@example.com')!.plan).toBe('personal-superhero')
  })

  it('an unknown plan or a test event makes no licence; the owner hears about the unknown plan', async () => {
    const n = mails().length
    expect((await send('order.created', order('ORD-5', 'gold@example.com', 'gold'))).body?.result).toBe('unknown-plan')
    expect(mails().slice(n).some((m) => m.startsWith('To: owner@example.com') && m.includes('ORD-5'))).toBe(true)
    expect((await send('order.created', order('ORD-6', 'test@example.com', 'hero'), { test: true })).body?.result).toBe('test')
    expect((await send('checkout.completed', { id: 'cs_1' })).body?.result).toBe('ignored')
    expect(licenceOf('gold@example.com')).toBeNull()
    expect(licenceOf('test@example.com')).toBeNull()
  })
})
