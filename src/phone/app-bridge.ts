/**
 * The Appbuilder Personal phone app around these pages (phone/android), as the pages see it.
 *
 *  - `window.AppbuilderPhone.reconnect()`: ask the app to open this phone's session again. It returns nothing.
 *  - Starting without the computer: the app loads its own copy of the page and puts the offline data key in front of
 *    it as `window.__appbuilderPhoneBoot` (main page only; a frame inside the page never sees it). With that key the
 *    page opens what it kept on the phone (startedOffline).
 *  - While connected, the page offers the key it got from the computer through `window.__appbuilderOfferKey()`; the
 *    app asks the main page for it and keeps it in the phone's keystore. Nothing a frame could call hands out a key.
 *
 * In a plain browser none of this exists and every function here says so.
 */
export interface PhoneKey { userId: string; key: string; epoch: number }
interface PhoneWindow {
  AppbuilderPhone?: { reconnect?: unknown; listen?: unknown; share?: unknown; backgroundMessages?: unknown; setBackgroundMessages?: unknown; haptic?: unknown; clipStamp?: unknown; readClip?: unknown; writeClip?: unknown; saveFile?: unknown; clipLink?: unknown; setClipLink?: unknown; clipLinkFree?: unknown; openBatterySettings?: unknown; knob?: unknown; setKnob?: unknown; openAppInfo?: unknown; openKnobSettings?: unknown }
  __appbuilderSpeech?: (text: string | null) => void
  __appbuilderPhoneBoot?: unknown
  __appbuilderOfferKey?: () => string
}
const w = (): PhoneWindow | null => (typeof window === 'undefined' ? null : (window as unknown as PhoneWindow))

/** is this a key record as the app and the pages exchange it? */
export function asPhoneKey(v: unknown): PhoneKey | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  return typeof o.userId === 'string' && o.userId !== '' && typeof o.key === 'string' && o.key.length >= 20 && typeof o.epoch === 'number' && Number.isInteger(o.epoch) && o.epoch >= 0
    ? { userId: o.userId, key: o.key, epoch: o.epoch }
    : null
}

/** the phone app, when these pages run inside it */
export function phoneApp(): { reconnect(): void } | null {
  const a = w()?.AppbuilderPhone
  return a && typeof a.reconnect === 'function' ? (a as { reconnect(): void }) : null
}

/**
 * "New messages when the app is closed" (phone/android Background.java): 'on', 'off', 'unavailable' (this phone is not
 * in the community), or null outside the app (or an older app without it). Turning it on makes Android ask for
 * notifications first; the app then fires 'appbuilder-background' on the window and the page reads it again.
 */
export function backgroundMessages(): 'on' | 'off' | 'unavailable' | null {
  const a = w()?.AppbuilderPhone
  if (!a || typeof a.backgroundMessages !== 'function' || typeof a.setBackgroundMessages !== 'function') return null
  try {
    const v = (a.backgroundMessages as () => unknown)()
    return v === 'on' || v === 'off' || v === 'unavailable' ? v : null
  } catch {
    return null
  }
}

export function setBackgroundMessages(on: boolean): void {
  const a = w()?.AppbuilderPhone
  if (a && typeof a.setBackgroundMessages === 'function') (a.setBackgroundMessages as (on: boolean) => void)(on)
}

/** the key the app put in front of the page (a start without the computer), or null */
export const injectedKey = (): PhoneKey | null => asPhoneKey(w()?.__appbuilderPhoneBoot)

/** the key the computer gave this session: the app may ask the main page for it and keep it for a start without the computer */
export function offerKey(k: PhoneKey): void {
  const win = w()
  if (!win || !phoneApp()) return
  const text = JSON.stringify({ userId: k.userId, key: k.key, epoch: k.epoch })
  win.__appbuilderOfferKey = () => text
}

let offlineStart = false
/** this page started from what the phone kept, without the computer */
export const startedOffline = (): boolean => offlineStart
export function markStartedOffline(): void {
  offlineStart = true
}

/**
 * The phone's own speech input (AI-first plan, phase 5), or null outside the app (or an older app without it). The app
 * shows Android's speech screen and hands the words back once; null: nothing was heard or there is no speech input.
 */
export function phoneListen(): ((lang: string, done: (text: string | null) => void) => void) | null {
  const win = w()
  const a = win?.AppbuilderPhone
  if (!win || !a || typeof a.listen !== 'function') return null
  return (lang, done) => {
    win.__appbuilderSpeech = (text) => {
      win.__appbuilderSpeech = undefined
      done(typeof text === 'string' && text.trim() ? text : null)
    }
    ;(a.listen as (l: string) => void).call(a, lang)
  }
}

/** the phone's share menu with a text (WhatsApp, SMS, mail...), or null outside the app */
export function phoneShare(): ((text: string) => void) | null {
  const a = w()?.AppbuilderPhone
  return a && typeof a.share === 'function' ? (text) => (a.share as (t: string) => void).call(a, text) : null
}

/**
 * Saves a file of the computer's (a Clipboard "Send to phone" file) into the phone's Downloads, through the app's own
 * pinned connection: the WebView's own download path does not trust the computer's certificate. null outside the app.
 */
export function phoneSaveFile(): ((url: string, name: string) => void) | null {
  const a = w()?.AppbuilderPhone
  return a && typeof a.saveFile === 'function' ? (url, name) => (a.saveFile as (u: string, n: string) => void).call(a, url, name) : null
}

/**
 * A short touch of the phone's vibration (the Striker's quick actions, PhoneNav.tsx): 'open' when something opens under
 * the finger, 'tick' when the choice under it changes, 'run' when it is let go to run. In the phone app it is the
 * system's own haptic feedback (no permission); in a browser it is a few milliseconds of vibration where there is one.
 */
export function phoneHaptic(kind: 'open' | 'tick' | 'run'): void {
  const a = w()?.AppbuilderPhone
  if (a && typeof a.haptic === 'function') {
    try { (a.haptic as (k: string) => void).call(a, kind) } catch { /* an older app */ }
    return
  }
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { vibrate?: (ms: number) => boolean }) : null
  try { nav?.vibrate?.(kind === 'tick' ? 6 : kind === 'open' ? 14 : 10) } catch { /* not allowed here */ }
}

/** what the phone app reads from Android's clipboard (clipboard v2: docs/plan/pa-clipboard-v2.md) */
export type PhoneClip =
  | { kind: 'text'; text: string; html?: string; at: number; sensitive: boolean }
  | { kind: 'image'; mime: string; base64: string; at: number; sensitive: boolean }
/** is this what the app hands over for a clip? */
export function asPhoneClip(v: unknown): PhoneClip | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const at = typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : 0
  const sensitive = o.sensitive === true
  if (o.kind === 'text' && typeof o.text === 'string' && o.text.trim()) return { kind: 'text', text: o.text, ...(typeof o.html === 'string' && o.html ? { html: o.html } : {}), at, sensitive }
  if (o.kind === 'image' && typeof o.base64 === 'string' && o.base64 && typeof o.mime === 'string' && /^image\/(png|jpeg|gif|webp)$/.test(o.mime)) return { kind: 'image', mime: o.mime, base64: o.base64, at, sensitive }
  return null
}

/**
 * Android's clipboard through the phone app, or null outside it (or an older app). Android lets only the app in front
 * read it, so the page asks when it comes to the front:
 *  - stamp(): a number that changes with each new copy (Android's time of the clip), from its description only,
 *    which shows no "pasted" notice; 0 when the clipboard is empty or cannot be read.
 *  - The app fires 'appbuilder-clipboard' on the window when it gets the focus: the moment Android allows reading.
 *  - read(): the clip (text, or an image of up to 10 MB; at: when it was copied, ms since 1970), or null.
 *  - write(): puts text or an image (base64) on it; false when it could not.
 */
export function phoneClipboard(): { stamp(): number; read(): PhoneClip | null; write(c: { kind: 'text'; text: string; html?: string } | { kind: 'image'; mime: string; base64: string }): boolean } | null {
  const a = w()?.AppbuilderPhone
  if (!a || typeof a.clipStamp !== 'function' || typeof a.readClip !== 'function' || typeof a.writeClip !== 'function') return null
  return {
    stamp: () => {
      try {
        const n = Number((a.clipStamp as () => unknown).call(a))
        return Number.isFinite(n) && n > 0 ? n : 0
      } catch {
        return 0
      }
    },
    read: () => {
      try {
        const raw = (a.readClip as () => unknown).call(a)
        return typeof raw === 'string' && raw ? asPhoneClip(JSON.parse(raw)) : null
      } catch {
        return null
      }
    },
    write: (c) => {
      try {
        return (a.writeClip as (j: string) => unknown).call(a, JSON.stringify(c)) === true
      } catch {
        return false
      }
    },
  }
}

/** the app tells the page that the Striker knob's switch or its permission changed */
export const KNOB_EVENT = 'appbuilder-knob'
/** a tap on a quick action in the knob's panel: the app opens and the page runs it (detail: the action's id) */
export const QUICK_ACTION_EVENT = 'appbuilder-quick-action'
/**
 * The Striker knob over other apps (the phone app's KnobService), or null outside the app (or an older app).
 *  - state(): "on", "off", or "needs-permission" (switched on, Android's "Display over other apps" not given yet);
 *  - set(on): switch it; turning on without the permission opens Android's screen for it;
 *  - settings(): the knob's own settings screen (its look: size, colour, border), or null in an older app;
 *  - appInfo(): Android's App info screen, where "Allow restricted settings" unblocks the permission for an app
 *    installed outside a store (Android 13+ says "App was denied access" until then).
 */
export function phoneKnob(): { state(): 'on' | 'off' | 'needs-permission'; set(on: boolean): void; appInfo(): void; settings: (() => void) | null } | null {
  const a = w()?.AppbuilderPhone
  if (!a || typeof a.knob !== 'function' || typeof a.setKnob !== 'function') return null
  return {
    state: () => {
      try {
        const s = (a.knob as () => string).call(a)
        return s === 'on' || s === 'needs-permission' ? s : 'off'
      } catch { return 'off' }
    },
    set: (on) => { try { (a.setKnob as (v: boolean) => void).call(a, on) } catch { /* an older app */ } },
    appInfo: () => { try { if (typeof a.openAppInfo === 'function') (a.openAppInfo as () => void).call(a) } catch { /* an older app */ } },
    settings: typeof a.openKnobSettings === 'function' ? () => { try { (a.openKnobSettings as () => void).call(a) } catch { /* gone */ } } : null,
  }
}

/** the app tells the page that the clipboard link changed (switched, or the notification permission answered) */
export const CLIP_LINK_EVENT = 'appbuilder-cliplink'
/**
 * The clipboard link while PA Studio is closed (the phone app's ClipLinkService), or null outside the app (or an older
 * app): the computer's copies reach this phone's clipboard at once; this phone's copies go with one tap ("Send
 * clipboard" on the link's notification or in Quick Settings), as Android lets only the app in front read the clipboard.
 *  - on(): is the switch on; set(on): switch it (turning on, Android may ask for notifications first);
 *  - free(): Android does not pause PA Studio to save battery; openBattery(): Android's list to allow that.
 */
export function phoneClipLink(): { on(): boolean; set(on: boolean): void; free(): boolean; openBattery(): void } | null {
  const a = w()?.AppbuilderPhone
  if (!a || typeof a.clipLink !== 'function' || typeof a.setClipLink !== 'function') return null
  const call = <T>(f: unknown, ...args: unknown[]): T | null => { try { return (f as (...x: unknown[]) => T).call(a, ...args) } catch { return null } }
  return {
    on: () => call<string>(a.clipLink) === 'on',
    set: (on) => { call(a.setClipLink, on) },
    free: () => typeof a.clipLinkFree === 'function' && call<boolean>(a.clipLinkFree) === true,
    openBattery: () => { if (typeof a.openBatterySettings === 'function') call(a.openBatterySettings) },
  }
}
