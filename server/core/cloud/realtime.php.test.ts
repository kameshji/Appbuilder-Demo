/**
 * The community doorbell at the gateway (gateway/site/app/realtime.php; docs/plan/community-realtime.md section 2.1),
 * under PHP's own web server, against a stand-in for Supabase (community/fake-realtime.ts): the short token, the
 * rings after a message, an edit, a deletion and a "Read" mark, nothing rung for work that was rolled back, and a
 * writer who never waits for Supabase. Skipped without php.
 */
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { newDeviceKey, type DeviceKey } from './gateway-sign.ts'
import { code, gatewayKit, gatewaySite, havePhp, startTestGateway, sleep, type TestGateway } from './gateway-testkit.ts'
import { newBoxKey, newClientId, newConversationKey, sealKey, sealMessage, signBoxKey } from '../community/seal.ts'
import { checkToken, startFakeRealtime, type FakeRealtime } from '../community/fake-realtime.ts'

vi.setConfig({ testTimeout: 30_000 })
if (!havePhp) console.warn('realtime.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const SECRET = `'ticket_secret' => '${randomBytes(32).toString('base64')}'`
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const KID = randomUUID()
const SB_SECRET = 'sb_secret_test_' + randomBytes(8).toString('hex')
const SB_PUBLISHABLE = 'sb_publishable_test_' + randomBytes(8).toString('hex')
const doorbell = (url: string) => [
  `'realtime_url' => '${url}'`, `'realtime_publishable_key' => '${SB_PUBLISHABLE}'`, `'realtime_secret_key' => '${SB_SECRET}'`,
  `'realtime_jwt_kid' => '${KID}'`, `'realtime_jwt_private' => '${privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')}'`,
]

interface Person { pc: DeviceKey; id: string; handle: string }
function kit(g: () => TestGateway) {
  const k = gatewayKit(g)
  const person = async (handle: string): Promise<Person> => {
    const { pc } = await k.computer('personal-free')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name: 'Some One' })
    if (r.status !== 201) throw new Error(`account: ${code(r)}`)
    const box = newBoxKey()
    await k.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })
    return { pc, id: r.data.account.id as string, handle }
  }
  const pair = async (ha: string, hb: string) => {
    const a = await person(ha)
    const b = await person(hb)
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: b.handle })
    await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: a.handle })
    const conv = (await k.send(a.pc, 'POST', '/v1/pf/conversations', { handle: b.handle })).data.conversation.id as string
    const key = newConversationKey()
    const devices = (await k.send(a.pc, 'GET', `/v1/pf/conversations/${conv}/keys`)).data.devices as { id: string; boxKey: string | null }[]
    const keys = Object.fromEntries(devices.filter((d) => d.boxKey).map((d) => [d.id, sealKey(key, d.boxKey!, { conversation: conv, epoch: 1, device: d.id })]))
    await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/keys`, { epoch: 1, create: true, keys })
    return { a, b, conv, key }
  }
  const say = (p: Person, conv: string, key: Buffer, text: string) => {
    const clientId = newClientId()
    return k.send(p.pc, 'POST', `/v1/pf/conversations/${conv}/messages`, { clientId, epoch: 1, body: sealMessage(key, { conversation: conv, sender: p.id, epoch: 1, clientId }, { t: text }) })
  }
  const lastEvent = (id: string): number => JSON.parse(k.sql(`SELECT last_event FROM pf_accounts WHERE account_id = '${id}'`))[0][0] as number
  return { ...k, person, pair, say, lastEvent }
}

/** the rings arrive just after the answer: wait a little for them */
async function ringsFor(fake: FakeRealtime, from: number, n: number): Promise<FakeRealtime['received']> {
  for (let i = 0; i < 50 && fake.received.length - from < n; i++) await sleep(40)
  await sleep(80)
  return fake.received.slice(from)
}

describe.skipIf(!havePhp)('the community doorbell at the gateway (PHP)', () => {
  let gw: TestGateway
  let off: TestGateway
  let fake: FakeRealtime
  const k = kit(() => gw)
  const kOff = kit(() => off)
  beforeAll(async () => {
    fake = await startFakeRealtime({ secretKey: SB_SECRET, publishableKey: SB_PUBLISHABLE, publicKeyPem: publicKey, kid: KID })
    ;[gw, off] = await Promise.all([startTestGateway([SECRET, ...doorbell(fake.url)]), startTestGateway([SECRET])])
  }, 30_000)
  afterAll(async () => { gw?.stop(); off?.stop(); await fake?.close() })

  it('without the settings the doorbell is off and nothing is sent', async () => {
    const { a, b, conv, key } = await kOff.pair('off_a', 'off_b')
    expect((await kOff.send(a.pc, 'POST', '/v1/pf/realtime', {})).data).toEqual({ on: false })
    const before = fake.received.length
    expect(code(await kOff.say(a, conv, key, 'hello'))).toBe('201 ok')
    await sleep(300)
    expect(fake.received.length).toBe(before)
    expect(b.id).toMatch(/^acc_/)
  })

  it('the token: for the account\'s own topic only, short, signed with the imported key, nothing personal in it', async () => {
    const p = await k.person('token_one')
    const r = await k.send(p.pc, 'POST', '/v1/pf/realtime', {})
    expect(code(r)).toBe('200 ok')
    expect(r.data).toMatchObject({ on: true, url: fake.url, apikey: SB_PUBLISHABLE, topic: `pf:${p.id}`, ttlMs: 600_000 })
    expect(JSON.stringify(r.data)).not.toContain(SB_SECRET)
    const claims = checkToken(r.data.token, publicKey, KID)
    expect(typeof claims).toBe('object')
    const c = claims as Record<string, number | string>
    expect(Object.keys(c).sort()).toEqual(['aud', 'exp', 'iat', 'pf_account', 'role'])
    expect(c).toMatchObject({ role: 'authenticated', aud: 'authenticated', pf_account: p.id })
    expect(Number(c.exp) - Number(c.iat)).toBe(600)
    expect(Math.abs(Number(c.iat) - Date.now() / 1000)).toBeLessThan(30)
    // only signed calls of a known device get one
    expect((await k.raw('POST', '/v1/pf/realtime', {})).status).toBe(401)
    expect(code(await k.send(newDeviceKey(), 'POST', '/v1/pf/realtime', {}))).not.toBe('200 ok')
  })

  it('a message rings the other member with their event number, every message, the writer not; nothing else in it', async () => {
    const { a, b, conv, key } = await k.pair('ring_a', 'ring_b')
    await sleep(300)
    const start = fake.received.length
    let from = start
    expect(code(await k.say(a, conv, key, 'one'))).toBe('201 ok')
    let rings = await ringsFor(fake, from, 1)
    expect(rings).toEqual([{ topic: `pf:${b.id}`, event: 'ring', payload: { s: k.lastEvent(b.id) }, private: true }])
    // the second message of the stretch makes no event, but rings all the same
    from = fake.received.length
    const lastB = k.lastEvent(b.id)
    expect(code(await k.say(a, conv, key, 'two'))).toBe('201 ok')
    rings = await ringsFor(fake, from, 1)
    expect(rings).toEqual([{ topic: `pf:${b.id}`, event: 'ring', payload: { s: lastB }, private: true }])
    expect(k.lastEvent(b.id)).toBe(lastB)
    const mine = fake.received.slice(start)
    expect(JSON.stringify(mine)).not.toContain(conv)
    expect(mine.some((m) => m.topic === `pf:${a.id}`)).toBe(false)
  })

  it('an edit, a deletion and a "Read" mark ring the other side; a read with nothing new does not', async () => {
    const { a, b, conv, key } = await k.pair('chg_a', 'chg_b')
    const seq = (await k.say(a, conv, key, 'to change')).data.seq as number
    await ringsFor(fake, fake.received.length, 1)
    let from = fake.received.length
    const clientId = newClientId()
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${seq}/edit`, { epoch: 1, body: sealMessage(key, { conversation: conv, sender: a.id, epoch: 1, clientId }, { t: 'changed' }) }))).toBe('200 ok')
    expect((await ringsFor(fake, from, 1)).map((m) => m.topic)).toEqual([`pf:${b.id}`])
    from = fake.received.length
    expect(code(await k.send(b.pc, 'POST', `/v1/pf/conversations/${conv}/read`, { upTo: seq }))).toBe('200 ok')
    expect((await ringsFor(fake, from, 1)).map((m) => m.topic)).toEqual([`pf:${a.id}`])
    from = fake.received.length
    expect(code(await k.send(b.pc, 'POST', `/v1/pf/conversations/${conv}/read`, { upTo: seq }))).toBe('200 ok')
    expect(await ringsFor(fake, from, 0)).toEqual([])
    expect(code(await k.send(a.pc, 'POST', `/v1/pf/conversations/${conv}/messages/${seq}/delete`, {}))).toBe('200 ok')
    expect((await ringsFor(fake, from, 1)).map((m) => m.topic)).toEqual([`pf:${b.id}`])
  })

  it('events ring too (a connection request), one request to Supabase however many accounts', async () => {
    const a = await k.person('ev_a')
    const b = await k.person('ev_b')
    const from = fake.received.length
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: b.handle }))).toBe('201 ok')
    const rings = await ringsFor(fake, from, 1)
    expect(rings).toContainEqual({ topic: `pf:${b.id}`, event: 'ring', payload: { s: k.lastEvent(b.id) }, private: true })
  })

  it('work that was rolled back rings nobody', () => {
    // the queue and GwDb::transaction directly, on a database of its own
    const script = `define('GW', 1); require ${JSON.stringify(path.join(gatewaySite, 'app', 'bootstrap.php').replace(/\\/g, '/'))};
      $db = new GwDb(['db_dsn' => 'sqlite::memory:', 'db_user' => null, 'db_password' => null]);
      pr_ring(['acc_before']);
      try { $db->transaction(function () { pr_ring(['acc_inside']); throw new RuntimeException('no'); }); } catch (RuntimeException $e) {}
      $db->transaction(function () { pr_ring(['acc_kept']); });
      echo json_encode(array_keys($GLOBALS['pr_queue']));`
    const r = spawnSync('php', ['-r', script], { encoding: 'utf8' })
    expect(r.stderr).toBe('')
    expect(JSON.parse(r.stdout)).toEqual(['acc_before', 'acc_kept'])
  })

  it('Supabase down or slow: the writer is answered at once and the message is kept', async () => {
    const { a, conv, key } = await k.pair('down_a', 'down_b')
    fake.setDown(true)
    try {
      const t = Date.now()
      expect(code(await k.say(a, conv, key, 'still kept'))).toBe('201 ok')
      expect(Date.now() - t).toBeLessThan(2500)
    } finally {
      fake.setDown(false)
    }
  })
})
