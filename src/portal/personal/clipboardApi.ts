/**
 * The clipboard's server calls (server/core/clipboard) and small helpers, shared by the Clipboard page and the
 * clipboard sync that runs on every page (clipSync.ts, ClipboardSync.tsx). Clipboard v2: docs/plan/pa-clipboard-v2.md.
 */
import { API_BASE, CSRF_HEADER } from '@/platform/http'
import { PlatformError } from '@/platform'
import { environmentHeaders, withEnvironment } from '@/platform/environments'
import { idCall } from '../identityApi'
import { toError } from '../serverApi'

export type ClipKind = 'text' | 'image' | 'file'
export type ClipSource = 'pc' | 'phone'
export type ClipVia = 'page' | 'copy' | 'share' | 'menu'
export type FileTo = 'note' | 'task' | 'link' | 'memory' | 'keep'
export interface Clip {
  id: string; kind: ClipKind; bytes: number; pinned: boolean; private: boolean; createdOn: string; usedOn: string
  /** text clips: the beginning in a list (absent when private), all of it for one clip */
  text?: string
  more?: boolean
  /** the web address the whole text is, or null */
  link?: string | null
  /** rich text: it was copied with formatting; html: that formatting as copied (show it only through sanitizeHtml) */
  rich?: boolean
  html?: string
  fileName?: string
  mime?: string
  again?: boolean
  favourite?: boolean
  source?: ClipSource
  via?: ClipVia
  /** false: waiting for the person to decide where it goes */
  sorted?: boolean
  filedTo?: FileTo | null
  remember?: boolean
  syncOn?: string | null
  sentTo?: ClipSource | null
  receivedOn?: string | null
}
export interface ClipLimits { clipBytes: number; sendBytes: number; syncBytes: number; textBytes: number; history: number; kept: number; totalBytes: number }
export interface ClipList { clips: Clip[]; count: number; totalBytes: number; unsorted: number; limits: ClipLimits }
export interface Latest { me: ClipSource; clip: Clip | null; newest: { id: string; source: ClipSource; syncOn: string } | null; sent: Clip[]; unsorted: number }
export type KindFilter = 'all' | ClipKind | 'favourite'

const path = (id: string) => `/clipboard/${encodeURIComponent(id)}`
/** the address of a clip's bytes (an image shown in the page, or a download) */
export const clipDataAddress = (id: string, download = false): string => withEnvironment(`${API_BASE}${path(id)}/data${download ? '?download=1' : ''}`)

export const listClips = (q: string, kind: KindFilter, only?: 'unsorted') => {
  const p = new URLSearchParams()
  if (q.trim()) p.set('q', q.trim())
  if (kind === 'favourite') p.set('only', 'favourite')
  else if (kind !== 'all') p.set('kind', kind)
  if (only) p.set('only', only)
  const qs = p.toString()
  return idCall<ClipList>('GET', `/clipboard${qs ? `?${qs}` : ''}`)
}
export interface AddOptions { private?: boolean; via?: ClipVia; copiedAt?: string; send?: boolean; sync?: false; /** rich text: the HTML as copied */ html?: string }
export const addText = (text: string, o: AddOptions = {}) => idCall<Clip>('POST', '/clipboard/text', { text, private: !!o.private, ...(o.via ? { via: o.via } : {}), ...(o.copiedAt ? { copiedAt: o.copiedAt } : {}), ...(o.send ? { send: true } : {}), ...(o.sync === false ? { sync: false } : {}), ...(o.html ? { html: o.html } : {}) })
export const getClip = (id: string) => idCall<Clip>('GET', path(id))
export const patchClip = (id: string, change: { pinned?: boolean; favourite?: boolean; private?: boolean }) => idCall<Clip>('PATCH', path(id), change)
export const deleteClip = (id: string) => idCall<{ ok: true }>('DELETE', path(id))
export const clearClips = () => idCall<{ deleted: number }>('POST', '/clipboard/clear', {})
export const fileClip = (id: string, to: FileTo) => idCall<{ clip: Clip; filed: { to: FileTo; id: string | null; title: string } }>('POST', `${path(id)}/file`, { to })
export const sendClip = (id: string) => idCall<Clip>('POST', `${path(id)}/send`, {})
export const receivedClip = (id: string) => idCall<{ ok: true }>('POST', `${path(id)}/received`, {})
export const sortAll = () => idCall<{ sorted: number }>('POST', '/clipboard/sorted', {})
export const latestClips = (after: string | null) => idCall<Latest>('GET', `/clipboard/latest${after ? `?after=${encodeURIComponent(after)}` : ''}`)

/** an image or file as a clip: the bytes as the request body */
export async function addFile(name: string, data: Blob, o: AddOptions = {}): Promise<Clip> {
  const p = new URLSearchParams({ name })
  if (o.private) p.set('private', '1')
  if (o.via) p.set('via', o.via)
  if (o.copiedAt) p.set('copiedAt', o.copiedAt)
  if (o.sync === false) p.set('sync', '0')
  if (o.send) p.set('send', '1')
  let res: Response
  try {
    res = await fetch(`${API_BASE}/clipboard/file?${p}`, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { [CSRF_HEADER]: '1', ...environmentHeaders(), 'Content-Type': 'application/octet-stream' },
      body: data,
    })
  } catch {
    throw new PlatformError('unavailable', 'The server cannot be reached, or the file is too large.')
  }
  if (!res.ok) throw await toError(res)
  return (await res.json()) as Clip
}

/** a clip's bytes (an image to put on a clipboard) */
export async function clipBytes(id: string): Promise<Uint8Array> {
  const res = await fetch(clipDataAddress(id), { credentials: 'same-origin', cache: 'no-store' })
  if (!res.ok) throw await toError(res)
  return new Uint8Array(await res.arrayBuffer())
}

/** "1.5 MB", "12 KB", "740 bytes" */
export function sizeText(n: number): string {
  if (n < 1024) return `${n} byte${n === 1 ? '' : 's'}`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} GB`
}
/** "No clips yet", "1 clip, 12 KB", "14 clips, 3.2 MB" */
export function clipCountText(count: number, bytes: number): string {
  return count === 0 ? 'No clips yet' : `${count} clip${count === 1 ? '' : 's'}, ${sizeText(bytes)}`
}
/** "the phone" / "the computer": the other device, as the person reads it */
export const otherDevice = (me: ClipSource): string => (me === 'phone' ? 'computer' : 'phone')
export const deviceName = (s: ClipSource | undefined | null): string => (s === 'phone' ? 'phone' : 'computer')

/** what a copied text can become, in the order offered (the person decides; nothing is filed on its own) */
export function filingChoices(c: Pick<Clip, 'kind' | 'link' | 'private'>): FileTo[] {
  if (c.kind !== 'text') return ['keep']
  return [...(c.link ? ['link' as const] : []), 'note', 'task', ...(c.private ? [] : ['memory' as const]), 'keep']
}
export const FILE_TO_LABEL: Record<FileTo, string> = { note: 'Save as note', task: 'Add as task', link: 'Save link', memory: 'Keep for the assistant', keep: 'Keep as it is' }
export const FILED_LABEL: Record<FileTo, string> = { note: 'Saved as a note', task: 'Added as a task', link: 'Saved as a link', memory: 'Kept for the assistant', keep: 'Kept' }
