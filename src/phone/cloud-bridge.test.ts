/**
 * Cloud sync on the page: the channel to the phone app (cloud-bridge.ts) and what the outbox does with an item that
 * went to the cloud (offline/outbox.ts "parked"). The app is played by this test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudAvailable, cloudEnrolled, cloudOutcomeFor, cloudSend, communityRequest, resetCloudBridge, type CloudOutcome } from './cloud-bridge'
import { MemoryKV } from './offline/kv'
import { codecFor, toBase64Url } from './offline/codec'
import { Outbox, type SendRequest, type SendResult } from './offline/outbox'

type Win = { AppbuilderPhone?: { cloud?: () => void; reconnect?: () => void }; __appbuilderCloudOut?: () => string; __appbuilderCloudIn?: (a: unknown) => void }
const g = globalThis as unknown as { window?: Win }
/** the page's window of the running test (there is no browser here: a plain object, as in app-bridge.test.ts) */
const win = new Proxy({} as Win, { get: (_t, k) => (g.window as Record<string | symbol, unknown>)[k], set: (_t, k, v) => { (g.window as Record<string | symbol, unknown>)[k] = v; return true }, deleteProperty: (_t, k) => { delete (g.window as Record<string | symbol, unknown>)[k]; return true } })
beforeEach(() => { g.window = {} })

/** the app: when poked it takes the main page's requests and answers them (like MainActivity.takeCloudRequests) */
function fakeApp(answer: (request: Record<string, unknown>) => Record<string, unknown> | null) {
  const seen: Record<string, unknown>[] = []
  win.AppbuilderPhone = {
    reconnect() {},
    cloud() {
      queueMicrotask(() => {
        const out = win.__appbuilderCloudOut?.() ?? ''
        if (!out) return
        for (const request of JSON.parse(out) as Record<string, unknown>[]) {
          seen.push(request)
          const a = answer(request)
          if (a) win.__appbuilderCloudIn?.({ id: request.id, ...a })
        }
      })
    },
  }
  return seen
}
const outcome = (key: string, ok: boolean, status: number, data: unknown = {}): CloudOutcome => ({ v: 1, kind: 'outcome', key, ok, status, data })

afterEach(() => {
  resetCloudBridge()
  delete g.window
  vi.useRealTimers()
})

describe('the channel between the page and the phone app', () => {
  it('does not exist in a plain browser, nor in an app that cannot do it', async () => {
    expect(cloudAvailable()).toBe(false)
    expect(await cloudEnrolled()).toBe(false)
    expect(await cloudSend({ key: 'k-12345678', op: 'create', table: 'Jobs', body: {} })).toMatchObject({ ok: false, reason: 'offline' })
    expect(await cloudOutcomeFor('k-12345678', () => true)).toBeNull()
    win.AppbuilderPhone = { reconnect() {} }
    expect(cloudAvailable()).toBe(false)
    expect(win.__appbuilderCloudOut).toBeUndefined()
  })

  it('hands an entry over and gets the app\'s answer; the request waits in the main page until the app takes it', async () => {
    const seen = fakeApp((r) => (r.type === 'state' ? { ok: true, enrolled: true } : r.type === 'send' ? { ok: true } : null))
    expect(cloudAvailable()).toBe(true)
    expect(await cloudEnrolled()).toBe(true)
    const entry = { key: 'ob_1.0', op: 'create' as const, table: 'Jobs', body: { values: { Title: 'x' } } }
    expect(await cloudSend(entry)).toEqual({ ok: true })
    expect(seen.map((r) => r.type)).toEqual(['state', 'send'])
    expect(seen[1]!.entry).toEqual(entry)
    // taken once: nothing is handed out twice
    expect(win.__appbuilderCloudOut!()).toBe('')
  })

  it('says why not: the app\'s reason, and "offline" when the app does not answer in time', async () => {
    fakeApp((r) => (r.type === 'send' && (r.entry as { key: string }).key === 'refused-1' ? { ok: false, reason: 'refused', message: 'Too large.' } : r.type === 'send' && (r.entry as { key: string }).key === 'gone-0001' ? { ok: false, reason: 'not_enrolled', message: 'Not set up.' } : null))
    expect(await cloudSend({ key: 'refused-1', op: 'create', table: 'Jobs', body: {} })).toEqual({ ok: false, reason: 'refused', message: 'Too large.' })
    expect(await cloudSend({ key: 'gone-0001', op: 'create', table: 'Jobs', body: {} })).toEqual({ ok: false, reason: 'not_enrolled', message: 'Not set up.' })
    vi.useFakeTimers()
    const silent = cloudSend({ key: 'silent-01', op: 'create', table: 'Jobs', body: {} })
    await vi.advanceTimersByTimeAsync(61_000)
    expect(await silent).toMatchObject({ ok: false, reason: 'offline' })
    // an answer that comes after all is ignored; an answer nobody asked for too
    win.__appbuilderCloudIn!({ id: 'nobody', ok: true })
    win.__appbuilderCloudIn!('text')
  })

  it('gives each answer to the entry it belongs to, once, and confirms to the gateway only what was dealt with', async () => {
    let mailbox = [{ seq: 1, outcome: outcome('ob_1.0', true, 200, { row: { id: 'r1' } }) }, { seq: 2, outcome: outcome('ob_old.0', true, 200) }, { seq: 3, outcome: outcome('ob_3.0', false, 409, { error: { code: 'conflict' } }) }, { seq: 4, outcome: { not: 'an outcome' } }]
    const acks: number[] = []
    fakeApp((r) => {
      if (r.type === 'collect') return { ok: true, outcomes: mailbox, upTo: mailbox.length ? mailbox[mailbox.length - 1]!.seq : 0 }
      if (r.type === 'ack') { acks.push(r.upTo as number); mailbox = mailbox.filter((m) => m.seq > (r.upTo as number)); return { ok: true } }
      return null
    })
    const known = (k: string) => k === 'ob_1.0' || k === 'ob_3.0' || k === 'ob_9.0'
    // a later replay: the bridge collects at most every few seconds
    let now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const later = () => { now += 5000 }
    expect(await cloudOutcomeFor('ob_9.0', known)).toBeNull()
    expect((await cloudOutcomeFor('ob_3.0', known))?.status).toBe(409)
    expect(await cloudOutcomeFor('ob_3.0', known)).toBeNull()
    // nothing confirmed yet: the answers were only handed out
    expect(acks).toEqual([])
    // the next collection (a later replay) confirms up to the first answer still held: number 1 is still held
    later()
    expect(await cloudOutcomeFor('ob_9.0', known)).toBeNull()
    expect(acks).toEqual([])
    expect((await cloudOutcomeFor('ob_1.0', known))?.data).toEqual({ row: { id: 'r1' } })
    later()
    // now everything is dealt with (the answer for an entry nobody waits for, and the piece that was no answer, count as done)
    expect(await cloudOutcomeFor('ob_9.0', known)).toBeNull()
    expect(acks).toEqual([4])
    clock.mockRestore()
  })
})

describe('the outbox with items in the cloud', () => {
  const KEY = toBase64Url(new Uint8Array(32).map((_, i) => i + 1))
  it('a parked item stays, marked, and the next items go on; the answer settles it like an answer at home', async () => {
    const sends: string[] = []
    const answers = new Map<string, SendResult>()
    const o = new Outbox(new MemoryKV(), {
      async send(r: SendRequest): Promise<SendResult> {
        sends.push(`${r.item.rowId}${r.item.cloud ? ' (in the cloud)' : ''}`)
        return answers.get(r.item.rowId) ?? { ok: false, parked: true }
      },
    })
    await o.load()
    await o.setCodec(await codecFor(KEY))
    const settled: string[] = []
    await o.add({ kind: 'create', table: 'Jobs', rowId: 'a', environmentId: 'default', values: { Title: 'A' } }, { done: () => settled.push('a done'), fail: () => settled.push('a failed') })
    await o.add({ kind: 'create', table: 'Jobs', rowId: 'b', environmentId: 'default', values: { Title: 'B' } })
    await o.add({ kind: 'update', table: 'Jobs', rowId: 'a', environmentId: 'default', values: { Title: 'A2' } })
    // all three are handed over in order (also the change of row a behind its own create), and the replay reports "not through yet"
    expect(await o.flush()).toEqual({ sent: 0, stopped: 'network' })
    expect(sends).toEqual(['a', 'b', 'a'])
    expect(o.list().map((v) => [v.rowId, v.status, v.cloud])).toEqual([['a', 'waiting', true], ['b', 'waiting', true], ['a', 'waiting', true]])
    // the mark survives a restart of the page
    expect(settled).toEqual([])
    // the computer answered: a is created, b is refused
    answers.set('a', { ok: true, result: { row: { id: 'a' } } })
    answers.set('b', { ok: false, status: 422, code: 'invalid', message: 'Title is too long.', field: 'Title' })
    sends.length = 0
    expect(await o.flush()).toEqual({ sent: 2 })
    expect(sends).toEqual(['a (in the cloud)', 'b (in the cloud)', 'a (in the cloud)'])
    expect(settled).toEqual(['a done'])
    expect(o.list().map((v) => [v.rowId, v.status, v.cloud])).toEqual([['b', 'rejected', undefined]])
    // "fix and resend" makes a new key: the item is not in the cloud under that key
    answers.delete('b')
    await o.resend(o.list()[0]!.id, { Title: 'B' })
    sends.length = 0
    await o.flush()
    expect(sends).toEqual(['b'])
    expect(o.list()[0]).toMatchObject({ status: 'waiting', cloud: true, rev: 1 })
  })
})

describe('a call of the Community page through the phone app', () => {
  it('is not available in a plain browser', async () => {
    expect(await communityRequest('GET', '')).toMatchObject({ ok: false, reason: 'offline' })
  })

  it('queues the request with its id, method, path, query and body, and hands back the status and the data', async () => {
    const seen = fakeApp((r) => (r.method === 'GET' ? { ok: true, status: 200, data: { messages: [], more: false } } : { ok: true, status: 201, data: { seq: 7 } }))
    expect(await communityRequest('GET', '/conversations/cnv_x/messages', { after: '3' })).toEqual({ ok: true, status: 200, data: { messages: [], more: false } })
    expect(await communityRequest('POST', '/conversations/cnv_x/messages', undefined, { text: 'hello', clientId: 'c1' })).toEqual({ ok: true, status: 201, data: { seq: 7 } })
    expect(seen[0]).toMatchObject({ type: 'community', method: 'GET', path: '/conversations/cnv_x/messages', query: { after: '3' } })
    expect(typeof seen[0].id).toBe('string')
    expect('body' in seen[0]).toBe(false)
    expect(seen[1]).toMatchObject({ type: 'community', method: 'POST', path: '/conversations/cnv_x/messages', query: {}, body: { text: 'hello', clientId: 'c1' } })
    expect(seen[1].id).not.toBe(seen[0].id)
  })

  it('carries the feed, a post with its picture and a picture the same way, whatever their size', async () => {
    const image = 'A'.repeat(540_000)
    const seen = fakeApp((r) => (r.path === '/feed' ? { ok: true, status: 200, data: { posts: [{ id: 'pst_1', image: 'upl_1' }], more: true } } : r.method === 'POST' ? { ok: true, status: 201, data: { post: { id: 'pst_2' } } } : { ok: true, status: 200, data: { mime: 'image/webp', data: image } }))
    expect(await communityRequest('GET', '/feed', { scope: 'public', before: '12' })).toEqual({ ok: true, status: 200, data: { posts: [{ id: 'pst_1', image: 'upl_1' }], more: true } })
    expect(await communityRequest('POST', '/posts', {}, { body: 'With a picture', visibility: 'public', image })).toEqual({ ok: true, status: 201, data: { post: { id: 'pst_2' } } })
    expect(await communityRequest('GET', '/pictures/upl_1')).toEqual({ ok: true, status: 200, data: { mime: 'image/webp', data: image } })
    expect(seen.map((r) => [r.type, r.method, r.path, r.query])).toEqual([['community', 'GET', '/feed', { scope: 'public', before: '12' }], ['community', 'POST', '/posts', {}], ['community', 'GET', '/pictures/upl_1', {}]])
    expect((seen[1].body as { image: string }).image).toHaveLength(540_000)
  })

  it('hands an error status over as the computer answers it', async () => {
    fakeApp(() => ({ ok: true, status: 403, data: { error: { code: 'denied', message: 'This works when the phone reaches your computer.' } } }))
    expect(await communityRequest('POST', '/photo', {}, { image: null })).toEqual({ ok: true, status: 403, data: { error: { code: 'denied', message: 'This works when the phone reaches your computer.' } } })
  })

  it('says why the app could not ask, and counts an answer without a status as no answer', async () => {
    fakeApp((r) => (r.path === '/tasks' ? { ok: false, reason: 'not_enrolled', message: 'Set up cloud sync on the computer.' } : r.path === '/circles' ? { ok: false, reason: 'something new' } : { ok: true }))
    expect(await communityRequest('GET', '/tasks')).toEqual({ ok: false, reason: 'not_enrolled', message: 'Set up cloud sync on the computer.' })
    expect(await communityRequest('GET', '/circles')).toEqual({ ok: false, reason: 'offline', message: 'The cloud cannot be reached now.' })
    expect(await communityRequest('GET', '')).toMatchObject({ ok: false, reason: 'offline' })
  })

  it('gives up when the app does not answer in time, and takes the request back', async () => {
    vi.useFakeTimers()
    win.AppbuilderPhone = { cloud() {} }
    const asked = communityRequest('GET', '')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await asked).toEqual({ ok: false, reason: 'offline', message: 'The cloud did not answer.' })
    expect(win.__appbuilderCloudOut?.()).toBe('')
  })
})
