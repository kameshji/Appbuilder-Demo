/**
 * PA Studio, WhatsApp Business through Meta's official API (server/core/pa-whatsapp; docs/plan/whatsapp-cloud-api.md):
 * the server calls and the owner's approval before a message goes out. Separate from Socials' WhatsApp Web
 * (./socials.ts), which keeps working as it did.
 *
 * Approval: the server only prepares a draft; the owner sees the number, the customer, the exact text and the cost note
 * and presses Send. In the desktop app that question is the shell's own dialog (desktop/browser.mjs approveSend);
 * elsewhere the page's dialog (WaApproveDialog). Only then is the draft sent.
 */
import { idCall } from '../identityApi'

/** the number connected through PA Studio's cloud, as the gateway last told it */
export interface WaAccount { status: 'none' | 'needs_pin' | 'connected' | 'removed'; phoneNumberId: string; displayNumber: string; verifiedName: string; quality: string; messagingLimit: string; checkedOn: string }
export interface WaView {
  /** provider: through PA Studio's cloud (the normal way); developer: Meta's test number pasted by hand */
  mode: 'provider' | 'developer'
  configured: boolean
  on: boolean
  account: WaAccount | null
  phoneNumberId: string
  businessAccountId: string
  defaultCountryCode: string
  apiVersion: string
  hasToken: boolean
  hasAppSecret: boolean
  hasVerifyToken: boolean
  displayNumber: string
  verifiedName: string
  hookPath: string
}
export interface WaThread {
  phone: string
  name: string
  partyId: string | null
  partyName: string | null
  lastText: string
  lastDirection: 'in' | 'out'
  lastAt: string
  unread: number
  windowUntil: string | null
  optIn: 'opted_in' | 'opted_out' | null
}
export interface WaMessage { id: string; direction: 'in' | 'out'; kind: string; text: string; template: string | null; status: string; error: string | null; at: string; hasMedia: boolean }
export interface WaTemplate { name: string; language: string; status: string; category: string; body: string; params: number }
export interface WaDraft { id: string; to: string; kind: 'text' | 'template'; preview: string; cost: string; customer: string | null; expiresAt: string }
export interface WaSettingsInput { mode?: 'provider' | 'developer'; phoneNumberId?: string; businessAccountId?: string; defaultCountryCode?: string; apiVersion?: string; accessToken?: string; appSecret?: string; verifyToken?: string; on?: boolean }

const enc = (phone: string) => encodeURIComponent(phone)
export const waApi = {
  view: () => idCall<{ whatsapp: WaView; unread: number }>('GET', '/personal/whatsapp'),
  save: (b: WaSettingsInput) => idCall<{ whatsapp: WaView }>('PUT', '/personal/whatsapp', b),
  forget: () => idCall<{ ok: true }>('DELETE', '/personal/whatsapp'),
  connect: () => idCall<{ url: string }>('POST', '/personal/whatsapp/connect'),
  account: (refresh = false) => idCall<{ whatsapp: WaView }>('GET', `/personal/whatsapp/account${refresh ? '?refresh=1' : ''}`),
  register: (pin: string) => idCall<{ whatsapp: WaView }>('POST', '/personal/whatsapp/register', { pin }),
  disconnect: () => idCall<{ whatsapp: WaView }>('DELETE', '/personal/whatsapp/connection'),
  test: () => idCall<{ number: { displayNumber: string; verifiedName: string; quality: string } }>('POST', '/personal/whatsapp/test'),
  templates: (fresh = false) => idCall<{ templates: WaTemplate[] }>('GET', `/personal/whatsapp/templates${fresh ? '?fresh=1' : ''}`),
  threads: () => idCall<{ threads: WaThread[] }>('GET', '/personal/whatsapp/threads'),
  thread: (phone: string) => idCall<{ phone: string; messages: WaMessage[] }>('GET', `/personal/whatsapp/threads/${enc(phone)}`),
  deleteThread: (phone: string) => idCall<{ deleted: number }>('DELETE', `/personal/whatsapp/threads/${enc(phone)}`),
  consent: (phone: string, status: 'opted_in' | 'opted_out', evidence: string) => idCall<{ consent: { phone: string; status: string } }>('POST', '/personal/whatsapp/consent', { phone, status, evidence }),
  prepare: (b: { to: string; text?: string; template?: string; language?: string; params?: string[] }) => idCall<{ draft: WaDraft }>('POST', '/personal/whatsapp/prepare', b),
  send: (draftId: string) => idCall<{ message: WaMessage }>('POST', '/personal/whatsapp/send', { draftId }),
}

type ShellCall = (name: string, arg?: unknown) => Promise<{ ok: boolean; approved?: boolean; problem?: string }>
const shellCall = (): ShellCall | null => {
  const b = (window as unknown as { appbuilderDesktop?: { browser?: { call: ShellCall } } }).appbuilderDesktop?.browser
  return b ? (n, a) => b.call(n, a) : null
}

/**
 * The owner's yes or no for a draft: the desktop shell's own dialog when there is one; otherwise `askInPage` (the
 * page's dialog). Returns true only for an explicit Send.
 */
export async function approveDraft(d: WaDraft, askInPage: (d: WaDraft) => Promise<boolean>): Promise<boolean> {
  const call = shellCall()
  if (call) {
    const r = await call('approveSend', { to: d.to, customer: d.customer, kind: d.kind, preview: d.preview, cost: d.cost })
    if (r.ok) return r.approved === true
  }
  return askInPage(d)
}

/** "replies until 4:30 pm" style words for the 24-hour window, or the reason only a template can go */
export function windowWords(until: string | null, now = Date.now()): string {
  if (!until) return 'More than 24 hours since they wrote: only an approved template can be sent.'
  const left = new Date(until).getTime() - now
  if (left <= 0) return 'More than 24 hours since they wrote: only an approved template can be sent.'
  const h = Math.floor(left / 3600_000)
  const m = Math.floor((left % 3600_000) / 60_000)
  return `You can reply freely for ${h ? `${h} h ` : ''}${m} min more.`
}

/** the template body with the values typed so far ({{1}} stays where nothing is typed yet) */
export const fillTemplate = (body: string, values: string[]) => body.replace(/\{\{\s*(\d+)\s*\}\}/g, (m, n: string) => values[Number(n) - 1]?.trim() || m)

export const STATUS_WORDS: Record<string, string> = { received: '', accepted: 'Sent to Meta', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not sent' }

/** Meta's quality rating in plain words */
export function qualityWords(q: string): string {
  return ({ GREEN: 'High', YELLOW: 'Medium', RED: 'Low' } as Record<string, string>)[q.toUpperCase()] ?? 'Not rated yet'
}
/** Meta's messaging limit (TIER_250 ... TIER_UNLIMITED) in plain words: new customers a business may start chats with in 24 hours */
export function limitWords(tier: string): string {
  const t = tier.toUpperCase().replace(/^TIER_/, '')
  if (!t) return ''
  if (t === 'UNLIMITED') return 'no daily limit'
  const m = /^(\d+)(K?)$/.exec(t)
  if (!m) return tier
  return `${(Number(m[1]) * (m[2] ? 1000 : 1)).toLocaleString('en-IN')} customers a day`
}
/** one line for Settings: the connected number and how it stands */
export function accountLine(v: WaView): string {
  const a = v.account
  if (v.mode === 'developer') return v.on ? `Developer connection on${v.displayNumber ? ` for ${v.displayNumber}` : ''}.` : v.configured ? 'Developer connection set up, switched off.' : 'Developer connection not set up.'
  if (!a || a.status === 'none' || a.status === 'removed') return 'Not connected.'
  const who = [a.displayNumber, a.verifiedName && `(${a.verifiedName})`].filter(Boolean).join(' ')
  if (a.status === 'needs_pin') return `${who || 'Your number'}: almost done. Enter the 6-digit PIN to finish.`
  const parts = [`Quality ${qualityWords(a.quality)}`, a.messagingLimit && `limit ${limitWords(a.messagingLimit)}`].filter(Boolean)
  return `${v.on ? 'Connected' : 'Connected, switched off'}: ${who || 'your number'}. ${parts.join(', ')}.`
}
