/**
 * Download(url [, fileName]) at run time. A web address opens in a new tab, as before. A `data:` address (a file the
 * formula made itself, such as a CSV of a week's entries) cannot be opened that way: browsers block a new tab on a
 * data: address. So it becomes a file here:
 *  - in the phone app (phone/android), the phone's share menu with the file's text (WhatsApp, mail, Drive...): the
 *    app's WebView neither downloads nor shares files a page made;
 *  - in a browser that can share files (a phone browser), the "is ready: Share / Download" bar of Print;
 *  - otherwise (the computer) a download: the desktop app asks where to save it.
 * Plain DOM: Download is called from formulas, outside any component.
 */
import { canShareFile, downloadUrl, offerShare, type ShareNavigator } from '@/print/share'
import { phoneShare } from '@/phone/app-bridge'

/** the most a data: address may carry (a formula's own file, not a store of data) */
export const DATA_URL_MAX = 2_000_000

/** a data: address as a file: its type, its text or bytes; null when it is not a well-formed data: address */
export function dataUrlFile(url: string, name: string): { file: File; text: string | null } | null {
  const m = /^data:([^,]*?),(.*)$/s.exec(url)
  if (!m || url.length > DATA_URL_MAX) return null
  const meta = m[1]!.split(';').map((s) => s.trim())
  const base64 = meta.includes('base64')
  const type = (meta[0] || 'text/plain').toLowerCase()
  let bytes: Uint8Array
  try {
    if (base64) bytes = Uint8Array.from(atob(m[2]!), (ch) => ch.charCodeAt(0))
    else bytes = new TextEncoder().encode(decodeURIComponent(m[2]!))
  } catch {
    return null
  }
  const text = type.startsWith('text/') ? new TextDecoder().decode(bytes) : null
  return { file: new File([bytes as BlobPart], cleanName(name, type), { type }), text }
}

const EXT: Record<string, string> = { 'text/csv': 'csv', 'text/plain': 'txt', 'application/json': 'json', 'text/html': 'html' }

/** a file name without path or control characters; the type's extension when it has none */
export function cleanName(name: string, type: string): string {
  const n = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').trim().slice(0, 120)
  const base = n || 'download'
  const ext = EXT[type]
  return ext && !/\.[A-Za-z0-9]{1,5}$/.test(base) ? `${base}.${ext}` : base
}

/** what Download does with an address and an optional file name */
export function runDownload(url: string, name: string, notify: (message: string) => void): void {
  if (!url.startsWith('data:')) {
    try {
      window.open(url, '_blank', 'noopener')
    } catch {
      /* blocked */
    }
    return
  }
  const made = dataUrlFile(url, name)
  if (!made) {
    notify('Download: this file could not be made.')
    return
  }
  const share = phoneShare()
  if (share && made.text !== null) {
    share(made.text)
    return
  }
  const objectUrl = URL.createObjectURL(made.file)
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10 * 60_000)
  if (canShareFile(navigator as unknown as ShareNavigator, made.file)) offerShare(made.file, objectUrl)
  else downloadUrl(objectUrl, made.file.name)
}
