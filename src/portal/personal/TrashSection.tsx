/**
 * Settings > Trash (PA Studio): everything deleted that can still come back, across the tables, newest first, each with
 * what it was in a few words and Restore (the same ids and values). Rows stay as long as their table keeps deleted rows
 * (30 days for a new table), then the hourly purge deletes them for good. A Trash notification links here with its batch
 * (#settings-trash?batch=<id>), which is shown open and marked.
 */
import { useCallback, useEffect, useState } from 'react'
import { ChevronRight, Loader2, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { errMsg, useToast } from '../kit'
import { daysLeft, type TrashBatch } from './trash'
import { fetchTrash, restoreBatch } from './trashApi'

const wanted = (): string | null => {
  const h = typeof location !== 'undefined' ? location.hash : ''
  const q = h.indexOf('?')
  return q < 0 ? null : new URLSearchParams(h.slice(q + 1)).get('batch')
}

export function TrashSection() {
  const [batches, setBatches] = useState<TrashBatch[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const { toast, fail } = useToast()
  const load = useCallback(() => fetchTrash().then((r) => { setBatches(r.batches); setError('') }).catch((e) => setError(errMsg(e))), [])
  useEffect(() => { void load() }, [load])
  const marked = wanted()

  return (
    <div data-testid="trash-section">
      <p className="mb-4 text-sm text-muted-foreground">Rows you delete stay here for 30 days (or as long as their table keeps deleted rows), then they are deleted for good. Restore puts a row back as it was.</p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!batches && !error && <div className="flex justify-center py-6"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>}
      {batches && !batches.length && (
        <div className="flex flex-col items-center gap-1 rounded-xl border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground" data-testid="trash-empty">
          <Trash2 className="size-5" /> The Trash is empty.
        </div>
      )}
      {batches && batches.length > 0 && (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card" data-testid="trash-list">
          {batches.map((b) => (
            <TrashRow key={b.id} b={b} open={b.id === marked} busy={busy === b.id} onRestore={async () => {
              setBusy(b.id)
              try {
                const r = await restoreBatch(b.id)
                toast(r.warnings.length ? `Restored, with a note: ${r.warnings[0]}` : `Restored: ${b.items[0]?.title ?? 'the row'}.`, 'success')
                setBatches((l) => l?.filter((x) => x.id !== b.id) ?? l)
              } catch (e) {
                fail(e)
              } finally {
                setBusy(null)
              }
            }} />
          ))}
        </ul>
      )}
    </div>
  )
}

function TrashRow({ b, open: initial, busy, onRestore }: { b: TrashBatch; open: boolean; busy: boolean; onRestore(): void }) {
  const [open, setOpen] = useState(initial)
  const first = b.items[0]
  const more = b.rows - 1
  return (
    <li className={cn('px-4 py-3', initial && 'bg-primary/5')} data-testid="trash-item" data-batch={b.id}>
      <div className="flex items-center gap-3">
        <button type="button" aria-expanded={open} className="flex min-w-0 flex-1 items-start gap-1.5 text-left" onClick={() => setOpen((o) => !o)}>
          <ChevronRight className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{first?.title ?? 'A row'}{more > 0 ? ` and ${more} more` : ''}</span>
            <span className="block text-xs text-muted-foreground">
              {b.tableName} · deleted {new Date(b.deletedOn).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · deleted for good in {daysLeft(b.daysLeft)}
            </span>
          </span>
        </button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onRestore} data-testid="trash-restore">
          {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restore
        </Button>
      </div>
      {open && (
        <div className="mt-2 space-y-2 pl-6">
          {b.items.map((it) => (
            <dl key={it.id} className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
              <dt className="mb-0.5 font-medium">{it.title}</dt>
              {it.fields.filter(([, v]) => v !== it.title).map(([k, v]) => (
                <div key={k} className="flex gap-1.5"><span className="shrink-0 text-muted-foreground">{k}:</span><span className="min-w-0 break-words">{v}</span></div>
              ))}
            </dl>
          ))}
        </div>
      )}
    </li>
  )
}
