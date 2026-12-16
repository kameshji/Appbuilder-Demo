/** Server calls of the Trash (trash.ts): the list across the tables, and restore one batch (the same ids and values). */
import { platform } from '@/platform'
import type { RestoreResult } from '@/platform/recycle-api'
import { idCall } from '../identityApi'
import type { TrashBatch } from './trash'

export const fetchTrash = () => idCall<{ batches: TrashBatch[] }>('GET', '/recycle/trash')

/** puts a batch back; the platform's own call also refreshes the tables it touched */
export function restoreBatch(batch: string): Promise<RestoreResult> {
  return platform.recycle ? platform.recycle.restore(null, { batch }) : idCall<RestoreResult>('POST', '/recycle/restore', { batch })
}
