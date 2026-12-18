/**
 * Socials (#u-socials): the owner's WhatsApp, Instagram, LinkedIn and other accounts, each the site's own web page in
 * a social profile of the desktop browser (desktop/browser.mjs), kept apart from the Browser page. The owner signs in
 * on the site's page; PA Studio does not read these pages and does not type or press anything in them.
 * A WhatsApp link anywhere in PA Studio (a bill, a reminder) opens here, in WhatsApp Web, with the message ready; the
 * owner presses Send. Outside the desktop app the link opens as it always did.
 * Two switches per account (Socials, Accounts; kept by the shell, desktop/browser.mjs):
 *  - keepOpen: the account's page stays open in the background, so its unread count (the number WhatsApp, Instagram,
 *    Facebook and LinkedIn put in their page title) shows on Socials in the menu, with a note when it goes up
 *  - sendForMe (WhatsApp only): a WhatsApp link with a number is sent by the shell after the owner presses Send in the
 *    shell's own dialog, which shows the number and the exact text
 */
import { useEffect, useSyncExternalStore } from 'react'

export interface Network { key: string; name: string; home: string; host: string }
export const NETWORKS: Network[] = [
  { key: 'whatsapp', name: 'WhatsApp', home: 'https://web.whatsapp.com/', host: 'web.whatsapp.com' },
  // the same web page, signed in with the business number: a profile of its own, so both stay signed in
  { key: 'whatsappbusiness', name: 'WhatsApp Business', home: 'https://web.whatsapp.com/', host: 'web.whatsapp.com' },
  { key: 'instagram', name: 'Instagram', home: 'https://www.instagram.com/', host: 'www.instagram.com' },
  { key: 'facebook', name: 'Facebook', home: 'https://www.facebook.com/', host: 'www.facebook.com' },
  { key: 'linkedin', name: 'LinkedIn', home: 'https://www.linkedin.com/', host: 'www.linkedin.com' },
  { key: 'x', name: 'X', home: 'https://x.com/', host: 'x.com' },
  { key: 'youtube', name: 'YouTube', home: 'https://studio.youtube.com/', host: 'studio.youtube.com' },
]

const hostOf = (url: string) => { try { return new URL(url).hostname } catch { return '' } }
/** the network a social profile is for (by its start address), or null for an account the owner added himself */
export function networkOf(p: { social: boolean; home: string; name?: string }): Network | null {
  if (!p.social) return null
  const same = NETWORKS.filter((n) => n.host === hostOf(p.home))
  return same.find((n) => n.name === p.name) ?? same[0] ?? null
}

/** where a WhatsApp link opens: WhatsApp Business when it was added (customers write to the business number), else WhatsApp */
export function whatsAppProfile<P extends { social: boolean; home: string; name?: string }>(profiles: P[]): P | undefined {
  return profiles.find((p) => networkOf(p)?.key === 'whatsappbusiness') ?? profiles.find((p) => networkOf(p)?.key === 'whatsapp')
}

/** a wa.me / api.whatsapp.com link as the WhatsApp Web address that opens the same chat with the same text; or null */
export function whatsAppWebUrl(href: string): string | null {
  let u: URL
  try { u = new URL(href) } catch { return null }
  let phone = ''
  if (u.hostname === 'wa.me') phone = u.pathname.replace(/^\/+|\/+$/g, '')
  else if (u.hostname === 'api.whatsapp.com' && u.pathname === '/send') phone = u.searchParams.get('phone') ?? ''
  else return null
  if (phone && !/^\d{6,15}$/.test(phone)) return null
  const out = new URL('https://web.whatsapp.com/send')
  if (phone) out.searchParams.set('phone', phone)
  const text = u.searchParams.get('text')
  if (text) out.searchParams.set('text', text)
  return out.href
}

interface Profile { id: string; name: string; social: boolean; home: string; keepOpen?: boolean; sendForMe?: boolean }
interface State { profiles: Profile[]; tabs: { id: string; profileId: string; title?: string }[] }
interface Answer { ok: boolean; problem?: string; state?: State; tabId?: string; profileId?: string; sent?: boolean; choice?: string }
interface Shell { call(name: string, arg?: unknown): Promise<Answer>; onState?(listener: (s: State) => void): () => void }
const shell = (): Shell | null => (window as unknown as { appbuilderDesktop?: { browser?: Shell } }).appbuilderDesktop?.browser ?? null

/** the unread count a site puts at the start of its page title: "(3) WhatsApp" -> 3; else 0 */
export function unreadOf(title: string | undefined): number {
  const m = /^\((\d{1,4})\+?\)\s/.exec(title ?? '')
  return m ? Number(m[1]) : 0
}
export interface Unread { total: number; byProfile: Record<string, number> }
/** unread chats per social account, from its tabs' titles (nothing of the pages is read) */
export function socialUnread(st: State): Unread {
  const byProfile: Record<string, number> = {}
  for (const t of st.tabs) {
    const p = st.profiles.find((x) => x.id === t.profileId)
    if (!p?.social) continue
    byProfile[p.id] = Math.max(byProfile[p.id] ?? 0, unreadOf(t.title))
  }
  return { total: Object.values(byProfile).reduce((a, b) => a + b, 0), byProfile }
}
/** which accounts have more unread than before: [{ name, n }] */
export function newlyUnread(before: Unread, now: Unread, profiles: Profile[]): { name: string; n: number }[] {
  return Object.entries(now.byProfile).filter(([id, n]) => n > (before.byProfile[id] ?? 0)).map(([id, n]) => ({ name: profiles.find((p) => p.id === id)?.name ?? 'Socials', n }))
}

// one watcher of the shell's state for the whole page: the menu's count and the Socials page share it
let unread: Unread = { total: 0, byProfile: {} }
let profilesNow: Profile[] = []
const listeners = new Set<() => void>()
const onRise = new Set<(news: { name: string; n: number }[]) => void>()
let watching = false
function watch() {
  const s = shell()
  if (watching || !s) return
  watching = true
  const take = (st?: State) => {
    if (!st) return
    profilesNow = st.profiles
    const next = socialUnread(st)
    if (next.total === unread.total && JSON.stringify(next.byProfile) === JSON.stringify(unread.byProfile)) return
    const news = newlyUnread(unread, next, st.profiles)
    unread = next
    for (const f of listeners) f()
    if (news.length) for (const f of onRise) f(news)
  }
  s.onState?.(take)
  // the first request also has the shell open the accounts kept open
  void s.call('state').then((r) => take(r.state))
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
/** unread chats of the Socials accounts kept open (the desktop app only; else nothing) */
export function useSocialUnread(): Unread {
  useEffect(watch, [])
  return useSyncExternalStore(subscribe, () => unread, () => unread)
}

/** the number and the text of a WhatsApp link, for sending; null without a number */
export function whatsAppMessage(href: string): { phone: string; text: string } | null {
  const url = whatsAppWebUrl(href)
  if (!url) return null
  const u = new URL(url)
  const phone = u.searchParams.get('phone') ?? ''
  const text = u.searchParams.get('text') ?? ''
  return phone && text.trim() ? { phone, text } : null
}

/**
 * Opens the chat in Socials' WhatsApp (added on first use: the owner then signs in with the QR code once). Returns
 * false when it cannot (not the desktop app, or the shell refused), so the link opens as usual.
 */
export async function openInSocialsWhatsApp(href: string): Promise<boolean> {
  const s = shell()
  const url = whatsAppWebUrl(href)
  if (!s || !url) return false
  const wa = NETWORKS[0]!
  let st = (await s.call('state')).state
  let profile = whatsAppProfile(st?.profiles ?? [])
  if (!profile) {
    const r = await s.call('addProfile', { name: wa.name, home: wa.home, social: true })
    if (!r.ok || !r.profileId) return false
    st = r.state
    profile = st?.profiles.find((p) => p.id === r.profileId)
    if (!profile) return false
  }
  const tab = st?.tabs.find((t) => t.profileId === profile.id)
  const r = tab ? await s.call('navigate', { tabId: tab.id, address: url }) : await s.call('newTab', { profileId: profile.id, address: url })
  if (!r.ok) return false
  const tabId = tab?.id ?? r.tabId
  if (tabId) await s.call('activate', { tabId })
  location.hash = '#u-socials'
  return true
}

/**
 * A WhatsApp link with a number, on an account where the owner switched on "Send from PA Studio": the shell asks the
 * owner (number and exact text in its own dialog) and sends. Returns false when it does not apply, so the chat opens.
 */
async function sendFromPAStudio(href: string, note: Notify): Promise<boolean> {
  const s = shell()
  const m = whatsAppMessage(href)
  if (!s || !m) return false
  const st = (await s.call('state')).state
  const p = whatsAppProfile(st?.profiles ?? [])
  if (!p?.sendForMe) return false
  const r = await s.call('sendWhatsApp', { profileId: p.id, phone: m.phone, text: m.text })
  if (r.ok && r.sent) note(`Sent on ${p.name} to +${m.phone}.`, 'success')
  else if (r.ok && r.choice === 'open') location.hash = '#u-socials'
  else if (!r.ok) {
    note(r.problem ?? 'The message was not sent.', 'error')
    if (r.tabId) { await s.call('activate', { tabId: r.tabId }); location.hash = '#u-socials' }
  }
  return true
}

type Notify = (message: string, kind: 'success' | 'error' | 'info') => void
/**
 * In the desktop app: a click on a WhatsApp link anywhere in PA Studio opens Socials instead of the outside browser (or
 * is sent, when the owner switched that on), and a note says when a Socials account kept open has new unread chats.
 */
export function useWhatsAppInSocials(on: boolean, note: Notify = () => undefined) {
  useEffect(() => {
    if (!on || !shell()) return
    watch()
    const rise = (news: { name: string; n: number }[]) => {
      if (location.hash.startsWith('#u-socials')) return
      note(news.map((x) => `${x.name}: ${x.n} unread chat${x.n === 1 ? '' : 's'}`).join(', ') + '. Open Socials to read them.', 'info')
    }
    onRise.add(rise)
    const click = (e: MouseEvent) => {
      if (!shell() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !whatsAppWebUrl(a.href)) return
      e.preventDefault()
      const href = a.href
      void sendFromPAStudio(href, note)
        .then((sent) => sent || openInSocialsWhatsApp(href))
        .then((done) => { if (!done) window.open(href, '_blank', 'noopener') })
    }
    window.addEventListener('click', click)
    return () => { window.removeEventListener('click', click); onRise.delete(rise) }
  }, [on, note])
}
/** the account names, as the shell last told them (for tests and notes) */
export const socialProfilesNow = () => profilesNow
