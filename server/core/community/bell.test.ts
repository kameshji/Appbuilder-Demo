/**
 * The community doorbell on the computer (bell.ts; docs/plan/community-realtime.md section 2.2) against the stand-in
 * for Supabase Realtime (fake-realtime.ts): joining the private topic with the gateway's token, rings, a refused
 * join, the doorbell turned off at the gateway, a dropped connection and the join after it, the heartbeat, and a
 * token replaced on the live socket.
 */
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startBell, type Bell, type BellAnswer, type BellState } from './bell.ts'
import { startFakeRealtime, type FakeRealtime } from './fake-realtime.ts'

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const KID = randomUUID()
const SECRET = 'sb_secret_bell'
const PUBLISHABLE = 'sb_publishable_bell'
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
function token(account: string, ttlS = 600, kid = KID): string {
  const now = Math.floor(Date.now() / 1000)
  const head = `${b64u({ alg: 'ES256', typ: 'JWT', kid })}.${b64u({ role: 'authenticated', aud: 'authenticated', iat: now, exp: now + ttlS, pf_account: account })}`
  return `${head}.${sign('sha256', Buffer.from(head), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}
const until = async (what: () => boolean, ms = 4000): Promise<void> => {
  const end = Date.now() + ms
  while (!what()) { if (Date.now() > end) throw new Error('waited too long'); await new Promise((r) => setTimeout(r, 20)) }
}
const ring = (fake: FakeRealtime, account: string, s: number) => fetch(`${fake.url}/realtime/v1/api/broadcast`, {
  method: 'POST', headers: { apikey: SECRET, 'Content-Type': 'application/json' },
  body: JSON.stringify({ messages: [{ topic: `pf:${account}`, event: 'ring', payload: { s }, private: true }] }),
})

describe('the community doorbell on the computer', () => {
  let fake: FakeRealtime
  const bells: Bell[] = []
  beforeAll(async () => { fake = await startFakeRealtime({ secretKey: SECRET, publishableKey: PUBLISHABLE, publicKeyPem: publicKey, kid: KID }) })
  afterAll(async () => { for (const b of bells) b.stop(); await fake.close() })

  function bell(answer: () => BellAnswer, o: Parameters<typeof startBell>[1] = {}) {
    const seen = { rings: [] as number[], joined: 0, states: [] as BellState[], tokens: 0 }
    const b = startBell({
      token: async () => { seen.tokens++; return answer() },
      ring: (s) => seen.rings.push(s),
      joined: () => { seen.joined++ },
      state: (s) => seen.states.push(s),
    }, { backoffMs: [50, 100], ...o })
    bells.push(b)
    return { b, seen }
  }
  const on = (account: string, t = token(account), ttlMs = 600_000): BellAnswer => ({ on: true, url: fake.url, apikey: PUBLISHABLE, topic: `pf:${account}`, token: t, ttlMs })

  it('joins its own private topic and passes rings on, with the number and nothing else', async () => {
    const { b, seen } = bell(() => on('acc_one'))
    await until(() => b.state === 'live')
    expect(seen.joined).toBe(1)
    expect(fake.joined('pf:acc_one')).toBe(1)
    await ring(fake, 'acc_one', 7)
    await ring(fake, 'acc_other', 9)
    await until(() => seen.rings.length > 0)
    await new Promise((r) => setTimeout(r, 100))
    expect(seen.rings).toEqual([7])
    b.stop()
    await until(() => fake.joined('pf:acc_one') === 0)
  })

  it('a token for another account is refused by the policy: not live, and it keeps trying', async () => {
    const { b, seen } = bell(() => ({ ...(on('acc_two') as object), token: token('acc_someone_else') }) as BellAnswer)
    await until(() => seen.tokens >= 3)
    expect(b.state).toBe('down')
    expect(seen.joined).toBe(0)
    expect(fake.refused).toContain('policy')
    b.stop()
  })

  it('a token signed with an unknown key is refused too', async () => {
    const { b, seen } = bell(() => on('acc_three', token('acc_three', 600, randomUUID())))
    await until(() => seen.tokens >= 2)
    expect(b.state).toBe('down')
    expect(fake.refused).toContain('unknown key')
    b.stop()
  })

  it('off at the gateway: no connection, and it asks again later', async () => {
    const { b, seen } = bell(() => ({ on: false }), { offRetryMs: 100 })
    await until(() => seen.tokens >= 2)
    expect(b.state).toBe('off')
    expect(seen.joined).toBe(0)
    b.stop()
  })

  it('the gateway cannot be reached: down, then live once it answers', async () => {
    let reachable = false
    const { b, seen } = bell(() => { if (!reachable) throw new Error('offline'); return on('acc_four') })
    await until(() => seen.tokens >= 2)
    expect(b.state).toBe('down')
    reachable = true
    await until(() => b.state === 'live')
    b.stop()
  })

  it('a dropped connection: down, joined again by itself, and "joined" is said again (the check after a gap)', async () => {
    const { b, seen } = bell(() => on('acc_five'))
    await until(() => b.state === 'live')
    fake.dropAll()
    await until(() => seen.states.includes('down'))
    await until(() => b.state === 'live' && seen.joined === 2)
    await ring(fake, 'acc_five', 3)
    await until(() => seen.rings.includes(3))
    b.stop()
  })

  it('Supabase down for a while: keeps trying and comes back', async () => {
    const { b, seen } = bell(() => on('acc_six'))
    await until(() => b.state === 'live')
    fake.setDown(true)
    await until(() => b.state === 'down')
    await new Promise((r) => setTimeout(r, 300))
    expect(b.state).toBe('down')
    fake.setDown(false)
    await until(() => b.state === 'live')
    expect(seen.joined).toBe(2)
    b.stop()
  })

  it('the heartbeat is answered: it stays live', async () => {
    const { b, seen } = bell(() => on('acc_seven'), { heartbeatMs: 50 })
    await until(() => b.state === 'live')
    await new Promise((r) => setTimeout(r, 400))
    expect(b.state).toBe('live')
    expect(seen.joined).toBe(1)
    b.stop()
  })

  it('the token is replaced on the live socket before it ends; an ended token closes the channel and it joins anew', async () => {
    let n = 0
    // first token: ends in 6 s, replaced at 5 s; the replacement is good for 10 minutes
    const { b, seen } = bell(() => (++n === 1 ? on('acc_eight', token('acc_eight', 6), 6_000) : on('acc_eight')), { refreshBeforeMs: 1_000 })
    await until(() => b.state === 'live')
    await until(() => seen.tokens >= 2, 7_000)
    await new Promise((r) => setTimeout(r, 1_500))
    expect(b.state).toBe('live')
    expect(seen.joined).toBe(1)
    await ring(fake, 'acc_eight', 11)
    await until(() => seen.rings.includes(11))
    b.stop()
  }, 15_000)
})
