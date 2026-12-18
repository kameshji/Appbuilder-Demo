/**
 * The community doorbell end to end on one computer (docs/plan/community-realtime.md): a real Personal install, the
 * real PHP gateway with the doorbell set up, and the stand-in for Supabase Realtime (fake-realtime.ts). The pulse is
 * off here, so whatever arrives at once arrived because of a ring. An open conversation reads the gateway only when
 * rung (or for safety every 15 s); with Supabase gone it reads as before.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/community/community-realtime
 * Skipped without php or the database.
 */
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startCloudSync } from '../cloud/index.ts'
import { deviceIdOf, type DeviceKey } from '../cloud/gateway-sign.ts'
import { gatewayKit, havePhp, sleep, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startCommunity, stopCommunity } from './index.ts'
import { MIN_READ_GAP_MS } from './conversations.ts'
import { startFakeRealtime, type FakeRealtime } from './fake-realtime.ts'
import { newBoxKey, newClientId, openKey, sealMessage, signBoxKey, type BoxKey } from './seal.ts'

vi.setConfig({ testTimeout: 30_000 })
setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/community realtime integration] ${SKIP_PG}\n`)

const until = async (what: () => Promise<boolean>, ms = 5000): Promise<boolean> => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await what()) return true; await sleep(50) }
  return false
}

describe.skipIf(!PG_URL || !havePhp)('PA Studio: the community doorbell, end to end', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  let fake: FakeRealtime
  const k = gatewayKit(() => gw)
  let ravi: { pc: DeviceKey; box: BoxKey; id: string; device: string }
  let conv = ''
  let key: Buffer
  let asha = ''

  const say = async (text: string) => {
    const clientId = newClientId()
    const r = await k.send(ravi.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: 1, body: sealMessage(key, { conversation: conv, sender: ravi.id, epoch: 1, clientId }, { t: text }) })
    expect(r.status, JSON.stringify(r.data)).toBe(201)
  }
  /** as the screen asks: with the rev it knows, which every answer may move on */
  let rev: number | undefined
  const read = async (after: number) => {
    await sleep(MIN_READ_GAP_MS + 30)
    const d = (await h.admin.get(`/personal/community/conversations/${conv}/messages?after=${after}${rev === undefined ? '' : `&rev=${rev}`}`)).data
    if (typeof d.rev === 'number') rev = Math.max(rev ?? 0, d.rev)
    return d
  }
  /** how many reads of this conversation the gateway answered (the ticket reads leave no log row; the PHP server is asked through the test's own count) */
  let gatewayReads = 0

  beforeAll(async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const kid = randomUUID()
    const secretKey = 'sb_secret_it_' + randomBytes(6).toString('hex')
    const publishableKey = 'sb_publishable_it_' + randomBytes(6).toString('hex')
    fake = await startFakeRealtime({ secretKey, publishableKey, publicKeyPem: publicKey, kid })
    p = await startPersonalHarness('communityrt', 'free', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([
      `'ticket_secret' => '${randomBytes(32).toString('base64')}'`,
      `'realtime_url' => '${fake.url}'`, `'realtime_publishable_key' => '${publishableKey}'`, `'realtime_secret_key' => '${secretKey}'`,
      `'realtime_jwt_kid' => '${kid}'`, `'realtime_jwt_private' => '${privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')}'`,
    ], { licencePublicKey: p.licencePublicKey, ownKeyToo: true })
    // count the computer's reads of messages at the gateway
    const plain = gw.fetch
    const counting = ((input: string | URL | Request, init?: RequestInit) => { if (/\/v1\/pf\/conversations\/[^/]+\/messages\?/.test(String(input)) && (init?.method ?? 'GET') === 'GET') gatewayReads++; return plain(input, init) }) as typeof fetch
    startCloudSync(h.app.services, { fetch: counting, localOrigin: h.base, pollMs: 0 })
    // no pulse at all: only rings make the computer ask
    startCommunity(h.app.services, { pulseMs: 0, bell: true })
  }, 180_000)
  afterAll(async () => {
    if (h) stopCommunity(h.app.services)
    gw?.stop()
    await fake?.close()
    await p?.close()
  }, 120_000)

  it('joining starts the doorbell: the page says live', async () => {
    const j = await h.admin.post('/personal/community/join', { handle: 'asha_rt', name: 'Asha Rao' })
    expect(j.status, JSON.stringify(j.data)).toBe(200)
    asha = j.data.account.id
    expect(await until(async () => (await h.admin.get('/personal/community')).data.live === true)).toBe(true)
    expect(fake.joined(`pf:${asha}`)).toBe(1)
  })

  it('a connection request from somebody else arrives at once, with no pulse', async () => {
    const { pc } = await k.computer('personal-hero')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle: 'ravi_rt', name: 'Ravi Kumar' })
    const box = newBoxKey()
    await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })
    ravi = { pc, box, id: r.data.account.id, device: deviceIdOf(pc.publicKey) }
    const before = (await h.admin.get('/personal/community')).data.events.length
    const t = Date.now()
    expect((await k.send(ravi.pc, 'POST', '/v1/pf/connections', { handle: 'asha_rt' })).status).toBe(201)
    expect(await until(async () => (await h.admin.get('/personal/community')).data.events.length > before, 3000)).toBe(true)
    expect(Date.now() - t).toBeLessThan(3000)
    expect((await h.admin.post('/personal/community/connections/accept', { handle: 'ravi_rt' })).status).toBe(200)
    const o = await h.admin.post('/personal/community/conversations', { handle: 'ravi_rt' })
    expect(o.status, JSON.stringify(o.data)).toBe(200)
    conv = o.data.conversation.id
    const st = (await k.send(ravi.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data
    key = openKey(ravi.box, st.mine, { conversation: conv, epoch: st.conversation.epoch, device: ravi.device })
  })

  it('an open conversation: answered from memory until something rings, then read at once', async () => {
    const first = await read(0)
    expect(first.live).toBe(true)
    const n = gatewayReads
    // nothing rang: the gateway is not asked
    for (let i = 0; i < 3; i++) expect(await read(0)).toEqual({ messages: [], more: false, live: true })
    expect(gatewayReads).toBe(n)
    await say('Tomorrow at ten?')
    // the ring arrives (stand-in: at once); the next read goes to the gateway and brings the message
    expect(await until(async () => ((await read(0)).messages ?? []).some((m: { text: string }) => m.text === 'Tomorrow at ten?'), 3000)).toBe(true)
    expect(gatewayReads).toBeGreaterThan(n)
    // the second message of the stretch makes no event at the gateway, but rings all the same
    await say('Or eleven.')
    expect(await until(async () => ((await read(0)).messages ?? []).some((m: { text: string }) => m.text === 'Or eleven.'), 3000)).toBe(true)
  })

  it('Supabase gone: not live, and the open conversation reads the gateway as before; back: live again', async () => {
    fake.setDown(true)
    expect(await until(async () => (await h.admin.get('/personal/community')).data.live === false)).toBe(true)
    const n = gatewayReads
    const r = await read(0)
    expect(r.live).toBeUndefined()
    expect(gatewayReads).toBe(n + 1)
    await read(0)
    expect(gatewayReads).toBe(n + 2)
    fake.setDown(false)
    expect(await until(async () => (await h.admin.get('/personal/community')).data.live === true, 10_000)).toBe(true)
  })

  it('turning the community off stops the doorbell', async () => {
    expect((await h.admin.del('/personal/community')).status).toBe(200)
    expect(await until(async () => fake.joined(`pf:${asha}`) === 0)).toBe(true)
    expect((await h.admin.get('/personal/community')).data.live).toBe(false)
  })
})
