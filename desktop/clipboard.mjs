/**
 * Appbuilder Personal: what the shell reads from and writes to the system clipboard for the Clipboard page (package
 * P4). No Electron import: the clipboard is passed in, so this is tested with a stand-in (desktop/clipboard.test.ts).
 *
 * Two ways in: the page asks once ("Capture"), or the watcher (createWatcher, clipboard v2: docs/plan/pa-clipboard-v2.md)
 * looks once a second while the page has it switched on, and hands over each new copy. What is taken, in this order:
 *   1. a file copied in the file manager (Windows: the first one, format FileNameW), with its bytes
 *   2. otherwise text
 *   3. otherwise an image, as PNG
 * Writing back: text, or a PNG or JPEG image. Files are not written back (the page offers a download).
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const MAX_FILE_BYTES = 25 * 1024 * 1024
export const MAX_TEXT_BYTES = 1024 * 1024
/** a file sent to the phone from Explorer's "Send to" menu */
export const MAX_SEND_BYTES = 100 * 1024 * 1024
/** files at a time from the "Send to" menu */
export const MAX_SENT_FILES = 10
/** the program's arguments the two "Send to" entries add before the files Explorer appends */
export const SEND_TO_ARGS = { keep: '--pa-keep', send: '--pa-send' }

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
    // rich text (a copy from a browser, Word, mail): its HTML goes with it, so it keeps its formatting
    const html = htmlOf(clip)
    return { items: [{ kind: 'text', text, ...(html ? { html } : {}) }], problem: null }
  }
  const image = clip.readImage()
  if (image && !image.isEmpty()) {
    const png = image.toPNG()
    if (png.length > MAX_FILE_BYTES) return { items: [], problem: `The image on the clipboard is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.` }
    return { items: [{ kind: 'image', name: 'image.png', data: new Uint8Array(png) }], problem: null }
  }
  return { items: [], problem: null }
}

/** the HTML of a rich text copy, or null: only when it holds markup, within the text limit */
export function htmlOf(clip) {
  let html = ''
  try { html = typeof clip.readHTML === 'function' ? clip.readHTML() ?? '' : '' } catch { return null }
  if (typeof html !== 'string' || !/<[a-z!/]/i.test(html) || Buffer.byteLength(html, 'utf8') > MAX_TEXT_BYTES) return null
  return html
}

const isPng = (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
const isJpeg = (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/**
 * Puts text or an image on the clipboard. item: { kind: 'text', text, html? } | { kind: 'image', data: Uint8Array }.
 * Rich text is written as both HTML and plain text, so a program that takes formatting keeps it.
 * imageFrom(buffer) makes the clipboard's image object (Electron: nativeImage.createFromBuffer). Returns
 * { ok: true } or { ok: false, problem }.
 */
export function writeClip(clip, item, imageFrom) {
  if (!item || typeof item !== 'object') return { ok: false, problem: 'Nothing to copy.' }
  if (item.kind === 'text') {
    if (typeof item.text !== 'string' || !item.text || Buffer.byteLength(item.text, 'utf8') > MAX_TEXT_BYTES) return { ok: false, problem: 'This text cannot be copied.' }
    const html = typeof item.html === 'string' && item.html && Buffer.byteLength(item.html, 'utf8') <= MAX_TEXT_BYTES ? item.html : null
    if (html && typeof clip.write === 'function') clip.write({ text: item.text, html })
    else clip.writeText(item.text)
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
 * Did the app that copied this ask that it not be kept? Windows: password managers put one of these formats next to
 * what they copy (Microsoft's clipboard history and cloud clipboard honour the same). Elsewhere: no such marks.
 */
export function copiedAsSecret(clip, platform = process.platform) {
  if (platform !== 'win32') return false
  const read = (format) => {
    try {
      const b = clip.readBuffer(format)
      return b && b.length ? Buffer.from(b) : null
    } catch {
      return null
    }
  }
  if (read('ExcludeClipboardContentFromMonitorProcessing') || read('Clipboard Viewer Ignore')) return true
  const allow = read('CanIncludeInClipboardHistory')
  return !!allow && allow.length >= 4 && allow.readUInt32LE(0) === 0
}

/**
 * A short fingerprint of what is on the clipboard now, cheap enough to take once a second: the formats, the text,
 * the file path and the image's size and a sample of its pixels (not all of them).
 */
export function clipboardSignature(clip, platform = process.platform) {
  const h = createHash('sha1')
  let formats = []
  try { formats = clip.availableFormats?.() ?? [] } catch { /* none */ }
  h.update(formats.join('|'))
  h.update('\u0000' + (clip.readText() ?? ''))
  h.update('\u0000' + (clipboardFilePath(clip, platform) ?? ''))
  const hasImage = formats.length ? formats.some((f) => f.startsWith('image/')) : true
  if (hasImage) {
    const image = clip.readImage()
    if (image && !image.isEmpty()) {
      const size = image.getSize?.() ?? { width: 0, height: 0 }
      h.update(`\u0000${size.width}x${size.height}`)
      const bmp = image.toBitmap?.() ?? image.toPNG()
      // about 4000 bytes spread over the whole picture
      const step = Math.max(1, Math.floor(bmp.length / 4000))
      const sample = Buffer.alloc(Math.ceil(bmp.length / step))
      for (let i = 0, j = 0; i < bmp.length; i += step, j++) sample[j] = bmp[i]
      h.update(sample)
    }
  }
  return h.digest('hex')
}

/**
 * The watcher of the system clipboard. tick() (once a second) hands each new copy to onItem: the items of readClips,
 * each with copiedAt (ISO time). The first tick only notes what is there (a copy from before the start is not new).
 * A copy marked secret is skipped; so is what the shell itself put there (wrote(): the next change is ours).
 */
export function createWatcher({ clip, platform = process.platform, fsImpl = fs, onItem, now = () => new Date() }) {
  let last = null
  let ours = false
  return {
    tick() {
      let sig
      try {
        sig = clipboardSignature(clip, platform)
      } catch {
        return
      }
      if (last === null || sig === last) { last = sig; return }
      last = sig
      if (ours) { ours = false; return }
      if (copiedAsSecret(clip, platform)) return
      let r
      try {
        r = readClips(clip, { platform, fsImpl })
      } catch {
        return
      }
      const at = now().toISOString()
      for (const item of r.items) onItem({ ...item, copiedAt: at })
    },
    /** the shell is about to write to the clipboard: the change that follows is not a copy of the person */
    wrote() {
      ours = true
    },
    /** after a write: take what is there now as seen */
    settle() {
      try { last = clipboardSignature(clip, platform) } catch { /* next tick */ }
      ours = false
    },
  }
}

/**
 * Is Windows' Phone Link running on this computer? Then it already moves copies between the phone and this computer
 * (on phones where it may read the clipboard: Samsung, OnePlus, OPPO, HONOR...), and PA Studio only keeps them.
 * Asks Windows' task list at most once a minute; list(): the task list's text for the image name (or throws).
 * APPBUILDER_PHONE_LINK=1/0 (tests) answers instead of Windows.
 */
export const PHONE_LINK_EXE = 'PhoneExperienceHost.exe'
export function createPhoneLinkCheck({ list, platform = process.platform, env = process.env, now = () => Date.now(), ttlMs = 60_000 }) {
  let at = -Infinity
  let running = false
  return async () => {
    if (env.APPBUILDER_PHONE_LINK === '1' || env.APPBUILDER_PHONE_LINK === '0') return env.APPBUILDER_PHONE_LINK === '1'
    if (platform !== 'win32') return false
    if (now() - at < ttlMs) return running
    at = now()
    try {
      running = (await list(PHONE_LINK_EXE)).toLowerCase().includes(PHONE_LINK_EXE.toLowerCase())
    } catch {
      running = false
    }
    return running
  }
}

/**
 * The files Explorer's "Send to" entries hand over: { action: 'keep' | 'send', paths } or null. The entries start the
 * program with --pa-keep or --pa-send; Explorer adds the paths after it. Other arguments (Chromium's) are ignored.
 */
export function sentToArgs(argv) {
  const at = argv.findIndex((a) => a === SEND_TO_ARGS.keep || a === SEND_TO_ARGS.send)
  if (at < 0) return null
  const action = argv[at] === SEND_TO_ARGS.send ? 'send' : 'keep'
  const paths = argv.slice(at + 1).filter((a) => !a.startsWith('--') && path.win32.isAbsolute(a))
  return paths.length ? { action, paths } : null
}

/**
 * Reads the files given to a "Send to" entry: { items: [{ name, data, send }], problems: [] }. Folders, empty files
 * and files over the limit (25 MB to keep, 100 MB to send) are refused with a reason; at most 10 files.
 */
export function readSentFiles({ action, paths }, fsImpl = fs) {
  const send = action === 'send'
  const limit = send ? MAX_SEND_BYTES : MAX_FILE_BYTES
  const items = []
  const problems = []
  if (paths.length > MAX_SENT_FILES) problems.push(`Only the first ${MAX_SENT_FILES} files are taken.`)
  for (const file of paths.slice(0, MAX_SENT_FILES)) {
    const name = path.win32.basename(file)
    try {
      const stat = fsImpl.statSync(file)
      if (!stat.isFile()) { problems.push(`"${name}" is a folder. Only files can be sent.`); continue }
      if (!stat.size) { problems.push(`"${name}" is empty.`); continue }
      if (stat.size > limit) { problems.push(`"${name}" is larger than ${limit / 1024 / 1024} MB.`); continue }
      items.push({ name, data: new Uint8Array(fsImpl.readFileSync(file)), send })
    } catch {
      problems.push(`"${name}" could not be read.`)
    }
  }
  return { items, problems }
}

/**
 * Tests only: a clipboard kept in a JSON file instead of the system's, so a test never reads or changes what the
 * person has copied. The file: { text?, html?, imageBase64?, file?, secret?, written?: [] }; everything written is appended to
 * `written` ({ kind: 'text', text, html? } | { kind: 'image', base64 }) and becomes what is on it (a test can then change it
 * again to stand for the person copying). secret: the copying app marked it (ExcludeClipboardContentFromMonitorProcessing).
 */
export function fileClipboard(file) {
  const load = () => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return {}
    }
  }
  const wrote = (entry, now) => {
    const s = { ...load(), text: undefined, html: undefined, imageBase64: undefined, file: undefined, secret: undefined, ...now }
    s.written = [...(s.written ?? []), entry]
    fs.writeFileSync(file, JSON.stringify(s, null, 2))
  }
  const imageOf = (buf) => ({ isEmpty: () => !buf || !buf.length, toPNG: () => buf ?? Buffer.alloc(0), getSize: () => ({ width: buf?.length ?? 0, height: 1 }), toBitmap: () => buf ?? Buffer.alloc(0) })
  return {
    clipboard: {
      availableFormats: () => {
        const s = load()
        return [...(s.text ? ['text/plain'] : []), ...(s.html ? ['text/html'] : []), ...(s.imageBase64 ? ['image/png'] : [])]
      },
      readText: () => load().text ?? '',
      readHTML: () => load().html ?? '',
      readImage: () => imageOf(load().imageBase64 ? Buffer.from(load().imageBase64, 'base64') : null),
      readBuffer: (format) => {
        const s = load()
        if (format === 'FileNameW' && s.file) return Buffer.from(s.file + '\u0000', 'utf16le')
        if (format === 'ExcludeClipboardContentFromMonitorProcessing' && s.secret) return Buffer.from([0, 0, 0, 0])
        return Buffer.alloc(0)
      },
      writeText: (text) => wrote({ kind: 'text', text }, { text }),
      write: ({ text, html }) => wrote({ kind: 'text', text, html }, { text, html }),
      writeImage: (image) => { const b64 = image.toPNG().toString('base64'); wrote({ kind: 'image', base64: b64 }, { imageBase64: b64 }) },
    },
    imageFrom: (buf) => imageOf(buf),
  }
}
