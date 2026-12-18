/**
 * The assistant's tools across the apps and the proactive notices (docs/plan/personal-assistant-tools.md), in a real
 * Personal install against the sandbox PostgreSQL, a scripted model server of this test (no real model, no key), and for
 * messages the real PHP gateway of the tests (gateway-testkit; skipped without php):
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/assistant
 * Each tool: works, asks first and names what it changes, is written down, refuses what it must. Each notice: comes once,
 * respects its switch, stays quiet when there is nothing.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { runInEnvironment } from '../env-context.ts'
import { BUILTIN_SCHEDULES } from '../kernel.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { startCloudSync } from '../cloud/index.ts'
import { gatewayKit, havePhp, sleep, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { signBoxKey, newBoxKey } from '../community/seal.ts'
import { startCommunity, stopCommunity } from '../community/index.ts'
import { MIN_READ_GAP_MS } from '../community/conversations.ts'
import type { PlatformEvent } from '../cloud/gateway-client.ts'
import { KNOWN_TOOLS } from './tools.ts'
import { BUILTIN_SKILLS } from './skills.ts'
import { COMMUNITY_GAP_MS, communityText, nearLimit, runNotices } from './notices.ts'

vi.setConfig({ testTimeout: 60_000 })
setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/assistant tools integration] ${SKIP_PG}\n`)

/* ------------------------------------------------------------------ a scripted model server */
type Answer = { text?: string; calls?: { id?: string; name: string; args: unknown }[] }
interface ChatBody { model: string; messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }
interface Fake { url: string; script: Answer[]; requests: ChatBody[]; close(): Promise<void> }
async function startFake(): Promise<Fake> {
  const fake: Fake = { url: '', script: [], requests: [], close: async () => {} }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      const send = (status: number, data: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
      if (req.url !== '/v1/chat/completions') return send(404, { error: 'no such path' })
      const body = JSON.parse(raw) as ChatBody
      fake.requests.push(body)
      const a = fake.script.shift()
      if (!a) return send(500, { error: { message: 'the test script has no more answers' } })
      send(200, {
        choices: [{ message: { role: 'assistant', content: a.text ?? '', ...(a.calls ? { tool_calls: a.calls.map((c, i) => ({ id: c.id ?? `call_${fake.requests.length}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) } }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  fake.close = () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections() })
  return fake
}

type Entry = { kind: string; name?: string; decision?: string; outcome?: string; note?: string }
type Res = { status: number; data: { log: Entry[]; pending: { callId: string; name: string; preview?: string; alwaysAsk?: boolean; confirmWord?: string; args: string } | null } }
/** the chat helpers of one install */
function chatKit(h: () => KernelHarness, fake: () => Fake) {
  const newChat = async () => (await h().admin.post('/assistant/chats')).data.id as string
  const say = (chat: string, text: string, extra: Record<string, unknown> = {}) => h().admin.post(`/assistant/chats/${chat}/messages`, { text, ...extra }) as Promise<Res>
  const decide = (chat: string, callId: string, decision: 'approve' | 'reject', confirm?: string) => h().admin.post(`/assistant/chats/${chat}/decision`, { callId, decision, ...(confirm !== undefined ? { confirm } : {}) }) as Promise<Res>
  const tools = (r: Res) => r.data.log.filter((e) => e.kind === 'tool')
  const lastResult = () => fake().requests.at(-1)!.messages.filter((m) => m.role === 'tool').at(-1)!.content
  const setup = async () => {
    const r = await h().admin.req('PUT', '/assistant/settings', { provider: { kind: 'openai', baseUrl: fake().url, key: 'sk-test-not-real' }, models: { small: { id: 'small-1', inPrice: 0, outPrice: 0 } } })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
  }
  /** the model makes one call, then answers; returns the page's view after the message */
  const one = async (chat: string, text: string, call: { id?: string; name: string; args: unknown }, answer = 'ok'): Promise<Res> => {
    fake().script.push({ calls: [call] }, { text: answer })
    return say(chat, text)
  }
  /** the model makes one call that waits for the person */
  const wait = (chat: string, text: string, call: { id?: string; name: string; args: unknown }): Promise<Res> => {
    fake().script.push({ calls: [call] })
    return say(chat, text)
  }
  return { newChat, say, decide, tools, lastResult, setup, one, wait }
}

describe('the parts of the notices without a database', () => {
  it('nearly at a limit: the last fifth of the places, at least the last one', () => {
    expect([nearLimit(19, 25), nearLimit(20, 25), nearLimit(25, 25)]).toEqual([false, true, true])
    expect([nearLimit(7, 10), nearLimit(8, 10)]).toEqual([false, true])
    expect([nearLimit(1, 3), nearLimit(2, 3), nearLimit(3, 3)]).toEqual([false, true, true])
  })
  it('the community in plain words; what is not worth a notice says nothing', () => {
    const ev = (seq: number, kind: string, ref = 'x'): PlatformEvent => ({ seq, kind, ref, at: '2026-12-04T10:00:00Z' })
    expect(communityText([ev(1, 'message'), ev(2, 'message'), ev(3, 'connection', 'request:ravi_k')])).toBe('You have 2 new messages and 1 connection request.')
    expect(communityText([ev(1, 'invite'), ev(2, 'connection', 'accepted:ravi_k'), ev(3, 'post', 'mention:p1')])).toBe('You have 1 person accepted your connection request, 1 invitation to a Circle and 1 mention in posts.')
    expect(communityText([ev(1, 'post', 'p1'), ev(2, 'notice', 'welcome'), ev(3, 'member', 'joined:c:x')])).toBe('')
  })
  it('the ready-made agents name only tools that exist; the message tool always asks', () => {
    const names = KNOWN_TOOLS.map((t) => t.name)
    for (const s of BUILTIN_SKILLS) for (const t of s.tools) expect(names, `${s.id} -> ${t}`).toContain(t)
    expect(BUILTIN_SKILLS.map((s) => s.name)).toEqual(['Plan my day', 'Find in my workspace', 'Note taker', 'Task keeper', 'Follow up', 'Log to a table',
      'Weekly brief', 'Payment reminders', 'Win back customers', 'Sort my inbox', 'Reply to a customer', 'Save as a report'])
    expect(KNOWN_TOOLS.filter((t) => t.alwaysAsk).map((t) => t.name)).toEqual(['delete_row', 'send_message', 'send_email'])
    for (const t of ['list_notes', 'read_note', 'append_to_note', 'update_task', 'complete_task', 'delete_row', 'list_connections', 'send_message']) expect(names).toContain(t)
  })
})

describe.skipIf(!PG_URL)('tools across the apps, and the notices (PostgreSQL, a scripted model server)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let fake: Fake
  const k = chatKit(() => h, () => fake)
  const notices = async (o: Parameters<typeof runNotices>[1] = {}) => runInEnvironment('default', () => runNotices(h.app.services, o))
  const bell = async (kind?: string) => ((await h.admin.get('/notifications?limit=100')).data.items as { kind: string; title: string; body: string; link: string }[]).filter((n) => !kind || n.kind === kind)
  const switchKind = async (kind: string, on: boolean) => {
    const cur = (await h.admin.get('/notifications/settings')).data
    const r = await h.admin.req('PUT', '/notifications/settings', { ...cur, kinds: { ...cur.kinds, [kind]: on } })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
  }

  beforeAll(async () => {
    p = await startPersonalHarness('asst2', 'free')
    h = p.h
    fake = await startFake()
    await k.setup()
  }, 120_000)
  afterAll(async () => {
    await fake?.close()
    await p?.close()
  }, 120_000)

  it('the page lists the new tools; "always allow" cannot be set for sending a message', async () => {
    const r = await h.admin.req('PUT', '/assistant/settings', { tools: { send_message: { alwaysAllow: true }, delete_row: { alwaysAllow: false } } })
    const t = (r.data.tools as { name: string; alwaysAllow: boolean; alwaysAsk?: boolean }[])
    expect(t.map((x) => x.name)).toEqual(KNOWN_TOOLS.map((x) => x.name))
    expect(t.find((x) => x.name === 'send_message')).toMatchObject({ alwaysAllow: false, alwaysAsk: true })
  })

  it('notes: write, find by title, add to it after Approve (the note is named), read it back; several matches are said, not guessed', async () => {
    const chat = await k.newChat()
    let r = await k.wait(chat, 'Note my groceries', { id: 'n1', name: 'write_note', args: { title: 'Groceries', text: 'Milk\n\nEggs' } })
    expect(r.data.pending).toMatchObject({ callId: 'n1', preview: expect.stringMatching(/^Save a new note "Groceries" with this text:\n\nMilk\n\nEggs$/) })
    fake.script.push({ text: 'Saved.' })
    await k.decide(chat, 'n1', 'approve')
    // a second note with a similar title
    await k.wait(chat, 'Another', { id: 'n2', name: 'write_note', args: { title: 'Groceries for the party', text: 'Cake' } })
    fake.script.push({ text: 'Saved.' })
    await k.decide(chat, 'n2', 'approve')
    // the exact title wins over the one that only contains it
    r = await k.wait(chat, 'Add bread to my groceries note', { id: 'a1', name: 'append_to_note', args: { title: 'groceries', text: 'Bread' } })
    expect(r.data.pending).toMatchObject({ callId: 'a1', name: 'append_to_note', preview: 'Add to the end of the note "Groceries":\n\nBread' })
    fake.script.push({ calls: [{ name: 'read_note', args: { title: 'Groceries' } }] }, { text: 'Added.' })
    r = await k.decide(chat, 'a1', 'approve')
    expect(k.tools(r).at(-2)).toMatchObject({ name: 'append_to_note', decision: 'approved', outcome: 'ok' })
    const read = JSON.parse(/\{[\s\S]*\}/.exec(k.lastResult())![0]) as { id: string; title: string; text: string }
    expect(read.title).toBe('Groceries')
    expect(read.text).toMatch(/Milk[\s\S]*Eggs[\s\S]*Bread/)
    // several notes contain the words, none is called that: refused without asking, both named with their ids
    r = await k.one(chat, 'Add candles to the groceries', { id: 'a2', name: 'append_to_note', args: { title: 'grocer', text: 'Candles' } }, 'Which one?')
    expect(r.data.pending).toBeNull()
    expect(k.tools(r).at(-1)).toMatchObject({ name: 'append_to_note', outcome: 'error', note: expect.stringMatching(/2 notes match "grocer": "Groceries(?: for the party)?" \(id .+\), "Groceries/) })
    // by id it works; markup in the text stays text
    r = await k.wait(chat, 'by id', { id: 'a3', name: 'append_to_note', args: { id: read.id, text: '<b>Salt</b>' } })
    fake.script.push({ calls: [{ name: 'read_note', args: { id: read.id } }] }, { text: 'Done.' })
    await k.decide(chat, 'a3', 'approve')
    expect(k.lastResult()).toContain('<b>Salt</b>')
    const body = (await h.q<{ Body: string }>(`SELECT "Body" FROM env_default.sys_activities WHERE id = $1`, [read.id]))[0]!.Body
    expect(body).toContain('&lt;b&gt;Salt&lt;/b&gt;')
    // list_notes finds by title words
    await k.one(chat, 'which notes', { name: 'list_notes', args: { query: 'party' } })
    expect(k.lastResult()).toContain('Groceries for the party')
    expect(k.lastResult()).not.toContain('"title":"Groceries"')
    // an unknown note
    r = await k.one(chat, 'x', { name: 'read_note', args: { title: 'Holiday' } })
    expect(k.tools(r).at(-1)).toMatchObject({ outcome: 'error', note: expect.stringMatching(/No note has the title "Holiday"/) })
  })

  it('tasks: change and mark done only after Approve, naming the task; a repeat of done, a note or an unknown id is refused without asking', async () => {
    const chat = await k.newChat()
    await k.wait(chat, 'Remind me to pay rent', { id: 't1', name: 'create_task', args: { subject: 'Pay rent', due: '2026-12-10' } })
    fake.script.push({ calls: [{ name: 'list_tasks', args: {} }] }, { text: 'Added.' })
    await k.decide(chat, 't1', 'approve')
    const id = /"id":"([^"]+)","subject":"Pay rent"/.exec(k.lastResult())![1]!
    let r = await k.wait(chat, 'Move rent to the 12th, high', { id: 'u1', name: 'update_task', args: { id, due: '2026-12-12', priority: 'High' } })
    expect(r.data.pending?.preview).toBe('Change the task "Pay rent": due date to 2026-12-12, priority to High.')
    fake.script.push({ text: 'Moved.' })
    await k.decide(chat, 'u1', 'approve')
    let row = (await h.q<{ DueOn: Date; Priority: string; Status: string; CompletedOn: Date | null }>(`SELECT "DueOn", "Priority", "Status", "CompletedOn" FROM env_default.sys_activities WHERE id = $1`, [id]))[0]!
    expect([new Date(row.DueOn).toISOString().slice(0, 10), row.Priority, row.Status]).toEqual(['2026-12-12', 'High', 'Open'])
    // rejected: nothing changes
    await k.wait(chat, 'done', { id: 'c0', name: 'complete_task', args: { id } })
    fake.script.push({ text: 'Fine.' })
    await k.decide(chat, 'c0', 'reject')
    expect((await h.q<{ Status: string }>(`SELECT "Status" FROM env_default.sys_activities WHERE id = $1`, [id]))[0]!.Status).toBe('Open')
    r = await k.wait(chat, 'I paid the rent', { id: 'c1', name: 'complete_task', args: { id } })
    expect(r.data.pending?.preview).toBe('Mark the task "Pay rent" as done.')
    fake.script.push({ text: 'Done.' })
    await k.decide(chat, 'c1', 'approve')
    row = (await h.q<{ DueOn: Date; Priority: string; Status: string; CompletedOn: Date | null }>(`SELECT "DueOn", "Priority", "Status", "CompletedOn" FROM env_default.sys_activities WHERE id = $1`, [id]))[0]!
    expect(row.Status).toBe('Done')
    // the Tasks page's own rule fills in when it was done
    expect(row.CompletedOn).not.toBeNull()
    r = await k.one(chat, 'again', { id: 'c2', name: 'complete_task', args: { id } })
    expect([r.data.pending, k.tools(r).at(-1)?.note]).toEqual([null, 'The task "Pay rent" is already done.'])
    const note = (await h.q<{ id: string }>(`SELECT id FROM env_default.sys_activities WHERE "Type" = 'Note' LIMIT 1`))[0]!.id
    r = await k.one(chat, 'a note', { id: 'c3', name: 'complete_task', args: { id: note } })
    expect([r.data.pending, k.tools(r).at(-1)?.note]).toEqual([null, expect.stringMatching(/There is no task with the id/)])
    r = await k.one(chat, 'nothing to change', { id: 'u2', name: 'update_task', args: { id } })
    expect([r.data.pending, k.tools(r).at(-1)?.note]).toEqual([null, expect.stringMatching(/Say what to change/)])
  })

  it('rows: find by a column, delete one only after Approve (no typed word), naming it and saying it goes to the Trash; system tables stay out', async () => {
    const t = await h.admin.post('/tables', { displayName: 'Deliveries', columns: [{ displayName: 'Buyer', type: 'text' }, { displayName: 'Amount', type: 'number' }] })
    expect(t.status, JSON.stringify(t.data)).toBe(200)
    const chat = await k.newChat()
    for (const [id, v] of [['r1', { Buyer: 'Asha Rao', Amount: 1200 }], ['r2', { Buyer: 'Ravi Kumar', Amount: 300 }]] as const) {
      const r = await k.wait(chat, 'log', { id, name: 'create_row', args: { table: 'Deliveries', values: v } })
      expect(r.data.pending?.preview).toMatch(/^Add a row to Deliveries: /)
      fake.script.push({ text: 'ok' })
      await k.decide(chat, id, 'approve')
    }
    await k.one(chat, 'find Ravi', { name: 'read_rows', args: { table: 'Deliveries', column: 'Buyer', value: 'ravi' } })
    const found = k.lastResult()
    expect(found).toContain('Ravi Kumar')
    expect(found).not.toContain('Asha Rao')
    const rowId = /"id":"([^"]+)"/.exec(found)![1]!
    await k.one(chat, 'amount 1200', { name: 'read_rows', args: { table: 'Deliveries', column: 'Amount', value: '1200' } })
    expect(k.lastResult()).toContain('Asha Rao')
    let r = await k.wait(chat, 'delete Ravi\'s order', { id: 'd1', name: 'delete_row', args: { table: 'Deliveries', id: rowId } })
    expect(r.data.pending?.preview).toBe('Delete the row "Ravi Kumar" from Deliveries. It goes to the Trash for 30 days, and can be restored from there.')
    fake.script.push({ calls: [{ name: 'read_rows', args: { table: 'Deliveries' } }] }, { text: 'Deleted.' })
    // asked every time, but an ordinary Approve does it: no word to type
    expect(r.data.pending).toMatchObject({ alwaysAsk: true })
    expect(r.data.pending?.confirmWord).toBeUndefined()
    r = await k.decide(chat, 'd1', 'approve')
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(k.tools(r).find((e) => e.name === 'delete_row' && e.decision === 'approved')).toMatchObject({ outcome: 'ok' })
    expect(k.lastResult()).not.toContain('Ravi Kumar')
    expect(k.lastResult()).toContain('Asha Rao')
    // gone already, an unknown id, a system table: refused without asking
    for (const args of [{ table: 'Deliveries', id: rowId }, { table: 'Activities', id: 'x' }]) {
      r = await k.one(chat, 'again', { name: 'delete_row', args })
      expect(r.data.pending).toBeNull()
      expect(k.tools(r).at(-1)).toMatchObject({ outcome: 'error', note: expect.stringMatching(/no row with the id|no (table|list) called "Activities"/) })
    }
  })

  it('the Trash: a deleted row is told in the bell with its fields, listed, restored with the same id and values, undone from the chat, and purged after 30 days', async () => {
    const t = await h.admin.post('/tables', { displayName: 'Customers', columns: [{ displayName: 'Name', type: 'text' }, { displayName: 'City', type: 'text' }, { displayName: 'Spent', type: 'number' }] })
    expect(t.status, JSON.stringify(t.data)).toBe(200)
    const chat = await k.newChat()
    await k.wait(chat, 'add', { id: 'tc1', name: 'create_row', args: { table: 'Customers', values: { Name: 'Meera Iyer', City: 'Pune', Spent: 4500 } } })
    fake.script.push({ text: 'ok' })
    await k.decide(chat, 'tc1', 'approve')
    await k.one(chat, 'find', { name: 'read_rows', args: { table: 'Customers' } })
    const rowId = /"id":"([^"]+)"/.exec(k.lastResult())![1]!
    const findBack = async () => { await k.one(chat, 'find', { name: 'read_rows', args: { table: 'Customers' } }); return k.lastResult() }
    const trash = async () => (await h.admin.get('/recycle/trash')).data.batches as { id: string; tableName: string; rows: number; daysLeft: number; state: string; items: { id: string; title: string; fields: [string, string][] }[] }[]
    const del = async (callId: string) => {
      await k.wait(chat, 'delete Meera', { id: callId, name: 'delete_row', args: { table: 'Customers', id: rowId } })
      fake.script.push({ text: 'Deleted.' })
      const r = await k.decide(chat, callId, 'approve')
      expect(k.tools(r).at(-1)).toMatchObject({ name: 'delete_row', outcome: 'ok' })
    }

    // delete: in the Trash, said in the bell (title, the main fields, the batch in the link), gone from the table
    await del('td1')
    const note = (await bell('trash'))[0]!
    expect(note.title).toBe('1 row deleted from Customers, in Trash for 30 days')
    expect(note.body.split('\n')).toEqual(['Meera Iyer', 'City: Pune', 'Spent: 4500'])
    const batch = /^#settings-trash\?batch=(del_[A-Za-z0-9_-]+)$/.exec(note.link)![1]!
    let bin = await trash()
    expect(bin.find((b) => b.id === batch)).toMatchObject({ tableName: 'Customers', rows: 1, daysLeft: 30, state: 'deleted', items: [{ id: rowId, title: 'Meera Iyer', fields: [['Name', 'Meera Iyer'], ['City', 'Pune'], ['Spent', '4500']] }] })
    expect(await findBack()).not.toContain('Meera Iyer')

    // Restore (the notification's button): the same id and values
    const back = await h.admin.post('/recycle/restore', { batch })
    expect(back.status, JSON.stringify(back.data)).toBe(200)
    expect(back.data).toMatchObject({ restored: 1, batch })
    let rows = await findBack()
    expect(rows).toContain(`"id":"${rowId}"`)
    expect(rows).toMatch(/Meera Iyer[\s\S]*Pune[\s\S]*4500/)
    expect((await trash()).some((b) => b.id === batch)).toBe(false)
    // twice: said, nothing changes
    expect((await h.admin.post('/recycle/restore', { batch })).status).toBe(409)

    // the receipt's Undo restores too
    await del('td2')
    const undo = await h.admin.post(`/assistant/chats/${chat}/undo`, { callId: 'td2' })
    expect(undo.status, JSON.stringify(undo.data)).toBe(200)
    rows = await findBack()
    expect(rows).toContain(`"id":"${rowId}"`)

    // purge: kept for 29 days, deleted for good after 30 (the purge job's clock moved on), then nothing to restore
    await del('td3')
    const last = /^#settings-trash\?batch=(.+)$/.exec((await bell('trash'))[0]!.link)![1]!
    const DAY = 86_400_000
    const purge = (days: number) => runInEnvironment('default', () => h.app.services.data.recycle.purgeExpired(50, new Date(Date.now() + days * DAY)))
    expect((await purge(29)).rows).toBe(0)
    expect((await trash()).some((b) => b.id === last)).toBe(true)
    // (the Deliveries row of the test above goes too)
    expect((await purge(30.01)).rows).toBeGreaterThanOrEqual(1)
    bin = await trash()
    expect(bin.some((b) => b.id === last)).toBe(false)
    expect((await h.q<{ state: string }>(`SELECT state FROM env_default.ab_delete_batches WHERE id = $1`, [last]))[0]!.state).toBe('purged')
    expect((await h.admin.post('/recycle/restore', { batch: last })).status).toBe(409)
    expect(await findBack()).not.toContain('Meera Iyer')
    // the Undo of the purged delete says so
    const late = await h.admin.post(`/assistant/chats/${chat}/undo`, { callId: 'td3' })
    expect(late.status).not.toBe(200)
  })

  it('phase 2: a change can be undone once (not after it was changed again); a table is added up into a chart', async () => {
    const t = await h.admin.post('/tables', { displayName: 'Udhaar', columns: [{ displayName: 'Buyer', type: 'text' }, { displayName: 'Amount', type: 'number' }] })
    expect(t.status, JSON.stringify(t.data)).toBe(200)
    const chat = await k.newChat()
    type Full = Entry & { callId?: string; undo?: string; view?: { type: string; labels?: string[]; values?: number[] } }
    const log = async () => (await h.admin.get(`/assistant/chats/${chat}`)).data.log as Full[]
    const entry = async (callId: string) => (await log()).find((e) => e.kind === 'tool' && e.callId === callId)
    const undo = (callId: string) => h.admin.post(`/assistant/chats/${chat}/undo`, { callId })
    for (const [id, v] of [['o1', { Buyer: 'Asha Rao', Amount: 100 }], ['o2', { Buyer: 'Asha Rao', Amount: 50 }], ['o3', { Buyer: 'Ravi Kumar', Amount: 30 }]] as const) {
      await k.wait(chat, 'log', { id, name: 'create_row', args: { table: 'Udhaar', values: v } })
      fake.script.push({ text: 'ok' })
      await k.decide(chat, id, 'approve')
    }
    expect(await entry('o3')).toMatchObject({ outcome: 'ok', undo: 'can', view: { type: 'card' } })
    // what the model saw holds no undo plan
    expect(fake.requests.flatMap((r) => r.messages).some((m) => m.content.includes('_undo'))).toBe(false)

    await k.one(chat, 'per buyer', { id: 's1', name: 'summarize_table', args: { table: 'Udhaar', group_by: 'Buyer', sum: 'Amount' } })
    expect((await entry('s1'))?.view).toMatchObject({ type: 'chart', labels: ['Asha Rao', 'Ravi Kumar'], values: [150, 30] })

    // a new row: taken back once; a second Undo is refused
    let u = await undo('o3')
    expect(u.status, JSON.stringify(u.data)).toBe(200)
    expect(await entry('o3')).toMatchObject({ undo: 'done' })
    expect(((await log()).filter((e) => e.kind === 'notice').at(-1) as { text?: string }).text).toMatch(/^Undone/)
    expect((await undo('o3')).status).toBe(409)
    await k.one(chat, 'all', { name: 'read_rows', args: { table: 'Udhaar' } })
    expect(k.lastResult()).not.toContain('Ravi Kumar')

    // a changed row goes back to what it was
    await k.one(chat, 'the 100 one', { name: 'read_rows', args: { table: 'Udhaar', column: 'Amount', value: '100' } })
    const rowId = /"id":"([^"]+)"/.exec(k.lastResult())![1]!
    await k.wait(chat, 'make it 120', { id: 'up1', name: 'update_row', args: { table: 'Udhaar', id: rowId, values: { Amount: 120 } } })
    fake.script.push({ text: 'ok' })
    await k.decide(chat, 'up1', 'approve')
    u = await undo('up1')
    expect(u.status, JSON.stringify(u.data)).toBe(200)
    await k.one(chat, 'check', { name: 'read_rows', args: { table: 'Udhaar', column: 'Amount', value: '100' } })
    expect(k.lastResult()).toContain(rowId)

    // changed again since: never overwritten
    for (const [id, amount] of [['up2', 130], ['up3', 140]] as const) {
      await k.wait(chat, 'change', { id, name: 'update_row', args: { table: 'Udhaar', id: rowId, values: { Amount: amount } } })
      fake.script.push({ text: 'ok' })
      await k.decide(chat, id, 'approve')
    }
    u = await undo('up2')
    expect(u.status).toBe(409)
    expect(JSON.stringify(u.data)).toMatch(/changed again/)
    expect(await entry('up2')).toMatchObject({ undo: 'can' })
  })

  it('phase 3: lists from a plan the person changed; "Ramesh ne 500 diye" adds to his row; what is still due as a chart', async () => {
    const chat = await k.newChat()
    type Full = Entry & { callId?: string; undo?: string; view?: { type: string; labels?: string[]; values?: number[]; total?: number; lists?: { table: string; columns: string[] }[]; rows?: string[][] } }
    const log = async () => (await h.admin.get(`/assistant/chats/${chat}`)).data.log as Full[]
    const entry = async (callId: string) => (await log()).find((e) => e.kind === 'tool' && e.callId === callId)
    const plan = [{ name: 'Khata', columns: [{ name: 'Customer', type: 'text' }, { name: 'Amount', type: 'currency' }, { name: 'Paid', type: 'currency' }, { name: 'Note', type: 'multiline' }] }]
    // the plan waits; the person removes the Note column and approves; the lists are made only then
    let r = await k.wait(chat, 'mera kirana hai, udhaar rakhna hai', { id: 'p1', name: 'set_up_lists', args: { lists: plan } })
    expect(r.data.pending?.preview).toBe('Make a new list: Khata (Customer: text, Amount: amount, Paid: amount, Note: long text).')
    const tablesNow = () => runInEnvironment('default', () => h.app.services.meta.tables.list())
    expect((await tablesNow()).some((t) => t.displayName === 'Khata')).toBe(false)
    fake.script.push({ text: 'Ready.' })
    r = await h.admin.post(`/assistant/chats/${chat}/decision`, { callId: 'p1', decision: 'approve', edits: { lists: JSON.stringify([{ ...plan[0], columns: plan[0]!.columns.slice(0, 3) }]) } }) as Res
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(await entry('p1')).toMatchObject({ outcome: 'ok', view: { type: 'lists', lists: [{ table: 'Khata', columns: ['Customer', 'Amount', 'Paid'] }] } })
    const khata = (await tablesNow()).find((t) => t.displayName === 'Khata')!
    expect(khata.columns.map((c) => c.displayName)).toEqual(expect.arrayContaining(['Customer', 'Amount', 'Paid']))
    expect(khata.columns.map((c) => c.displayName)).not.toContain('Note')
    // a list of that name exists now: a second plan for it is refused without asking
    r = await k.one(chat, 'again', { name: 'set_up_lists', args: { lists: plan } })
    expect([r.data.pending, k.tools(r).at(-1)?.note]).toEqual([null, expect.stringMatching(/already a list called "Khata"/)])

    for (const [id, v] of [['k1', { Customer: 'Ramesh', Amount: 1200, Paid: 200 }], ['k2', { Customer: 'Asha', Amount: 500, Paid: 500 }], ['k3', { Customer: 'Ravi', Amount: 300, Paid: 0 }]] as const) {
      await k.wait(chat, 'log', { id, name: 'create_row', args: { table: 'khata', values: v } })
      fake.script.push({ text: 'ok' })
      await k.decide(chat, id, 'approve')
    }
    // find by name in the main column; a loose list name ("khata") is the same list
    await k.one(chat, 'Ramesh ne 500 diye', { name: 'read_rows', args: { table: 'KHATA', find: 'rame' } })
    const found = k.lastResult()
    expect(found).toContain('Ramesh')
    expect(found).not.toContain('Asha')
    const rowId = /"id":"([^"]+)"/.exec(found)![1]!
    r = await k.wait(chat, 'add it', { id: 'a1', name: 'add_to_row', args: { table: 'Khata', id: rowId, column: 'paid', amount: 500 } })
    expect(r.data.pending?.preview).toBe('Add 500 to Paid of "Ramesh" in Khata: 200 becomes 700.')
    fake.script.push({ text: 'Done.' })
    await k.decide(chat, 'a1', 'approve')
    expect(await entry('a1')).toMatchObject({ outcome: 'ok', undo: 'can' })
    // the card shows the person's own fields only, never id, owner or dates the app keeps
    expect(((await entry('a1')) as unknown as { view: { fields: [string, string][] } }).view.fields.map((f) => f[0])).toEqual(['Customer', 'Amount', 'Paid'])
    expect(k.lastResult()).toContain('"Paid":700')

    // who still owes: amount minus paid per customer; those at zero are left out; the total says it all
    await k.one(chat, 'kis kis ka paisa baaki hai', { id: 'q1', name: 'summarize_table', args: { table: 'Khata', group_by: 'Customer', sum: 'Amount', minus: 'Paid' } })
    expect((await entry('q1'))?.view).toMatchObject({ type: 'chart', labels: ['Ramesh', 'Ravi'], values: [500, 300], total: 800 })
    // this month: every row was made today; last month: nothing
    await k.one(chat, 'is mahine', { id: 'q2', name: 'read_rows', args: { table: 'Khata', period: 'this_month', date_column: 'createdOn' } })
    expect((await entry('q2'))?.view?.rows).toHaveLength(3)
    await k.one(chat, 'pichle mahine', { id: 'q3', name: 'summarize_table', args: { table: 'Khata', group_by: 'Customer', period: 'last_month', date_column: 'createdOn' } })
    expect(k.lastResult()).toContain('"found":"nothing"')
    await k.one(chat, 'more than 400', { id: 'q4', name: 'read_rows', args: { table: 'Khata', where: [{ column: 'Amount', op: 'more_than', value: '400' }] } })
    expect((await entry('q4'))?.view?.rows?.map((x) => x[0]).sort()).toEqual(['Asha', 'Ramesh'])

    // the amount added is taken back by Undo
    expect((await h.admin.post(`/assistant/chats/${chat}/undo`, { callId: 'a1' })).status).toBe(200)
    await k.one(chat, 'check', { name: 'read_rows', args: { table: 'Khata', find: 'Ramesh' } })
    expect(k.lastResult()).toContain('"Paid":200')
  })

  it('apps by chat: made over a list after Approve, read, changed live, a change that does not fit refused without asking, undone', async () => {
    const t = await h.admin.post('/tables', { displayName: 'Stock', columns: [{ displayName: 'Item', type: 'text' }, { displayName: 'Qty', type: 'number' }] })
    expect(t.status, JSON.stringify(t.data)).toBe(200)
    const chat = await k.newChat()
    type Full = Entry & { callId?: string; undo?: string; view?: { type: string; app?: string; made?: boolean; changes?: string[] } }
    const entry = async (callId: string) => ((await h.admin.get(`/assistant/chats/${chat}`)).data.log as Full[]).find((e) => e.kind === 'tool' && e.callId === callId)
    const apps = () => runInEnvironment('default', () => h.app.services.meta.apps.list())
    const before = (await apps()).length

    // made only after Approve; the preview names the lists and the screens
    let r = await k.wait(chat, 'stock ke liye app bana do', { id: 'a1', name: 'make_app', args: { name: 'Stock app', lists: ['stock'] } })
    expect(r.data.pending?.preview).toMatch(/^Make the app "Stock app" for Stock \(desktop\), with the screens /)
    expect((await apps()).length).toBe(before)
    fake.script.push({ text: 'Ready.' })
    r = await k.decide(chat, 'a1', 'approve')
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    const made = await entry('a1')
    expect(made).toMatchObject({ outcome: 'ok', undo: 'can', view: { type: 'app', made: true } })
    const appId = made!.view!.app!
    const saved = await runInEnvironment('default', () => h.app.services.meta.apps.get(appId))
    expect(saved?.meta.name).toBe('Stock app')

    // the app beside the chat is told to the model with the message (not shown in the person's log)
    fake.script.push({ calls: [{ name: 'read_app', args: { app: 'stock app' } }] }, { text: 'ok' })
    r = await k.say(chat, 'is app ko dikhao', { app: appId })
    expect(fake.requests.at(-2)!.messages.filter((m) => m.role === 'user').at(-1)!.content).toMatch(/has the app "Stock app" open beside this chat/)
    expect(r.data.log.filter((e) => e.kind === 'user').at(-1)).toMatchObject({ text: 'is app ko dikhao' })
    const screen = saved!.definition.screens[0]!.name
    expect(k.lastResult()).toContain(`Screen ${screen}`)

    // a change: asked first, saved, with what was done in words; then undone
    r = await k.wait(chat, 'title blue karo', { id: 'c1', name: 'change_app', args: { app: 'Stock app', changes: [{ do: 'add', type: 'Label', screen, name: 'Hello', props: { Text: '"Namaste"' } }] } })
    expect(r.data.pending?.preview).toBe(`In the app "Stock app": add Label Hello on ${screen}.`)
    fake.script.push({ text: 'ok' })
    await k.decide(chat, 'c1', 'approve')
    expect(await entry('c1')).toMatchObject({ outcome: 'ok', undo: 'can', view: { type: 'app', made: false, changes: [`add Label Hello on ${screen}`] } })
    const hasHello = async () => JSON.stringify((await runInEnvironment('default', () => h.app.services.meta.apps.get(appId)))!.definition).includes('"Hello"')
    expect(await hasHello()).toBe(true)

    // a formula that does not parse: refused without asking, nothing saved
    r = await k.one(chat, 'broken', { name: 'change_app', args: { app: 'Stock app', changes: [{ do: 'set', target: 'Hello', property: 'Text', formula: '"open' }] } })
    expect([r.data.pending, k.tools(r).at(-1)?.note]).toEqual([null, expect.stringMatching(/does not work/)])

    let u = await h.admin.post(`/assistant/chats/${chat}/undo`, { callId: 'c1' })
    expect(u.status, JSON.stringify(u.data)).toBe(200)
    expect(await hasHello()).toBe(false)
    // the made app was changed since: its Undo does not delete it
    u = await h.admin.post(`/assistant/chats/${chat}/undo`, { callId: 'a1' })
    expect(u.status).toBe(409)
    expect((await apps()).some((a) => a.id === appId)).toBe(true)
    // one made and not changed since: Undo deletes it
    await k.wait(chat, 'phone app bhi', { id: 'a2', name: 'make_app', args: { name: 'Stock phone', lists: ['Stock'], device: 'phone' } })
    fake.script.push({ text: 'ok' })
    await k.decide(chat, 'a2', 'approve')
    const phone = (await entry('a2'))!.view!.app!
    u = await h.admin.post(`/assistant/chats/${chat}/undo`, { callId: 'a2' })
    expect(u.status, JSON.stringify(u.data)).toBe(200)
    expect((await apps()).some((a) => a.id === phone)).toBe(false)
  })

  it('phase 4: a reminder that comes back every week; e-mail refused plainly without an account; a WhatsApp draft is only shown', async () => {
    const chat = await k.newChat()
    type Full = Entry & { callId?: string; view?: unknown }
    const entry = async (callId: string) => ((await h.admin.get(`/assistant/chats/${chat}`)).data.log as Full[]).find((e) => e.kind === 'tool' && e.callId === callId)
    const at = new Date(Date.now() + 2 * 86_400_000)
    at.setHours(9, 30, 0, 0)
    const two = (n: number) => String(n).padStart(2, '0')
    const local = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T09:30`
    let r = await k.wait(chat, 'har hafte rent yaad dilana', { id: 'r1', name: 'create_task', args: { subject: 'Shop rent', remind_at: local, repeat: 'weekly' } })
    expect(r.data.pending?.preview).toMatch(/^Create the task "Shop rent", every week on [A-Z][a-z]{2} at 09:30, remind [0-9]/)
    fake.script.push({ text: 'Done.' })
    await k.decide(chat, 'r1', 'approve')
    const row = (await h.q<{ ReminderOn: Date; DueOn: Date; Recurrence: unknown }>(`SELECT "ReminderOn", "DueOn", "Recurrence" FROM env_default.sys_activities WHERE "Subject" = 'Shop rent'`))[0]!
    expect([row.ReminderOn.getTime(), row.DueOn.getTime()]).toEqual([at.getTime(), at.getTime()])
    expect(typeof row.Recurrence === 'string' ? JSON.parse(row.Recurrence) : row.Recurrence).toMatchObject({ frequency: 'weekly', weekdays: [at.getDay()], time: '09:30' })
    expect(((await entry('r1')) as unknown as { view: { fields: [string, string][] } }).view.fields.map((f) => f[0])).toEqual(['Task', 'Due', 'Status', 'Priority', 'Reminder', 'Repeats'])
    // a time already gone is refused before anything is asked
    r = await k.one(chat, 'kal', { name: 'create_task', args: { subject: 'Old', remind_at: '2020-01-01T09:00' } })
    expect([r.data.pending, k.tools(r).at(-1)?.note]).toEqual([null, expect.stringMatching(/already passed/)])

    // e-mail: there is no mail account in this install, so it is said plainly and nothing is asked
    r = await k.one(chat, 'mail bhejo', { name: 'send_email', args: { to: 'ravi@example.test', subject: 'Hi', text: 'Hello' } })
    expect([r.data.pending, k.tools(r).at(-1)?.note]).toEqual([null, expect.stringMatching(/No mail account is set up yet/)])
    r = await k.one(chat, 'mail', { name: 'send_email', args: { to: 'ravi@example.test, not an address', subject: 'Hi', text: 'Hello' } })
    expect(k.tools(r).at(-1)?.note).toMatch(/"not an address" is not an e-mail address/)

    // WhatsApp: a read, shown with the number made whole; nothing is sent from here
    await k.one(chat, 'Ramesh ko yaad dilao', { id: 'w1', name: 'draft_whatsapp', args: { text: 'Namaste Ramesh ji, 500 baaki hain.', phone: '098765 43210', to: 'Ramesh' } })
    expect((await entry('w1'))?.view).toEqual({ type: 'share', title: 'WhatsApp to Ramesh', text: 'Namaste Ramesh ji, 500 baaki hain.', phone: '919876543210', to: 'Ramesh' })
  })

  it('the calendar: an event is asked first, put on the calendar in local time, read back as a table, and undone', async () => {
    const chat = await k.newChat()
    type Full = Entry & { callId?: string; undo?: string; view?: { type: string; title?: string; rows?: string[][] } }
    const entry = async (callId: string) => ((await h.admin.get(`/assistant/chats/${chat}`)).data.log as Full[]).find((e) => e.kind === 'tool' && e.callId === callId)
    const day = new Date(Date.now() + 3 * 86_400_000)
    const two = (n: number) => String(n).padStart(2, '0')
    const ymd = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
    const r = await k.wait(chat, 'parso 3 baje Ravi ke saath meeting daal do', { id: 'c1', name: 'create_event', args: { title: 'Meeting with Ravi', start: `${ymd}T15:00`, location: 'Shop' } })
    expect(r.data.pending?.preview).toMatch(/^Put "Meeting with Ravi" on your calendar: [A-Z][a-z]{2}, .*3:00 pm to 4:00 pm, at Shop\.$/)
    fake.script.push({ text: 'Done.' })
    await k.decide(chat, 'c1', 'approve')
    const row = (await h.q<{ id: string; starts_at: Date; ends_at: Date }>(`SELECT id, starts_at, ends_at FROM env_default.ab_events WHERE title = 'Meeting with Ravi'`))[0]!
    expect([row.starts_at.getTime(), row.ends_at.getTime()]).toEqual([new Date(`${ymd}T15:00`).getTime(), new Date(`${ymd}T16:00`).getTime()])
    expect(await entry('c1')).toMatchObject({ outcome: 'ok', undo: 'can', link: { href: '#u-calendar' } })
    // read back: a table of the days asked for
    await k.one(chat, 'parso kya hai', { id: 'c2', name: 'list_events', args: { from: ymd, to: ymd } })
    expect((await entry('c2'))?.view).toMatchObject({ type: 'table', title: 'Calendar', rows: [['Meeting with Ravi', expect.stringMatching(/3:00 pm to 4:00 pm/), 'Shop']] })
    // an end before the start is refused before anything is asked
    const bad = await k.one(chat, 'x', { name: 'create_event', args: { title: 'x', start: `${ymd}T15:00`, end: `${ymd}T14:00` } })
    expect([bad.data.pending, k.tools(bad).at(-1)?.note]).toEqual([null, expect.stringMatching(/end after it starts/)])
    const undo = await h.admin.post(`/assistant/chats/${chat}/undo`, { callId: 'c1' })
    expect(undo.status, JSON.stringify(undo.data)).toBe(200)
    expect(await h.q(`SELECT id FROM env_default.ab_events WHERE id = $1`, [row.id])).toEqual([])
  })

  it('phase 5: an automation from a sentence is asked first, saved as a flow that is on, tells only the person; Undo deletes it', async () => {
    const chat = await k.newChat()
    const entry = async (callId: string) => ((await h.admin.get(`/assistant/chats/${chat}`)).data.log as (Entry & { callId?: string; view?: unknown })[]).find((e) => e.kind === 'tool' && e.callId === callId)
    const args = { recipe: 'dues_reminder', table: 'khata', amount_column: 'amount', minus_column: 'Paid', every: 'month', on: '1', time: '9:00' }
    const r = await k.wait(chat, 'har mahine 1 tareekh ko batana kaun kitna baaki hai', { id: 'f1', name: 'set_up_automation', args })
    expect(r.data.pending?.preview).toBe('Set up the automation "Still due in Khata": Every month on day 1 at 09:00: tell you who still owes in Khata (Amount minus Paid, by Customer), and the total. Only you are told; nothing is sent to anyone.')
    fake.script.push({ text: 'Done.' })
    await k.decide(chat, 'f1', 'approve')
    type FlowItem = { id: string; name: string; enabled: boolean }
    const flows = async () => (await h.admin.get('/flows')).data.items as FlowItem[]
    const fl = (await flows()).find((x) => x.name === 'Still due in Khata')!
    expect(fl).toMatchObject({ enabled: true })
    // run it now (the designer's Run test): the bell says who still owes, and the total (Ramesh 1200 - 200, Ravi 300)
    const run = await h.admin.post(`/flows/${fl.id}/test`, { dryRun: false })
    expect(run.status, JSON.stringify(run.data)).toBe(200)
    // the kernel's jobs run the queued run (as the flow tests do)
    for (let i = 0; i < 6; i++) {
      await h.app.services.kernel.drain({ timeoutMs: 60_000 })
      if (!(await runInEnvironment('default', () => h.app.services.flows.sweep(true)))) break
    }
    const status = (await h.admin.get(`/flows/runs/${run.data.runId}`)).data.run?.status
    expect(status, JSON.stringify((await h.admin.get(`/flows/runs/${run.data.runId}`)).data).slice(0, 1500)).toBe('succeeded')
    const told = (await bell()).find((n) => n.title.startsWith('Still due in Khata'))
    expect(told?.title).toBe('Still due in Khata: 1300')
    expect(told?.body).toContain('Ramesh 1000')
    expect(told?.body).toContain('Ravi 300')
    expect(told?.body).not.toContain('Asha')
    // a wrong column is said plainly before anything is asked
    const bad = await k.one(chat, 'again', { name: 'set_up_automation', args: { ...args, amount_column: 'Customer' } })
    expect(k.tools(bad).at(-1)?.note).toMatch(/amount_column must be a number column/)
    // Undo deletes the flow
    expect((await h.admin.post(`/assistant/chats/${chat}/undo`, { callId: 'f1' })).status).toBe(200)
    expect((await flows()).some((x) => x.id === fl.id)).toBe(false)

    // a bill from the list (paid taken off) and one from the items said; nothing is saved
    await k.one(chat, 'Ramesh ka bill banao', { id: 'b1', name: 'make_bill', args: { to: 'Ramesh', from: 'Sharma Kirana', table: 'Khata', amount_column: 'Amount', minus_column: 'Paid', phone: '9876543210' } })
    expect((await entry('b1'))?.view).toMatchObject({ type: 'bill', from: 'Sharma Kirana', to: 'Ramesh', total: 1200, paid: 200, due: 1000, phone: '919876543210', lines: [{ amount: 1200 }] })
    await k.one(chat, 'bill: 2 rice 300 each, oil 150', { id: 'b2', name: 'make_bill', args: { to: 'Asha', items: [{ item: 'Rice', qty: 2, rate: 300 }, { item: 'Oil', amount: 150 }] } })
    expect((await entry('b2'))?.view).toMatchObject({ type: 'bill', total: 750, paid: null, lines: [{ item: 'Rice', amount: 600 }, { item: 'Oil', amount: 150 }] })
    const none = await k.one(chat, 'bill for nobody', { name: 'make_bill', args: { to: 'Zubin', table: 'Khata', amount_column: 'Amount' } })
    expect(k.tools(none).at(-1)?.note).toMatch(/There is nothing for "Zubin" in Khata/)

    // the morning brief reads the tasks (no list) and tells what is due today or late
    await k.wait(chat, 'roz subah 8 baje batana aaj kya karna hai', { id: 'f2', name: 'set_up_automation', args: { recipe: 'daily_brief', every: 'day', time: '08:00' } })
    fake.script.push({ text: 'Done.' })
    await k.decide(chat, 'f2', 'approve')
    const brief = (await flows()).find((x) => x.name === 'Morning brief: tasks due today')!
    const run2 = await h.admin.post(`/flows/${brief.id}/test`, { dryRun: false })
    for (let i = 0; i < 6; i++) {
      await h.app.services.kernel.drain({ timeoutMs: 60_000 })
      if (!(await runInEnvironment('default', () => h.app.services.flows.sweep(true)))) break
    }
    expect((await h.admin.get(`/flows/runs/${run2.data.runId}`)).data.run?.status).toBe('succeeded')
    expect((await bell()).some((n) => /^Today: [0-9]+ tasks due$/.test(n.title))).toBe(true)
  })

  it('every new tool call is written down with the person\'s decision', async () => {
    const a = (await h.admin.get('/assistant/audit?limit=500')).data.entries as { tool: string; decision: string; outcome: string; args: string }[]
    const seen = (tool: string, decision: string) => a.some((e) => e.tool === tool && e.decision === decision)
    for (const t of ['write_note', 'append_to_note', 'update_task', 'complete_task', 'create_row', 'delete_row']) expect(seen(t, 'approved'), t).toBe(true)
    expect(seen('complete_task', 'rejected')).toBe(true)
    expect(a.filter((e) => e.outcome === 'refused').map((e) => e.tool)).toEqual(expect.arrayContaining(['append_to_note', 'complete_task', 'update_task', 'delete_row']))
    expect(a.filter((e) => e.tool === 'append_to_note' && e.decision === 'approved').map((e) => e.args)).toEqual(expect.arrayContaining([expect.stringContaining('Bread'), expect.stringContaining('Salt')]))
  })

  it('the community: without joining, listing and sending are refused in a plain sentence; nothing is asked', async () => {
    const chat = await k.newChat()
    let r = await k.one(chat, 'Write to Ravi', { id: 'm1', name: 'send_message', args: { to: '@ravi_k', text: 'Hello' } })
    expect(r.data.pending).toBeNull()
    expect(k.tools(r).at(-1)).toMatchObject({ name: 'send_message', outcome: 'error', note: expect.stringMatching(/You have not joined the community/) })
    r = await k.one(chat, 'Who am I connected with?', { name: 'list_connections', args: {} })
    expect(k.tools(r).at(-1)).toMatchObject({ outcome: 'error', note: expect.stringMatching(/You have not joined the community/) })
  })

  it('a skill picked for the request gets only its own tools', async () => {
    fake.script.push({ text: 'ok' })
    await k.say(await k.newChat(), 'Write to Ravi that I am late', { skill: 'Follow up' })
    expect(fake.requests.at(-1)!.tools!.map((t) => t.function.name).sort()).toEqual(['list_connections', 'list_tasks', 'search_knowledge', 'send_message'])
  })

  it('notices: quiet when there is nothing; an old backup and a limit nearly reached come once each; a switched-off kind is not looked at', async () => {
    // the timed job exists in PA Studio, every 5 minutes
    // (the schedules table is filled by the worker's first tick, which this harness does not run: the list it is made from)
    expect(BUILTIN_SCHEDULES.filter((s) => s.id === 'sched_personal_notices').map((s) => [s.cron, s.jobType])).toEqual([['*/5 * * * *', 'personal.notices']])
    const t0 = new Date()
    const first = await notices({ now: t0, events: () => [] })
    expect(first.sent).toEqual([])
    expect((await bell()).filter((n) => n.kind.startsWith('notice-'))).toEqual([])
    // a week without a backup
    const week = new Date(t0.getTime() + 8 * 86_400_000)
    expect((await notices({ now: week, events: () => [] })).sent).toEqual(['notice-backup'])
    expect(await bell('notice-backup')).toEqual([expect.objectContaining({ title: 'You have no backup yet', link: '#settings-backups' })])
    expect((await notices({ now: new Date(week.getTime() + 3600_000), events: () => [] })).sent).toEqual([])
    expect(await bell('notice-backup')).toHaveLength(1)
    // switched off: the next week says nothing
    await switchKind('notice-backup', false)
    expect((await notices({ now: new Date(week.getTime() + 8 * 86_400_000), events: () => [] })).sent).toEqual([])
    expect(await bell('notice-backup')).toHaveLength(1)
    // the Free edition allows 3 whiteboards: the second is "nearly", the third is "reached"; each once
    for (const name of ['Board 1', 'Board 2']) expect((await h.admin.post('/whiteboards', { name })).status).toBe(200)
    expect((await notices({ now: week, events: () => [] })).sent).toEqual(['notice-limit'])
    expect((await notices({ now: week, events: () => [] })).sent).toEqual([])
    expect((await h.admin.post('/whiteboards', { name: 'Board 3' })).status).toBe(200)
    expect((await notices({ now: week, events: () => [] })).sent).toEqual(['notice-limit'])
    expect((await bell('notice-limit')).map((n) => [n.title, n.link])).toEqual([['You have reached the limit of 3 whiteboards', '#u-whiteboards'], ['You have 2 of 3 whiteboards', '#u-whiteboards']])
    expect((await bell('notice-limit'))[1]!.body).toBe('The Free edition allows 3 whiteboards. You can add 1 more.')
  })

  it('notices of the community: each event once, at most one notice an hour, old or unimportant events quietly passed over, the switch holds', async () => {
    const now = new Date()
    const at = (ms: number) => new Date(now.getTime() + ms).toISOString()
    const events: PlatformEvent[] = [{ seq: 1, kind: 'message', ref: 'cv_1', at: at(0) }]
    const run = (ms: number) => notices({ now: new Date(now.getTime() + ms), events: () => events })
    expect((await run(0)).sent).toEqual(['notice-community'])
    expect(await bell('notice-community')).toEqual([expect.objectContaining({ title: 'New in the community', body: 'You have 1 new message.', link: '#u-community' })])
    expect((await run(1000)).sent).toEqual([])
    // more within the hour: they wait, then come together
    events.push({ seq: 2, kind: 'message', ref: 'cv_1', at: at(60_000) }, { seq: 3, kind: 'connection', ref: 'request:meera_s', at: at(60_000) })
    expect((await run(120_000)).sent).toEqual([])
    expect((await run(COMMUNITY_GAP_MS + 1000)).sent).toEqual(['notice-community'])
    expect((await bell('notice-community'))[0]!.body).toBe('You have 1 new message and 1 connection request.')
    // a like on a post: nothing to say
    events.push({ seq: 4, kind: 'post', ref: 'p_1', at: at(COMMUNITY_GAP_MS * 3) })
    expect((await run(COMMUNITY_GAP_MS * 3)).sent).toEqual([])
    // switched off: not looked at
    await switchKind('notice-community', false)
    events.push({ seq: 5, kind: 'message', ref: 'cv_2', at: at(COMMUNITY_GAP_MS * 5) })
    expect((await run(COMMUNITY_GAP_MS * 5)).sent).toEqual([])
    await switchKind('notice-community', true)
    // a message from long ago (this computer was off): passed over
    events.splice(0, events.length, { seq: 6, kind: 'message', ref: 'cv_3', at: at(-5 * 86_400_000) })
    expect((await run(COMMUNITY_GAP_MS * 7)).sent).toEqual([])
    expect(await bell('notice-community')).toHaveLength(2)
  })
})

/* ------------------------------------------------------------------ a message to a connection, through the real gateway */

describe.skipIf(!PG_URL || !havePhp)('send_message through the PHP gateway: only to a connection, asked every time, the whole text shown and written down', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let gw: TestGateway
  let fake: Fake
  const g = gatewayKit(() => gw)
  const k = chatKit(() => h, () => fake)

  const other = async (handle: string, name: string) => {
    const { pc } = await g.computer('personal-hero')
    const r = await g.send(pc, 'POST', '/v1/pf/account', { handle, name })
    expect(r.status, JSON.stringify(r.data)).toBe(201)
    const box = newBoxKey()
    expect((await g.send(pc, 'POST', '/v1/pf/boxkey', { key: box.publicKey, signature: signBoxKey(pc, box.publicKey) })).status).toBe(200)
    return { pc, handle }
  }

  beforeAll(async () => {
    p = await startPersonalHarness('asst3', 'free', { APPBUILDER_CLOUD_URL: 'https://gateway.test' })
    h = p.h
    gw = await startTestGateway([`'ticket_secret' => '${randomBytes(32).toString('base64')}'`, `'max_phones' => 2`], { licencePublicKey: p.licencePublicKey, ownKeyToo: true })
    startCloudSync(h.app.services, { fetch: gw.fetch, localOrigin: h.base, pollMs: 0 })
    startCommunity(h.app.services, { pulseMs: 0 })
    fake = await startFake()
    await k.setup()
    const j = await h.admin.post('/personal/community/join', { handle: 'asha_rao', name: 'Asha Rao' })
    expect(j.status, JSON.stringify(j.data)).toBe(200)
    const ravi = await other('ravi_k', 'Ravi Kumar')
    await other('meera_s', 'Meera S')
    expect((await h.admin.post('/personal/community/connections', { handle: 'ravi_k' })).status).toBe(200)
    expect((await g.send(ravi.pc, 'POST', '/v1/pf/connections/accept', { handle: 'asha_rao' })).status).toBe(200)
  }, 180_000)
  afterAll(async () => {
    if (h) stopCommunity(h.app.services)
    await fake?.close()
    gw?.stop()
    await p?.close()
  }, 120_000)

  it('lists the connections; a message waits with the recipient and the whole text, and goes only after Approve', async () => {
    const chat = await k.newChat()
    await k.one(chat, 'Who am I connected with?', { name: 'list_connections', args: {} })
    expect(k.lastResult()).toContain('"handle":"@ravi_k","name":"Ravi Kumar"')
    expect(k.lastResult()).not.toContain('meera_s')
    const text = 'Hi Ravi,\n\nI will bring the plans on Friday.'
    let r = await k.wait(chat, 'Tell Ravi I bring the plans Friday', { id: 's1', name: 'send_message', args: { to: '@Ravi_K', text } })
    expect(r.data.pending).toMatchObject({ callId: 's1', name: 'send_message', alwaysAsk: true, preview: `Send this message to Ravi Kumar (@ravi_k). It leaves this computer.\n\n${text}` })
    const conv = (await h.admin.post('/personal/community/conversations', { handle: 'ravi_k' })).data.conversation.id as string
    await sleep(MIN_READ_GAP_MS + 50)
    expect((await h.admin.get(`/personal/community/conversations/${conv}/messages?after=0`)).data.messages).toEqual([])
    fake.script.push({ text: 'Sent.' })
    expect(r.data.pending?.confirmWord).toBe('send')
    for (const typed of [undefined, 'sned']) {
      const no = await k.decide(chat, 's1', 'approve', typed)
      expect([no.status, (no.data as unknown as { error: { message: string } }).error.message]).toEqual([422, 'Type "send" to approve this.'])
    }
    await sleep(MIN_READ_GAP_MS + 50)
    expect((await h.admin.get(`/personal/community/conversations/${conv}/messages?after=0`)).data.messages).toEqual([])
    r = await k.decide(chat, 's1', 'approve', 'send')
    expect(k.tools(r).at(-1)).toMatchObject({ name: 'send_message', decision: 'approved', outcome: 'ok' })
    await sleep(MIN_READ_GAP_MS + 50)
    const msgs = (await h.admin.get(`/personal/community/conversations/${conv}/messages?after=0`)).data.messages as { text: string; mine: boolean }[]
    expect(msgs).toEqual([expect.objectContaining({ text, mine: true })])
    // the audit has the recipient and the whole text
    const a = (await h.admin.get('/assistant/audit?limit=50')).data.entries as { tool: string; decision: string; args: string }[]
    expect(a.find((e) => e.tool === 'send_message' && e.decision === 'approved')!.args).toBe(JSON.stringify({ to: '@Ravi_K', text }))
    // "always allow" stored by hand does not make it go unasked
    await h.q(`UPDATE env_default.ab_assistant_settings SET data = jsonb_set(data::jsonb, '{tools}', '{"send_message":{"alwaysAllow":true}}'::jsonb)::text WHERE id = 'settings'`)
    r = await k.wait(chat, 'And thanks', { id: 's2', name: 'send_message', args: { to: 'ravi_k', text: 'Thanks!' } })
    expect(r.data.pending?.callId).toBe('s2')
    fake.script.push({ text: 'Not sent.' })
    await k.decide(chat, 's2', 'reject')
    await sleep(MIN_READ_GAP_MS + 50)
    expect((await h.admin.get(`/personal/community/conversations/${conv}/messages?after=0`)).data.messages).toHaveLength(1)
  })

  it('somebody who is not a connection, or no handle at all: refused, nothing asked, nothing sent', async () => {
    const chat = await k.newChat()
    for (const to of ['meera_s', 'nobody_here', 'not a handle!']) {
      const r = await k.one(chat, `Write to ${to}`, { name: 'send_message', args: { to, text: 'Hello' } })
      expect(r.data.pending).toBeNull()
      expect(k.tools(r).at(-1)).toMatchObject({ outcome: 'error', note: expect.stringMatching(/not connected with @|not a community handle/) })
    }
  })
})
