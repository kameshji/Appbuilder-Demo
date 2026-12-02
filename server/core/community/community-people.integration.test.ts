/**
 * PA Studio, the community on the computer (package C2), end to end: a real Personal install (Free edition) and the
 * real PHP gateway, with a second person who talks to the gateway directly (as another computer would).
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/community
 * The profile's parts are changed through PA Studio; the other person is found, asked, and answers; a request from
 * them arrives as a notice and is accepted; blocking hides both from each other. Skipped without php or the database.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startCloudSync } from '../cloud/index.ts'
import type { DeviceKey } from '../cloud/gateway-sign.ts'
import { gatewayKit, havePhp, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startCommunity, stopCommunity } from './index.ts'

// each test talks to a real PHP server (and some to a whole install): slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/community people integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code

describe.skipIf(!PG_URL || !havePhp)('PA Studio: people, connections and blocking through the computer, against the PHP gateway', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  const k = gatewayKit(() => gw)
  let ravi: DeviceKey
  const check = async () => (await h.admin.post('/personal/community/check')).data
  const lists = async () => {
    const d = (await h.admin.get('/personal/community/connections')).data as Record<'connections' | 'incoming' | 'outgoing', { handle: string }[]>
    return { connections: d.connections.map((x) => x.handle), incoming: d.incoming.map((x) => x.handle), outgoing: d.outgoing.map((x) => x.handle) }
  }

  beforeAll(async () => {
    p = await startPersonalHarness('community2', 'free', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`], { licencePublicKey: p.licencePublicKey, ownKeyToo: true })
    startCloudSync(h.app.services, { fetch: gw.fetch, localOrigin: h.base, pollMs: 0 })
    startCommunity(h.app.services, { pulseMs: 0 })
    // the other person: a computer of their own, straight at the gateway
    ravi = (await k.computer('personal-hero')).pc
    expect((await k.send(ravi, 'POST', '/v1/pf/account', { handle: 'ravi_k', name: 'Ravi Kumar', headline: 'Clinic software' })).status).toBe(201)
  }, 180_000)
  afterAll(async () => {
    if (h) stopCommunity(h.app.services)
    gw?.stop()
    await p?.close()
  }, 120_000)

  it('before joining, none of it is there', async () => {
    for (const [m, path] of [['GET', '/personal/community/people?q=ravi'], ['GET', '/personal/community/people/ravi_k'], ['GET', '/personal/community/connections'], ['GET', '/personal/community/blocks']] as const) {
      const r = await h.admin.req(m, path)
      expect([r.status, code(r)], path).toEqual([403, 'community_not_joined'])
    }
    expect(code(await h.admin.post('/personal/community/connections', { handle: 'ravi_k' }))).toBe('community_not_joined')
  })

  it('the profile\'s parts are changed through PA Studio and kept; what the gateway refuses is said as it is', async () => {
    const j = await h.admin.post('/personal/community/join', { handle: 'asha_rao', name: 'Asha Rao', headline: 'Stock apps' })
    expect(j.status, JSON.stringify(j.data)).toBe(200)
    expect(j.data.profile).toEqual({ photo: null, about: '', skills: [], links: [], listed: true, visibility: { about: 'public', skills: 'public', links: 'public' } })
    const up = await h.admin.post('/personal/community/profile', { about: 'I build stock apps.', skills: ['Inventory', 'GST'], links: ['https://example.com/asha'], visibility: { links: 'connections' } })
    expect(up.status, JSON.stringify(up.data)).toBe(200)
    expect(up.data.profile).toEqual({ photo: null, about: 'I build stock apps.', skills: ['inventory', 'gst'], links: ['https://example.com/asha'], listed: true, visibility: { about: 'public', skills: 'public', links: 'connections' } })
    expect((await h.admin.get('/personal/community')).data.profile.skills).toEqual(['inventory', 'gst'])
    const bad = await h.admin.post('/personal/community/profile', { links: ['http://example.com'] })
    expect([bad.status, code(bad)]).toEqual([400, 'invalid'])
    expect(bad.data.error.message).toMatch(/https/)
    // the other person sees the public parts only
    expect((await k.send(ravi, 'GET', '/v1/pf/people/asha_rao')).data.person).toMatchObject({ about: 'I build stock apps.', skills: ['inventory', 'gst'], links: [], relation: 'none' })
  })

  it('finding somebody and looking at their profile; nobody is "not found"', async () => {
    const s = await h.admin.get('/personal/community/people?q=clinic')
    expect(s.status, JSON.stringify(s.data)).toBe(200)
    expect(s.data).toEqual({ people: [{ handle: 'ravi_k', name: 'Ravi Kumar', headline: 'Clinic software', relation: 'none' }], more: false })
    expect((await h.admin.get('/personal/community/people?q=a')).status).toBe(400)
    expect((await h.admin.get('/personal/community/people/@Ravi_K')).data.person).toMatchObject({ handle: 'ravi_k', relation: 'none' })
    for (const handle of ['no_such_person', 'x', 'bad%20handle']) {
      const r = await h.admin.get(`/personal/community/people/${handle}`)
      expect([r.status, code(r)], handle).toEqual([404, 'not-found'])
    }
  })

  it('asking to connect: the other accepts, and the notice arrives here; the connection is listed on both sides', async () => {
    const ask = await h.admin.post('/personal/community/connections', { handle: 'ravi_k', note: 'We met at the fair' })
    expect(ask.status, JSON.stringify(ask.data)).toBe(200)
    expect(ask.data).toEqual({ relation: 'outgoing' })
    expect(await lists()).toEqual({ connections: [], incoming: [], outgoing: ['ravi_k'] })
    expect((await k.send(ravi, 'GET', '/v1/pf/connections')).data.incoming[0]).toMatchObject({ handle: 'asha_rao', note: 'We met at the fair' })
    expect((await k.send(ravi, 'POST', '/v1/pf/connections/accept', { handle: 'asha_rao' })).status).toBe(200)
    const c = await check()
    expect(c.events[0]).toMatchObject({ kind: 'connection', ref: 'accepted:ravi_k' })
    expect(await lists()).toEqual({ connections: ['ravi_k'], incoming: [], outgoing: [] })
    // connected: the part "for connections" opens for the other
    expect((await k.send(ravi, 'GET', '/v1/pf/people/asha_rao')).data.person).toMatchObject({ relation: 'connected', links: ['https://example.com/asha'] })
    expect((await h.admin.post('/personal/community/connections/remove', { handle: 'ravi_k' })).data).toEqual({ relation: 'none' })
    expect(await lists()).toEqual({ connections: [], incoming: [], outgoing: [] })
  })

  it('a request from somebody else arrives as a notice and is accepted here', async () => {
    expect((await k.send(ravi, 'POST', '/v1/pf/connections', { handle: 'asha_rao', note: 'Again, please' })).status).toBe(201)
    const c = await check()
    expect(c.events[0]).toMatchObject({ kind: 'connection', ref: 'request:ravi_k' })
    expect(await lists()).toEqual({ connections: [], incoming: ['ravi_k'], outgoing: [] })
    expect((await h.admin.post('/personal/community/connections/accept', { handle: 'ravi_k' })).data).toEqual({ relation: 'connected' })
    expect(await lists()).toEqual({ connections: ['ravi_k'], incoming: [], outgoing: [] })
    expect((await k.send(ravi, 'GET', '/v1/pf/connections')).data.connections[0]).toMatchObject({ handle: 'asha_rao' })
  })

  it('blocking: the connection ends and neither finds the other; unblocking brings them back', async () => {
    expect((await h.admin.post('/personal/community/blocks', { handle: 'ravi_k' })).data).toEqual({ blocked: 'ravi_k' })
    expect(await lists()).toEqual({ connections: [], incoming: [], outgoing: [] })
    expect((await h.admin.get('/personal/community/people?q=ravi')).data.people).toEqual([])
    expect((await h.admin.get('/personal/community/people/ravi_k')).status).toBe(404)
    expect((await k.send(ravi, 'GET', '/v1/pf/people?q=asha')).data.people).toEqual([])
    expect((await h.admin.get('/personal/community/blocks')).data.blocked).toMatchObject([{ handle: 'ravi_k', name: 'Ravi Kumar' }])
    expect((await h.admin.post('/personal/community/blocks/remove', { handle: 'ravi_k' })).data).toEqual({ unblocked: 'ravi_k' })
    expect((await h.admin.get('/personal/community/people?q=ravi')).data.people).toHaveLength(1)
  })

  it('not listed any more: the other person cannot find this account', async () => {
    expect((await h.admin.post('/personal/community/profile', { listed: false })).data.profile.listed).toBe(false)
    expect((await k.send(ravi, 'GET', '/v1/pf/people?q=asha')).data.people).toEqual([])
    expect((await k.send(ravi, 'GET', '/v1/pf/people/asha_rao')).status).toBe(404)
  })
})
