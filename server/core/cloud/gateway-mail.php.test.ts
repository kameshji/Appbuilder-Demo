/**
 * Cloud gateway part G2: the mailbox (gateway/site/app/mail.php) driven by the product's client (gateway-client.ts)
 * and sealing (mail-seal.ts). Mail arrives in order and once; the gateway cannot read it; unconfirmed mail is dropped
 * after the keeping time and both sides are told. Runs the PHP gateway with SQLite (gateway-testkit.ts); skipped,
 * loudly, where php is not installed. MariaDB is covered by scripts/gateway/host-check.mjs on the host.
 */
import fs from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gatewayClient, GatewayError, type GatewayClient } from './gateway-client.ts'
import { deviceIdOf, newDeviceKey, type DeviceKey } from './gateway-sign.ts'
import { havePhp, startTestGateway, type TestGateway } from './gateway-testkit.ts'
import { MailNotOpened, newSyncKey, openMail, sealMail } from './mail-seal.ts'

if (!havePhp) console.warn('gateway-mail.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

describe('sealing mail', () => {
  const key = newSyncKey()
  const e = { from: 'dev_aaaaaaaaaaaaaaaaaaaaaaaa', to: 'dev_bbbbbbbbbbbbbbbbbbbbbbbb', seq: 7 }
  it('opens what it sealed, and every seal is different', () => {
    const content = { table: 'Orders', row: { Customer: 'Asha \u{1F4E6}', Amount: 12.5 } }
    const a = sealMail(key, e, content)
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(openMail(key, e, a)).toEqual(content)
    expect(sealMail(key, e, content)).not.toBe(a)
    expect(a.includes('Orders')).toBe(false)
  })
  it('does not open with another key, another sender, receiver or number, or after a change', () => {
    const a = sealMail(key, e, { x: 1 })
    expect(() => openMail(newSyncKey(), e, a)).toThrow(MailNotOpened)
    expect(() => openMail(key, { ...e, from: e.to }, a)).toThrow(MailNotOpened)
    expect(() => openMail(key, { ...e, to: e.from }, a)).toThrow(MailNotOpened)
    expect(() => openMail(key, { ...e, seq: 8 }, a)).toThrow(MailNotOpened)
    const raw = Buffer.from(a, 'base64url')
    for (const at of [0, 5, 14, raw.length - 1]) {
      const changed = Buffer.from(raw)
      changed[at] ^= 1
      expect(() => openMail(key, e, changed.toString('base64url')), `byte ${at}`).toThrow(MailNotOpened)
    }
    expect(() => openMail(key, e, '')).toThrow(MailNotOpened)
    expect(() => sealMail('short', e, 1)).toThrow()
    expect(() => sealMail(key, { ...e, seq: 0 }, 1)).toThrow()
  })
})

describe.skipIf(!havePhp)('the gateway\'s mailbox', () => {
  let gw: TestGateway
  let n = 0
  const client = (key: DeviceKey): GatewayClient => gatewayClient({ endpoint: gw.audience, key, fetch: gw.fetch })
  /** a computer and its phones, registered, with the key each phone shares with the computer */
  async function household(phones = 1) {
    const id = String(++n).padStart(4, '0')
    const lic = { licenceId: `lic_mail0000${id}`, installId: `ins_mail00000000${id}` }
    const pcKey = newDeviceKey()
    const pc = client(pcKey)
    await pc.register(gw.answerFor(pcKey, lic), 'Computer')
    const ph = []
    for (let i = 0; i < phones; i++) {
      const key = newDeviceKey()
      await pc.addPhone(key.publicKey, `Phone ${i + 1}`)
      ph.push({ key, id: deviceIdOf(key.publicKey), api: client(key), sync: newSyncKey() })
    }
    return { lic, pcKey, pc, pcId: deviceIdOf(pcKey.publicKey), phones: ph, phone: ph[0] }
  }
  const failure = async (p: Promise<unknown>): Promise<string> => p.then(() => 'ok', (e) => (e instanceof GatewayError ? `${e.status} ${e.code}` : String(e)))

  beforeAll(async () => {
    gw = await startTestGateway([`'max_phones' => 3`, `'mail_total_bytes' => 500000`])
  }, 30_000)
  afterAll(() => gw?.stop())

  it('carries mail in order and once: a repeated number changes nothing, a number ahead is refused, unconfirmed mail comes again', async () => {
    const h = await household()
    const { pc, pcId, phone } = h
    for (const seq of [1, 2, 3]) {
      const r = await phone.api.mailSend(pcId, seq, sealMail(phone.sync, { from: phone.id, to: pcId, seq }, { entry: `row ${seq}` }))
      expect(r).toEqual({ stored: true, lastSeq: seq, ackedSeq: 0, droppedUpTo: 0 })
    }
    // the answer to number 2 was lost: the phone sends it again, even with other content; nothing changes
    expect(await phone.api.mailSend(pcId, 2, sealMail(phone.sync, { from: phone.id, to: pcId, seq: 2 }, { entry: 'other' }))).toMatchObject({ stored: false, same: false, lastSeq: 3 })
    // the very same piece again: the gateway says so (a sender that lost its count can tell the two cases apart)
    const third = (await pc.mailWaiting()).mail[2]!.body
    expect(await phone.api.mailSend(pcId, 3, third)).toMatchObject({ stored: false, same: true, lastSeq: 3 })
    const ahead = await phone.api.mailSend(pcId, 5, sealMail(phone.sync, { from: phone.id, to: pcId, seq: 5 }, {})).catch((e) => e)
    expect([ahead.status, ahead.code, ahead.data.expected]).toEqual([409, 'out_of_order', 4])

    const first = await pc.mailWaiting()
    expect(first.mail.map((m) => [m.from, m.seq])).toEqual([[phone.id, 1], [phone.id, 2], [phone.id, 3]])
    expect(first.mail.map((m) => openMail<{ entry: string }>(phone.sync, { from: m.from, to: pcId, seq: m.seq }, m.body).entry)).toEqual(['row 1', 'row 2', 'row 3'])
    expect([first.more, first.dropped]).toEqual([false, []])
    // not confirmed yet: the same mail again (the computer skips what it has applied)
    expect((await pc.mailWaiting()).mail.map((m) => m.seq)).toEqual([1, 2, 3])
    expect(await pc.mailAck(phone.id, 2)).toEqual({ lastSeq: 3, ackedSeq: 2, droppedUpTo: 0 })
    expect((await pc.mailWaiting()).mail.map((m) => m.seq)).toEqual([3])
    // confirming again, or more than was sent, does no harm
    expect((await pc.mailAck(phone.id, 1)).ackedSeq).toBe(2)
    expect((await pc.mailAck(phone.id, 99)).ackedSeq).toBe(3)
    expect((await pc.mailWaiting()).mail).toEqual([])
    expect(await phone.api.mailStatus()).toEqual([{ to: pcId, lastSeq: 3, ackedSeq: 3, droppedUpTo: 0 }])
    // the other direction has its own numbers
    expect((await pc.mailSend(phone.id, 1, sealMail(phone.sync, { from: pcId, to: phone.id, seq: 1 }, { outcome: 'applied' }))).stored).toBe(true)
    const back = await phone.api.mailWaiting()
    expect(back.mail.map((m) => [m.from, m.seq])).toEqual([[pcId, 1]])
    expect(openMail(phone.sync, { from: pcId, to: phone.id, seq: 1 }, back.mail[0].body)).toEqual({ outcome: 'applied' })
    // the phone's mail is not the computer's
    expect((await pc.mailWaiting()).mail).toEqual([])
  })

  it('cannot read what it carries: the database holds the sealed text and nothing of the content', async () => {
    const { pcId, phone } = await household()
    const secret = 'CUSTOMER-NAME-Meera-Iyer-4471'
    const sealed = sealMail(phone.sync, { from: phone.id, to: pcId, seq: 1 }, { table: 'SecretTableName', row: { Customer: secret } })
    await phone.api.mailSend(pcId, 1, sealed)
    const file = fs.readFileSync(gw.databaseFile).toString('latin1')
    expect(file.includes(sealed)).toBe(true)
    for (const word of [secret, 'SecretTableName', 'Customer', phone.sync]) expect(file.includes(word), word).toBe(false)
  })

  it('carries mail only between the computer and its own phones', async () => {
    const a = await household(2)
    const b = await household()
    const [p1, p2] = a.phones
    const body = sealMail(p1.sync, { from: p1.id, to: a.pcId, seq: 1 }, {})
    expect(await failure(p1.api.mailSend(p2.id, 1, body))).toBe('403 not_a_pair')
    expect(await failure(p1.api.mailSend(p1.id, 1, body))).toBe('404 no_such_device')
    expect(await failure(p1.api.mailSend(b.pcId, 1, body))).toBe('404 no_such_device')
    expect(await failure(a.pc.mailSend(b.phone.id, 1, body))).toBe('404 no_such_device')
    expect(await failure(p1.api.mailSend(deviceIdOf(newDeviceKey().publicKey), 1, body))).toBe('404 no_such_device')
    expect(await failure(a.pc.mailAck(b.phone.id, 1))).toBe('404 no_such_device')
    expect(await failure(client(newDeviceKey()).mailWaiting())).toBe('401 bad_signature')
    // each phone has its own numbers and its own mail
    await p1.api.mailSend(a.pcId, 1, body)
    await p2.api.mailSend(a.pcId, 1, sealMail(p2.sync, { from: p2.id, to: a.pcId, seq: 1 }, {}))
    const w = await a.pc.mailWaiting()
    expect(w.mail.map((m) => m.from).sort()).toEqual([p1.id, p2.id].sort())
    expect(() => openMail(p2.sync, { from: p1.id, to: a.pcId, seq: 1 }, w.mail.find((m) => m.from === p1.id)!.body)).toThrow(MailNotOpened)
    expect((await b.pc.mailWaiting()).mail).toEqual([])
  })

  it('refuses what is not mail, what is too large, and more than a licence may hold', async () => {
    const { pc, pcId, phone, lic, pcKey } = await household()
    const send = (json: unknown) => gw.fetch(gw.audience + `/v1/mail/${pcId}`, { method: 'POST', body: JSON.stringify(json) }).then((r) => r.status)
    expect(await send({ seq: 1, body: 'x' })).toBe(401) // unsigned
    for (const bad of [{ seq: 0, body: 'abc' }, { seq: 1.5, body: 'abc' }, { seq: '1', body: 'abc' }, { seq: 1 }, { seq: 1, body: '' }, { seq: 1, body: 'not base64url!' }]) {
      expect(await failure((phone.api as any).mailSend(pcId, bad.seq, bad.body)), JSON.stringify(bad)).toBe('400 bad_request')
    }
    expect(await failure(phone.api.mailSend(pcId, 1, 'A'.repeat(400_001)))).toBe('413 too_large')
    // 500 000 bytes for the licence in this test: two pieces of 200 000 fit, a third does not, until the computer has collected
    const big = 'B'.repeat(200_000)
    await phone.api.mailSend(pcId, 1, big)
    await phone.api.mailSend(pcId, 2, big)
    expect(await failure(phone.api.mailSend(pcId, 3, big))).toBe('413 mailbox_full')
    expect(await failure(pc.mailSend(phone.id, 1, big))).toBe('413 mailbox_full')
    expect((await pc.mailWaiting()).mail.map((m) => m.body.length)).toEqual([200_000, 200_000])
    await pc.mailAck(phone.id, 2)
    expect((await phone.api.mailSend(pcId, 3, big)).stored).toBe(true)
    // an ended licence: no mail in either direction
    await pc.licence(gw.answerFor(pcKey, { ...lic, status: 'cancelled' }))
    expect(await failure(phone.api.mailSend(pcId, 4, 'abc'))).toBe('403 licence_not_active')
    expect(await failure(pc.mailWaiting())).toBe('403 licence_not_active')
  })

  it('hands out a long queue in parts', async () => {
    const { pc, pcId, phone } = await household()
    for (let seq = 1; seq <= 60; seq++) await phone.api.mailSend(pcId, seq, sealMail(phone.sync, { from: phone.id, to: pcId, seq }, seq))
    const a = await pc.mailWaiting()
    expect([a.mail.length, a.mail[0].seq, a.mail[49].seq, a.more]).toEqual([50, 1, 50, true])
    await pc.mailAck(phone.id, 50)
    const b = await pc.mailWaiting()
    expect([b.mail.map((m) => m.seq), b.more]).toEqual([[51, 52, 53, 54, 55, 56, 57, 58, 59, 60], false])
  }, 30_000)

  it('drops mail nobody collected in the keeping time and tells both sides up to which number', async () => {
    const { pc, pcId, phone } = await household()
    for (const seq of [1, 2, 3]) await phone.api.mailSend(pcId, seq, sealMail(phone.sync, { from: phone.id, to: pcId, seq }, seq))
    await pc.mailAck(phone.id, 1)
    // the clean-up with the usual keeping time (30 days) drops nothing
    gw.cron()
    expect((await pc.mailWaiting()).mail.map((m) => m.seq)).toEqual([2, 3])
    // the clean-up as it would run after the keeping time
    await new Promise((r) => setTimeout(r, 20))
    gw.cron([`'mail_keep_ms' => 1`])
    expect(await pc.mailWaiting()).toEqual({ mail: [], more: false, dropped: [{ from: phone.id, upTo: 3 }] })
    expect(await phone.api.mailStatus()).toEqual([{ to: pcId, lastSeq: 3, ackedSeq: 1, droppedUpTo: 3 }])
    // the phone goes on with the next number; the computer confirms that it knows about the gap
    expect((await phone.api.mailSend(pcId, 4, sealMail(phone.sync, { from: phone.id, to: pcId, seq: 4 }, 4))).stored).toBe(true)
    await pc.mailAck(phone.id, 3)
    expect(await pc.mailWaiting()).toMatchObject({ mail: [{ seq: 4 }], dropped: [] })
  })

  it('removing a phone, another install, or deleting the account removes the mail too', async () => {
    const { pc, pcId, phone, phones, lic } = await household(2)
    const mark = (seq: number) => 'M'.repeat(30) + String(seq) + 'Z'.repeat(10)
    await phone.api.mailSend(pcId, 1, mark(1))
    await pc.mailSend(phone.id, 1, mark(2))
    await phones[1].api.mailSend(pcId, 1, mark(3))
    await pc.removePhone(phone.id)
    expect((await pc.mailWaiting()).mail.map((m) => m.from)).toEqual([phones[1].id])
    let file = fs.readFileSync(gw.databaseFile).toString('latin1')
    expect([file.includes(mark(1)), file.includes(mark(2)), file.includes(mark(3))]).toEqual([false, false, true])
    // the same phone key added again starts from 1 with an empty mailbox
    await pc.addPhone(phone.key.publicKey, 'Phone again')
    expect((await phone.api.mailWaiting()).mail).toEqual([])
    expect((await phone.api.mailSend(pcId, 1, mark(4))).stored).toBe(true)
    // another install of the licence takes over: the old install's mail is gone
    const next = newDeviceKey()
    await client(next).register(gw.answerFor(next, { licenceId: lic.licenceId, installId: 'ins_mailnextinstall01' }), 'New computer')
    file = fs.readFileSync(gw.databaseFile).toString('latin1')
    expect([file.includes(mark(3)), file.includes(mark(4))]).toEqual([false, false])
    const ph = newDeviceKey()
    await client(next).addPhone(ph.publicKey, 'Phone')
    await client(ph).mailSend(deviceIdOf(next.publicKey), 1, mark(5))
    await client(next).deleteAccount()
    expect(fs.readFileSync(gw.databaseFile).toString('latin1').includes(mark(5))).toBe(false)
  })
})
