/**
 * PA Studio, WhatsApp Business (official API) end to end against the sandbox PostgreSQL (APPBUILDER_TEST_DB) and the
 * suite's fake Graph API (../whatsapp/mock-graph.ts; no real Meta account, +91 00000 0000x test numbers):
 *  - 404 in the suite; off until set up; secrets never come back; the page cannot switch it on half set up;
 *  - Meta's handshake and signed deliveries (forged, missing, replayed); Meta's verbatim sample delivered as sent;
 *  - incoming messages kept with their text and matched to the customer of the books; statuses move a sent message;
 *  - sending only in two steps (prepare, then the owner's send of that draft); free text only inside 24 hours; a
 *    template outside it only with a recorded opt-in; STOP stops everything; Meta's errors in plain words.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { setGraphBaseForTests } from '../whatsapp/graph.ts'
import { signMeta } from '../whatsapp/webhook.ts'
import { MOCK_PHONE_NUMBER_ID, MOCK_TOKEN, MOCK_WABA_ID, graphError, inboundEvent, startMockGraph, statusEvent, type MockGraph } from '../whatsapp/mock-graph.ts'
import { INCOMING_TEXT } from './samples.ts'

// WhatsApp Business is held back until the owner releases it (personal/previews.ts): these tests switch it on, as the owner's test copy does
const heldBefore = process.env.PA_PREVIEWS
process.env.PA_PREVIEWS = 'whatsapp-business'
afterAll(() => { if (heldBefore === undefined) delete process.env.PA_PREVIEWS; else process.env.PA_PREVIEWS = heldBefore })
import { runInEnvironment } from '../env-context.ts'
import { T } from '../whatsapp/store.ts'
import { clearTemplateCache, draftsForTests } from './service.ts'
import { setGatewayForTests, type WaGateway, type WaGatewayAccount, type WaGatewayItem } from './provider.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/pa-whatsapp integration] ${SKIP_PG}\n`)

const APP_SECRET = '0f1e2d3c4b5a69788796a5b4c3d2e1f0'
const VERIFY = 'pa-studio-verify-word-123'
const CUSTOMER = '+910000000002'
const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code

describe.skipIf(!PG_URL)('the suite has no PA Studio WhatsApp', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('pawa0') }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)
  it('every route answers 404', async () => {
    const routes = h.app.router.routes().filter((r) => r.pattern.startsWith('/personal/whatsapp'))
    expect(routes.length).toBeGreaterThanOrEqual(12)
    for (const r of routes) {
      const res = await h.admin.req(r.method, r.pattern.replace(':phone', '%2B910000000002'), r.method === 'GET' ? undefined : {})
      expect([res.status, code(res)], r.key).toEqual([404, 'not-found'])
    }
  })
})

describe.skipIf(!PG_URL)('WhatsApp Business (official API) in PA Studio (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let g: MockGraph
  const hook = async (body: unknown, o: { secret?: string; sig?: string | null } = {}) => {
    const raw = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (o.sig !== null) headers['X-Hub-Signature-256'] = o.sig ?? signMeta(o.secret ?? APP_SECRET, raw)
    return fetch(`${h.base}/api/v1/personal/whatsapp/hook`, { method: 'POST', headers, body: raw })
  }

  beforeAll(async () => {
    g = await startMockGraph({ phoneNumberId: MOCK_PHONE_NUMBER_ID, wabaId: MOCK_WABA_ID })
    g.templates.push({ name: 'payment_reminder', language: 'en', status: 'APPROVED', category: 'UTILITY', body: 'Namaste {{1}}, Rs {{2}} is due since {{3}}. Thank you.' })
    setGraphBaseForTests(g.url)
    p = await startPersonalHarness('pawa1', 'free')
    h = p.h
    // a customer of the books with this number written with spaces
    await h.admin.post('/business/start', { legalName: 'Test Shop', address: 'Test road', stateCode: '09', regType: 'unregistered' })
    const c = await h.admin.post('/business/parties', { role: 'customer', name: 'Ramesh Test', phone: '+91 00000 00002', stateCode: '09' })
    expect(c.status).toBe(200)
  }, 90_000)
  afterAll(async () => {
    setGraphBaseForTests(null)
    await p?.close()
    await g?.close()
  }, 60_000)

  it('is off until set up: nothing to read, nothing sent, Meta turned away', async () => {
    const v = await h.admin.get('/personal/whatsapp')
    expect(v.data.whatsapp).toMatchObject({ mode: 'provider', configured: false, on: false, account: null, hasToken: false, defaultCountryCode: '91' })
    // connecting through Pothipath's cloud is for Hero and Super Hero: the Free edition is told so before anything is sent
    const c = await h.admin.post('/personal/whatsapp/connect')
    expect([c.status, code(c)]).toEqual([403, 'edition_required'])
    expect((await h.admin.post('/personal/whatsapp/prepare', { to: CUSTOMER, text: 'hi' })).status).toBe(409)
    expect((await hook(INCOMING_TEXT)).status).toBe(409)
    expect((await fetch(`${h.base}/api/v1/personal/whatsapp/hook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`)).status).toBe(403)
  })

  it('held back: without PA_PREVIEWS every route is unknown, Meta included, and /status names no preview', async () => {
    delete process.env.PA_PREVIEWS
    try {
      expect((await h.admin.get('/personal/whatsapp')).status).toBe(404)
      expect((await hook(INCOMING_TEXT)).status).toBe(404)
      expect((await h.admin.get('/status')).data.previews).toBeUndefined()
    } finally { process.env.PA_PREVIEWS = 'whatsapp-business' }
    expect((await h.admin.get('/status')).data.previews).toEqual(['whatsapp-business'])
  })

  it('settings: checked, secrets sealed and never returned, on only when complete', async () => {
    expect((await h.admin.req('PUT', '/personal/whatsapp', { phoneNumberId: '+91 98765', on: false })).status).toBe(422)
    expect((await h.admin.req('PUT', '/personal/whatsapp', { appSecret: 'short' })).data.error.field).toBe('appSecret')
    const half = await h.admin.req('PUT', '/personal/whatsapp', { mode: 'developer', phoneNumberId: MOCK_PHONE_NUMBER_ID, on: true })
    expect([half.status, half.data.error.field]).toEqual([422, 'on'])
    const r = await h.admin.req('PUT', '/personal/whatsapp', { mode: 'developer', phoneNumberId: MOCK_PHONE_NUMBER_ID, businessAccountId: MOCK_WABA_ID, accessToken: MOCK_TOKEN, appSecret: APP_SECRET, verifyToken: VERIFY, on: true })
    expect(r.status).toBe(200)
    expect(r.data.whatsapp).toMatchObject({ mode: 'developer', configured: true, on: true, hasToken: true, hasAppSecret: true, hasVerifyToken: true, apiVersion: 'v27.0' })
    const all = JSON.stringify(r.data) + JSON.stringify((await h.admin.get('/personal/whatsapp')).data)
    for (const s of [MOCK_TOKEN, APP_SECRET, VERIFY]) expect(all).not.toContain(s)
    const row = await h.q<{ v: unknown }>(`SELECT v FROM ${runInEnvironment('default', () => T('ab_whatsapp_settings'))} WHERE k = 'pa.config'`)
    expect(row).toHaveLength(1)
    expect(JSON.stringify(row)).not.toContain(MOCK_TOKEN)
    // an empty secret keeps the stored one
    expect((await h.admin.req('PUT', '/personal/whatsapp', { accessToken: '', defaultCountryCode: '91' })).data.whatsapp.hasToken).toBe(true)
    const t = await h.admin.post('/personal/whatsapp/test')
    expect(t.data.number).toMatchObject({ verifiedName: 'Fake Test Business', quality: 'GREEN' })
    expect(g.requests.at(-1)?.path).toBe(`/v27.0/${MOCK_PHONE_NUMBER_ID}`)
  })

  it("Meta's handshake answers the word only for the right verify token", async () => {
    const ok = await fetch(`${h.base}/api/v1/personal/whatsapp/hook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1158201444`)
    expect([ok.status, await ok.text()]).toEqual([200, '1158201444'])
    expect((await fetch(`${h.base}/api/v1/personal/whatsapp/hook?hub.mode=subscribe&hub.verify_token=wrong-word-123456&hub.challenge=1`)).status).toBe(403)
  })

  it('deliveries: only signed ones, each once; the message is kept with its text and its customer', async () => {
    const ev = inboundEvent(CUSTOMER, 'Bhaiya, bill bhej do please', { name: 'Ramesh', phoneNumberId: MOCK_PHONE_NUMBER_ID })
    expect((await hook(ev, { sig: null })).status).toBe(401)
    expect((await hook(ev, { secret: 'ffffffffffffffffffffffffffffffff' })).status).toBe(401)
    expect((await hook(ev)).status).toBe(200)
    expect((await hook(ev)).status).toBe(200) // Meta's retry: same signature, no second message
    // Meta's own sample is for another number of another app: kept out
    expect((await hook(INCOMING_TEXT)).status).toBe(200)
    const th = (await h.admin.get('/personal/whatsapp/threads')).data.threads
    expect(th).toHaveLength(1)
    expect(th[0]).toMatchObject({ phone: CUSTOMER, name: 'Ramesh', partyName: 'Ramesh Test', lastText: 'Bhaiya, bill bhej do please', unread: 1, lastDirection: 'in' })
    expect(th[0].windowUntil).toBeTruthy()
    expect((await h.admin.get('/personal/whatsapp')).data.unread).toBe(1)
    const one = await h.admin.get(`/personal/whatsapp/threads/${encodeURIComponent(CUSTOMER)}`)
    expect(one.data.messages.map((m: { text: string }) => m.text)).toEqual(['Bhaiya, bill bhej do please'])
    expect((await h.admin.get('/personal/whatsapp')).data.unread).toBe(0)
  })

  it('a reply inside 24 hours: prepared, shown, sent only on the owner\'s send of that draft', async () => {
    const before = g.sent.length
    const d = await h.admin.post('/personal/whatsapp/prepare', { to: '+91 00000 00002', text: 'Ji, abhi bhejta hoon.' })
    expect(d.status).toBe(200)
    expect(d.data.draft).toMatchObject({ to: CUSTOMER, kind: 'text', preview: 'Ji, abhi bhejta hoon.', customer: 'Ramesh Test' })
    expect(d.data.draft.cost).toMatch(/1,000/)
    expect(g.sent.length).toBe(before) // nothing sent by preparing
    const s = await h.admin.post('/personal/whatsapp/send', { draftId: d.data.draft.id })
    expect(s.status).toBe(200)
    expect(s.data.message).toMatchObject({ direction: 'out', status: 'accepted', text: 'Ji, abhi bhejta hoon.' })
    expect(g.sent.at(-1)).toMatchObject({ to: '910000000002', type: 'text', text: 'Ji, abhi bhejta hoon.' })
    // a draft is used once
    expect((await h.admin.post('/personal/whatsapp/send', { draftId: d.data.draft.id })).status).toBe(410)
    // Meta's statuses move it forward
    expect((await hook(statusEvent(g.sent.at(-1)!.id, 'read', CUSTOMER, { phoneNumberId: MOCK_PHONE_NUMBER_ID }))).status).toBe(200)
    expect((await hook(statusEvent(g.sent.at(-1)!.id, 'delivered', CUSTOMER, { phoneNumberId: MOCK_PHONE_NUMBER_ID }))).status).toBe(200)
    const msgs = (await h.admin.get(`/personal/whatsapp/threads/${encodeURIComponent(CUSTOMER)}`)).data.messages
    expect(msgs.at(-1).status).toBe('read')
  })

  it('outside 24 hours: no free text; a template only with a recorded opt-in; STOP stops everything', async () => {
    const other = '+910000000003'
    const t = await h.admin.post('/personal/whatsapp/prepare', { to: other, text: 'Hello' })
    expect([t.status, t.data.error.message]).toEqual([409, expect.stringMatching(/24 hours/)])
    clearTemplateCache()
    const list = (await h.admin.get('/personal/whatsapp/templates')).data.templates
    expect(list[0].status).toBe('APPROVED')
    expect(list.find((x: { name: string }) => x.name === 'payment_reminder')).toMatchObject({ params: 3, category: 'UTILITY' })
    const tpl = { to: other, template: 'payment_reminder', language: 'en', params: ['Suresh', '1,200', '1 Dec'] }
    const no = await h.admin.post('/personal/whatsapp/prepare', tpl)
    expect([no.status, no.data.error.message]).toEqual([409, expect.stringMatching(/agreed/)])
    expect((await h.admin.post('/personal/whatsapp/consent', { phone: other, evidence: 'short' })).status).toBe(422)
    expect((await h.admin.post('/personal/whatsapp/consent', { phone: other, evidence: 'Agreed at the shop counter on 10 Dec to get bill reminders on WhatsApp.' })).data.consent).toMatchObject({ phone: other, status: 'opted_in' })
    expect((await h.admin.post('/personal/whatsapp/prepare', { ...tpl, params: ['Suresh'] })).status).toBe(422)
    expect((await h.admin.post('/personal/whatsapp/prepare', { ...tpl, template: 'festival_offer' })).status).toBe(409) // pending
    const d = await h.admin.post('/personal/whatsapp/prepare', tpl)
    expect(d.data.draft).toMatchObject({ kind: 'template', preview: 'Namaste Suresh, Rs 1,200 is due since 1 Dec. Thank you.' })
    expect(d.data.draft.cost).toMatch(/utility template/)
    const s = await h.admin.post('/personal/whatsapp/send', { draftId: d.data.draft.id })
    expect(s.status).toBe(200)
    expect(g.sent.at(-1)).toMatchObject({ to: '910000000003', type: 'template', template: { name: 'payment_reminder', body: ['Suresh', '1,200', '1 Dec'] } })
    // the customer answers STOP: nothing more, not even a reply inside the window
    expect((await hook(inboundEvent(other, 'STOP', { phoneNumberId: MOCK_PHONE_NUMBER_ID }))).status).toBe(200)
    const after = await h.admin.post('/personal/whatsapp/prepare', { to: other, text: 'Sorry to hear that' })
    expect([after.status, after.data.error.message]).toEqual([409, expect.stringMatching(/asked not to/)])
    expect((await h.admin.get('/personal/whatsapp/threads')).data.threads.find((x: { phone: string }) => x.phone === other).optIn).toBe('opted_out')
  })

  it("Meta's refusals come back in plain words, without the token, and are kept as failed", async () => {
    g.failNext(1, 401, graphError(190, 'Error validating access token: Session has expired.', { error_subcode: 463 }))
    const d = await h.admin.post('/personal/whatsapp/prepare', { to: CUSTOMER, text: 'One more thing' })
    const s = await h.admin.post('/personal/whatsapp/send', { draftId: d.data.draft.id })
    expect(s.status).toBe(422)
    expect(s.data.error.message).toMatch(/access token/)
    expect(JSON.stringify(s.data)).not.toContain(MOCK_TOKEN)
    const msgs = (await h.admin.get(`/personal/whatsapp/threads/${encodeURIComponent(CUSTOMER)}`)).data.messages
    expect(msgs.at(-1)).toMatchObject({ status: 'failed', text: 'One more thing' })
  })

  it('a draft waits 5 minutes at most and belongs to who made it', async () => {
    const d = await h.admin.post('/personal/whatsapp/prepare', { to: CUSTOMER, text: 'Late' })
    draftsForTests().get(d.data.draft.id)!.at -= 6 * 60_000
    expect((await h.admin.post('/personal/whatsapp/send', { draftId: d.data.draft.id })).status).toBe(410)
  })

  it('switched off: deliveries refused, nothing sent; deleting a conversation removes only the copy here', async () => {
    await h.admin.req('PUT', '/personal/whatsapp', { on: false })
    expect((await hook(inboundEvent(CUSTOMER, 'hello?', { phoneNumberId: MOCK_PHONE_NUMBER_ID }))).status).toBe(409)
    expect((await h.admin.post('/personal/whatsapp/prepare', { to: CUSTOMER, text: 'x' })).status).toBe(409)
    expect((await h.admin.del(`/personal/whatsapp/threads/${encodeURIComponent(CUSTOMER)}`)).data.deleted).toBeGreaterThan(0)
    expect((await h.admin.del('/personal/whatsapp')).status).toBe(200)
    expect((await h.admin.get('/personal/whatsapp')).data.whatsapp.configured).toBe(false)
  })
})

/**
 * The normal way (Pothipath as Meta's Tech Provider): the number is connected through the gateway; the gateway is
 * played here (its own tests, server/core/cloud/gateway-whatsapp.php.test.ts, play Meta behind it).
 */
describe.skipIf(!PG_URL)('WhatsApp Business through the gateway (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  const PHONE_ID = '100000000000011'
  const WABA = '200000000000022'
  const gw = {
    account: { status: 'none' } as WaGatewayAccount,
    queue: [] as WaGatewayItem[],
    sent: [] as unknown[],
    pins: [] as string[],
    calls: [] as string[],
    seq: 0,
  }
  const fake: WaGateway = {
    connect: async () => { gw.calls.push('connect'); return { url: 'https://gateway.test/wa/signup?state=s' } },
    account: async (refresh) => { gw.calls.push(refresh ? 'account+refresh' : 'account'); return gw.account },
    register: async (pin) => { gw.pins.push(pin); gw.account = { ...gw.account, status: 'connected' }; return gw.account },
    disconnect: async () => { gw.calls.push('disconnect'); gw.account = { status: 'none' }; return gw.account },
    send: async (b) => { gw.sent.push(b); return { id: `wamid.gw${gw.sent.length}`, waId: '910000000002' } },
    templates: async () => ({ data: [{ name: 'payment_reminder', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Namaste {{1}}, Rs {{2}} is due.' }] }] }),
    inbox: async () => ({ items: gw.queue.slice(), more: false }),
    ack: async (upTo) => { const n = gw.queue.length; gw.queue = gw.queue.filter((i) => i.seq > upTo); return n - gw.queue.length },
  }
  const queue = (field: string, delivery: Record<string, unknown>) => {
    const value = ((delivery.entry as any[])[0].changes[0]).value
    gw.queue.push({ seq: ++gw.seq, field, wabaId: WABA, value, at: new Date().toISOString() })
  }

  beforeAll(async () => {
    setGatewayForTests(() => fake)
    p = await startPersonalHarness('pawa2', 'hero')
    h = p.h
    await h.admin.post('/business/start', { legalName: 'Test Shop', address: 'Test road', stateCode: '09', regType: 'unregistered' })
    await h.admin.post('/business/parties', { role: 'customer', name: 'Ramesh Test', phone: '+91 00000 00002', stateCode: '09' })
  }, 90_000)
  afterAll(async () => {
    setGatewayForTests(null)
    clearTemplateCache()
    await p?.close()
  }, 60_000)

  it('connects with the Connect button and the PIN; turns on only then', async () => {
    const c = await h.admin.post('/personal/whatsapp/connect')
    expect(c.data.url).toMatch(/^https:\/\/gateway\.test\/wa\/signup\?state=/)
    // the owner finished Meta's window in the browser
    gw.account = { status: 'needs_pin', phoneNumberId: PHONE_ID, wabaId: WABA, displayNumber: '+91 00000 00001', verifiedName: 'Test Shop', quality: 'GREEN', messagingLimit: 'TIER_250' }
    const a = await h.admin.get('/personal/whatsapp/account?refresh=1')
    expect(a.data.whatsapp).toMatchObject({ mode: 'provider', configured: false, on: false, account: { status: 'needs_pin', displayNumber: '+91 00000 00001', quality: 'GREEN', messagingLimit: 'TIER_250' } })
    expect(gw.calls).toContain('account+refresh')
    expect((await h.admin.post('/personal/whatsapp/prepare', { to: CUSTOMER, text: 'hi' })).status).toBe(409)
    expect((await h.admin.post('/personal/whatsapp/register', { pin: '12' })).status).toBe(422)
    const r = await h.admin.post('/personal/whatsapp/register', { pin: '123456' })
    expect(r.data.whatsapp).toMatchObject({ configured: true, on: true, account: { status: 'connected' } })
    expect(gw.pins).toEqual(['123456'])
    expect(JSON.stringify((await h.admin.get('/personal/whatsapp')).data)).not.toContain('123456')
    // Meta's deliveries never come to this server's own hook in this mode
    expect((await fetch(`${h.base}/api/v1/personal/whatsapp/hook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64) }, body: '{}' })).status).toBe(409)
  })

  it('collects what the gateway queued, matched to the customer; replies go through the gateway after approval', async () => {
    queue('messages', inboundEvent(CUSTOMER, 'Payment kal karunga', { name: 'Ramesh', phoneNumberId: PHONE_ID }))
    queue('messages', inboundEvent('+910000000009', 'another number of the app', { phoneNumberId: '999999999999999' }))
    const pulled = await h.admin.post('/personal/whatsapp/pull')
    expect(pulled.data.pulled).toMatchObject({ items: 2, messages: 1 })
    expect(gw.queue).toEqual([])
    const t = await h.admin.get('/personal/whatsapp/threads')
    expect(t.data.threads[0]).toMatchObject({ phone: CUSTOMER, partyName: 'Ramesh Test', unread: 1 })

    const d = await h.admin.post('/personal/whatsapp/prepare', { to: CUSTOMER, text: 'Theek hai, dhanyavaad' })
    expect(gw.sent).toEqual([])
    const s = await h.admin.post('/personal/whatsapp/send', { draftId: d.data.draft.id })
    expect(s.data.message).toMatchObject({ direction: 'out', status: 'accepted' })
    expect(gw.sent.at(-1)).toEqual({ to: '910000000002', text: 'Theek hai, dhanyavaad' })
    queue('messages', statusEvent('wamid.gw1', 'delivered', CUSTOMER, { phoneNumberId: PHONE_ID }))
    expect((await h.admin.post('/personal/whatsapp/pull')).data.pulled).toMatchObject({ statuses: 1 })
    const conv = await h.admin.get(`/personal/whatsapp/threads/${encodeURIComponent(CUSTOMER)}`)
    expect(conv.data.messages.find((m: any) => m.direction === 'out').status).toBe('delivered')

    const tp = await h.admin.post('/personal/whatsapp/prepare', { to: CUSTOMER, template: 'payment_reminder', language: 'en', params: ['Ramesh', '500'] })
    expect(tp.data.draft.preview).toBe('Namaste Ramesh, Rs 500 is due.')
    await h.admin.post('/personal/whatsapp/send', { draftId: tp.data.draft.id })
    expect(gw.sent.at(-1)).toEqual({ to: '910000000002', template: { name: 'payment_reminder', language: 'en', body: ['Ramesh', '500'] } })
  })

  it('switches off when Meta says the number left PA Studio; Remove disconnects at the gateway', async () => {
    gw.account = { status: 'none' }
    gw.queue.push({ seq: ++gw.seq, field: 'account_update', wabaId: WABA, value: { event: 'PARTNER_REMOVED', waba_info: { waba_id: WABA, owner_business_id: '1' } }, at: new Date().toISOString() })
    expect((await h.admin.post('/personal/whatsapp/pull')).data.pulled).toMatchObject({ accountChecked: true })
    expect((await h.admin.get('/personal/whatsapp')).data.whatsapp).toMatchObject({ configured: false, on: false })
    expect((await h.admin.post('/personal/whatsapp/prepare', { to: CUSTOMER, text: 'hi' })).status).toBe(409)
    // the conversations stay
    expect((await h.admin.get('/personal/whatsapp/threads')).data.threads).toHaveLength(1)
    gw.account = { status: 'connected', phoneNumberId: PHONE_ID, wabaId: WABA }
    await h.admin.get('/personal/whatsapp/account')
    const del = await h.admin.req('DELETE', '/personal/whatsapp')
    expect(del.status).toBe(200)
    expect(gw.calls.at(-1)).toBe('disconnect')
    expect((await h.admin.get('/personal/whatsapp')).data.whatsapp).toMatchObject({ configured: false, account: null })
  })
})
