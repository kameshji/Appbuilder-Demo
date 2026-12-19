/**
 * What the shell takes from and puts on the clipboard (desktop/clipboard.mjs), with stand-ins: the system clipboard
 * of the person running the tests is never read or changed.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES, MAX_SEND_BYTES, clipboardFilePath, copiedAsSecret, createPhoneLinkCheck, createWatcher, fileClipboard, htmlOf, readClips, readSentFiles, sentToArgs, writeClip } from './clipboard.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-clip-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest of a png')])
const image = (buf: Buffer | null) => ({ isEmpty: () => !buf || !buf.length, toPNG: () => buf ?? Buffer.alloc(0) })
const wide = (s: string) => Buffer.from(s + '\u0000', 'utf16le')
/** a stand-in for Electron's clipboard */
function fake(o: { text?: string; image?: Buffer | null; file?: Buffer; throws?: boolean } = {}) {
  const written: unknown[] = []
  return {
    written,
    readText: () => o.text ?? '',
    readImage: () => image(o.image ?? null),
    readBuffer: (f: string) => { if (o.throws) throw new Error('no such format'); return f === 'FileNameW' ? (o.file ?? Buffer.alloc(0)) : Buffer.alloc(0) },
    writeText: (t: string) => written.push({ text: t }),
    writeImage: (i: { toPNG(): Buffer }) => written.push({ image: i.toPNG() }),
  }
}
const fsWith = (files: Record<string, Buffer | 'dir' | 'unreadable' | number>) => ({
  statSync: (p: string) => {
    const f = files[p]
    if (f === undefined) throw new Error('ENOENT')
    return { isFile: () => f !== 'dir', size: typeof f === 'number' ? f : Buffer.isBuffer(f) ? f.length : 10 }
  },
  readFileSync: (p: string) => {
    const f = files[p]
    if (!Buffer.isBuffer(f)) throw new Error('EACCES')
    return f
  },
})

describe('reading the clipboard', () => {
  it('nothing on it: nothing taken, no complaint', () => {
    expect(readClips(fake(), { platform: 'win32' })).toEqual({ items: [], problem: null })
    expect(readClips(fake({ text: '  \n ' }), { platform: 'win32' })).toEqual({ items: [], problem: null })
  })
  it('text as it is', () => {
    expect(readClips(fake({ text: ' two\nlines ü ' }), { platform: 'win32' })).toEqual({ items: [{ kind: 'text', text: ' two\nlines ü ' }], problem: null })
  })
  it('an image as PNG when there is no text; text wins when both are there (a copied table cell)', () => {
    const r = readClips(fake({ image: PNG }), { platform: 'win32' })
    expect(r.problem).toBeNull()
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ kind: 'image', name: 'image.png' })
    expect(Buffer.from(r.items[0].data).equals(PNG)).toBe(true)
    expect(readClips(fake({ image: PNG, text: 'cell' }), { platform: 'win32' }).items).toEqual([{ kind: 'text', text: 'cell' }])
  })
  it('a copied file: its name and bytes; it wins over text', () => {
    const p = 'C:\\Users\\me\\Desktop\\Plan März.xlsx'
    const data = Buffer.from('file bytes')
    const r = readClips(fake({ file: wide(p), text: 'ignored' }), { platform: 'win32', fsImpl: fsWith({ [p]: data }) })
    expect(r.problem).toBeNull()
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ kind: 'file', name: 'Plan März.xlsx' })
    expect(Buffer.from(r.items[0].data).equals(data)).toBe(true)
  })
  it('a copied file that cannot be kept says why and takes nothing', () => {
    const p = 'C:\\x\\thing'
    const read = (files: Parameters<typeof fsWith>[0]) => readClips(fake({ file: wide(p) }), { platform: 'win32', fsImpl: fsWith(files) })
    expect(read({ [p]: 'dir' })).toEqual({ items: [], problem: '"thing" is a folder. Only files can be kept.' })
    expect(read({ [p]: MAX_FILE_BYTES + 1 })).toEqual({ items: [], problem: '"thing" is larger than 25 MB.' })
    expect(read({ [p]: 0 })).toEqual({ items: [], problem: '"thing" is empty.' })
    expect(read({})).toEqual({ items: [], problem: '"thing" could not be read.' })
    expect(read({ [p]: 'unreadable' })).toEqual({ items: [], problem: '"thing" could not be read.' })
  })
  it('the file format: Windows only, an absolute path, ends at the first NUL; anything else is not a file', () => {
    expect(clipboardFilePath(fake({ file: wide('C:\\a\\b.txt') }), 'win32')).toBe('C:\\a\\b.txt')
    expect(clipboardFilePath(fake({ file: Buffer.concat([wide('D:\\one.txt'), wide('junk after')]) }), 'win32')).toBe('D:\\one.txt')
    expect(clipboardFilePath(fake({ file: wide('\\\\server\\share\\f.txt') }), 'win32')).toBe('\\\\server\\share\\f.txt')
    for (const f of [Buffer.alloc(0), Buffer.alloc(1), wide(''), wide('relative\\path.txt'), wide('just words')]) expect(clipboardFilePath(fake({ file: f }), 'win32')).toBeNull()
    expect(clipboardFilePath(fake({ file: wide('C:\\a\\b.txt') }), 'darwin')).toBeNull()
    expect(clipboardFilePath(fake({ throws: true }), 'win32')).toBeNull()
    // not a file on the clipboard: the text is taken
    expect(readClips(fake({ file: wide('just words'), text: 'hello' }), { platform: 'win32' }).items).toEqual([{ kind: 'text', text: 'hello' }])
  })
  it('too much text is not taken', () => {
    expect(readClips(fake({ text: 'x'.repeat(1024 * 1024 + 1) }), { platform: 'win32' })).toEqual({ items: [], problem: 'The text on the clipboard is larger than 1 MB.' })
  })
})

describe('writing to the clipboard', () => {
  it('text, and PNG or JPEG images', () => {
    const c = fake()
    expect(writeClip(c, { kind: 'text', text: 'hello' }, image)).toEqual({ ok: true })
    expect(writeClip(c, { kind: 'image', data: new Uint8Array(PNG) }, image)).toEqual({ ok: true })
    expect(writeClip(c, { kind: 'image', data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]) }, image)).toEqual({ ok: true })
    expect(c.written).toHaveLength(3)
    expect(c.written[0]).toEqual({ text: 'hello' })
    expect((c.written[1] as { image: Buffer }).image.equals(PNG)).toBe(true)
  })
  it('refuses everything else and writes nothing', () => {
    const c = fake()
    for (const item of [null, undefined, 'text', {}, { kind: 'file', data: new Uint8Array(PNG) }, { kind: 'text' }, { kind: 'text', text: '' }, { kind: 'text', text: 5 }, { kind: 'text', text: 'x'.repeat(1024 * 1024 + 1) },
      { kind: 'image' }, { kind: 'image', data: 'not bytes' }, { kind: 'image', data: new Uint8Array(Buffer.from('GIF89a....')) }, { kind: 'image', data: new Uint8Array(Buffer.from('<svg></svg>')) }]) {
      expect(writeClip(c, item, image).ok, JSON.stringify(item)?.slice(0, 60)).toBe(false)
    }
    // an image the system cannot decode
    expect(writeClip(c, { kind: 'image', data: new Uint8Array(PNG) }, () => image(null))).toEqual({ ok: false, problem: 'This image cannot be read.' })
    expect(c.written).toEqual([])
  })
})

describe('the test clipboard in a file', () => {
  it('reads what the file says and records what is written, without the system clipboard', () => {
    const file = path.join(tmp, 'clip.json')
    const doc = path.join(tmp, 'doc.txt')
    fs.writeFileSync(doc, 'document')
    const { clipboard, imageFrom } = fileClipboard(file)
    expect(readClips(clipboard, { platform: 'win32' })).toEqual({ items: [], problem: null })
    fs.writeFileSync(file, JSON.stringify({ text: 'from the file' }))
    expect(readClips(clipboard, { platform: 'win32' }).items).toEqual([{ kind: 'text', text: 'from the file' }])
    fs.writeFileSync(file, JSON.stringify({ imageBase64: PNG.toString('base64') }))
    expect(readClips(clipboard, { platform: 'win32' }).items[0]).toMatchObject({ kind: 'image' })
    fs.writeFileSync(file, JSON.stringify({ file: doc }))
    const r = readClips(clipboard, { platform: 'win32' })
    expect(r.items[0]).toMatchObject({ kind: 'file', name: 'doc.txt' })
    expect(Buffer.from(r.items[0].data).toString()).toBe('document')
    expect(writeClip(clipboard, { kind: 'text', text: 'back' }, imageFrom)).toEqual({ ok: true })
    expect(writeClip(clipboard, { kind: 'image', data: new Uint8Array(PNG) }, imageFrom)).toEqual({ ok: true })
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(stored.written).toEqual([{ kind: 'text', text: 'back' }, { kind: 'image', base64: PNG.toString('base64') }])
    // what was written is on it now (clipboard v2: the watcher sees the shell's own writes)
    expect([stored.file, stored.imageBase64]).toEqual([undefined, PNG.toString('base64')])
  })
})

describe('clipboard v2: the watcher and the "Send to" entries', () => {
  /** a clipboard the test changes as the person would by copying */
  function live() {
    const s: { text: string; image: Buffer | null; file: string; marks: Record<string, Buffer> } = { text: '', image: null, file: '', marks: {} }
    const clip = {
      availableFormats: () => [...(s.text ? ['text/plain'] : []), ...(s.image ? ['image/png'] : [])],
      readText: () => s.text,
      readImage: () => ({ ...image(s.image), getSize: () => ({ width: s.image?.length ?? 0, height: 1 }), toBitmap: () => s.image ?? Buffer.alloc(0) }),
      readBuffer: (f: string) => (f === 'FileNameW' && s.file ? wide(s.file) : s.marks[f] ?? Buffer.alloc(0)),
      writeText: (t: string) => { s.text = t; s.image = null },
      writeImage: (i: { toPNG(): Buffer }) => { s.image = i.toPNG(); s.text = '' },
    }
    return { s, clip }
  }
  const at = () => new Date('2026-12-19T08:00:00Z')

  it('hands over each new copy once, not what was there at the start, not the same copy twice', () => {
    const { s, clip } = live()
    const got: unknown[] = []
    s.text = 'from before'
    const w = createWatcher({ clip, platform: 'win32', onItem: (i: unknown) => got.push(i), now: at })
    w.tick()
    w.tick()
    expect(got).toEqual([])
    s.text = 'Call Ravi'
    w.tick()
    w.tick()
    expect(got).toEqual([{ kind: 'text', text: 'Call Ravi', copiedAt: '2026-12-19T08:00:00.000Z' }])
    s.text = ''
    s.image = PNG
    w.tick()
    expect(got.at(-1)).toMatchObject({ kind: 'image', name: 'image.png' })
    // another picture of the same size is still another copy
    s.image = Buffer.concat([PNG.subarray(0, 8), Buffer.from('another png..')])
    w.tick()
    expect(got).toHaveLength(3)
  })

  it('skips what the shell wrote itself and what a password manager marked', () => {
    const { s, clip } = live()
    const got: unknown[] = []
    const w = createWatcher({ clip, platform: 'win32', onItem: (i: unknown) => got.push(i), now: at })
    w.tick()
    w.wrote()
    clip.writeText('from the phone')
    w.settle()
    w.tick()
    expect(got).toEqual([])
    s.marks.ExcludeClipboardContentFromMonitorProcessing = Buffer.from([1])
    s.text = 'S3cret!password'
    w.tick()
    expect(got).toEqual([])
    s.marks = { CanIncludeInClipboardHistory: Buffer.from([0, 0, 0, 0]) }
    s.text = 'another secret'
    w.tick()
    expect(got).toEqual([])
    s.marks = { CanIncludeInClipboardHistory: Buffer.from([1, 0, 0, 0]) }
    s.text = 'allowed again'
    w.tick()
    expect(got).toEqual([{ kind: 'text', text: 'allowed again', copiedAt: '2026-12-19T08:00:00.000Z' }])
  })

  it('a secret mark counts only on Windows; an unreadable clipboard is skipped, not thrown', () => {
    const { s, clip } = live()
    s.marks['Clipboard Viewer Ignore'] = Buffer.from([1])
    expect(copiedAsSecret(clip, 'win32')).toBe(true)
    expect(copiedAsSecret(clip, 'linux')).toBe(false)
    const broken = { ...clip, readText: () => { throw new Error('busy') } }
    const w = createWatcher({ clip: broken, platform: 'win32', onItem: () => { throw new Error('not called') } })
    expect(() => { w.tick(); w.tick() }).not.toThrow()
  })

  it('the "Send to" arguments: the action and the absolute paths after it; nothing else', () => {
    expect(sentToArgs(['C:\\PA\\PA Studio.exe', '--pa-keep', 'C:\\Users\\me\\a.pdf', 'D:\\b c.zip'])).toEqual({ action: 'keep', paths: ['C:\\Users\\me\\a.pdf', 'D:\\b c.zip'] })
    expect(sentToArgs(['x.exe', '--allow-file-access', '--pa-send', '--some-chromium-switch', 'C:\\v.mp4', 'relative.txt'])).toEqual({ action: 'send', paths: ['C:\\v.mp4'] })
    expect(sentToArgs(['x.exe'])).toBeNull()
    expect(sentToArgs(['x.exe', '--pa-keep'])).toBeNull()
  })

  it('reads the files sent: folders, empty and too big ones refused with a reason; 25 MB to keep, 100 MB to send, 10 at a time', () => {
    const files = { 'C:\\a.pdf': Buffer.from('pdf'), 'C:\\dir': 'dir' as const, 'C:\\empty.txt': 0, 'C:\\film.mp4': MAX_FILE_BYTES + 1, 'C:\\huge.iso': MAX_SEND_BYTES + 1, 'C:\\locked.db': 'unreadable' as const }
    const fsImpl = fsWith(files)
    const kept = readSentFiles({ action: 'keep', paths: Object.keys(files) }, fsImpl)
    expect(kept.items).toEqual([{ name: 'a.pdf', data: new Uint8Array(Buffer.from('pdf')), send: false }])
    expect(kept.problems).toEqual(['"dir" is a folder. Only files can be sent.', '"empty.txt" is empty.', '"film.mp4" is larger than 25 MB.', '"huge.iso" is larger than 25 MB.', '"locked.db" could not be read.'])
    expect(readSentFiles({ action: 'send', paths: ['C:\\huge.iso'] }, fsImpl).problems).toEqual(['"huge.iso" is larger than 100 MB.'])
    const sent = readSentFiles({ action: 'send', paths: ['C:\\film.mp4'] }, { ...fsImpl, readFileSync: () => Buffer.from('movie') })
    expect(sent).toEqual({ items: [{ name: 'film.mp4', data: new Uint8Array(Buffer.from('movie')), send: true }], problems: [] })
    const many = readSentFiles({ action: 'keep', paths: Array.from({ length: 12 }, () => 'C:\\a.pdf') }, fsImpl)
    expect([many.items.length, many.problems[0]]).toEqual([10, 'Only the first 10 files are taken.'])
  })

  it('the test clipboard file: writing changes what is on it, and the secret mark is there when set', () => {
    const file = path.join(tmp, 'live.json')
    fs.writeFileSync(file, JSON.stringify({ text: 'x', secret: true }))
    const { clipboard: c, imageFrom } = fileClipboard(file)
    expect(copiedAsSecret(c, 'win32')).toBe(true)
    expect(writeClip(c, { kind: 'text', text: 'from the phone' }, imageFrom)).toEqual({ ok: true })
    expect([c.readText(), copiedAsSecret(c, 'win32'), c.availableFormats()]).toEqual(['from the phone', false, ['text/plain']])
  })
})

describe("Windows' Phone Link (createPhoneLinkCheck)", () => {
  it('asks the task list at most once a minute; not on other systems; the test switch answers instead', async () => {
    let asked = 0
    let t = 0
    let out = '"PhoneExperienceHost.exe","1234","Console","1","90,000 K"'
    const check = createPhoneLinkCheck({ list: async () => { asked++; return out }, platform: 'win32', env: {}, now: () => t })
    expect(await check()).toBe(true)
    out = 'INFO: No tasks are running which match the specified criteria.'
    t = 30_000
    expect(await check()).toBe(true)
    t = 61_000
    expect(await check()).toBe(false)
    expect(asked).toBe(2)
    const failing = createPhoneLinkCheck({ list: async () => { throw new Error('no tasklist') }, platform: 'win32', env: {} })
    expect(await failing()).toBe(false)
    expect(await createPhoneLinkCheck({ list: async () => out, platform: 'linux', env: {} })()).toBe(false)
    expect(await createPhoneLinkCheck({ list: async () => '', platform: 'win32', env: { APPBUILDER_PHONE_LINK: '1' } })()).toBe(true)
  })
})

describe('rich text on the computer\'s clipboard (stand-in)', () => {
  it('a copy with formatting is read with its HTML; written back as HTML and text', () => {
    const file = path.join(tmp, 'rich.json')
    fs.writeFileSync(file, JSON.stringify({ text: 'Quote for Nair', html: '<b>Quote</b> for Nair' }))
    const { clipboard, imageFrom } = fileClipboard(file)
    expect(readClips(clipboard).items).toEqual([{ kind: 'text', text: 'Quote for Nair', html: '<b>Quote</b> for Nair' }])
    expect(writeClip(clipboard, { kind: 'text', text: 'Back', html: '<i>Back</i>' }, imageFrom)).toEqual({ ok: true })
    const after = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(after.written.at(-1)).toEqual({ kind: 'text', text: 'Back', html: '<i>Back</i>' })
    expect(readClips(clipboard).items[0]).toEqual({ kind: 'text', text: 'Back', html: '<i>Back</i>' })
  })
  it('HTML without markup, or none, is no formatting', () => {
    expect(htmlOf({ readHTML: () => 'just words' })).toBeNull()
    expect(htmlOf({ readHTML: () => '' })).toBeNull()
    expect(htmlOf({})).toBeNull()
    expect(htmlOf({ readHTML: () => { throw new Error('no') } })).toBeNull()
  })
})
