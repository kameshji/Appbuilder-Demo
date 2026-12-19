/**
 * Clipboard v2 (docs/plan/pa-clipboard-v2.md): what the page does with the device's own clipboard, on every page.
 *
 *  - Keep what is copied: the desktop shell watches the system clipboard and hands each new copy over
 *    (desktop/clipboard.mjs createWatcher); the phone app is asked when the page comes to the front (Android lets only
 *    the app in front read it). Each copy becomes a clip with via 'copy'. A switch per device turns it off.
 *  - Sync: every 2 seconds (on the phone: while in front) the page asks the server for the newest copy made on the
 *    other device and puts it on this device's clipboard: text, and images the device can take.
 *  - Files from Explorer's "Send to" entries (desktop) are kept or sent to the phone.
 *
 * The engine here has no React and no browser globals beyond what is passed in, so it is tested with stand-ins
 * (clipSync.test.ts). ClipboardSync.tsx mounts it.
 */
import type { Clip, ClipSource, Latest, AddOptions } from './clipboardApi'
import type { PhoneClip } from '@/phone/app-bridge'
import { sanitizeHtml } from './richText'

/** rich text written back to a clipboard: its formatting through the same allow-list as on the page (no scripts, no outside pictures) */
export const richForClipboard = (html: string): string => sanitizeHtml(html)

export type CopiedItem =
  | { kind: 'text'; text: string; html?: string; copiedAt?: string; private?: boolean }
  | { kind: 'image' | 'file'; name: string; data: Uint8Array; copiedAt?: string; private?: boolean }
export interface SentBatch { action: 'keep' | 'send'; items: { name: string; data: Uint8Array; send: boolean }[]; problems: string[] }

/** the device's own clipboard, as the desktop shell or the phone app offers it */
export interface ClipHost {
  device: ClipSource
  /** desktop: start or stop the watcher; copies then arrive through onCopied */
  watch?(on: boolean): void
  onCopied?(fn: (i: CopiedItem) => void): () => void
  onFiles?(fn: (b: SentBatch) => void): () => void
  /** phone: what is new on the clipboard since the last look (read when the page comes to the front), or null */
  readNew?(): CopiedItem | null
  /**
   * desktop: is Windows' Phone Link running? It moves copies between the phone and this computer itself, so PA Studio
   * then only keeps them (no second write to either clipboard, which could also drop the copy's formatting)
   */
  phoneLink?(): Promise<boolean>
  /** can this clip go on this device's clipboard? */
  canWrite(c: Pick<Clip, 'kind' | 'mime'>): boolean
  /** puts it there (data: the bytes of an image) */
  write(c: Clip, data?: Uint8Array): Promise<boolean>
}

export interface SyncApi {
  addText(text: string, o: AddOptions): Promise<Clip>
  addFile(name: string, data: Blob, o: AddOptions): Promise<Clip>
  latest(after: string | null): Promise<Latest>
  bytes(id: string): Promise<Uint8Array>
}
export interface KeyStore { get(k: string): string | null; set(k: string, v: string): void }
export type SyncEvent =
  | { type: 'kept'; clip: Clip }
  | { type: 'applied'; clip: Clip }
  | { type: 'problem'; message: string }

const APPLIED = 'pa.clipboard.applied'

/** the engine: keep a copy, and bring the other device's newest copy here */
export function createClipSync(o: { host: ClipHost | null; api: SyncApi; store: KeyStore; onEvent?: (e: SyncEvent) => void }) {
  const say = (e: SyncEvent) => o.onEvent?.(e)
  let polling: Promise<Latest | null> | null = null
  // Phone Link does the moving: copies are kept here but neither sent on nor written to this clipboard
  const leave = async (): Promise<boolean> => {
    if (!o.host?.phoneLink || !leavesToPhoneLink(o.store)) return false
    try { return await o.host.phoneLink() } catch { return false }
  }
  return {
    /** a copy of the person: kept as a clip that waits to be sorted */
    async keepCopied(i: CopiedItem): Promise<Clip | null> {
      const opts: AddOptions = { via: 'copy', copiedAt: i.copiedAt, private: i.private, ...(await leave() ? { sync: false as const } : {}) }
      try {
        const clip = i.kind === 'text' ? await o.api.addText(i.text, i.html ? { ...opts, html: i.html } : opts) : await o.api.addFile(i.name, new Blob([i.data as BlobPart]), opts)
        say({ type: 'kept', clip })
        return clip
      } catch (e) {
        // a copy too big to keep (a large file copied in Explorer) is simply not kept
        say({ type: 'problem', message: e instanceof Error ? e.message : String(e) })
        return null
      }
    },
    /**
     * Asks the server once (never twice at the same time). The first answer on a device only notes where the newest
     * copy is: what was copied before this device started syncing does not replace what is on its clipboard.
     */
    poll(): Promise<Latest | null> {
      if (polling) return polling
      polling = (async () => {
        try {
          const applied = o.store.get(APPLIED)
          const l = await o.api.latest(applied)
          if (applied === null) {
            o.store.set(APPLIED, l.newest?.syncOn ?? new Date(0).toISOString())
            return l
          }
          const c = l.clip
          if (c && c.syncOn) {
            o.store.set(APPLIED, c.syncOn)
            if (o.host && o.host.canWrite(c) && !(await leave())) {
              const data = c.kind === 'image' ? await o.api.bytes(c.id) : undefined
              if (await o.host.write(c, data)) say({ type: 'applied', clip: c })
            }
          }
          return l
        } catch {
          return null
        } finally {
          polling = null
        }
      })()
      return polling
    },
  }
}

/* ------------------------------------------------------------------ the two hosts */

interface ShellClipboard {
  write(item: { kind: 'text'; text: string; html?: string } | { kind: 'image'; data: Uint8Array }): Promise<{ ok: boolean; problem?: string }>
  watch?(on: boolean): Promise<unknown>
  onCopied?(fn: (i: CopiedItem) => void): () => void
  onFiles?(fn: (b: SentBatch) => void): () => void
  phoneLink?(): Promise<{ running: boolean }>
}

/** the desktop shell (desktop/preload.cjs), or null in a browser or an older shell without the watcher */
export function desktopHost(win: unknown = typeof window === 'undefined' ? undefined : window): ClipHost | null {
  const shell = (win as { appbuilderDesktop?: { clipboard?: ShellClipboard } } | undefined)?.appbuilderDesktop?.clipboard
  if (!shell || typeof shell.watch !== 'function' || typeof shell.onCopied !== 'function') return null
  return {
    device: 'pc',
    watch: (on) => { void shell.watch!(on) },
    onCopied: (fn) => shell.onCopied!(fn),
    onFiles: typeof shell.onFiles === 'function' ? (fn) => shell.onFiles!(fn) : undefined,
    phoneLink: typeof shell.phoneLink === 'function' ? async () => (await shell.phoneLink!()).running === true : undefined,
    // the shell puts PNG and JPEG images on the clipboard; other pictures stay in the list
    canWrite: (c) => c.kind === 'text' || (c.kind === 'image' && (c.mime === 'image/png' || c.mime === 'image/jpeg')),
    write: async (c, data) => {
      const r = c.kind === 'text' ? await shell.write({ kind: 'text', text: c.text ?? '', ...(c.html ? { html: richForClipboard(c.html) } : {}) }) : data ? await shell.write({ kind: 'image', data }) : { ok: false }
      return r.ok
    },
  }
}

export interface PhoneClipboard { stamp(): number; read(): PhoneClip | null; write(c: { kind: 'text'; text: string; html?: string } | { kind: 'image'; mime: string; base64: string }): boolean }
const STAMP = 'pa.clipboard.phoneStamp'
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
export function toBase64(data: Uint8Array): string {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}

/** the phone app (app-bridge.ts phoneClipboard), or null outside it */
export function phoneHost(pc: PhoneClipboard | null, store: KeyStore): ClipHost | null {
  if (!pc) return null
  return {
    device: 'phone',
    readNew: () => {
      const stamp = pc.stamp()
      if (!stamp || String(stamp) === store.get(STAMP)) return null
      const r = pc.read()
      // nothing read: Android gives the clipboard only once the app has the focus; asked again then
      if (!r) return null
      store.set(STAMP, String(stamp))
      // the app that copied it marked it sensitive (a password manager): not kept
      if (r.sensitive) return null
      const copiedAt = new Date(r.at || Date.now()).toISOString()
      return r.kind === 'text' ? { kind: 'text', text: r.text, ...(r.html ? { html: r.html } : {}), copiedAt } : { kind: 'image', name: `image.${EXT[r.mime] ?? 'png'}`, data: fromBase64(r.base64), copiedAt }
    },
    canWrite: (c) => c.kind === 'text' || (c.kind === 'image' && !!c.mime && c.mime in EXT),
    write: async (c, data) => {
      const ok = c.kind === 'text' ? pc.write({ kind: 'text', text: c.text ?? '', ...(c.html ? { html: richForClipboard(c.html) } : {}) }) : !!data && pc.write({ kind: 'image', mime: c.mime ?? 'image/png', base64: toBase64(data) })
      // what this page put there is not a new copy of the person
      if (ok) store.set(STAMP, String(pc.stamp()))
      return ok
    },
  }
}

/* ------------------------------------------------------------------ "Keep what I copy" */

const WATCH = 'pa.clipboard.watch'
const WATCH_EVENT = 'pa-clipboard-watch'
/** is watching on for this device? (on unless the person turned it off here) */
export function watching(store: KeyStore | null = browserStore()): boolean {
  return store?.get(WATCH) !== 'off'
}
export function setWatching(on: boolean, store: KeyStore | null = browserStore()): void {
  store?.set(WATCH, on ? 'on' : 'off')
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(WATCH_EVENT))
}
export const WATCH_CHANGED = WATCH_EVENT

const PHONE_LINK = 'pa.clipboard.phoneLink'
/** with Phone Link running on this computer, leave the moving of copies to it (on unless turned off) */
export function leavesToPhoneLink(store: KeyStore | null = browserStore()): boolean {
  return store?.get(PHONE_LINK) !== 'off'
}
export function setLeaveToPhoneLink(on: boolean, store: KeyStore | null = browserStore()): void {
  store?.set(PHONE_LINK, on ? 'on' : 'off')
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(WATCH_EVENT))
}

/** this browser's localStorage, or null where it cannot be used */
export function browserStore(): KeyStore | null {
  try {
    const ls = typeof window === 'undefined' ? null : window.localStorage
    if (!ls) return null
    return { get: (k) => ls.getItem(k), set: (k, v) => ls.setItem(k, v) }
  } catch {
    return null
  }
}

/** after this long away from PA Studio, coming back with copies waiting to be sorted offers to sort them */
export const AWAY_MS = 2 * 60_000
/** should coming back offer to sort? waiting: clips to sort; offered: the count when it last offered (or was told "later") */
/**
 * A card for a clip the other device sent: once saved or dismissed it stays away, until the same clip is sent again
 * (the server then moves its time on and asks again), so it is known by its id and that time.
 */
export function sentKey(c: { id: string; usedOn: string }): string {
  return `${c.id}@${c.usedOn}`
}

export function offerToSort(o: { awayMs: number; waiting: number; offered: number; onClipboardPage: boolean; away?: number }): boolean {
  return !o.onClipboardPage && o.waiting > 0 && o.waiting > o.offered && o.awayMs >= (o.away ?? AWAY_MS)
}
