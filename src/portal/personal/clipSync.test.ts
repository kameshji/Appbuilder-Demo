/**
 * Clipboard v2 in the page (clipSync.ts): keeping copies, bringing the other device's copy here, the two hosts and
 * the "sort them?" rule, with stand-ins for the server, the shell and the phone app.
 */
import { describe, expect, it } from 'vitest'
import type { Clip, Latest } from './clipboardApi'
import { filingChoices } from './clipboardApi'
import { LINK_TEXT, clipMeta, watchText } from './ClipboardPage'
import { type ClipHost, createClipSync, setLeaveToPhoneLink, desktopHost, fromBase64, phoneHost, type KeyStore, toBase64, offerToSort, type PhoneClipboard, sentKey } from './clipSync'
import { asPhoneClip } from '@/phone/app-bridge'

const mem = (): KeyStore & { data: Record<string, string> } => {
  const data: Record<string, string> = {}
  return { data, get: (k) => data[k] ?? null, set: (k, v) => { data[k] = v } }
}
const clip = (o: Partial<Clip>): Clip => ({ id: 'clp_1', kind: 'text', bytes: 1, pinned: false, private: false, createdOn: '', usedOn: '2026-12-19T08:00:00Z', ...o })
const latest = (o: Partial<Latest>): Latest => ({ me: 'pc', clip: null, newest: null, sent: [], unsorted: 0, ...o })

function fakeApi(answers: Latest[]) {
  const calls: { kind: string; args: unknown[] }[] = []
  return {
    calls,
    api: {
      addText: async (text: string, o: unknown) => { calls.push({ kind: 'text', args: [text, o] }); return clip({ text }) },
      addFile: async (name: string, data: Blob, o: unknown) => { calls.push({ kind: 'file', args: [name, data.size, o] }); return clip({ kind: 'file', fileName: name }) },
      latest: async (after: string | null) => { calls.push({ kind: 'latest', args: [after] }); return answers.shift() ?? latest({}) },
      bytes: async (id: string) => { calls.push({ kind: 'bytes', args: [id] }); return new Uint8Array([1, 2, 3]) },
    },
  }
}
const writer = (accept = true) => {
  const wrote: unknown[] = []
  const host: ClipHost = { device: 'pc', canWrite: (c) => c.kind !== 'file', write: async (c, data) => { wrote.push({ kind: c.kind, text: c.text, data }); return accept } }
  return { host, wrote }
}

describe('the sync engine', () => {
  it('a copy is kept as a clip from a copy, with its time; a refused one is reported, not thrown', async () => {
    const { api, calls } = fakeApi([])
    const events: unknown[] = []
    const s = createClipSync({ host: null, api, store: mem(), onEvent: (e) => events.push(e.type) })
    await s.keepCopied({ kind: 'text', text: 'Call Ravi', copiedAt: '2026-12-19T08:00:00Z' })
    await s.keepCopied({ kind: 'image', name: 'image.png', data: new Uint8Array(5) })
    expect(calls).toEqual([
      { kind: 'text', args: ['Call Ravi', { via: 'copy', copiedAt: '2026-12-19T08:00:00Z', private: undefined }] },
      { kind: 'file', args: ['image.png', 5, { via: 'copy', copiedAt: undefined, private: undefined }] },
    ])
    const failing = createClipSync({ host: null, api: { ...api, addText: async () => { throw new Error('too big') } }, store: mem(), onEvent: (e) => events.push(e) })
    expect(await failing.keepCopied({ kind: 'text', text: 'x' })).toBeNull()
    expect(events.at(-1)).toEqual({ type: 'problem', message: 'too big' })
  })

  it('the first answer only notes where the newest copy is; later ones newer than that go on this clipboard', async () => {
    const phoneCopy = clip({ id: 'clp_p', text: 'from the phone', source: 'phone', syncOn: '2026-12-19T08:01:00.000Z' })
    const { api, calls } = fakeApi([
      latest({ newest: { id: 'clp_old', source: 'phone', syncOn: '2026-12-19T07:00:00.000Z' }, clip: clip({ text: 'old copy', syncOn: '2026-12-19T07:00:00.000Z' }) }),
      latest({ clip: phoneCopy, newest: { id: 'clp_p', source: 'phone', syncOn: phoneCopy.syncOn! } }),
      latest({}),
    ])
    const { host, wrote } = writer()
    const store = mem()
    const events: unknown[] = []
    const s = createClipSync({ host, api, store, onEvent: (e) => events.push(e) })
    await s.poll()
    expect(wrote).toEqual([])
    expect(store.data['pa.clipboard.applied']).toBe('2026-12-19T07:00:00.000Z')
    await s.poll()
    expect(wrote).toEqual([{ kind: 'text', text: 'from the phone', data: undefined }])
    expect(events).toEqual([{ type: 'applied', clip: phoneCopy }])
    await s.poll()
    expect(calls.filter((c) => c.kind === 'latest').map((c) => c.args[0])).toEqual([null, '2026-12-19T07:00:00.000Z', '2026-12-19T08:01:00.000Z'])
  })

  it('an image comes with its bytes; what this device cannot take is passed over but counted as seen; one question at a time', async () => {
    const img = clip({ id: 'clp_i', kind: 'image', mime: 'image/png', syncOn: '2026-12-19T09:00:00.000Z' })
    const file = clip({ id: 'clp_f', kind: 'file', syncOn: '2026-12-19T09:01:00.000Z' })
    const { api } = fakeApi([latest({ clip: img }), latest({ clip: file })])
    const { host, wrote } = writer()
    const store = mem()
    store.set('pa.clipboard.applied', '2026-12-19T08:00:00.000Z')
    const s = createClipSync({ host, api, store })
    const [a, b] = [s.poll(), s.poll()]
    expect(a).toBe(b)
    await a
    expect(wrote).toEqual([{ kind: 'image', text: undefined, data: new Uint8Array([1, 2, 3]) }])
    await s.poll()
    expect(wrote).toHaveLength(1)
    expect(store.data['pa.clipboard.applied']).toBe('2026-12-19T09:01:00.000Z')
  })

  it('a server that cannot be reached gives null, and the next question goes out', async () => {
    let n = 0
    const s = createClipSync({ host: null, api: { ...fakeApi([]).api, latest: async () => { n++; throw new Error('offline') } }, store: mem() })
    expect(await s.poll()).toBeNull()
    expect(await s.poll()).toBeNull()
    expect(n).toBe(2)
  })
})

describe('with Windows\' Phone Link running on the computer', () => {
  it('copies are kept but not sent on, and the phone\'s copies are not written here again; off by the switch or without Phone Link', async () => {
    const phoneCopy = clip({ id: 'clp_p', text: 'from the phone', source: 'phone', syncOn: '2026-12-19T08:01:00.000Z' })
    const answers = () => [latest({ newest: { id: 'clp_o', source: 'phone', syncOn: '2026-12-19T07:00:00.000Z' } }), latest({ clip: phoneCopy })]
    let runs = true
    const linked = (wrote: unknown[]): ClipHost => ({ device: 'pc', phoneLink: async () => runs, canWrite: () => true, write: async (c) => { wrote.push(c.text); return true } })
    const store = mem()
    const a = fakeApi(answers())
    const w1: unknown[] = []
    const s = createClipSync({ host: linked(w1), api: a.api, store })
    await s.keepCopied({ kind: 'text', text: 'Call Ravi' })
    await s.poll(); await s.poll()
    expect(a.calls[0]).toEqual({ kind: 'text', args: ['Call Ravi', { via: 'copy', copiedAt: undefined, private: undefined, sync: false }] })
    expect(w1).toEqual([])
    expect(store.data['pa.clipboard.applied']).toBe('2026-12-19T08:01:00.000Z')
    // the switch turned off: PA Studio moves copies itself again
    setLeaveToPhoneLink(false, store)
    const b = fakeApi(answers())
    const w2: unknown[] = []
    const s2 = createClipSync({ host: linked(w2), api: b.api, store: (() => { const m = mem(); m.set('pa.clipboard.phoneLink', 'off'); return m })() })
    await s2.keepCopied({ kind: 'text', text: 'Call Ravi' })
    await s2.poll(); await s2.poll()
    expect(b.calls[0]!.args[1]).toEqual({ via: 'copy', copiedAt: undefined, private: undefined })
    expect(w2).toEqual(['from the phone'])
    // Phone Link not running
    runs = false
    const c = fakeApi(answers())
    const w3: unknown[] = []
    const s3 = createClipSync({ host: linked(w3), api: c.api, store: mem() })
    await s3.keepCopied({ kind: 'text', text: 'x' })
    await s3.poll(); await s3.poll()
    expect(c.calls[0]!.args[1]).not.toHaveProperty('sync')
    expect(w3).toEqual(['from the phone'])
  })
})

describe('the desktop shell and the phone app as hosts', () => {
  it('desktop: only a shell with the watcher; PNG and JPEG images and text go on the clipboard', async () => {
    expect(desktopHost({})).toBeNull()
    expect(desktopHost({ appbuilderDesktop: { clipboard: { write: async () => ({ ok: true }) } } })).toBeNull()
    const writes: unknown[] = []
    const h = desktopHost({ appbuilderDesktop: { clipboard: { write: async (i: unknown) => { writes.push(i); return { ok: true } }, watch: async () => ({}), onCopied: () => () => {} } } })!
    expect([h.canWrite({ kind: 'text' }), h.canWrite({ kind: 'image', mime: 'image/png' }), h.canWrite({ kind: 'image', mime: 'image/webp' }), h.canWrite({ kind: 'file' })]).toEqual([true, true, false, false])
    expect(await h.write(clip({ text: 'hi' }))).toBe(true)
    expect(await h.write(clip({ kind: 'image', mime: 'image/png' }), new Uint8Array([9]))).toBe(true)
    expect(writes).toEqual([{ kind: 'text', text: 'hi' }, { kind: 'image', data: new Uint8Array([9]) }])
  })

  it('phone: a new copy is read once; a sensitive one is skipped; what the page wrote itself is not read back', async () => {
    let stamp = 100
    let onClip: ReturnType<PhoneClipboard['read']> = { kind: 'text', text: 'copied on the phone', at: Date.parse('2026-12-19T08:00:00Z'), sensitive: false }
    const written: unknown[] = []
    const pc: PhoneClipboard = { stamp: () => stamp, read: () => onClip, write: (c) => { written.push(c); stamp++; return true } }
    const store = mem()
    expect(phoneHost(null, store)).toBeNull()
    const h = phoneHost(pc, store)!
    expect(h.readNew!()).toEqual({ kind: 'text', text: 'copied on the phone', copiedAt: '2026-12-19T08:00:00.000Z' })
    expect(h.readNew!()).toBeNull()
    stamp = 101
    onClip = { kind: 'text', text: 'hunter2', at: 0, sensitive: true }
    expect(h.readNew!()).toBeNull()
    expect(store.data['pa.clipboard.phoneStamp']).toBe('101')
    // Android gave nothing (the app has no focus yet): asked again later
    stamp = 102
    onClip = null
    expect(h.readNew!()).toBeNull()
    expect(store.data['pa.clipboard.phoneStamp']).toBe('101')
    onClip = { kind: 'image', mime: 'image/webp', base64: toBase64(new Uint8Array([1, 2, 255])), at: 5, sensitive: false }
    expect(h.readNew!()).toMatchObject({ kind: 'image', name: 'image.webp', data: new Uint8Array([1, 2, 255]) })
    expect(await h.write(clip({ text: 'from the computer' }))).toBe(true)
    expect(h.readNew!()).toBeNull()
    expect(await h.write(clip({ kind: 'image', mime: 'image/png' }), new Uint8Array([7, 8]))).toBe(true)
    expect(written).toEqual([{ kind: 'text', text: 'from the computer' }, { kind: 'image', mime: 'image/png', base64: toBase64(new Uint8Array([7, 8])) }])
    expect(h.canWrite({ kind: 'image', mime: 'image/webp' })).toBe(true)
    expect(h.canWrite({ kind: 'file' })).toBe(false)
  })

  it('base64 both ways, also for large data', () => {
    const big = new Uint8Array(200_000).map((_, i) => i % 256)
    expect(fromBase64(toBase64(big))).toEqual(big)
  })

  it('what the app hands over is checked', () => {
    expect(asPhoneClip({ kind: 'text', text: 'x', at: 1 })).toEqual({ kind: 'text', text: 'x', at: 1, sensitive: false })
    expect(asPhoneClip({ kind: 'text', text: '   ' })).toBeNull()
    expect(asPhoneClip({ kind: 'image', mime: 'image/svg+xml', base64: 'AA==' })).toBeNull()
    expect(asPhoneClip({ kind: 'image', mime: 'image/png', base64: 'AA==', sensitive: true })).toMatchObject({ sensitive: true })
    expect(asPhoneClip('nope')).toBeNull()
  })
})

describe('sorting what was copied', () => {
  it('offers to sort after a while away, with new copies waiting, not on the Clipboard page, not twice for the same ones', () => {
    const base = { awayMs: 3 * 60_000, waiting: 2, offered: 0, onClipboardPage: false }
    expect(offerToSort(base)).toBe(true)
    expect(offerToSort({ ...base, awayMs: 30_000 })).toBe(false)
    expect(offerToSort({ ...base, waiting: 0 })).toBe(false)
    expect(offerToSort({ ...base, onClipboardPage: true })).toBe(false)
    expect(offerToSort({ ...base, offered: 2 })).toBe(false)
    expect(offerToSort({ ...base, offered: 2, waiting: 3 })).toBe(true)
    expect(offerToSort({ ...base, awayMs: 10, away: 5 })).toBe(true)
  })

  it('the choices fit the kind: a link first for an address; never the assistant for a private clip; images and files stay or go', () => {
    expect(filingChoices({ kind: 'text', link: 'https://x.in/', private: false })).toEqual(['link', 'note', 'task', 'memory', 'keep'])
    expect(filingChoices({ kind: 'text', link: null, private: true })).toEqual(['note', 'task', 'keep'])
    expect(filingChoices({ kind: 'image', private: false })).toEqual(['keep'])
  })

  it('the line under a clip says where it came from and what became of it', () => {
    const c = clip({ bytes: 2048, via: 'copy', source: 'phone', sentTo: 'pc', receivedOn: null, filedTo: 'task', favourite: true })
    const line = clipMeta(c)
    expect(line).toContain('2 KB')
    expect(line).toContain('copied on the phone, sent to the computer, added as a task, favourite')
    expect(clipMeta(clip({ via: 'menu', source: 'pc', filedTo: 'keep', pinned: true }))).toMatch(/from the computer, pinned$/)
  })
})

describe('what the switches say about the background', () => {
  it('the computer: kept while PA Studio is open, also minimised; the phone: read when it opens or is sent', () => {
    expect(watchText(false)).toMatch(/while PA Studio is open, also when it is minimised/)
    expect(watchText(false)).toMatch(/closing the window stops it/)
    expect(watchText(true)).toMatch(/only while it is open/)
    expect(LINK_TEXT).toMatch(/when PA Studio is closed/)
    for (const way of ['Send clipboard', 'Send clipboard to PC', 'Share, then PA Studio']) expect(LINK_TEXT).toContain(way)
  })
})

describe('a card for a sent clip (sentKey)', () => {
  it('stays away once taken, and comes back when the same clip is sent again', () => {
    const gone = new Set([sentKey({ id: 'clip_1', usedOn: '2026-12-19T10:00:00.000Z' })])
    expect(gone.has(sentKey({ id: 'clip_1', usedOn: '2026-12-19T10:00:00.000Z' }))).toBe(true)
    expect(gone.has(sentKey({ id: 'clip_1', usedOn: '2026-12-19T10:07:00.000Z' }))).toBe(false)
  })
})

describe('rich text keeps its format through the sync', () => {
  it('a rich copy is kept with its HTML; written back, the HTML goes through the allow-list', async () => {
    const { api, calls } = fakeApi([])
    const s = createClipSync({ host: null, api, store: mem(), onEvent: () => {} })
    await s.keepCopied({ kind: 'text', text: 'Quote', html: '<b>Quote</b>', copiedAt: '2026-12-19T08:00:00Z' })
    expect(calls[0]).toEqual({ kind: 'text', args: ['Quote', { via: 'copy', copiedAt: '2026-12-19T08:00:00Z', private: undefined, html: '<b>Quote</b>' }] })
    const writes: unknown[] = []
    const h = desktopHost({ appbuilderDesktop: { clipboard: { write: async (i: unknown) => { writes.push(i); return { ok: true } }, watch: async () => ({}), onCopied: () => () => {} } } })!
    await h.write({ id: 'c', kind: 'text', text: 'Quote', html: '<b onclick="x()">Quote</b><script>bad()</script>' } as never)
    expect(writes).toEqual([{ kind: 'text', text: 'Quote', html: '<b>Quote</b>' }])
  })
})
