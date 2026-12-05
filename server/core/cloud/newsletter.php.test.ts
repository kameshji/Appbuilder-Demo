/**
 * The newsletter (gateway/site/app/newsletter.php) under PHP's own web server: signing up with a confirmation link,
 * and cron sending a due issue once, with the unsubscribe link, leaving drafts and future issues alone. Mail is
 * written to files. Skipped without php.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'

if (!havePhp) console.warn('newsletter.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const mailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-news-mail-'))
const issueDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-news-issues-'))
const slash = (p: string) => p.replace(/\\/g, '/')
let gw: TestGateway

const post = (p: string, fields: Record<string, string>) =>
  fetch(gw.base + p, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' })
const mails = () => fs.readdirSync(mailDir).sort().map((f) => fs.readFileSync(path.join(mailDir, f), 'utf8'))
const issue = (name: string, subject: string, after: string, body: string) => fs.writeFileSync(path.join(issueDir, name), `Subject: ${subject}\r\nSend-after: ${after}\r\n\r\n${body}\r\n`)

describe.skipIf(!havePhp)('newsletter (PHP)', () => {
  beforeAll(async () => {
    gw = await startTestGateway([
      `'mail_transport' => 'file:${slash(mailDir)}'`, `'licence_signing_seed' => '${randomBytes(32).toString('base64')}'`,
      `'newsletter_dir' => '${slash(issueDir)}'`, `'newsletter_per_run' => 1`,
    ], { licencePublicKey: '' })
  })
  afterAll(() => { gw?.stop(); for (const d of [mailDir, issueDir]) fs.rmSync(d, { recursive: true, force: true }) })

  it('signs up only through the link in the e-mail, after one button', async () => {
    expect(await (await fetch(gw.base + '/newsletter')).text()).toContain('The Pothipath newsletter')
    expect(await (await fetch(gw.base + '/newsletter/')).text()).toContain('The Pothipath newsletter')
    expect(await (await post('/newsletter', { name: 'Ravi Kumar', email: 'ravi@example.com', website: '' })).text()).toContain('Check your e-mail')
    const link = /https?:\/\/\S+\/newsletter\/confirm\?\S+/.exec(mails().find((m) => m.startsWith('To: ravi@example.com'))!)![0]
    const u = new URL(link)
    const ask = await fetch(gw.base + u.pathname + u.search)
    expect(await ask.text()).toContain('Yes, subscribe me')
    expect(await (await post('/newsletter/confirm', { e: u.searchParams.get('e')!, t: 'x'.repeat(43) })).text()).toContain('does not work')
    expect(await (await post('/newsletter/confirm', { e: u.searchParams.get('e')!, t: u.searchParams.get('t')! })).text()).toContain('You are on the list')
    await post('/newsletter', { name: 'Mina', email: 'mina@example.com', website: '' })
    const m = new URL(/https?:\/\/\S+\/newsletter\/confirm\?\S+/.exec(mails().find((x) => x.startsWith('To: mina@example.com'))!)![0])
    await post('/newsletter/confirm', { e: m.searchParams.get('e')!, t: m.searchParams.get('t')! })
  })

  it('cron sends a due issue once to each subscriber, a few a run, and leaves drafts and future issues', async () => {
    issue('2000-01-01-first.txt', 'Issue one', '2000-01-01T10:00:00+05:30', 'Hello {name}, the first issue.')
    issue('_draft.txt', 'Draft', '2000-01-01T10:00:00+05:30', 'Not yet.')
    issue('2999-01-01-later.txt', 'Later', '2999-01-01T10:00:00+05:30', 'Not yet either.')
    // the subscribers joined now, after the issue was due a long time ago: an old issue does not go to new subscribers
    expect(gw.cron()).toContain('"newsletter":0')
    issue('2000-01-01-first.txt', 'Issue one', new Date(Date.now() - 60_000).toISOString(), 'Hello {name}, the first issue.')
    const n = mails().length
    expect(gw.cron()).toContain('"newsletter":1')
    expect(gw.cron()).toContain('"newsletter":1')
    expect(gw.cron()).toContain('"newsletter":0')
    const sent = mails().slice(n)
    expect(sent).toHaveLength(2)
    expect(sent.map((m) => m.split('\n')[0]).sort()).toEqual(['To: mina@example.com', 'To: ravi@example.com'])
    const ravi = sent.find((m) => m.startsWith('To: ravi@example.com'))!
    expect(ravi).toContain('Subject: Issue one')
    expect(ravi).toContain('Hello Ravi, the first issue.')
    const t = /unsubscribe\?t=([A-Za-z0-9_-]{43})/.exec(ravi)![1]
    expect(await (await post('/newsletter/unsubscribe', { t })).text()).toContain('You are off the list')
    expect(sent.join('\n')).not.toContain('Not yet')
  })
})
