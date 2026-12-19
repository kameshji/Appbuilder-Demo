/**
 * The clipboard of Appbuilder Personal (package P4), in a real install against the sandbox PostgreSQL:
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/clipboard
 * Not there in the suite; in Personal: text, images and files come back byte for byte; what is an image is decided by
 * the bytes; the same clip again moves to the top; private text is not in the list; pin, favourite, delete, clear; the
 * limits (size of a clip, the history of 50, total size) and that pinned and favourite clips never drop off; sorting
 * and filing (note, task, link, the assistant); sync between the computer and the phone; sending (clipboard v2).
 */
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { Client, startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { CLIP_LIMITS, FILE_NAME_MAX, PREVIEW_CHARS, clipFileName, clipText, copiedAt, imageMime, linkOf, looksSecret, titleOf } from './index.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/clipboard integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)])
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const DEFAULTS = { ...CLIP_LIMITS }
afterEach(() => { Object.assign(CLIP_LIMITS, DEFAULTS) })

describe('what a clip may be', () => {
  it('an image is recognised by its bytes: PNG, JPEG, GIF, WebP; nothing else', () => {
    expect(imageMime(PNG)).toBe('image/png')
    expect(imageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]))).toBe('image/jpeg')
    expect(imageMime(Buffer.from('GIF89a....'))).toBe('image/gif')
    expect(imageMime(Buffer.from('GIF87a....'))).toBe('image/gif')
    expect(imageMime(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('image/webp')
    for (const b of [Buffer.alloc(0), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), Buffer.from('<!doctype html><script>alert(1)</script>'), Buffer.from('RIFF....WAVE'), Buffer.from([0x89, 0x50]), Buffer.from('%PDF-1.7')]) {
      expect(imageMime(b), b.toString('latin1').slice(0, 20)).toBeNull()
    }
  })
  it('file names: the last part of a path, no control characters, never empty, never endless', () => {
    expect(clipFileName('C:\\Users\\me\\Desktop\\Quarter  plan.xlsx')).toBe('Quarter plan.xlsx')
    expect(clipFileName('/home/me/notes.txt')).toBe('notes.txt')
    expect(clipFileName('..\\..\\evil.exe')).toBe('evil.exe')
    expect(clipFileName('a\u0000b\r\nc.txt')).toBe('abc.txt')
    for (const v of ['', '   ', '.', '..', 'dir/', null, undefined, 5]) expect(clipFileName(v), String(v)).toBe('file')
    expect(clipFileName('', 'image.png')).toBe('image.png')
    const long = clipFileName('x'.repeat(400) + '.pdf')
    expect(long).toHaveLength(FILE_NAME_MAX)
    expect(long.endsWith('.pdf')).toBe(true)
    expect(clipFileName('Überweisung – März.pdf')).toBe('Überweisung – März.pdf')
  })
  it('text: something in it, no NUL, within the limit', () => {
    expect(clipText('  kept as typed \n')).toBe('  kept as typed \n')
    for (const v of ['', '  \n ', null, undefined, 5, {}]) expect(() => clipText(v), String(v)).toThrow(/no text to keep/)
    expect(() => clipText('a\u0000b')).toThrow(/not text/)
    CLIP_LIMITS.textBytes = 10
    expect(clipText('1234567890')).toBe('1234567890')
    expect(() => clipText('12345678901')).toThrow(/at most/)
    // the limit is in bytes
    expect(() => clipText('ääääää')).toThrow(/at most/)
  })
})

describe('clipboard v2 helpers', () => {
  it('looks like a password: one word, 12 to 128 characters, three kinds of characters; never an address', () => {
    for (const t of ['Xk9#mP2$vL8q', 'sk-proj-AbC123xyz789Q', 'ghp_A1b2C3d4E5f6G7h8', '  Pa55word!long  ']) expect(looksSecret(t), t).toBe(true)
    for (const t of ['hello world again', 'short1A!', 'alllowercaseletters', '9876543210123', 'https://Example.com/A1b2C3', 'www.Example.com/A1b2', 'Ravi.Kumar99@Example.com', 'x'.repeat(200) + 'A1!']) expect(looksSecret(t), t).toBe(false)
  })
  it('a link is a whole text that is one web address', () => {
    expect(linkOf(' https://www.gst.gov.in/returns ')).toBe('https://www.gst.gov.in/returns')
    expect(linkOf('www.example.com')).toBe('https://www.example.com/')
    for (const t of ['see https://example.com', 'ftp://example.com', 'javascript:alert(1)', 'http://localhost', 'not a link', '']) expect(linkOf(t), t).toBeNull()
  })
  it('a title is the first line, short', () => {
    expect(titleOf('  Call Ravi\nabout the return')).toBe('Call Ravi')
    expect(titleOf('a'.repeat(100), 10)).toBe('aaaaaaaaa…')
  })
  it('copiedAt: within the last day and not in the future, otherwise now', () => {
    const now = Date.parse('2026-12-19T10:00:00Z')
    expect(copiedAt('2026-12-19T09:59:00Z', now).toISOString()).toBe('2026-12-19T09:59:00.000Z')
    for (const v of ['2026-12-19T10:01:00Z', '2026-12-17T10:00:00Z', 'nonsense', undefined, 5]) expect(copiedAt(v, now).getTime(), String(v)).toBe(now)
  })
})

describe.skipIf(!PG_URL)('the suite has no clipboard', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('clip0') }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)
  it('every clipboard route answers 404', async () => {
    const routes = h.app.router.routes().filter((r) => r.pattern.startsWith('/clipboard'))
    expect(routes.map((r) => r.key).sort()).toEqual([
      'DELETE /clipboard/:id', 'GET /clipboard', 'GET /clipboard/:id', 'GET /clipboard/:id/data', 'GET /clipboard/latest', 'PATCH /clipboard/:id', 'POST /clipboard/:id/file', 'POST /clipboard/:id/received', 'POST /clipboard/:id/send', 'POST /clipboard/clear', 'POST /clipboard/file', 'POST /clipboard/sorted', 'POST /clipboard/text',
    ])
    for (const r of routes) {
      const res = await h.admin.req(r.method, r.pattern.replace(':id', 'x'), r.method === 'GET' ? undefined : { text: 'x', pinned: true })
      expect([res.status, code(res)], r.key).toEqual([404, 'not-found'])
    }
  })
})

describe.skipIf(!PG_URL)('the clipboard in Appbuilder Personal (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  beforeAll(async () => {
    p = await startPersonalHarness('clip1', 'free')
    h = p.h
  }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  /** a raw upload, as the page sends it */
  const upload = async (name: string | null, data: Buffer, o: { private?: boolean; cookie?: string } = {}) => {
    const qs = new URLSearchParams()
    if (name !== null) qs.set('name', name)
    if (o.private) qs.set('private', '1')
    const res = await fetch(`${h.base}/api/v1/clipboard/file?${qs}`, { method: 'POST', headers: { 'X-Appbuilder': '1', Cookie: o.cookie ?? h.admin.cookie, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(data) })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, data: (await res.json()) as any }
  }
  const download = async (id: string, query = '') => {
    const res = await fetch(`${h.base}/api/v1/clipboard/${id}/data${query}`, { headers: { Cookie: h.admin.cookie } })
    return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) }
  }
  const list = async (query = '') => (await h.admin.get('/clipboard' + query)).data
  const ids = async (query = '') => (await list(query)).clips.map((c: { id: string }) => c.id)
  const text = (t: string, o: Record<string, unknown> = {}) => h.admin.post('/clipboard/text', { text: t, ...o })
  const wipe = () => h.q(`DELETE FROM env_default.ab_clips`)

  it('needs a sign-in', async () => {
    const anon = new Client(h.base)
    expect((await anon.get('/clipboard')).status).toBe(401)
    expect((await anon.post('/clipboard/text', { text: 'x' })).status).toBe(401)
    expect((await anon.get('/clipboard/x/data')).status).toBe(401)
    expect((await upload('a.bin', Buffer.from('x'), { cookie: 'ab_session=nope' })).status).toBe(401)
  })

  it('text: kept as it is, newest first, the long ones cut in the list and whole on request', async () => {
    expect(await list()).toMatchObject({ clips: [], count: 0, totalBytes: 0, limits: DEFAULTS })
    const a = await text('First line\n  second line\t“quoted” ünïcode 日本語 🙂')
    expect(a.status, JSON.stringify(a.data)).toBe(200)
    expect(a.data).toMatchObject({ kind: 'text', text: 'First line\n  second line\t“quoted” ünïcode 日本語 🙂', pinned: false, private: false, again: false })
    const long = 'L' + 'x'.repeat(PREVIEW_CHARS + 500)
    const b = await text(long)
    const l = await list()
    expect(l.clips.map((c: { id: string }) => c.id)).toEqual([b.data.id, a.data.id])
    expect(l.clips[0]).toMatchObject({ more: true, bytes: long.length })
    expect(l.clips[0].text).toHaveLength(PREVIEW_CHARS)
    expect(l.clips[1]).toMatchObject({ more: false, text: a.data.text })
    expect(l.count).toBe(2)
    expect(l.totalBytes).toBe(long.length + Buffer.byteLength(a.data.text, 'utf8'))
    expect((await h.admin.get(`/clipboard/${b.data.id}`)).data.text).toBe(long)
    const d = await download(a.data.id)
    expect(d.body.toString('utf8')).toBe(a.data.text)
    expect(d.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(d.headers.get('content-disposition')).toMatch(/^attachment; filename="clip.txt"/)
  })

  it('refused and nothing kept: no text, wrong shapes, an empty file, an unknown clip', async () => {
    const before = (await list()).count
    for (const body of [{}, { text: '' }, { text: '   ' }, { text: 5 }, { text: 'a\u0000b' }, { text: 'ok', private: 'yes' }]) {
      expect((await h.admin.post('/clipboard/text', body)).status, JSON.stringify(body)).toBe(422)
    }
    expect((await upload('empty.txt', Buffer.alloc(0))).status).toBe(422)
    expect((await h.admin.get('/clipboard?kind=video')).status).toBe(422)
    for (const r of [await h.admin.get('/clipboard/clip_nope'), await h.admin.patch('/clipboard/clip_nope', { pinned: true }), await h.admin.del('/clipboard/clip_nope'), await h.admin.get('/clipboard/clip_nope/data')]) expect(r.status).toBe(404)
    const any = (await list()).clips[0].id
    for (const body of [{}, { pinned: 'yes' }, { private: 1 }, { other: true }]) expect((await h.admin.patch(`/clipboard/${any}`, body)).status, JSON.stringify(body)).toBe(422)
    expect((await list()).count).toBe(before)
  })

  it('a file comes back byte for byte, as a download, whatever it holds and whatever it is called', async () => {
    const data = randomBytes(3 * 1024 * 1024)
    const u = await upload('C:\\Users\\me\\Quarter  plan – März.xlsx', data)
    expect(u.status, JSON.stringify(u.data)).toBe(200)
    expect(u.data).toMatchObject({ kind: 'file', fileName: 'Quarter plan – März.xlsx', mime: 'application/octet-stream', bytes: data.length, again: false })
    expect(u.data).not.toHaveProperty('text')
    const d = await download(u.data.id)
    expect(d.status).toBe(200)
    expect(sha(d.body)).toBe(sha(data))
    expect(d.headers.get('content-type')).toBe('application/octet-stream')
    expect(d.headers.get('content-disposition')).toMatch(/^attachment; filename="Quarter plan _ M_rz.xlsx"; filename\*=UTF-8''Quarter%20plan%20%E2%80%93%20M%C3%A4rz.xlsx$/)
    expect(d.headers.get('x-content-type-options')).toBe('nosniff')
    // a page called .png, or sent as an image, is still not an image: it is never shown in the page
    const html = Buffer.from('<!doctype html><script>alert(document.cookie)</script>')
    const fake = await upload('picture.png', html)
    expect(fake.data).toMatchObject({ kind: 'file', mime: 'application/octet-stream' })
    const fd = await download(fake.data.id)
    expect(fd.headers.get('content-type')).toBe('application/octet-stream')
    expect(fd.headers.get('content-disposition')).toMatch(/^attachment;/)
    expect(fd.headers.get('content-security-policy')).toMatch(/^sandbox;/)
    const svg = await upload('drawing.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))
    expect(svg.data.kind).toBe('file')
  }, 60_000)

  it('an image is an image by its bytes: shown in the page, or downloaded on request', async () => {
    const u = await upload(null, PNG)
    expect(u.data).toMatchObject({ kind: 'image', mime: 'image/png', fileName: 'image.png', bytes: PNG.length })
    const d = await download(u.data.id)
    expect(d.body.equals(PNG)).toBe(true)
    expect(d.headers.get('content-type')).toBe('image/png')
    expect(d.headers.get('content-disposition')).toMatch(/^inline; filename="image.png"/)
    expect(d.headers.get('content-security-policy')).toMatch(/^sandbox;/)
    expect((await download(u.data.id, '?download=1')).headers.get('content-disposition')).toMatch(/^attachment;/)
    // named like a text file, it is still the image its bytes say
    const jpg = await upload('notes.txt', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(32)]))
    expect(jpg.data).toMatchObject({ kind: 'image', mime: 'image/jpeg', fileName: 'notes.txt' })
  })

  it('the list by kind and by words; % and _ are searched as typed', async () => {
    await wipe()
    const t1 = (await text('Invoice 100% paid')).data.id
    const t2 = (await text('snake_case name')).data.id
    const t3 = (await text('snakeXcase and 100 paid')).data.id
    const f = (await upload('Invoice-2026.pdf', Buffer.from('%PDF-1.7 fake'))).data.id
    const i = (await upload('photo.png', PNG)).data.id
    expect(await ids()).toEqual([i, f, t3, t2, t1])
    expect(await ids('?kind=text')).toEqual([t3, t2, t1])
    expect(await ids('?kind=file')).toEqual([f])
    expect(await ids('?kind=image')).toEqual([i])
    expect(await ids('?q=invoice')).toEqual([f, t1])
    expect(await ids('?q=INVOICE&kind=text')).toEqual([t1])
    expect(await ids('?q=100%25')).toEqual([t1])
    expect(await ids('?q=snake_case')).toEqual([t2])
    expect(await ids('?q=nothing-like-this')).toEqual([])
    expect((await list('?q=invoice')).count).toBe(5)
  })

  it('the same clip again is not a second clip: it moves to the top', async () => {
    await wipe()
    const a = (await text('alpha')).data
    const b = (await text('beta')).data
    const f = (await upload('a.bin', Buffer.from('same bytes'))).data
    expect(await ids()).toEqual([f.id, b.id, a.id])
    const again = (await text('alpha')).data
    expect(again).toMatchObject({ id: a.id, again: true })
    expect(await ids()).toEqual([a.id, f.id, b.id])
    expect((await upload('a.bin', Buffer.from('same bytes'))).data).toMatchObject({ id: f.id, again: true })
    expect(await ids()).toEqual([f.id, a.id, b.id])
    // the same bytes under another name, or as text, are another clip
    expect((await upload('b.bin', Buffer.from('same bytes'))).data.again).toBe(false)
    expect((await text('same bytes')).data.again).toBe(false)
    expect((await text('alpha ')).data.again).toBe(false)
    expect((await list()).count).toBe(6)
    // at the same moment: still one clip, one stored copy
    const both = await Promise.all([upload('twice.bin', PNG), upload('twice.bin', PNG), upload('twice.bin', PNG)])
    expect(both.map((r) => r.status)).toEqual([200, 200, 200])
    expect(new Set(both.map((r) => r.data.id)).size).toBe(1)
    expect(both.filter((r) => !r.data.again)).toHaveLength(1)
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_clip_blobs b JOIN env_default.ab_clips c ON c.id = b.clip_id WHERE c.file_name = 'twice.bin'`))[0]!.n).toBe(1)
  })

  it('private: the text is not in the list, it is there on request; the mark stays when the clip is added again', async () => {
    await wipe()
    const s = (await text('hunter2 is the secret', { private: true })).data
    expect(s).toMatchObject({ private: true, text: 'hunter2 is the secret' })
    const open = (await text('nothing special')).data
    const l = (await list()).clips
    expect(l.find((c: { id: string }) => c.id === s.id)).not.toHaveProperty('text')
    expect(JSON.stringify(l)).not.toContain('hunter2')
    expect(l.find((c: { id: string }) => c.id === open.id).text).toBe('nothing special')
    expect((await h.admin.get(`/clipboard/${s.id}`)).data.text).toBe('hunter2 is the secret')
    // added again without the mark: still private
    expect((await text('hunter2 is the secret')).data).toMatchObject({ id: s.id, private: true, again: true })
    const off = await h.admin.patch(`/clipboard/${s.id}`, { private: false })
    expect(off.data).toMatchObject({ private: false, pinned: false })
    expect(JSON.stringify((await list()).clips)).toContain('hunter2')
    expect((await h.admin.patch(`/clipboard/${open.id}`, { private: true })).data.private).toBe(true)
    expect((await upload('keys.bin', Buffer.from('k'), { private: true })).data.private).toBe(true)
  })

  it('pin, unpin, delete one, clear the rest: pinned clips stay, and a deleted file leaves no bytes behind', async () => {
    await wipe()
    const a = (await text('one')).data.id
    const f = (await upload('keep.bin', randomBytes(1000))).data.id
    const g = (await upload('go.bin', randomBytes(1000))).data.id
    const c = (await text('three')).data.id
    expect((await h.admin.patch(`/clipboard/${a}`, { pinned: true })).data.pinned).toBe(true)
    expect((await h.admin.patch(`/clipboard/${f}`, { pinned: true })).data.pinned).toBe(true)
    // pinned first, each group newest first
    expect(await ids()).toEqual([f, a, c, g])
    expect((await h.admin.del(`/clipboard/${c}`)).data).toEqual({ ok: true })
    expect((await h.admin.del(`/clipboard/${c}`)).status).toBe(404)
    expect((await h.admin.post('/clipboard/clear')).data).toEqual({ deleted: 1 })
    expect(await ids()).toEqual([f, a])
    expect((await h.q<{ clip_id: string }>(`SELECT clip_id FROM env_default.ab_clip_blobs`)).map((r) => r.clip_id)).toEqual([f])
    expect((await h.admin.patch(`/clipboard/${a}`, { pinned: false })).data.pinned).toBe(false)
    expect(await ids()).toEqual([f, a])
    expect((await h.admin.del(`/clipboard/${f}`)).status).toBe(200)
    expect((await h.q(`SELECT 1 FROM env_default.ab_clip_blobs`))).toHaveLength(0)
  })

  it('a clip over the size limit is refused and not kept; one at the limit is kept', async () => {
    await wipe()
    CLIP_LIMITS.clipBytes = 200_000
    expect((await upload('fits.bin', randomBytes(200_000))).status).toBe(200)
    const over = await upload('over.bin', randomBytes(200_001))
    expect(over.status).toBe(413)
    expect(over.data.error.message).toMatch(/at most/)
    CLIP_LIMITS.textBytes = 20
    expect((await text('x'.repeat(20))).status).toBe(200)
    expect((await text('x'.repeat(21))).status).toBe(413)
    expect((await list()).count).toBe(2)
  })

  it('the real size limit: 25 MB is kept and comes back, more is refused', async () => {
    await wipe()
    const big = randomBytes(DEFAULTS.clipBytes)
    const u = await upload('big.bin', big)
    expect(u.status, JSON.stringify(u.data)).toBe(200)
    expect(sha((await download(u.data.id)).body)).toBe(sha(big))
    const over = await upload('bigger.bin', Buffer.concat([big, Buffer.from([1])])).catch((e: unknown) => ({ status: 0, data: { error: { message: String(e) } } }))
    // the server answers 413 and may close the connection before the whole upload was sent
    expect([413, 0]).toContain(over.status)
    expect((await list()).count).toBe(1)
  }, 120_000)

  it('the history keeps the newest clips that are neither pinned nor favourite; those two never drop off', async () => {
    await wipe()
    CLIP_LIMITS.history = 3
    const a = (await text('a')).data.id
    const b = (await text('b')).data.id
    const c = (await text('c')).data.id
    await h.admin.patch(`/clipboard/${a}`, { pinned: true })
    await h.admin.patch(`/clipboard/${b}`, { favourite: true })
    const d = (await text('d')).data.id
    const e = (await text('e')).data.id
    // a and b are outside the rotation: c, d, e is the history of three
    expect(await ids()).toEqual([a, e, d, c, b])
    const f = (await text('f')).data.id
    // c was the oldest of the history
    expect(await ids()).toEqual([a, f, e, d, b])
    // the same clip again drops nothing
    expect((await text('d')).data.again).toBe(true)
    expect(await ids()).toEqual([a, d, f, e, b])
    // the favourite filter, and a favourite that stops being one comes back as the newest of the history
    expect(await ids('?only=favourite')).toEqual([b])
    expect((await h.admin.patch(`/clipboard/${b}`, { favourite: false })).data.favourite).toBe(false)
    expect(await ids()).toEqual([a, b, d, f, e])
    await text('g')
    expect(await ids()).toEqual([a, expect.any(String), b, d])
    // at most `kept` pinned and favourite clips
    CLIP_LIMITS.kept = 1
    const more = await h.admin.patch(`/clipboard/${d}`, { favourite: true })
    expect([more.status, code(more)]).toEqual([422, 'invalid'])
    expect(more.data.error.message).toMatch(/At most 1 clips/)
  })

  it('the total size: the oldest make room for a new clip; a clip that cannot fit next to the kept ones is refused', async () => {
    await wipe()
    CLIP_LIMITS.totalBytes = 10_000
    const a = (await upload('a.bin', randomBytes(4000))).data.id
    const b = (await upload('b.bin', randomBytes(4000))).data.id
    const c = (await upload('c.bin', randomBytes(4000))).data.id
    expect(await ids()).toEqual([c, b])
    expect((await list()).totalBytes).toBe(8000)
    await h.admin.patch(`/clipboard/${b}`, { pinned: true })
    const d = (await upload('d.bin', randomBytes(5000))).data.id
    expect(await ids()).toEqual([b, d])
    const refused = await upload('e.bin', randomBytes(7000))
    expect(refused.status).toBe(422)
    expect(refused.data.error.message).toMatch(/full of pinned and favourite clips/)
    expect(await ids()).toEqual([b, d])
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_clip_blobs`))[0]!.n).toBe(2)
    expect(a).not.toBe(c)
  })

  it('age alone drops nothing any more: an old clip stays while the history has room', async () => {
    await wipe()
    const old = (await text('old')).data.id
    await h.q(`UPDATE env_default.ab_clips SET used_on = now() - interval '400 days' WHERE id = $1`, [old])
    await text('new')
    expect(await ids()).toContain(old)
    expect((await h.admin.get(`/clipboard/${old}`)).status).toBe(200)
  })

  it('copied clips arrive unsorted; the person files each one, or keeps them all as they are', async () => {
    await wipe()
    const typed = (await text('typed on the page')).data
    expect(typed).toMatchObject({ sorted: true, via: 'page', source: 'pc', syncOn: null })
    const note = (await text('Shopping list\nmilk\n\nbread <b>', { via: 'copy' })).data
    const task = (await text('Call Ravi about the GST return', { via: 'copy' })).data
    const memo = (await text('Our shop opens at 9 on Sundays', { via: 'copy' })).data
    const left = (await text('just some words', { via: 'copy' })).data
    const img = (await upload('shot.png', PNG, {})).data
    expect(note).toMatchObject({ sorted: false, via: 'copy' })
    expect((await list()).unsorted).toBe(4)
    expect(await ids('?only=unsorted')).toEqual([left.id, memo.id, task.id, note.id])

    const n = await h.admin.post(`/clipboard/${note.id}/file`, { to: 'note' })
    expect(n.status, JSON.stringify(n.data)).toBe(200)
    expect(n.data).toMatchObject({ filed: { to: 'note', title: 'Shopping list' }, clip: { sorted: true, filedTo: 'note' } })
    const noteRow = await h.q<{ Type: string; Subject: string; Body: string }>(`SELECT "Type", "Subject", "Body" FROM env_default.sys_activities WHERE id = $1`, [n.data.filed.id])
    expect(noteRow[0]).toMatchObject({ Type: 'Note', Subject: 'Shopping list', Body: '<p>Shopping list<br>milk</p><p>bread &lt;b&gt;</p>' })

    const t = await h.admin.post(`/clipboard/${task.id}/file`, { to: 'task' })
    expect(t.data.filed).toMatchObject({ to: 'task', title: 'Call Ravi about the GST return' })
    const taskRow = await h.q<{ Type: string; Status: string }>(`SELECT "Type", "Status" FROM env_default.sys_activities WHERE id = $1`, [t.data.filed.id])
    expect(taskRow[0]).toMatchObject({ Type: 'Task', Status: 'Open' })

    const m = await h.admin.post(`/clipboard/${memo.id}/file`, { to: 'memory' })
    expect(m.data.clip).toMatchObject({ remember: true, filedTo: 'memory', sorted: true })

    // only text goes to a note, a task, a link or the assistant; only an address is a link
    expect((await h.admin.post(`/clipboard/${img.id}/file`, { to: 'note' })).status).toBe(422)
    expect((await h.admin.post(`/clipboard/${left.id}/file`, { to: 'link' })).data.error.message).toMatch(/not a web address/)
    expect((await h.admin.post(`/clipboard/${left.id}/file`, { to: 'somewhere' })).status).toBe(422)
    expect((await h.admin.post(`/clipboard/nope/file`, { to: 'keep' })).status).toBe(404)
    // a private clip is never given to the assistant
    const secret = (await text('the safe code is 1234', { via: 'copy', private: true })).data
    expect((await h.admin.post(`/clipboard/${secret.id}/file`, { to: 'memory' })).status).toBe(422)

    expect((await list()).unsorted).toBe(2)
    expect((await h.admin.post('/clipboard/sorted', {})).data).toEqual({ sorted: 2 })
    expect((await list()).unsorted).toBe(0)
    // copying a filed clip again does not ask again
    expect((await text('Call Ravi about the GST return', { via: 'copy' })).data).toMatchObject({ again: true, sorted: true })
  })

  it('a web address is offered as a link and saved among the assistant\'s links', async () => {
    await wipe()
    const l = (await text('https://shop.example.invalid/catalogue?x=1', { via: 'copy' })).data
    expect(l.link).toBe('https://shop.example.invalid/catalogue?x=1')
    const saved = await h.admin.post(`/clipboard/${l.id}/file`, { to: 'link' })
    expect(saved.status, JSON.stringify(saved.data)).toBe(200)
    expect(saved.data.filed).toMatchObject({ to: 'link' })
    const rows = await h.q<{ url: string }>(`SELECT url FROM env_default.ab_assistant_links WHERE id = $1`, [saved.data.filed.id])
    expect(rows[0]!.url).toBe('https://shop.example.invalid/catalogue?x=1')
  }, 30_000)

  it('copied text that looks like a password is kept as private and does not sync', async () => {
    await wipe()
    const s = (await text('Xk9#mP2$vL8q', { via: 'copy' })).data
    expect(s).toMatchObject({ private: true, syncOn: null })
    // typed on the page: kept as the person said
    expect((await text('Yk9#mP2$vL8q')).data.private).toBe(false)
    expect((await h.admin.get('/clipboard/latest')).data.newest).toBeNull()
  })

  it('sync: the newest copy of the other device, newer than what this one has; files and private clips never sync', async () => {
    await wipe()
    // copies made on the phone (the source is the phone's session; here set in the table)
    const fromPhone = (await text('copied on the phone', { via: 'copy', copiedAt: new Date(Date.now() - 5000).toISOString() })).data
    await h.q(`UPDATE env_default.ab_clips SET source = 'phone' WHERE id = $1`, [fromPhone.id])
    let l = (await h.admin.get('/clipboard/latest')).data
    expect(l).toMatchObject({ me: 'pc', clip: { id: fromPhone.id, text: 'copied on the phone', source: 'phone' }, newest: { id: fromPhone.id, source: 'phone' }, sent: [], unsorted: 1 })
    // already applied: nothing newer
    l = (await h.admin.get(`/clipboard/latest?after=${encodeURIComponent(l.clip.syncOn)}`)).data
    expect(l.clip).toBeNull()
    // a copy on this computer is newer: this computer has nothing to take
    const mine = (await text('copied on the computer', { via: 'copy' })).data
    l = (await h.admin.get('/clipboard/latest')).data
    expect([l.clip, l.newest.id, l.newest.source]).toEqual([null, mine.id, 'pc'])
    // the phone put that copy on its clipboard and reads it back: it stays the computer's copy, so nothing bounces back
    expect((await text('copied on the computer', { via: 'copy' })).data).toMatchObject({ again: true, source: 'pc', syncOn: mine.syncOn })
    // files, big images and typed text never sync
    await upload('report.zip', randomBytes(500), {})
    await text('typed here')
    CLIP_LIMITS.syncBytes = 10
    const bigImage = (await upload('big.png', PNG)).data
    expect(bigImage.syncOn).toBeNull()
    expect((await h.admin.get('/clipboard/latest')).data.newest.id).toBe(mine.id)
    // copiedAt from the future or long ago is taken as now
    const odd = (await text('odd time', { via: 'copy', copiedAt: '2999-01-01T00:00:00Z' })).data
    expect(Math.abs(Date.parse(odd.syncOn) - Date.now())).toBeLessThan(60_000)
  })

  it('sync false (Phone Link moves it): kept and unsorted, but never put on the other device', async () => {
    await wipe()
    const t = (await text('copied with Phone Link on', { via: 'copy', sync: false })).data
    expect(t).toMatchObject({ syncOn: null, private: false })
    const res = await fetch(`${h.base}/api/v1/clipboard/file?name=shot.png&via=copy&sync=0`, { method: 'POST', headers: { 'X-Appbuilder': '1', Cookie: h.admin.cookie, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(PNG) })
    expect((await res.json()).syncOn).toBeNull()
    const l = (await h.admin.get('/clipboard/latest')).data
    expect([l.newest, l.unsorted]).toEqual([null, 2])
  })

  it('rich text keeps its HTML next to the text: in the list, on its own, again, never for a private clip in a list', async () => {
    await wipe()
    const html = '<p><b>Quote</b> for <a href="https://example.invalid/q">Nair</a></p>'
    const r = await h.admin.post('/clipboard/text', { text: 'Quote for Nair', html, via: 'copy' })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data).toMatchObject({ text: 'Quote for Nair', html, rich: true })
    const listed = (await h.admin.get('/clipboard')).data.clips[0]
    expect(listed).toMatchObject({ html, rich: true })
    // the same text copied again without formatting keeps the formatting it had
    expect((await h.admin.post('/clipboard/text', { text: 'Quote for Nair', via: 'copy' })).data).toMatchObject({ again: true, html })
    // plain text has none
    expect((await h.admin.post('/clipboard/text', { text: 'plain' })).data).toMatchObject({ rich: false })
    expect((await h.admin.post('/clipboard/text', { text: 'plain' })).data.html).toBeUndefined()
    // private: not in the list, there on its own
    const p = (await h.admin.post('/clipboard/text', { text: 'private rich', html: '<i>private rich</i>', private: true })).data
    expect((await h.admin.get('/clipboard')).data.clips.find((c: { id: string }) => c.id === p.id).html).toBeUndefined()
    expect((await h.admin.get(`/clipboard/${p.id}`)).data.html).toBe('<i>private rich</i>')
    // the limits
    expect((await h.admin.post('/clipboard/text', { text: 'x', html: 5 })).status).toBe(422)
    CLIP_LIMITS.textBytes = 100
    expect((await h.admin.post('/clipboard/text', { text: 'y', html: '<b>' + 'y'.repeat(200) + '</b>' })).status).toBe(413)
  })

  it('the background link: latest?wait= is held until a synced copy is stored, then answered; bad waits are refused', async () => {
    await wipe()
    const fromPhone = (await text('phone copy for the wait', { via: 'copy' })).data
    await h.q(`UPDATE env_default.ab_clips SET source = 'phone' WHERE id = $1`, [fromPhone.id])
    // something new: answered at once, without waiting
    let t0 = Date.now()
    expect((await h.admin.get('/clipboard/latest?wait=30')).data.clip.id).toBe(fromPhone.id)
    expect(Date.now() - t0).toBeLessThan(5000)
    // nothing new: held for the time asked
    const after = encodeURIComponent(fromPhone.syncOn)
    t0 = Date.now()
    expect((await h.admin.get(`/clipboard/latest?after=${after}&wait=1`)).data.clip).toBeNull()
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900)
    // a copy stored meanwhile ends the wait long before its time
    t0 = Date.now()
    const held = h.admin.get(`/clipboard/latest?after=${after}&wait=30`)
    await new Promise((r) => setTimeout(r, 300))
    const mine = (await text('a copy that ends the wait', { via: 'copy' })).data
    const answer = (await held).data
    expect(Date.now() - t0).toBeLessThan(10_000)
    expect(answer.newest.id).toBe(mine.id)
    for (const w of ['121', '-1', '1.5', 'x']) expect((await h.admin.get(`/clipboard/latest?wait=${w}`)).status).toBe(422)
  }, 60_000)

  it('send: a file becomes a download on the other device until it takes it; text and images also go to its clipboard', async () => {
    await wipe()
    const qs = new URLSearchParams({ name: 'movie.mp4', send: '1', via: 'menu' })
    CLIP_LIMITS.clipBytes = 1000
    const big = randomBytes(5000)
    // kept: over the clip limit; sent: within the send limit
    expect((await upload('movie.mp4', big)).status).toBe(413)
    const res = await fetch(`${h.base}/api/v1/clipboard/file?${qs}`, { method: 'POST', headers: { 'X-Appbuilder': '1', Cookie: h.admin.cookie, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(big) })
    const sent = await res.json()
    expect(res.status, JSON.stringify(sent)).toBe(200)
    expect(sent).toMatchObject({ kind: 'file', sentTo: 'phone', receivedOn: null, syncOn: null, sorted: false, via: 'menu' })
    // the computer's own list of things sent to it is empty: it went to the phone
    expect((await h.admin.get('/clipboard/latest')).data.sent).toEqual([])
    // seen from the phone (here: the clip as if sent from the phone to the computer)
    await h.q(`UPDATE env_default.ab_clips SET sent_to = 'pc', source = 'phone' WHERE id = $1`, [sent.id])
    expect((await h.admin.get('/clipboard/latest')).data.sent.map((c: { id: string }) => c.id)).toEqual([sent.id])
    expect((await h.admin.post(`/clipboard/${sent.id}/received`, {})).data).toEqual({ ok: true })
    expect((await h.admin.get('/clipboard/latest')).data.sent).toEqual([])
    // the same clip sent again: waiting again, with a later time (the page knows a card by its id and that time)
    const before = (await h.admin.get('/clipboard')).data.clips.find((c: { id: string }) => c.id === sent.id).usedOn
    await new Promise((r) => setTimeout(r, 20))
    const again = (await h.admin.post(`/clipboard/${sent.id}/send`, {})).data
    expect(again).toMatchObject({ sentTo: 'phone', receivedOn: null })
    expect(Date.parse(again.usedOn)).toBeGreaterThan(Date.parse(before))
    CLIP_LIMITS.sendBytes = 4000
    const tooBig = await fetch(`${h.base}/api/v1/clipboard/file?name=x.bin&send=1`, { method: 'POST', headers: { 'X-Appbuilder': '1', Cookie: h.admin.cookie, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(big) })
    expect(tooBig.status).toBe(413)
    expect(((await tooBig.json()) as { error: { message: string } }).error.message).toMatch(/sent to the other device is at most/)
    // an existing text sent to the phone: it also goes to the phone's clipboard
    const t = (await text('for the phone')).data
    const s = (await h.admin.post(`/clipboard/${t.id}/send`, {})).data
    expect(s).toMatchObject({ sentTo: 'phone', source: 'pc' })
    expect(s.syncOn).not.toBeNull()
    // private text is sent as a download only, never to the clipboard
    const p2 = (await text('private one', { private: true })).data
    expect((await h.admin.post(`/clipboard/${p2.id}/send`, {})).data).toMatchObject({ sentTo: 'phone', syncOn: null })
    expect((await h.admin.post('/clipboard/nope/send', {})).status).toBe(404)
    expect((await h.admin.post(`/clipboard/${t.id}/received`, {})).status).toBe(404)
  })

  it('the assistant\'s knowledge reads clips kept for it, and pinned or favourite ones; never what is merely copied', async () => {
    await wipe()
    const copied = (await text('merely copied words', { via: 'copy' })).data
    const kept = (await text('kept for the assistant words', { via: 'copy' })).data
    await h.admin.post(`/clipboard/${kept.id}/file`, { to: 'memory' })
    const rows = await h.q<{ id: string }>(`SELECT id FROM env_default.ab_clips WHERE kind = 'text' AND NOT private AND (remember OR pinned OR favourite)`)
    expect(rows.map((r) => r.id)).toEqual([kept.id])
    expect(copied.id).not.toBe(kept.id)
  })
})
