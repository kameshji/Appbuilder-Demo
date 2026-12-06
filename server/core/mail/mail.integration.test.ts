/**
 * PA Studio Mail in a real install against the sandbox PostgreSQL, with a fake IMAP server (fake-imap.ts) and the fake
 * SMTP server (identity/fake-smtp.ts) on this computer; no real mail account is ever used.
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/mail
 * Not there in the suite. In Personal: two accounts in one list (inbox and sent, also mail sent from another client),
 * read state both ways, search and filters, reading (HTML cleaned, attachments), sending with a copy in Sent (or not,
 * when the provider files it), replies, a changed UIDVALIDITY, deletions on the server, IDLE, the password never
 * returned, OAuth refused with 501.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startFakeSmtp, type FakeSmtp } from '../identity/fake-smtp.ts'
import { startFakeImap, type FakeImap } from './fake-imap.ts'
import { startMail, stopMail } from './index.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/mail integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
const wait = async (cond: () => Promise<boolean> | boolean, ms = 8000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await cond()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('timed out')
}
const mail = (from: string, to: string, subject: string, body = 'Hello', extra = '') =>
  `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nDate: Sat, 05 Dec 2026 10:00:00 +0000\r\nMessage-ID: <${subject.replace(/\W/g, '')}.${Math.random().toString(36).slice(2)}@test>\r\n${extra}\r\n${body}\r\n`

describe.skipIf(!PG_URL)('the suite has no mail', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('mail0') }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)
  it('every mail route answers 404', async () => {
    const routes = h.app.router.routes().filter((r) => r.pattern.startsWith('/mail'))
    expect(routes.length).toBeGreaterThanOrEqual(12)
    for (const r of routes) {
      const res = await h.admin.req(r.method, r.pattern.replace(':id', 'x').replace(':index', '0'), r.method === 'GET' ? undefined : {})
      expect([res.status, code(res)], r.key).toEqual([404, 'not-found'])
    }
  })
})

describe.skipIf(!PG_URL)('mail in PA Studio (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let imap: FakeImap
  let smtp: FakeSmtp
  // the owner's two mailboxes on his hosting (test names), and a Gmail-like account that files sent mail itself
  const A = 'bookings@pothipath.test'
  const B = 'me@kameshji.test'
  const G = 'owner@gmail.test'
  let idA = ''
  let idB = ''
  let idG = ''
  const account = (email: string, password: string, extra: Record<string, unknown> = {}) => ({
    label: email.split('@')[1], email, fromName: 'Kamesh', preset: 'other', password,
    imap: { host: '127.0.0.1', port: imap.port, security: 'none' }, smtp: { host: '127.0.0.1', port: smtp.port, security: 'none' }, ...extra,
  })
  const list = async (q = '') => (await h.admin.get(`/mail/messages${q}`)).data as { messages: { id: string; accountId: string; folder: string; subject: string; seen: boolean; from: { address: string }; hasAttachments: boolean }[]; next: string | null }

  beforeAll(async () => {
    imap = await startFakeImap()
    smtp = await startFakeSmtp()
    imap.addUser(A, 'pw-a')
    imap.addUser(B, 'pw-b')
    imap.addUser(G, 'app-pass-g')
    p = await startPersonalHarness('mail1', 'free')
    h = p.h
  }, 90_000)
  afterAll(async () => {
    stopMail(h?.app.services)
    await p?.close()
    await imap?.close()
    await smtp?.close()
  }, 60_000)

  it('presets include StackCP; an account with a wrong password is refused and nothing is stored', async () => {
    const pr = await h.admin.get('/mail/presets')
    expect(pr.data.presets.map((x: { key: string }) => x.key)).toEqual(expect.arrayContaining(['stackcp', 'gmail', 'outlook', 'yahoo', 'zoho', 'icloud', 'other']))
    const bad = await h.admin.post('/mail/accounts', account(A, 'wrong-secret'))
    expect(bad.status).toBe(422)
    expect(bad.data.error.message).toMatch(/IMAP: the server refused the sign-in/)
    expect(JSON.stringify(bad.data)).not.toContain('wrong-secret')
    expect((await h.admin.get('/mail/accounts')).data.accounts).toEqual([])
    const check = await h.admin.post('/mail/accounts/check', account(A, 'pw-a'))
    expect(check.data).toMatchObject({ imap: { ok: true, sentFolder: 'Sent' }, smtp: { ok: true } })
  })

  it('OAuth sign-in is a hook only (501), plain connections only to this computer', async () => {
    const o = await h.admin.post('/mail/accounts', { ...account('x@outlook.test', 'p'), auth: 'oauth2' })
    expect(o.status).toBe(501)
    expect(o.data.error.message).toMatch(/OAuth/)
    const plainRemote = await h.admin.post('/mail/accounts', { ...account('y@x.test', 'p'), imap: { host: 'imap.example.com', port: 143, security: 'none' } })
    expect([plainRemote.status, plainRemote.data.error.field]).toEqual([422, 'imap.security'])
    const noCert = await h.admin.post('/mail/accounts', { ...account('y@x.test', 'p'), imap: { host: 'imap.example.com', port: 993, security: 'tls' }, verifyCertificate: false })
    expect([noCert.status, noCert.data.error.field]).toEqual([422, 'verifyCertificate'])
  })

  it('two accounts: one list of received and sent mail, also mail sent from a phone', async () => {
    imap.deliver(A, 'INBOX', mail('Guest <guest@example.test>', A, 'New booking for Sunday', 'Booking 42'))
    imap.deliver(A, 'INBOX', mail('Site <noreply@pothipath.test>', A, 'Old alert', 'x'), ['\\Seen'])
    imap.deliver(B, 'INBOX', mail('Friend <f@example.test>', B, 'Chai tomorrow?', 'At 5'))
    // sent from the phone's mail app: only in the Sent folder
    imap.deliver(B, 'Sent', mail(`Kamesh <${B}>`, 'client@example.test', 'Quote from phone', 'Rs 5000'), ['\\Seen'])
    const a = await h.admin.post('/mail/accounts', account(A, 'pw-a'))
    expect(a.status).toBe(200)
    expect(a.data).toMatchObject({ email: A, hasPassword: true, sentCopy: 'append' })
    expect(JSON.stringify(a.data)).not.toContain('pw-a')
    idA = a.data.id
    const b = await h.admin.post('/mail/accounts', account(B, 'pw-b'))
    idB = b.data.id
    const dup = await h.admin.post('/mail/accounts', account(B, 'pw-b'))
    expect(dup.status).toBe(409)
    // the stored password is sealed
    const stored = await h.q<{ secret_sealed: string }>(`SELECT secret_sealed FROM env_default.ab_mail_accounts`)
    for (const r of stored) expect(r.secret_sealed).not.toMatch(/pw-/)

    const s = await h.admin.post('/mail/sync', {})
    expect(s.data.results.map((r: { ok: boolean; problem: string | null }) => [r.ok, r.problem])).toEqual([[true, null], [true, null]])
    const inbox = await list('?folder=inbox')
    expect(inbox.messages.map((m) => m.subject).sort()).toEqual(['Chai tomorrow?', 'New booking for Sunday', 'Old alert'])
    expect(inbox.messages.find((m) => m.subject === 'Chai tomorrow?')!.accountId).toBe(idB)
    const sent = await list('?folder=sent')
    expect(sent.messages.map((m) => m.subject)).toEqual(['Quote from phone'])
    expect((await list('?folder=all')).messages).toHaveLength(4)
    expect((await list(`?folder=all&account=${idA}`)).messages).toHaveLength(2)
    expect((await list('?folder=inbox&unread=1')).messages.map((m) => m.subject).sort()).toEqual(['Chai tomorrow?', 'New booking for Sunday'])
    expect((await list('?folder=all&q=sunday')).messages.map((m) => m.subject)).toEqual(['New booking for Sunday'])
    // the address is searched too: both of A's messages went to bookings@
    expect((await list('?folder=all&q=bookings%40')).messages).toHaveLength(2)
    expect((await list('?folder=all&q=guest%40example')).messages).toHaveLength(1)
    expect((await list('?folder=all&q=Rs%205000')).messages).toHaveLength(1)
    const accts = (await h.admin.get('/mail/accounts')).data.accounts
    expect(accts.map((x: { email: string; unread: number }) => [x.email, x.unread])).toEqual([[A, 1], [B, 1]])
    // syncing again brings nothing twice
    await h.admin.post('/mail/sync', {})
    expect((await list('?folder=all')).messages).toHaveLength(4)
  })

  it('reading marks read here and on the server; read elsewhere shows here', async () => {
    const m = (await list('?folder=inbox&q=Sunday')).messages[0]!
    const r = await h.admin.get(`/mail/messages/${m.id}`)
    expect(r.data).toMatchObject({ subject: 'New booking for Sunday', seen: true })
    expect(r.data.text).toContain('Booking 42')
    await wait(() => imap.mailbox(A, 'INBOX').messages[0]!.flags.has('\\Seen'))
    // read on the phone: the flag on the server comes back here
    imap.mailbox(B, 'INBOX').messages[0]!.flags.add('\\Seen')
    await h.admin.post('/mail/sync', { accountId: idB })
    expect((await list('?folder=inbox&unread=1')).messages).toEqual([])
    // marked unread here goes to the server too
    const u = await h.admin.patch(`/mail/messages/${m.id}`, { seen: false })
    expect(u.data.seen).toBe(false)
    await wait(() => !imap.mailbox(A, 'INBOX').messages[0]!.flags.has('\\Seen'))
  })

  it('HTML is cleaned and served in a sandbox; attachments are listed and downloaded', async () => {
    const raw = [
      `From: Shop <shop@example.test>`, `To: ${A}`, 'Subject: Invoice', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="X"', '',
      '--X', 'Content-Type: text/html; charset=utf-8', '', '<p onclick="steal()">Your <b>invoice</b><img src="https://track.example/p.gif"><script>alert(1)</script></p>',
      '--X', 'Content-Type: application/pdf; name="invoice.pdf"', 'Content-Disposition: attachment; filename="invoice.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.4 test').toString('base64'),
      '--X--', '',
    ].join('\r\n')
    imap.deliver(A, 'INBOX', raw)
    await h.admin.post('/mail/sync', { accountId: idA })
    const m = (await list('?q=Invoice')).messages[0]!
    expect(m.hasAttachments).toBe(true)
    const r = await h.admin.get(`/mail/messages/${m.id}`)
    expect(r.data).toMatchObject({ hasHtml: true, remoteImages: 1, attachments: [{ index: 0, fileName: 'invoice.pdf', contentType: 'application/pdf' }] })
    const page = await fetch(`${h.base}/api/v1/mail/messages/${m.id}/html`, { headers: { Cookie: h.admin.cookie } })
    expect(page.headers.get('content-security-policy')).toMatch(/^sandbox .*default-src 'none'.*img-src data:/)
    const html = await page.text()
    expect(html).toContain('<b>invoice</b>')
    expect(html).not.toMatch(/onclick|script|track\.example/)
    const file = await fetch(`${h.base}/api/v1/mail/messages/${m.id}/attachments/0`, { headers: { Cookie: h.admin.cookie } })
    expect(file.headers.get('content-type')).toBe('application/octet-stream')
    expect(file.headers.get('content-disposition')).toContain('invoice.pdf')
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('%PDF-1.4 test')
    expect((await h.admin.get(`/mail/messages/${m.id}/attachments/5`)).status).toBe(404)
  })

  it('sends through the chosen account, keeps a copy in Sent, and replies thread', async () => {
    const original = (await list('?q=Chai')).messages[0]!
    const full = (await h.admin.get(`/mail/messages/${original.id}`)).data
    const r = await h.admin.post('/mail/send', { accountId: idB, to: ['f@example.test'], bcc: ['archive@example.test'], subject: 'Re: Chai tomorrow?', text: 'Yes, 5 is fine.', replyTo: original.id })
    expect(r.status).toBe(200)
    expect(r.data).toMatchObject({ copy: 'appended', problem: null })
    const got = await smtp.waitFor(1)
    expect(got[0]!.from).toBe(B)
    expect(got[0]!.to.sort()).toEqual(['archive@example.test', 'f@example.test'])
    expect(got[0]!.headers['in-reply-to']).toBe(full.messageId)
    expect(got[0]!.headers['auto-submitted']).toBeUndefined()
    expect(got[0]!.data).not.toMatch(/^Bcc:/m)
    // the copy in Sent (with the blind copy, seen), and it shows in the list after the sync
    const copy = imap.mailbox(B, 'Sent').messages.at(-1)!
    expect(copy.flags.has('\\Seen')).toBe(true)
    expect(copy.raw.toString()).toMatch(/^Bcc: <archive@example.test>/)
    await wait(async () => (await list('?folder=sent')).messages.some((m) => m.subject === 'Re: Chai tomorrow?'))
    const sentItem = (await list('?folder=sent&q=5%20is%20fine')).messages[0]!
    expect(sentItem.accountId).toBe(idB)
    expect((await h.admin.get(`/mail/messages/${original.id}`)).data.answered).toBe(true)
    // refused before anything is sent
    expect((await h.admin.post('/mail/send', { accountId: idB, to: ['not an address'], subject: 's', text: 't' })).status).toBe(422)
    expect((await h.admin.post('/mail/send', { accountId: idB, to: [], subject: 's', text: 't' })).status).toBe(422)
    expect(smtp.inbox).toHaveLength(1)
  })

  it('a provider that files sent mail itself gets no second copy', async () => {
    const g = await h.admin.post('/mail/accounts', account(G, 'app-pass-g', { preset: 'gmail', sentCopy: 'provider' }))
    expect(g.status).toBe(200)
    idG = g.data.id
    const before = imap.mailbox(G, 'Sent').messages.length
    const r = await h.admin.post('/mail/send', { accountId: idG, to: ['x@example.test'], subject: 'From Gmail', text: 'hi' })
    expect(r.data).toMatchObject({ copy: 'provider' })
    expect(imap.mailbox(G, 'Sent').messages.length).toBe(before)
  })

  it('deleted on the server goes here; a new UIDVALIDITY starts the folder again', async () => {
    const before = (await list(`?folder=inbox&account=${idA}`)).messages.length
    imap.expunge(A, 'INBOX', imap.mailbox(A, 'INBOX').messages[1]!.uid)
    await h.admin.post('/mail/sync', { accountId: idA })
    expect((await list(`?folder=inbox&account=${idA}`)).messages.length).toBe(before - 1)
    imap.renumber(A, 'INBOX')
    await h.admin.post('/mail/sync', { accountId: idA })
    const after = await list(`?folder=inbox&account=${idA}`)
    expect(after.messages.length).toBe(before - 1)
    expect(new Set(after.messages.map((m) => m.subject)).size).toBe(after.messages.length)
  })

  it('a sync error is kept on the account; a new password fixes it', async () => {
    imap.users.get(B)!.password = 'changed'
    const s = await h.admin.post('/mail/sync', { accountId: idB })
    expect(s.data.results[0]).toMatchObject({ ok: false })
    const acct = (await h.admin.get('/mail/accounts')).data.accounts.find((x: { id: string }) => x.id === idB)
    expect(acct.lastError).toMatch(/refused the sign-in/)
    const fix = await h.admin.patch(`/mail/accounts/${idB}`, { password: 'changed' })
    expect(fix.status).toBe(200)
    expect((await h.admin.post('/mail/sync', { accountId: idB })).data.results[0].ok).toBe(true)
    expect((await h.admin.get('/mail/accounts')).data.accounts.find((x: { id: string }) => x.id === idB).lastError).toBeNull()
  })

  it('IDLE: a new message appears without pressing Refresh', async () => {
    startMail(h.app.services, { intervalMs: 0, idle: true, firstSyncMs: 10 })
    await wait(() => imap.idling() >= 3, 10_000)
    imap.deliver(B, 'INBOX', mail('Website <noreply@pothipath.test>', B, 'Booking alert via IDLE'))
    await wait(async () => (await list('?q=via%20IDLE')).messages.length === 1, 10_000)
    stopMail(h.app.services)
  }, 30_000)

  it('paging, and deleting an account removes its copy here only', async () => {
    const first = await list('?folder=all&limit=2')
    expect(first.messages).toHaveLength(2)
    expect(first.next).toBeTruthy()
    const second = await list(`?folder=all&limit=2&before=${encodeURIComponent(first.next!)}`)
    expect(second.messages[0]!.id).not.toBe(first.messages[1]!.id)
    const onServer = imap.mailbox(A, 'INBOX').messages.length
    expect((await h.admin.del(`/mail/accounts/${idA}`)).status).toBe(200)
    expect((await list(`?folder=all&account=${idA}`)).messages).toEqual([])
    expect(imap.mailbox(A, 'INBOX').messages.length).toBe(onServer)
    expect((await h.admin.get('/mail/messages/nope')).status).toBe(404)
  })
})
