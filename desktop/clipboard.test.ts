/**
 * What the shell takes from and puts on the clipboard (desktop/clipboard.mjs), with stand-ins: the system clipboard
 * of the person running the tests is never read or changed.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES, clipboardFilePath, fileClipboard, readClips, writeClip } from './clipboard.mjs'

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
    expect(stored.file).toBe(doc)
  })
})
