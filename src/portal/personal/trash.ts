/**
 * The Trash of PA Studio: rows the assistant deleted go to their table's recycle bin (kept 30 days for a new table, then
 * deleted for good by the hourly purge), and a notification of kind "trash" says so (server/core/assistant/tools.ts
 * trashNotice). These are the plain parts the bell and Settings > Trash share; the server calls are in trashApi.ts.
 */
import type { RecycleBatch } from '@/platform/recycle-api'

export const TRASH_KIND = 'trash'

/** a row of a batch in a few words (server/core/recycle.ts trashItem) */
export interface TrashItem { id: string; title: string; fields: [string, string][] }
/** a batch in the Trash (GET /recycle/trash) */
export interface TrashBatch extends RecycleBatch { items: TrashItem[] }

/** the batch a Trash notification is about (its link: #settings-trash?batch=<id>); null for any other notification */
export function trashBatchOf(n: { kind: string; link: string | null }): string | null {
  if (n.kind !== TRASH_KIND || !n.link) return null
  const q = n.link.indexOf('?')
  return q < 0 ? null : new URLSearchParams(n.link.slice(q + 1)).get('batch') || null
}

/** the body of a Trash notification: the row's title, then "Field: value" lines */
export function trashLines(body: string): { title: string; fields: [string, string][] } {
  const [title = '', ...rest] = body.split('\n').map((l) => l.trim()).filter(Boolean)
  const fields = rest.map((l): [string, string] => {
    const i = l.indexOf(': ')
    return i < 0 ? ['', l] : [l.slice(0, i), l.slice(i + 2)]
  })
  return { title, fields }
}

/** "today", "1 day", "12 days" left in the Trash */
export const daysLeft = (n: number): string => (n <= 0 ? 'today' : n === 1 ? '1 day' : `${n} days`)
