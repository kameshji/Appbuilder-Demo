/**
 * Appbuilder Personal: what the shell reads from and writes to the system clipboard for the Clipboard page (package
 * P4). No Electron import: the clipboard is passed in, so this is tested with a stand-in (desktop/clipboard.test.ts).
 *
 * The page asks (a click on "Capture"); nothing here watches the clipboard. What is taken, in this order:
 *   1. a file copied in the file manager (Windows: the first one, format FileNameW), with its bytes
 *   2. otherwise text
 *   3. otherwise an image, as PNG
 * Writing back: text, or a PNG or JPEG image. Files are not written back (the page offers a download).
 */
import fs from 'node:fs'
import path from 'node:path'

export const MAX_FILE_BYTES = 25 * 1024 * 1024
export const MAX_TEXT_BYTES = 1024 * 1024

/** the path of the file on the clipboard (Windows, the first of a selection), or null */
export function clipboardFilePath(clip, platform = process.platform) {
  if (platform !== 'win32') return null
  let buf
  try {
    buf = clip.readBuffer('FileNameW')
  } catch {
    return null
  }
  if (!buf || buf.length < 2) return null
  // UTF-16, ends at the first NUL
  let text = Buffer.from(buf).toString('utf16le')
  const end = text.indexOf('\u0000')
  if (end >= 0) text = text.slice(0, end)
  return path.win32.isAbsolute(text) ? text : null
}

/**
 * What is on the clipboard now: { items: [{ kind: 'text', text } | { kind: 'image' | 'file', name, data: Uint8Array }],
 * problem: string | null }. problem says why something on the clipboard was not taken.
 */
export function readClips(clip, { platform = process.platform, fsImpl = fs } = {}) {
  const file = clipboardFilePath(clip, platform)
  if (file) {
    const name = path.win32.basename(file)
    try {
      const stat = fsImpl.statSync(file)
      if (!stat.isFile()) return { items: [], problem: `"${name}" is a folder. Only files can be kept.` }
      if (stat.size > MAX_FILE_BYTES) return { items: [], problem: `"${name}" is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.` }
      if (!stat.size) return { items: [], problem: `"${name}" is empty.` }
      return { items: [{ kind: 'file', name, data: new Uint8Array(fsImpl.readFileSync(file)) }], problem: null }
    } catch {
      return { items: [], problem: `"${name}" could not be read.` }
    }
  }
  const text = clip.readText()
  if (typeof text === 'string' && text.trim()) {
    if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) return { items: [], problem: 'The text on the clipboard is larger than 1 MB.' }
    return { items: [{ kind: 'text', text }], problem: null }
  }
  const image = clip.readImage()
  if (image && !image.isEmpty()) {
    const png = image.toPNG()
    if (png.length > MAX_FILE_BYTES) return { items: [], problem: `The image on the clipboard is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.` }
    return { items: [{ kind: 'image', name: 'image.png', data: new Uint8Array(png) }], problem: null }
  }
  return { items: [], problem: null }
}

const isPng = (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
const isJpeg = (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/**
 * Puts text or an image on the clipboard. item: { kind: 'text', text } | { kind: 'image', data: Uint8Array }.
 * imageFrom(buffer) makes the clipboard's image object (Electron: nativeImage.createFromBuffer). Returns
 * { ok: true } or { ok: false, problem }.
 */
export function writeClip(clip, item, imageFrom) {
  if (!item || typeof item !== 'object') return { ok: false, problem: 'Nothing to copy.' }
  if (item.kind === 'text') {
    if (typeof item.text !== 'string' || !item.text || Buffer.byteLength(item.text, 'utf8') > MAX_TEXT_BYTES) return { ok: false, problem: 'This text cannot be copied.' }
    clip.writeText(item.text)
    return { ok: true }
  }
  if (item.kind === 'image') {
    const data = item.data instanceof Uint8Array ? Buffer.from(item.data.buffer, item.data.byteOffset, item.data.byteLength) : null
    if (!data || data.length > MAX_FILE_BYTES || !(isPng(data) || isJpeg(data))) return { ok: false, problem: 'Only PNG and JPEG images can be copied. Download this one instead.' }
    const image = imageFrom(data)
    if (!image || image.isEmpty()) return { ok: false, problem: 'This image cannot be read.' }
    clip.writeImage(image)
    return { ok: true }
  }
  return { ok: false, problem: 'Only text and images can be copied.' }
}

/**
 * Tests only: a clipboard kept in a JSON file instead of the system's, so a test never reads or changes what the
 * person has copied. The file: { text?, imageBase64?, file?, written?: [] }; everything written is appended to
 * `written` ({ kind: 'text', text } | { kind: 'image', base64 }).
 */
export function fileClipboard(file) {
  const load = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return {}
    }
  }
  const wrote = (entry) => {
    const s = load()
    s.written = [...(s.written ?? []), entry]
    fs.writeFileSync(file, JSON.stringify(s, null, 2))
  }
  const imageOf = (buf) => ({ isEmpty: () => !buf || !buf.length, toPNG: () => buf ?? Buffer.alloc(0) })
  return {
    clipboard: {
      readText: () => load().text ?? '',
      readImage: () => imageOf(load().imageBase64 ? Buffer.from(load().imageBase64, 'base64') : null),
      readBuffer: (format) => (format === 'FileNameW' && load().file ? Buffer.from(load().file + '\u0000', 'utf16le') : Buffer.alloc(0)),
      writeText: (text) => wrote({ kind: 'text', text }),
      writeImage: (image) => wrote({ kind: 'image', base64: image.toPNG().toString('base64') }),
    },
    imageFrom: (buf) => imageOf(buf),
  }
}
