/**
 * Feedback and support requests (gateway/site/app/contact.php) under PHP's own web server: kept, mailed to the owner
 * with Reply-To the person, a receipt for support; what is refused; the site's and the program's short answers; the
 * owner's list. Mail is written to files. Skipped without php.
 */
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newDeviceKey, signRequest } from './gateway-sign.ts'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('contact.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const admin = newDeviceKey()
const mailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-contact-mail-'))
let gw: TestGateway

const post = (fields: Record<string, string>) =>
  fetch(gw.base + '/contact', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' })
const mails = () => fs.readdirSync(mailDir).sort().map((f) => fs.readFileSync(path.join(mailDir, f), 'utf8'))
const adminCall = async (b: object) => {
  const text = JSON.stringify(b)
  const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
  const r = await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })
  return { status: r.status, body: await r.json() }
}

describe.skipIf(!havePhp)('feedback and support (PHP)', () => {
  beforeAll(async () => {
    gw = await startTestGateway([
      `'mail_transport' => 'file:${mailDir.replace(/\\/g, '/')}'`, `'licence_signing_seed' => '${randomBytes(32).toString('base64')}'`,
      `'admin_public_keys' => ['${admin.publicKey}']`, `'sales_email' => 'owner@example.com'`, `'support_email' => 'help@example.com'`,
      `'site_origin' => 'https://site.example'`, `'contact_rate_address' => 8`,
    ], { licencePublicKey: '' })
  })
  afterAll(() => { gw?.stop(); fs.rmSync(mailDir, { recursive: true, force: true }) })

  it('a support request is kept, mailed to the owner (reply goes to the person) and the person gets a receipt', async () => {
    const n = mails().length
    const r = await post({ kind: 'support', topic: 'phone', email: 'Asha@Example.com', message: 'My phone does not connect.\nI typed the code.', version: '1.1.0', edition: 'hero', from: 'app', website: '' })
    expect(r.status).toBe(200)
    expect(await r.text()).toContain('We have your request')
    const sent = mails().slice(n)
    expect(sent).toHaveLength(2)
    const owner = sent.find((m) => m.startsWith('To: help@example.com'))!
    expect(owner).toContain('Reply-To: asha@example.com')
    expect(owner).toContain('Subject: Support: The phone app (asha@example.com)')
    expect(owner).toMatch(/Reference: msg_[0-9a-f]{12}/)
    expect(owner).toContain('Version: 1.1.0')
    expect(owner).toContain('Edition: hero')
    expect(owner).toContain('My phone does not connect.\nI typed the code.')
    const receipt = sent.find((m) => m.startsWith('To: asha@example.com'))!
    expect(receipt).toContain(/Reference: (msg_[0-9a-f]{12})/.exec(owner)![1])
    expect(receipt).not.toContain('Reply-To')
  })

  it('feedback needs no address, carries its rating, and sends no receipt', async () => {
    const n = mails().length
    expect((await post({ kind: 'feedback', rating: '4', message: 'Love the whiteboard.' })).status).toBe(200)
    const sent = mails().slice(n)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatch(/^To: help@example\.com\nSubject: Feedback \*\*\*\* \(no address\)/)
    expect(sent[0]).toContain('Rating: 4 of 5')
  })

  it('refused: no message, support without an address, a bad address, too long, an unknown kind; a robot is thanked and nothing is sent', async () => {
    const n = mails().length
    expect(await (await post({ kind: 'support', email: 'a@example.com', message: '  ' })).text()).toContain('Please write a message')
    expect(await (await post({ kind: 'support', message: 'help' })).text()).toContain('so we can answer')
    expect(await (await post({ kind: 'feedback', email: 'not an address', message: 'hi' })).text()).toContain('valid e-mail address')
    expect(await (await post({ kind: 'feedback', message: 'x'.repeat(4001) })).text()).toContain('under 4000')
    expect((await post({ kind: 'praise', message: 'hi' })).status).toBe(400)
    expect((await post({ kind: 'feedback', message: 'buy now', website: 'x' })).status).toBe(200)
    expect(mails().length).toBe(n)
  })

  it('the site and the program get a short answer (the site may read it)', async () => {
    const r = await post({ kind: 'feedback', message: 'From the site', via: 'site', from: 'site' })
    expect(r.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(r.headers.get('access-control-allow-origin')).toBe('https://site.example')
    expect(await r.json()).toEqual({ state: 'sent', message: expect.stringContaining('Thank you') })
    const bad = await post({ kind: 'support', message: 'x', via: 'app' })
    expect([bad.status, (await bad.json()).state]).toEqual([200, 'invalid'])
  })

  it('at most contact_rate_address messages an hour from one address', async () => {
    // every message that reached the limit check counts; earlier tests used some of the 8
    let last = 0
    for (let i = 0; i < 8; i++) last = (await post({ kind: 'feedback', message: `more ${i}`, via: 'site' })).status
    expect(last).toBe(429)
  })

  it("the owner's list: newest first, with what was sent", async () => {
    const r = await adminCall({ cmd: 'messages', limit: 500 })
    expect(r.status).toBe(200)
    const list = r.body.messages as { kind: string; email: string | null; topic: string | null; message: string; meta: string }[]
    const support = list.find((m) => m.kind === 'support')!
    expect(support).toMatchObject({ email: 'asha@example.com', topic: 'phone' })
    expect(JSON.parse(support.meta)).toMatchObject({ from: 'app', version: '1.1.0', edition: 'hero' })
    expect(list.find((m) => m.message === 'Love the whiteboard.')).toMatchObject({ kind: 'feedback', email: null, topic: null })
    expect(list.some((m) => m.message === 'buy now')).toBe(false)
  })
})
