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
  AppbuilderPhone?: { reconnect?: unknown }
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
