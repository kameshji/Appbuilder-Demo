/**
 * The clipboard of Appbuilder Personal (package P4), in a real install against the sandbox PostgreSQL:
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/clipboard
 * Not there in the suite; in Personal: text, images and files come back byte for byte; what is an image is decided by
 * the bytes; the same clip again moves to the top; private text is not in the list; pin, delete, clear; the limits
 * (size of a clip, number, total size, days) and that pinned clips are never dropped.
 */
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { Client, startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { CLIP_LIMITS, FILE_NAME_MAX, PREVIEW_CHARS, clipFileName, clipText, imageMime } from './index.ts'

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

describe.skipIf(!PG_URL)('the suite has no clipboard', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('clip0') }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)
  it('every clipboard route answers 404', async () => {
    const routes = h.app.router.routes().filter((r) => r.pattern.startsWith('/clipboard'))
    expect(routes.map((r) => r.key).sort()).toEqual([
      'DELETE /clipboard/:id', 'GET /clipboard', 'GET /clipboard/:id', 'GET /clipboard/:id/data', 'PATCH /clipboard/:id', 'POST /clipboard/clear', 'POST /clipboard/file', 'POST /clipboard/text',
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

  it('a full history drops its oldest clips that are not pinned; pinned ones are never dropped', async () => {
    await wipe()
    CLIP_LIMITS.clips = 4
    const a = (await text('a')).data.id
    const b = (await text('b')).data.id
    const c = (await text('c')).data.id
    const d = (await text('d')).data.id
    await h.admin.patch(`/clipboard/${a}`, { pinned: true })
    const e = (await text('e')).data.id
    // b was the oldest that is not pinned
    expect(await ids()).toEqual([a, e, d, c])
    // adding one that is already there drops nothing
    expect((await text('c')).data.again).toBe(true)
    expect(await ids()).toEqual([a, c, e, d])
    for (const id of [c, e, d]) await h.admin.patch(`/clipboard/${id}`, { pinned: true })
    const full = await text('no room')
    expect([full.status, code(full)]).toEqual([422, 'invalid'])
    expect(full.data.error.message).toMatch(/full of pinned clips/)
    expect((await upload('no-room.bin', randomBytes(100))).status).toBe(422)
    expect((await ids()).sort()).toEqual([a, c, e, d].sort())
    // nothing of the refused clips was stored
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_clips`))[0]!.n).toBe(4)
    expect((await h.q(`SELECT 1 FROM env_default.ab_clip_blobs`))).toHaveLength(0)
    expect(b).not.toBe(a)
  })

  it('the total size: the oldest make room for a new clip; a clip that cannot fit next to the pinned ones is refused', async () => {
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
    expect((await upload('e.bin', randomBytes(7000))).status).toBe(422)
    expect(await ids()).toEqual([b, d])
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_clip_blobs`))[0]!.n).toBe(2)
    expect(a).not.toBe(c)
  })

  it('after its days a clip that is not pinned is gone: not listed, not readable, removed at the next write; pinned stays', async () => {
    await wipe()
    const old = (await text('old')).data.id
    const oldFile = (await upload('old.bin', randomBytes(100))).data.id
    const oldPinned = (await text('old but pinned')).data.id
    await h.admin.patch(`/clipboard/${oldPinned}`, { pinned: true })
    const fresh = (await text('fresh')).data.id
    await h.q(`UPDATE env_default.ab_clips SET used_on = now() - interval '31 days' WHERE id = ANY($1::text[])`, [[old, oldFile, oldPinned]])
    expect(await ids()).toEqual([oldPinned, fresh])
    expect((await list()).count).toBe(2)
    expect((await h.admin.get(`/clipboard/${old}`)).status).toBe(404)
    expect((await download(oldFile)).status).toBe(404)
    expect((await h.admin.patch(`/clipboard/${old}`, { pinned: true })).status).toBe(404)
    // still stored until the next write, then removed with its bytes
    expect((await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_clips`))[0]!.n).toBe(4)
    await text('a new clip')
    expect((await h.q<{ id: string }>(`SELECT id FROM env_default.ab_clips`)).map((r) => r.id)).not.toContain(old)
    expect((await h.q(`SELECT 1 FROM env_default.ab_clip_blobs`))).toHaveLength(0)
    // 29 days: still there
    await h.q(`UPDATE env_default.ab_clips SET used_on = now() - interval '29 days' WHERE id = $1`, [fresh])
    expect(await ids()).toContain(fresh)
    // unpinning an old clip does not make it vanish at once: its days start again
    expect((await h.admin.patch(`/clipboard/${oldPinned}`, { pinned: false })).status).toBe(200)
    expect(await ids()).toContain(oldPinned)
  })
})
