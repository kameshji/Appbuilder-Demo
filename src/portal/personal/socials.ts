/**
 * Socials (#u-socials): the owner's WhatsApp, Instagram, LinkedIn and other accounts, each the site's own web page in
 * a social profile of the desktop browser (desktop/browser.mjs), kept apart from the Browser page. The owner signs in
 * on the site's page; PA Studio does not read these pages and does not type or press anything in them.
 * A WhatsApp link anywhere in PA Studio (a bill, a reminder) opens here, in WhatsApp Web, with the message ready; the
 * owner presses Send. Outside the desktop app the link opens as it always did.
 */
import { useEffect } from 'react'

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

interface Profile { id: string; name: string; social: boolean; home: string }
interface Answer { ok: boolean; problem?: string; state?: { profiles: Profile[]; tabs: { id: string; profileId: string }[] }; tabId?: string; profileId?: string }
interface Shell { call(name: string, arg?: unknown): Promise<Answer> }
const shell = (): Shell | null => (window as unknown as { appbuilderDesktop?: { browser?: Shell } }).appbuilderDesktop?.browser ?? null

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

/** in the desktop app, a click on a WhatsApp link anywhere in PA Studio opens Socials instead of the outside browser */
export function useWhatsAppInSocials(on: boolean) {
  useEffect(() => {
    if (!on) return
    const click = (e: MouseEvent) => {
      if (!shell() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !whatsAppWebUrl(a.href)) return
      e.preventDefault()
      const href = a.href
      void openInSocialsWhatsApp(href).then((done) => { if (!done) window.open(href, '_blank', 'noopener') })
    }
    window.addEventListener('click', click)
    return () => window.removeEventListener('click', click)
  }, [on])
}
