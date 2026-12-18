/**
 * The Mail page's calls to the server on this device (server/core/mail/index.ts) and the shapes they answer with.
 */
import { API_BASE } from '@/platform/http'
import { withEnvironment } from '@/platform/environments'
import { idCall } from '../../identityApi'

export type Security = 'tls' | 'starttls' | 'none'
export interface Server { host: string; port: number; security: Security }
export interface Preset {
  key: string; label: string; imap: Server; smtp: Server; sentCopy: 'append' | 'provider'; auth: 'password' | 'oauth2'
  help: string; steps?: string[]; link?: { label: string; url: string }; domains?: string[]
}
export interface MailAccount {
  id: string; label: string; email: string; fromName: string; preset: string; imap: Server; smtp: Server; username: string; auth: string
  hasPassword: boolean; signedIn?: boolean; sentCopy: 'append' | 'provider'; syncEnabled: boolean; lastSyncOn: string | null; lastError: string | null; unread: number; color: string
}
export interface Addr { name: string; address: string }
/** inbox | sent | junk (read by every sync), or 'f:' + a folder's path on the server (read when it is opened) */
export type FolderKey = string
export interface ListItem {
  id: string; accountId: string; folder: FolderKey; subject: string; from: Addr; to: Addr[]; date: string; seen: boolean; flagged: boolean; answered: boolean; hasAttachments: boolean; snippet: string
  categories?: string[]; hasNote?: boolean
}
export interface Message extends ListItem {
  cc: Addr[]; replyTo: Addr[]; messageId: string; text: string; hasHtml: boolean; remoteImages: number; attachments: { index: number; fileName: string; contentType: string; size: number }[]
  threadKey: string; categories: string[]; note: string
}
export interface CheckResult { imap: { ok: boolean; problem: string | null; sentFolder: string | null }; smtp: { ok: boolean; problem: string | null } }
/** PA Studio's own labels of a conversation (never written to the mail server) */
export interface Category { id: string; name: string; color: string; important: boolean; threads?: number }
export type FolderKind = 'inbox' | 'sent' | 'drafts' | 'archive' | 'junk' | 'trash' | 'other'
export interface Folder { path: string; name: string; kind: FolderKind; depth: number; key: FolderKey; unread: number | null; total: number | null }
/** views across every mailbox */
export type View = 'inbox' | 'sent' | 'all' | 'important' | 'starred'
/** what the list shows: a view of every mailbox, or one folder of one mailbox */
export type Place = { kind: 'view'; view: View } | { kind: 'folder'; accountId: string; key: FolderKey; path: string; name: string; folderKind: FolderKind }
export type Action = 'seen' | 'unseen' | 'flag' | 'unflag' | 'trash' | 'junk' | 'notjunk' | 'archive' | 'delete'
export interface ActionResult { done: number; undo: string | null; noTrash: string[]; problems: string[] }
export interface MsSetup { configured: boolean; source: 'env' | 'setting' | null; clientId: string; env?: string; scopes?: string[] }
export interface MsStart { flowId: string; userCode: string; verificationUri: string; expiresIn: number; interval: number; message: string }
export type MsPoll =
  | { status: 'pending'; interval?: number }
  | { status: 'declined' | 'expired'; problem: string }
  | { status: 'done'; account: MailAccount; problem: string | null }

export const getPresets = () => idCall<{ presets: Preset[] }>('GET', '/mail/presets')
export const getAccounts = () => idCall<{ accounts: MailAccount[] }>('GET', '/mail/accounts')
export const listMessages = (f: { place: Place; category: string; unread: boolean; q: string; before?: string }) => {
  const p = new URLSearchParams({ limit: '50' })
  if (f.place.kind === 'folder') {
    p.set('folder', f.place.key)
    p.set('account', f.place.accountId)
  } else {
    const v = f.place.view
    p.set('folder', v === 'important' || v === 'starred' ? 'all' : v)
    if (v === 'important') p.set('important', '1')
    if (v === 'starred') p.set('flagged', '1')
  }
  if (f.category) p.set('category', f.category)
  if (f.unread) p.set('unread', '1')
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.before) p.set('before', f.before)
  return idCall<{ messages: ListItem[]; next: string | null }>('GET', `/mail/messages?${p.toString()}`)
}
export const getMessage = (id: string) => idCall<Message>('GET', `/mail/messages/${encodeURIComponent(id)}`)
export const mailAction = (ids: string[], action: Action, permanent = false) => idCall<ActionResult>('POST', '/mail/messages/actions', { ids, action, ...(permanent ? { permanent: true } : {}) })
export const undoAction = (token: string) => idCall<{ restored: number; problems: string[] }>('POST', '/mail/undo', { token })
export const getCategories = () => idCall<{ categories: Category[] }>('GET', '/mail/categories')
export const putThread = (id: string, change: { categories?: string[]; note?: string }) => idCall<{ threadKey: string; categories: string[]; note: string }>('PUT', `/mail/messages/${encodeURIComponent(id)}/thread`, change)
export const syncNow = (accountId?: string) => idCall<{ results: { accountId: string; ok: boolean; problem: string | null }[] }>('POST', '/mail/sync', accountId ? { accountId } : {})
export const getFolders = (accountId: string, fresh = false) => idCall<{ accountId: string; folders: Folder[] }>('GET', `/mail/folders?account=${encodeURIComponent(accountId)}${fresh ? '&fresh=1' : ''}`)
export const syncFolder = (accountId: string, path: string) => idCall<{ key: FolderKey; added: number; ok: boolean; problem: string | null }>('POST', '/mail/folders/sync', { accountId, path })
export type AiAnswer = { ok: true; subject?: string; text: string } | { ok: false; setup: boolean; problem: string }
export const aiDraft = (b: { mode: 'reply' | 'compose' | 'improve'; messageId?: string; accountId?: string; instruction: string; subject?: string; text: string }) => idCall<AiAnswer>('POST', '/mail/ai', b)
export const sendMail = (b: { accountId: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; replyTo?: string }) =>
  idCall<{ messageId: string; copy: 'appended' | 'provider' | 'failed'; problem: string | null }>('POST', '/mail/send', b)
export const htmlAddress = (id: string) => withEnvironment(`${API_BASE}/mail/messages/${encodeURIComponent(id)}/html`)
export const attachmentAddress = (id: string, index: number) => withEnvironment(`${API_BASE}/mail/messages/${encodeURIComponent(id)}/attachments/${index}`)

export const getMsSetup = () => idCall<MsSetup>('GET', '/mail/oauth/microsoft')
export const putMsClientId = (clientId: string) => idCall<MsSetup>('PUT', '/mail/oauth/microsoft', { clientId })
export const msStart = (b: { email?: string; label?: string; fromName?: string; color?: string; accountId?: string }) => idCall<MsStart>('POST', '/mail/oauth/microsoft/start', b)
export const msPoll = (flowId: string) => idCall<MsPoll>('POST', '/mail/oauth/microsoft/poll', { flowId })

/** the name of a cached message's folder, for the reader and the list */
export function folderLabel(key: FolderKey): string {
  if (key === 'inbox') return 'Inbox'
  if (key === 'sent') return 'Sent'
  if (key === 'junk') return 'Spam'
  const path = (key.startsWith('f:') ? key.slice(2) : key).replace(/^INBOX\./i, '')
  return path.split('/').filter(Boolean).pop() ?? path
}
