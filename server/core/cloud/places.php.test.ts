/**
 * Founding places (gateway/site/app/places.php, and the Free cap in signup.php) under PHP's own web server, with small
 * caps: the counts for the site, a reservation held only after its address is confirmed, the person and the owner told,
 * the caps (also two confirmations racing for the last place), one place per address, the owner's list. Mail is
 * written to files. Skipped without php.
 */
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newDeviceKey, signRequest } from './gateway-sign.ts'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('places.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const seed = randomBytes(32)
const admin = newDeviceKey()
const mailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-places-mail-'))
let gw: TestGateway

const form = (url: string, fields: Record<string, string>) =>
  fetch(gw.base + url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' })
const mails = () => fs.readdirSync(mailDir).sort().map((f) => fs.readFileSync(path.join(mailDir, f), 'utf8'))
const places = async () => (await (await fetch(gw.base + '/v1/places')).json()).places
const sql = (statement: string) => spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec($argv[2]);', gw.databaseFile, statement], { encoding: 'utf8' })

/** a reservation form sent; the token of the link mailed for it */
async function reserve(edition: string, email: string, name = 'Asha Verma'): Promise<string> {
  const before = mails().length
  const r = await form('/reserve', { edition, name, email, note: 'a stock app', agree: '1', website: '' })
  expect(r.status).toBe(200)
  const after = mails()
  expect(after.length).toBe(before + 1)
  return /\/reserve\/confirm\?t=([A-Za-z0-9_-]{43})/.exec(after.at(-1)!)![1]
}
const hold = (t: string) => form('/reserve/confirm', { t })

describe.skipIf(!havePhp)('founding places (PHP)', () => {
  beforeAll(async () => {
    gw = await startTestGateway([
      `'signup' => true`, `'mail_transport' => 'file:${mailDir.replace(/\\/g, '/')}'`, `'licence_signing_seed' => '${seed.toString('base64')}'`,
      `'admin_public_keys' => ['${admin.publicKey}']`, `'sales_email' => 'owner@example.com'`, `'site_origin' => 'https://site.example'`,
      `'cap_free' => 2`, `'cap_hero' => 2`, `'cap_superhero' => 1`, `'reserve_rate_address' => 50`, `'signup_rate_address' => 50`,
    ], { licencePublicKey: '' })
  })
  afterAll(() => { gw?.stop(); fs.rmSync(mailDir, { recursive: true, force: true }) })

  it('the counts for the site: caps, taken, left, readable from the site only', async () => {
    const r = await fetch(gw.base + '/v1/places')
    expect(r.headers.get('access-control-allow-origin')).toBe('https://site.example')
    const body = await r.json()
    expect(body.places).toEqual({ free: { cap: 2, taken: 0, left: 2 }, hero: { cap: 2, taken: 0, left: 2 }, superhero: { cap: 1, taken: 0, left: 1 } })
    expect(body.subscriptionFrom).toBe('2027-03')
  })

  it('a reservation holds a place only after its address is confirmed; the person and the owner are told', async () => {
    const t = await reserve('hero', 'First@Example.com')
    expect((await places()).hero.taken).toBe(0)
    expect((await fetch(gw.base + `/reserve/confirm?t=${t}`)).status).toBe(200) // opening the link uses nothing up
    expect((await places()).hero.taken).toBe(0)
    const n = mails().length
    const r = await hold(t)
    expect(r.status).toBe(200)
    expect(await r.text()).toContain('1 of 2')
    const sent = mails().slice(n)
    expect(sent.some((m) => m.startsWith('To: owner@example.com') && m.includes('place 1 of 2') && m.includes('first@example.com') && m.includes('a stock app'))).toBe(true)
    expect(sent.some((m) => m.startsWith('To: first@example.com') && m.includes('number 1 of 2'))).toBe(true)
    expect((await places()).hero).toEqual({ cap: 2, taken: 1, left: 1 })
    expect((await hold(t)).status).toBe(410) // the link works once
  })

  it('a robot, a missing name, no agreement and an unknown edition send nothing', async () => {
    const n = mails().length
    expect((await form('/reserve', { edition: 'hero', name: 'Bot', email: 'bot@example.com', agree: '1', website: 'x' })).status).toBe(200)
    expect(await (await form('/reserve', { edition: 'hero', name: '', email: 'a@example.com', agree: '1' })).text()).toContain('Please give your name')
    expect(await (await form('/reserve', { edition: 'hero', name: 'A', email: 'a@example.com' })).text()).toContain('Please give your name')
    expect((await form('/reserve', { edition: 'gold', name: 'A', email: 'a@example.com', agree: '1' })).status).toBe(400)
    expect(mails().length).toBe(n)
  })

  it('one place per address and edition: reserving again mails the place already held, and holds no second one', async () => {
    const n = mails().length
    expect((await form('/reserve', { edition: 'hero', name: 'Asha', email: 'FIRST@example.com', agree: '1' })).status).toBe(200)
    const sent = mails().slice(n)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatch(/^To: first@example\.com/)
    expect(sent[0]).toContain('already holds founding Hero place 1 of 2')
    expect(sent[0]).not.toContain('/reserve/confirm')
    expect((await places()).hero.taken).toBe(1)
  })

  it('the cap: the last place goes to one of two confirmations; then the form refuses and nothing is mailed', async () => {
    const a = await reserve('superhero', 'a@example.com')
    const b = await reserve('superhero', 'b@example.com')
    const [ra, rb] = await Promise.all([hold(a), hold(b)])
    expect([ra.status, rb.status].sort()).toEqual([200, 410])
    expect((await places()).superhero).toEqual({ cap: 1, taken: 1, left: 0 })
    const n = mails().length
    const r = await form('/reserve', { edition: 'superhero', name: 'C', email: 'c@example.com', agree: '1' })
    expect(r.status).toBe(410)
    expect(await r.text()).toContain('monthly subscription')
    expect(mails().length).toBe(n)
  })

  it('the Free cap: after 2 licences a new address is refused; an address that has its licence still gets a new file', async () => {
    const signUp = async (email: string) => {
      await form('/signup', { email, agree: '1', website: '' })
      const t = /\/signup\/confirm\?t=([A-Za-z0-9_-]{43})/.exec(mails().at(-1)!)![1]
      return form('/signup/confirm', { t })
    }
    expect((await signUp('free1@example.com')).status).toBe(200)
    expect((await signUp('free2@example.com')).status).toBe(200)
    expect((await places()).free).toEqual({ cap: 2, taken: 2, left: 0 })
    expect((await fetch(gw.base + '/signup')).status).toBe(410)
    const n = mails().length
    expect((await form('/signup', { email: 'free3@example.com', agree: '1' })).status).toBe(410)
    expect(mails().length).toBe(n)
    expect((await signUp('free1@example.com')).status).toBe(200) // a lost file: same licence, new file
    expect((await places()).free.taken).toBe(2)
  })

  it('a link for a new address mailed before the Free places ran out gives no licence after', async () => {
    sql(`DELETE FROM lic_signups WHERE email = 'free2@example.com'`) // one place free again
    await form('/signup', { email: 'late1@example.com', agree: '1' })
    const t1 = /\/signup\/confirm\?t=([A-Za-z0-9_-]{43})/.exec(mails().at(-1)!)![1]
    await form('/signup', { email: 'late2@example.com', agree: '1' })
    const t2 = /\/signup\/confirm\?t=([A-Za-z0-9_-]{43})/.exec(mails().at(-1)!)![1]
    expect((await form('/signup/confirm', { t: t1 })).status).toBe(200)
    expect((await form('/signup/confirm', { t: t2 })).status).toBe(410)
  })

  it('the site sends in the background (via=site): a short JSON answer it may read; plain browsers still get pages', async () => {
    const json = async (url: string, fields: Record<string, string>) => {
      const r = await form(url, { ...fields, via: 'site' })
      expect(r.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expect(r.headers.get('access-control-allow-origin')).toBe('https://site.example')
      return { status: r.status, body: await r.json() }
    }
    const n = mails().length
    expect(await json('/reserve', { edition: 'hero', name: 'Neha', email: 'neha@example.com', agree: '1' })).toEqual({ status: 200, body: { state: 'sent', message: expect.any(String) } })
    expect(mails().length).toBe(n + 1)
    expect((await json('/reserve', { edition: 'hero', name: '', email: 'x@example.com', agree: '1' })).body.state).toBe('invalid')
    expect((await json('/reserve', { edition: 'gold', name: 'X', email: 'x@example.com', agree: '1' })).body.state).toBe('invalid')
    const full = await json('/reserve', { edition: 'superhero', name: 'Late', email: 'late@example.com', agree: '1' })
    expect([full.status, full.body.state]).toEqual([410, 'full'])
    expect(full.body.message).toContain('monthly subscription')
    expect((await json('/signup', { email: 'not an address', agree: '1' })).body.state).toBe('invalid')
    expect((await json('/signup', { email: 'free9@example.com', agree: '1' })).body.state).toBe('full') // Free is full in this test
    // without via=site: the page, in the new look
    const page = await form('/reserve', { edition: 'hero', name: 'Page', email: 'page@example.com', agree: '1' })
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await page.text()).toContain('Check your e-mail')
  })

  it("the owner's list: counts and who holds each place", async () => {
    const text = JSON.stringify({ cmd: 'reservations' })
    const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
    const r = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
    expect(r.status).toBe(200)
    const body = await r.json()
    expect(body.places.hero.taken).toBe(1)
    expect(body.reservations.map((x: { edition: string; place: number; email: string }) => `${x.edition} ${x.place} ${x.email}`)).toEqual(['hero 1 first@example.com', 'superhero 1 ' + body.reservations[1].email])
  })

  it('the owner gives a place back: it is free again for the next person; an unknown id is refused', async () => {
    const admin1 = async (b: object) => {
      const text = JSON.stringify(b)
      const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
      const r = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
      return { status: r.status, body: await r.json() }
    }
    const held = (await admin1({ cmd: 'reservations' })).body.reservations.find((x: { edition: string }) => x.edition === 'superhero')
    expect((await places()).superhero.left).toBe(0)
    const r = await admin1({ cmd: 'unreserve', reservationId: held.id })
    expect([r.status, r.body.removed, r.body.places.superhero.left]).toEqual([200, held.id, 1])
    expect((await admin1({ cmd: 'unreserve', reservationId: held.id })).status).toBe(404)
    // the freed place can be taken
    expect((await hold(await reserve('superhero', 'next@example.com'))).status).toBe(200)
    expect((await places()).superhero.left).toBe(0)
    // a test order record removed; an unknown one is refused
    sql(`INSERT INTO lic_orders (order_id, email, edition, licence_id, reservation_id, reservation_made, amount, currency, created_at, refunded_at) VALUES ('order_T1', 't@example.com', 'hero', 'lic_x', NULL, 0, '29.99', 'USD', 1, NULL)`)
    expect((await admin1({ cmd: 'orders' })).body.orders.map((o: { order_id: string }) => o.order_id)).toContain('order_T1')
    expect((await admin1({ cmd: 'delete-order', orderId: 'order_T1' })).body).toEqual({ deleted: 'order_T1' })
    expect((await admin1({ cmd: 'orders' })).body.orders.map((o: { order_id: string }) => o.order_id)).not.toContain('order_T1')
    expect((await admin1({ cmd: 'delete-order', orderId: 'order_T1' })).status).toBe(404)
  })
})
