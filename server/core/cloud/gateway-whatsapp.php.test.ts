/**
 * The gateway's WhatsApp Business part (gateway/site/app/whatsapp.php) against a played Meta Graph API: Meta's webhook
 * (handshake, signature, routing to the licence, account_update), Embedded Signup's code exchange and subscription, the
 * PIN registration, sending with the user's own token, the queue the computer collects.
 * The shapes the played Meta answers with are those of Meta's documentation (December 2026), see
 * docs/plan/whatsapp-cloud-api.md, section 14.
 */
import { createHmac, randomBytes } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { code, gatewayKit, havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('gateway-whatsapp.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

// test values only: made here, for this run
const APP_ID = '1000000000000001'
const APP_SECRET = randomBytes(16).toString('hex')
const VERIFY = 'verify-' + randomBytes(8).toString('hex')
const TOKEN_KEY = randomBytes(32).toString('base64')
const WABA = '200000000000002'
const PHONE = '100000000000001'
const PARTNER_BUSINESS = '300000000000003'

let gw: TestGateway
let meta: http.Server
/** what the played Meta was asked, and the business token it issued */
const asked: { method: string; path: string; query: URLSearchParams; auth: string; body: any }[] = []
let issued = ''

const kit = gatewayKit(() => gw)
const sign = (body: string, secret = APP_SECRET) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')
async function hook(payload: object, o: { secret?: string; raw?: string } = {}) {
  const body = o.raw ?? JSON.stringify(payload)
  const r = await fetch(gw.base + '/v1/wa/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sign(body, o.secret) }, body })
  return { status: r.status, data: await r.json().catch(() => null) as any }
}
const inbound = (phoneId: string, text: string, waba = WABA) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: waba, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550001111', phone_number_id: phoneId }, contacts: [{ profile: { name: 'Ramesh Test' }, wa_id: '919000000002' }], messages: [{ from: '919000000002', id: 'wamid.' + randomBytes(6).toString('hex'), timestamp: '1766000000', type: 'text', text: { body: text } }] } }] }],
})
/** Meta's own account_update sample: entry.id is the partner's business, the customer's account is in waba_info */
const partnerAdded = (waba: string) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: PARTNER_BUSINESS, time: 1744823932, changes: [{ field: 'account_update', value: { event: 'PARTNER_ADDED', waba_info: { waba_id: waba, owner_business_id: '400000000000004', solution_id: '500000000000005', solution_partner_business_ids: [PARTNER_BUSINESS] } } }] }],
})

describe.skipIf(!havePhp)('WhatsApp Business through the gateway (PHP)', () => {
  beforeAll(async () => {
    meta = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c)).on('end', () => {
        const u = new URL(req.url ?? '/', 'http://meta.test')
        const text = Buffer.concat(chunks).toString('utf8')
        const auth = String(req.headers.authorization ?? '')
        asked.push({ method: req.method ?? '', path: u.pathname, query: u.searchParams, auth, body: text ? JSON.parse(text) : null })
        const send = (status: number, o: object) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)) }
        const p = u.pathname.replace(/^\/v\d+\.\d+/, '')
        if (p === '/oauth/access_token') {
          if (u.searchParams.get('client_id') !== APP_ID || u.searchParams.get('client_secret') !== APP_SECRET || u.searchParams.get('code') !== 'good-code') return send(400, { error: { message: 'Invalid verification code format.', type: 'OAuthException', code: 100, error_subcode: 36007 } })
          issued = 'EAAB' + randomBytes(12).toString('hex')
          return send(200, { access_token: issued, token_type: 'bearer' })
        }
        if (auth !== `Bearer ${issued}`) return send(401, { error: { message: 'Invalid OAuth access token.', type: 'OAuthException', code: 190 } })
        if (p === `/${WABA}/phone_numbers` && req.method === 'GET') return send(200, { data: [{ verified_name: 'Asha Stores', code_verification_status: 'VERIFIED', display_phone_number: '+1 555-000-1111', quality_rating: 'GREEN', platform_type: 'CLOUD_API', id: PHONE }], paging: { cursors: { before: 'a', after: 'b' } } })
        if (p === `/${WABA}/subscribed_apps`) return send(200, { success: true })
        if (p === `/${PHONE}/register` && req.method === 'POST') return send(200, { success: true })
        if (p === `/${PHONE}` && req.method === 'GET') return send(200, { display_phone_number: '+1 555-000-1111', verified_name: 'Asha Stores', quality_rating: 'YELLOW', whatsapp_business_manager_messaging_limit: 'TIER_2K', id: PHONE })
        if (p === `/${PHONE}/messages` && req.method === 'POST') {
          const b = JSON.parse(text)
          if (b.to === '910000000000') return send(400, { error: { message: '(#131030) Recipient phone number not in allowed list +91 0000', type: 'OAuthException', code: 131030, error_user_title: 'Recipient not in allowed list' } })
          return send(200, { messaging_product: 'whatsapp', contacts: [{ input: b.to, wa_id: b.to }], messages: [{ id: 'wamid.' + randomBytes(8).toString('hex') }] })
        }
        if (p === `/${WABA}/message_templates`) return send(200, { data: [{ name: 'payment_reminder', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello {{1}}, {{2}} is due.' }], id: '1' }], paging: { cursors: { before: 'a', after: 'b' } } })
        send(404, { error: { message: 'Unknown path', code: 803 } })
      })
    })
    await new Promise<void>((r) => meta.listen(0, '127.0.0.1', () => r()))
    const metaBase = `http://127.0.0.1:${(meta.address() as AddressInfo).port}`
    gw = await startTestGateway([
      `'wa_enabled' => true`, `'wa_app_id' => '${APP_ID}'`, `'wa_app_secret' => '${APP_SECRET}'`, `'wa_verify_token' => '${VERIFY}'`, `'wa_config_id' => '600000000000006'`,
      `'wa_token_key' => '${TOKEN_KEY}'`, `'wa_graph' => '${metaBase}'`, `'wa_dev_links' => ['700000000000007' => 'lic_platform0099']`,
    ])
  }, 30_000)
  afterAll(() => { gw?.stop(); meta?.close() })

  it('answers Meta\'s handshake only with the verify token', async () => {
    const q = (token: string) => fetch(`${gw.base}/v1/wa/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=1158201444`)
    const ok = await q(VERIFY)
    expect(ok.status).toBe(200)
    expect(await ok.text()).toBe('1158201444')
    expect((await q('wrong')).status).toBe(403)
  })

  it('connects a number: code exchanged here, app subscribed, token kept sealed, PIN registers it', async () => {
    const { pc } = await kit.computer('personal-hero')
    const c = await kit.send(pc, 'POST', '/v1/wa/connect', {})
    expect(code(c)).toBe('200 ok')
    const state = new URL(c.data.url.replace(gw.audience, gw.base)).searchParams.get('state')!
    const page = await fetch(`${gw.base}/wa/signup?state=${state}`)
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('WA_EMBEDDED_SIGNUP')
    expect(html).toContain(APP_ID)
    expect(html).not.toContain(APP_SECRET)
    expect(page.headers.get('content-security-policy')).toContain('connect.facebook.net')

    const finish = (b: object) => fetch(gw.base + '/wa/signup/finish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, data: await r.json() as any }))
    const done = await finish({ state, code: 'good-code', wabaId: WABA, phoneNumberId: PHONE, businessId: '400000000000004' })
    expect(done).toEqual({ status: 200, data: { connected: true, needsPin: true } })
    const exchange = asked.find((a) => a.path.endsWith('/oauth/access_token'))!
    expect(exchange.query.get('client_secret')).toBe(APP_SECRET)
    expect(asked.some((a) => a.method === 'POST' && a.path.endsWith(`/${WABA}/subscribed_apps`) && a.auth === `Bearer ${issued}`)).toBe(true)
    // the state is good once; the token is never stored in clear
    expect((await finish({ state, code: 'good-code', wabaId: WABA, phoneNumberId: PHONE })).status).toBe(410)
    const stored = kit.sql('SELECT token_sealed, status FROM gwa_accounts')
    expect(stored).not.toContain(issued)
    expect(stored).toContain('needs_pin')

    const acc = await kit.send(pc, 'GET', '/v1/wa/account')
    expect(acc.data.account).toMatchObject({ status: 'needs_pin', phoneNumberId: PHONE, wabaId: WABA, displayNumber: '+1 555-000-1111', verifiedName: 'Asha Stores', quality: 'GREEN' })
    expect(code(await kit.send(pc, 'POST', '/v1/wa/send', { to: '919000000002', text: 'Hello' }))).toBe('409 needs_pin')
    expect(code(await kit.send(pc, 'POST', '/v1/wa/register', { pin: '12345' }))).toBe('400 bad_request')
    const reg = await kit.send(pc, 'POST', '/v1/wa/register', { pin: '123456' })
    expect(reg.data.account.status).toBe('connected')
    expect(asked.find((a) => a.path.endsWith(`/${PHONE}/register`))!.body).toEqual({ messaging_product: 'whatsapp', pin: '123456' })
    expect(kit.sql('SELECT * FROM gwa_accounts')).not.toContain('123456')

    // the queue: Meta's deliveries for this number, and the partner event for its account
    expect((await hook(inbound(PHONE, 'Payment kal karunga'), { secret: 'wrong' })).status).toBe(401)
    const body = JSON.stringify(inbound(PHONE, 'Payment kal karunga'))
    const first = await hook({}, { raw: body })
    expect(first.data).toMatchObject({ ok: true, queued: 1, unrouted: 0 })
    expect((await hook({}, { raw: body })).data).toMatchObject({ ok: true, duplicate: true })
    expect((await hook(inbound('999999999999999', 'not ours', '999999999999990'))).data).toMatchObject({ queued: 0, unrouted: 1 })
    expect((await hook(partnerAdded(WABA))).data).toMatchObject({ queued: 1, partners: 1 })
    const inbox = await kit.send(pc, 'GET', '/v1/wa/inbox')
    expect(inbox.data.items.map((i: any) => i.field)).toEqual(['messages', 'account_update'])
    expect(inbox.data.items[0].value.messages[0].text.body).toBe('Payment kal karunga')
    const ack = await kit.send(pc, 'POST', '/v1/wa/inbox/ack', { upTo: inbox.data.items[1].seq })
    expect(ack.data.removed).toBe(2)
    expect((await kit.send(pc, 'GET', '/v1/wa/inbox')).data.items).toEqual([])

    // sending with the user's own token
    const sent = await kit.send(pc, 'POST', '/v1/wa/send', { to: '919000000002', text: 'Thank you' })
    expect(code(sent)).toBe('200 ok')
    expect(sent.data.id).toMatch(/^wamid\./)
    const m = asked.filter((a) => a.path.endsWith(`/${PHONE}/messages`)).at(-1)!
    expect(m.auth).toBe(`Bearer ${issued}`)
    expect(m.body).toEqual({ messaging_product: 'whatsapp', recipient_type: 'individual', to: '919000000002', type: 'text', text: { preview_url: false, body: 'Thank you' } })
    const t = await kit.send(pc, 'POST', '/v1/wa/send', { to: '919000000002', template: { name: 'payment_reminder', language: 'en', body: ['Ramesh', 'Rs 500'] } })
    expect(code(t)).toBe('200 ok')
    expect(asked.filter((a) => a.path.endsWith(`/${PHONE}/messages`)).at(-1)!.body.template).toEqual({ name: 'payment_reminder', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ramesh' }, { type: 'text', text: 'Rs 500' }] }] })
    // Meta's refusal reaches the computer as a code and title, not Meta's message (it can quote the number)
    const refused = await kit.send(pc, 'POST', '/v1/wa/send', { to: '910000000000', text: 'x' })
    expect(code(refused)).toBe('422 meta_131030')
    expect(refused.data.error.message).toContain('Recipient not in allowed list')
    expect(refused.data.error.message).not.toContain('+91 0000')

    const tpl = await kit.send(pc, 'GET', '/v1/wa/templates')
    expect(tpl.data.data[0]).toMatchObject({ name: 'payment_reminder', status: 'APPROVED', category: 'UTILITY' })
    const fresh = await kit.send(pc, 'GET', '/v1/wa/account?refresh=1')
    expect(fresh.data.account).toMatchObject({ quality: 'YELLOW', messagingLimit: 'TIER_2K' })

    // another PA Studio cannot take the same number
    const other = await kit.computer('personal-hero')
    const s2 = new URL((await kit.send(other.pc, 'POST', '/v1/wa/connect', {})).data.url).searchParams.get('state')!
    expect((await finish({ state: s2, code: 'good-code', wabaId: WABA, phoneNumberId: PHONE })).status).toBe(409)

    // forgetting: the app is unsubscribed, nothing is kept
    const gone = await kit.send(pc, 'DELETE', '/v1/wa/account')
    expect(gone.data.account).toEqual({ status: 'none' })
    expect(asked.some((a) => a.method === 'DELETE' && a.path.endsWith(`/${WABA}/subscribed_apps`))).toBe(true)
    expect(Number(JSON.parse(kit.sql('SELECT COUNT(*) FROM gwa_accounts'))[0][0])).toBe(0)
  }, 60_000)

  it('refuses licences without the cloud plan', async () => {
    const { pc } = await kit.computer('personal-free')
    expect(code(await kit.send(pc, 'POST', '/v1/wa/connect', {}))).toBe('403 edition_required')
  })

  it('takes a delivery for Meta\'s test number linked by hand (developer mode)', async () => {
    expect((await hook(inbound('800000000000008', 'test', '700000000000070'))).data).toMatchObject({ queued: 0, unrouted: 1 })
    expect((await hook(inbound('800000000000008', 'dev hello', '700000000000007'))).data).toMatchObject({ queued: 1 })
    expect(kit.sql("SELECT licence_id FROM gwa_inbox WHERE licence_id = 'lic_platform0099'")).toContain('lic_platform0099')
  })
})

// held back until the owner releases it (18 Dec 2026): without 'wa_enabled' => true every WhatsApp call is unknown
describe.skipIf(!havePhp)('gateway: WhatsApp Business switched off', () => {
  let off: TestGateway
  const offKit = gatewayKit(() => off)
  beforeAll(async () => {
    off = await startTestGateway([`'wa_app_id' => '${APP_ID}'`, `'wa_app_secret' => '${APP_SECRET}'`, `'wa_verify_token' => '${VERIFY}'`, `'wa_config_id' => '600000000000006'`, `'wa_token_key' => '${TOKEN_KEY}'`])
  }, 30_000)
  afterAll(() => off?.stop())

  it('answers 404 to Meta, the sign-up page and the computer', async () => {
    expect((await fetch(`${off.base}/v1/wa/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1`)).status).toBe(404)
    expect((await fetch(`${off.base}/v1/wa/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sign('{}') }, body: '{}' })).status).toBe(404)
    expect((await fetch(`${off.base}/wa/signup?state=x`)).status).toBe(404)
    const { pc } = await offKit.computer('personal-hero')
    expect(code(await offKit.send(pc, 'POST', '/v1/wa/connect', {}))).toBe('404 not_found')
  })
})
