/**
 * The owner API (gateway/site/app/licensing.php, POST /v1/owner) under PHP's own web server: an owner token made with
 * the signed admin key gives the owner's commands (the PA Studio admin centre connection); a wrong or revoked token is
 * refused; tokens cannot be managed with a token; the dashboard numbers (stats) and the audit list. Skipped without php.
 */
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newDeviceKey, signRequest } from './gateway-sign.ts'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('owner-api.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const admin = newDeviceKey()
let gw: TestGateway
const sql = (statement: string) => spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec($argv[2]);', gw.databaseFile, statement], { encoding: 'utf8' })

async function signed(b: object) {
  const text = JSON.stringify(b)
  const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
  const r = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
  return { status: r.status, body: await r.json() }
}
async function owner(token: string, b: object) {
  const r = await fetch(gw.base + '/v1/owner', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ab-Owner-Token': token }, body: JSON.stringify(b) })
  return { status: r.status, body: await r.json() }
}

describe.skipIf(!havePhp)('owner API (PHP)', () => {
  let token = ''
  let tokenId = ''
  beforeAll(async () => {
    gw = await startTestGateway([
      `'licence_signing_seed' => '${randomBytes(32).toString('base64')}'`, `'admin_public_keys' => ['${admin.publicKey}']`,
      `'cap_free' => 5`, `'cap_hero' => 3`, `'cap_superhero' => 2`,
    ], { licencePublicKey: '' })
  })
  afterAll(() => gw?.stop())

  it('a token is made with the signed key, answered once, kept only as its hash', async () => {
    const r = await signed({ cmd: 'token-new', label: 'PA Studio' })
    expect(r.status).toBe(200)
    expect(r.body.token).toMatch(/^abo_[A-Za-z0-9_-]{43}$/)
    token = r.body.token
    tokenId = r.body.id
    const list = (await signed({ cmd: 'token-list' })).body.tokens
    expect(list).toHaveLength(1)
    expect(JSON.stringify(list)).not.toContain(token)
    expect(list[0]).toMatchObject({ id: tokenId, label: 'PA Studio', revoked_at: null })
  })

  it('with the token: the commands, written to the audit as the token', async () => {
    const created = await owner(token, { cmd: 'create', plan: 'personal-hero', note: 'from the admin centre' })
    expect(created.status).toBe(200)
    expect(created.body.licenceFile).toBeTruthy()
    expect((await owner(token, { cmd: 'list' })).body.licences.map((l: { licenceId?: string; licence_id?: string }) => l.licenceId ?? l.licence_id)).toHaveLength(1)
    expect((await owner(token, { cmd: 'orders' })).body.orders).toEqual([])
    const audit = (await owner(token, { cmd: 'audit' })).body.audit
    expect(audit[0]).toMatchObject({ admin: tokenId, command: 'create' })
    expect((await signed({ cmd: 'token-list' })).body.tokens[0].last_used_at).toBeGreaterThan(0)
  })

  it('refused: no token, a wrong token, GET, managing tokens with a token', async () => {
    expect((await owner('', { cmd: 'list' })).status).toBe(401)
    expect((await owner('abo_' + 'x'.repeat(43), { cmd: 'list' })).status).toBe(401)
    expect((await fetch(gw.base + '/v1/owner', { headers: { 'X-Ab-Owner-Token': token } })).status).toBe(405)
    for (const cmd of ['token-new', 'token-list', 'token-revoke']) expect((await owner(token, { cmd, tokenId })).status).toBe(403)
  })

  it('stats: totals, places, plans and one row per day in the owner\'s time zone', async () => {
    const now = Date.now()
    sql(`INSERT INTO lic_signups (email, licence_id, created_at, last_issued_at) VALUES ('a@example.com', 'lic_a', ${now}, ${now})`)
    sql(`INSERT INTO lic_orders (order_id, email, edition, licence_id, reservation_id, reservation_made, amount, currency, created_at, refunded_at) VALUES ('o1', 'a@example.com', 'hero', 'lic_a', NULL, 0, '29.99', 'USD', ${now}, NULL), ('o2', 'b@example.com', 'hero', 'lic_b', NULL, 0, '29.99', 'USD', ${now - 86400000 * 2}, NULL)`)
    sql(`INSERT INTO lic_checkins (id, at, licence_id, install_id, version, outcome) VALUES ('c1', ${now}, 'lic_a', 'i1', '1.1.0', 'ok'), ('c2', ${now}, 'lic_a', 'i1', '1.1.0', 'ok'), ('c3', ${now}, 'lic_a', 'i2', '1.1.0', 'ok')`)
    const r = await owner(token, { cmd: 'stats', days: 7 })
    expect(r.status).toBe(200)
    const s = r.body
    expect(s.daily).toHaveLength(7)
    const today = s.daily.at(-1)
    expect(today).toMatchObject({ signups: 1, licences: 1, orders: 1, revenue: 29.99, checks: 3, activeInstalls: 2 })
    expect(s.daily.at(-3).orders).toBe(1)
    expect(s.totals).toMatchObject({ licences: 1, signups: 1, orders: 2, installsActive7d: 2 })
    expect(s.revenue).toEqual([{ currency: 'USD', amount: 59.98 }])
    expect(s.plans).toEqual([{ plan: 'personal-hero', state: 'active', count: 1 }])
    expect(s.places.hero.cap).toBe(3)
    expect(s.daily.at(-1).day).toBe(new Date(now + 330 * 60000).toISOString().slice(0, 10))
  })

  it('a revoked token is refused', async () => {
    expect((await signed({ cmd: 'token-revoke', tokenId })).body).toEqual({ revoked: tokenId })
    expect((await owner(token, { cmd: 'list' })).status).toBe(401)
    expect((await signed({ cmd: 'token-revoke', tokenId })).status).toBe(404)
  })
})
