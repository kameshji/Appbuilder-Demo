/**
 * Razorpay Standard Checkout (gateway/site/app/razorpay.php) under PHP's own web server, with Razorpay's API played
 * by a small server of the test: the order, the page that opens the payment window (the key id in it, never the
 * secret), the signature check, capture, the licence with its mail, test mode sells only to listed addresses, the
 * webhook (a late payment, a refund). Mail is written to files. Skipped without php.
 */
import { spawnSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('razorpay.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const KEY_ID = 'rzp_test_' + randomBytes(7).toString('hex')
const KEY_SECRET = randomBytes(12).toString('hex')
const HOOK_SECRET = randomBytes(12).toString('hex')
const mailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-rzp-mail-'))
let gw: TestGateway
let api: http.Server

/** what the played Razorpay knows and was asked */
const rzp = { orders: [] as { id: string; amount: number; currency: string; receipt: string; auth: string }[], payments: new Map<string, { id: string; order_id: string; amount: number; currency: string; status: string }>(), captures: [] as string[], refuse: false }

const mails = () => fs.readdirSync(mailDir).sort().map((f) => fs.readFileSync(path.join(mailDir, f), 'utf8'))
const sql = (q: string): Record<string, unknown>[] => JSON.parse(spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); echo json_encode($p->query($argv[2])->fetchAll(PDO::FETCH_ASSOC));', gw.databaseFile, q], { encoding: 'utf8' }).stdout || '[]')
const form = (url: string, fields: Record<string, string>) => fetch(gw.base + url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' })
const planOf = (email: string) => (sql(`SELECT l.plan FROM lic_signups s JOIN lic_licences l ON l.licence_id = s.licence_id WHERE s.email = '${email}'`)[0]?.plan ?? null) as string | null
const sign = (orderId: string, paymentId: string, secret = KEY_SECRET) => createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex')

/** the form sent: the order the pay page carries */
async function start(email: string, edition = 'hero') {
  const r = await form('/buy', { edition, name: 'Asha Verma', email, agree: '1', website: '' })
  const html = await r.text()
  return { status: r.status, html, csp: r.headers.get('content-security-policy') ?? '', orderId: /"order_id":"(order_[A-Za-z0-9]+)"/.exec(html)?.[1] ?? '' }
}
/** the buyer paid in Razorpay's window: the payment Razorpay now knows */
function pay(orderId: string, status = 'captured', amount?: number) {
  const o = rzp.orders.find((x) => x.id === orderId)!
  const p = { id: 'pay_' + randomBytes(7).toString('hex'), order_id: orderId, amount: amount ?? o.amount, currency: o.currency, status }
  rzp.payments.set(p.id, p)
  return p
}
const verify = (orderId: string, paymentId: string, signature: string) => form('/buy/verify', { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature })
async function hook(event: object, o: { secret?: string; id?: string } = {}) {
  const body = JSON.stringify(event)
  const r = await fetch(gw.base + '/v1/razorpay/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': createHmac('sha256', o.secret ?? HOOK_SECRET).update(body).digest('hex'), 'x-razorpay-event-id': o.id ?? randomBytes(8).toString('hex') }, body })
  return { status: r.status, body: await r.json().catch(() => null) as { result?: string; duplicate?: boolean } | null }
}

describe.skipIf(!havePhp)('Razorpay checkout (PHP)', () => {
  beforeAll(async () => {
    api = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c)).on('end', () => {
        const send = (code: number, o: object) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)) }
        const auth = Buffer.from((req.headers.authorization ?? '').replace('Basic ', ''), 'base64').toString()
        if (rzp.refuse || auth !== `${KEY_ID}:${KEY_SECRET}`) return send(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' } })
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
        let m
        if (req.method === 'POST' && req.url === '/v1/orders') {
          const o = { id: 'order_' + randomBytes(7).toString('hex'), amount: body.amount, currency: body.currency, receipt: body.receipt, auth }
          rzp.orders.push(o)
          return send(200, { id: o.id, entity: 'order', amount: o.amount, currency: o.currency, receipt: o.receipt, status: 'created' })
        }
        if (req.method === 'GET' && (m = /^\/v1\/payments\/(pay_\w+)$/.exec(req.url ?? ''))) { const p = rzp.payments.get(m[1]); return p ? send(200, p) : send(400, { error: { description: 'no such payment' } }) }
        if (req.method === 'POST' && (m = /^\/v1\/payments\/(pay_\w+)\/capture$/.exec(req.url ?? ''))) { const p = rzp.payments.get(m[1])!; p.status = 'captured'; rzp.captures.push(p.id); return send(200, p) }
        send(404, {})
      })
    })
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r))
    gw = await startTestGateway([
      `'signup' => true`, `'mail_transport' => 'file:${mailDir.replace(/\\/g, '/')}'`, `'licence_signing_seed' => '${randomBytes(32).toString('base64')}'`,
      `'sales_email' => 'owner@example.com'`, `'site_origin' => 'https://site.example'`, `'cap_hero' => 3`, `'cap_superhero' => 2`, `'buy_rate_address' => 100`,
      `'razorpay_key_id' => '${KEY_ID}'`, `'razorpay_key_secret' => '${KEY_SECRET}'`, `'razorpay_webhook_secret' => '${HOOK_SECRET}'`,
      `'razorpay_api' => 'http://127.0.0.1:${(api.address() as AddressInfo).port}'`, `'razorpay_test_allow' => ['buyer@example.com', 'late@example.com', 'auth@example.com', 'cheap@example.com']`,
    ], { licencePublicKey: '' })
  })
  afterAll(() => { gw?.stop(); api?.close(); fs.rmSync(mailDir, { recursive: true, force: true }) })

  it('the form, and what it refuses: no agreement, an unknown edition; with test keys only listed addresses', async () => {
    const page = await (await fetch(gw.base + '/buy?edition=superhero')).text()
    expect(page).toContain('Buy PA Studio Super Hero')
    expect(page).toContain('69.99 USD')
    expect(page).toContain('Test mode')
    expect((await fetch(gw.base + '/buy?edition=gold')).status).toBe(404)
    expect(await (await form('/buy', { edition: 'hero', name: 'A', email: 'buyer@example.com' })).text()).toContain('agree to the terms')
    expect((await start('stranger@example.com')).status).toBe(403)
    expect(rzp.orders).toHaveLength(0)
  })

  it('an order is made at Razorpay for the price; the page opens its window with the key id and never the secret', async () => {
    const s = await start('Buyer@Example.com')
    expect(s.status).toBe(200)
    expect(rzp.orders.at(-1)).toMatchObject({ id: s.orderId, amount: 2999, currency: 'USD', auth: `${KEY_ID}:${KEY_SECRET}` })
    expect(s.html).toContain('https://checkout.razorpay.com/v1/checkout.js')
    expect(s.html).toContain(`"key":"${KEY_ID}"`)
    expect(s.html).not.toContain(KEY_SECRET)
    expect(s.html).toContain('"email":"buyer@example.com"')
    const nonce = /script-src 'nonce-([\w-]+)' https:\/\/checkout\.razorpay\.com;/.exec(s.csp)?.[1]
    expect(nonce).toBeTruthy()
    expect(s.html.split(`nonce="${nonce}"`).length).toBe(3) // Razorpay's script and the one block of this page
    expect(s.csp).toContain("frame-src https://api.razorpay.com")
  })

  it('a wrong signature, or one made with another secret, unlocks nothing', async () => {
    const s = await start('buyer@example.com')
    const p = pay(s.orderId)
    const n = mails().length
    expect((await verify(s.orderId, p.id, 'f'.repeat(64))).status).toBe(400)
    expect((await verify(s.orderId, p.id, sign(s.orderId, p.id, 'another secret'))).status).toBe(400)
    expect((await verify(s.orderId, 'pay_other', sign(s.orderId, p.id))).status).toBe(400)
    expect((await form('/buy/verify', { razorpay_order_id: s.orderId })).status).toBe(400)
    expect(planOf('buyer@example.com')).toBeNull()
    expect(mails().length).toBe(n)
  })

  it('the right signature and a captured payment: the licence, the founding place, the mails; sent again changes nothing', async () => {
    const s = await start('buyer@example.com')
    const p = pay(s.orderId)
    const n = mails().length
    const r = await verify(s.orderId, p.id, sign(s.orderId, p.id))
    expect(r.status).toBe(200)
    expect(await r.text()).toContain('Your payment is confirmed')
    expect(planOf('buyer@example.com')).toBe('personal-hero')
    const sent = mails().slice(n)
    expect(sent.some((m) => m.startsWith('To: buyer@example.com') && m.includes('Your PA Studio Hero licence') && /\/signup\/confirm\?t=/.test(m))).toBe(true)
    expect(sent.some((m) => m.startsWith('To: owner@example.com') && m.includes(`Razorpay order ${s.orderId}`) && m.includes('29.99 USD'))).toBe(true)
    expect((await (await fetch(gw.base + '/v1/places')).json()).places.hero.taken).toBe(1)
    expect((await verify(s.orderId, p.id, sign(s.orderId, p.id))).status).toBe(200)
    expect(mails().length).toBe(n + 2)
    expect(sql('SELECT * FROM lic_orders')).toHaveLength(1)
  })

  it('a payment only authorized is captured first; one for another amount gives no licence', async () => {
    const a = await start('auth@example.com', 'superhero')
    const p = pay(a.orderId, 'authorized')
    expect((await verify(a.orderId, p.id, sign(a.orderId, p.id))).status).toBe(200)
    expect(rzp.captures).toContain(p.id)
    expect(planOf('auth@example.com')).toBe('personal-superhero')
    const c = await start('cheap@example.com', 'superhero')
    const low = pay(c.orderId, 'captured', 100)
    expect((await verify(c.orderId, low.id, sign(c.orderId, low.id))).status).toBe(202)
    expect(planOf('cheap@example.com')).toBeNull()
  })

  it('the webhook: a buyer who never came back still gets the licence; a full refund goes back to Free; each event once; unsigned refused', async () => {
    const s = await start('late@example.com')
    const p = pay(s.orderId)
    const paid = { event: 'order.paid', payload: { order: { entity: { id: s.orderId } }, payment: { entity: { ...p } } } }
    expect((await hook(paid, { secret: 'wrong' })).status).toBe(400)
    expect(planOf('late@example.com')).toBeNull()
    const first = await hook(paid, { id: 'evt1' })
    expect([first.status, first.body?.result]).toEqual([200, 'licensed'])
    expect(planOf('late@example.com')).toBe('personal-hero')
    expect((await hook(paid, { id: 'evt1' })).body).toMatchObject({ duplicate: true })
    const refund = (amount: number, refunded: number) => ({ event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_1', payment_id: p.id, amount } }, payment: { entity: { ...p, amount_refunded: refunded } } } })
    expect((await hook(refund(1000, 1000))).body?.result).toBe('partial')
    expect(planOf('late@example.com')).toBe('personal-hero')
    expect((await hook(refund(1999, 2999))).body?.result).toBe('refunded')
    expect(planOf('late@example.com')).toBe('personal-free')
  })

  it('Razorpay refusing the key: the buyer sees a plain message, nothing is stored', async () => {
    rzp.refuse = true
    const n = sql('SELECT * FROM lic_rzp_orders').length
    const s = await start('buyer@example.com')
    rzp.refuse = false
    expect(s.status).toBe(503)
    expect(s.html).toContain('Payments are not available')
    expect(sql('SELECT * FROM lic_rzp_orders')).toHaveLength(n)
  })
})
