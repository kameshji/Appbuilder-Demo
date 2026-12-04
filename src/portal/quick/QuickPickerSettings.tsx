/**
 * Settings > Assistant button (PA Studio): which quick actions sit in the ring that opens while Alt is held, and in
 * which order. The choice is kept per person in this browser (actions.ts).
 */
import { useEffect } from 'react'
import { ArrowDown, ArrowUp, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { usePlatform } from '@/platform'
import { DEFAULT_RING, QUICK_ACTIONS, actionById, useQuick } from './actions'
import { MAX_ITEMS, MIN_ITEMS, moveItem } from './logic'
import { RingPreview } from './QuickAssistant'

export function QuickPickerSettings() {
  const userId = usePlatform((s) => s.currentUserId)
  useEffect(() => { useQuick.getState().load(userId || '') }, [userId])
  const ring = useQuick((s) => s.ring)
  const setRing = useQuick((s) => s.setRing)
  const resetRing = useQuick((s) => s.resetRing)
  const isDefault = ring.length === DEFAULT_RING.length && ring.every((id, i) => id === DEFAULT_RING[i])
  const rest = QUICK_ACTIONS.filter((a) => !ring.includes(a.id))
  const full = ring.length >= MAX_ITEMS

  return (
    <div data-testid="quick-picker-settings">
      <p className="mb-5 text-sm text-muted-foreground">
        The button with the logo, bottom right, opens the assistant in a side chat. Hold Alt for a moment and a ring of quick actions opens around it: point in a direction or use the arrow keys, then let go of Alt to run the one that is lit. Backspace clears it, and with nothing lit nothing runs. Not on a phone.
      </p>

      <section className="mb-7">
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">In the ring</h2>
        <div className="rounded-xl border border-border bg-card">
          <RingPreview ids={ring} />
          <ol className="divide-y divide-border border-t border-border" data-testid="quick-picker-ring">
            {ring.map((id, i) => {
              const a = actionById(id)
              if (!a) return null
              return (
                <li key={id} className="flex items-center gap-3 px-4 py-2" data-testid="quick-picker-ring-item" data-id={id}>
                  <span className="w-5 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                  <a.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{a.label}</span>
                    <span className="block text-xs text-muted-foreground">{a.hint}</span>
                  </span>
                  <Button variant="ghost" size="icon-sm" disabled={i === 0} onClick={() => setRing(moveItem(ring, i, i - 1))} aria-label={`Move ${a.label} earlier`} title="Earlier"><ArrowUp /></Button>
                  <Button variant="ghost" size="icon-sm" disabled={i === ring.length - 1} onClick={() => setRing(moveItem(ring, i, i + 1))} aria-label={`Move ${a.label} later`} title="Later"><ArrowDown /></Button>
                  <Button variant="ghost" size="icon-sm" disabled={ring.length <= MIN_ITEMS} onClick={() => setRing(ring.filter((x) => x !== id))} aria-label={`Take ${a.label} out of the ring`} title="Take out" data-testid="quick-picker-remove"><X /></Button>
                </li>
              )
            })}
          </ol>
          <div className="flex items-center gap-3 border-t border-border px-4 py-3 text-xs text-muted-foreground">
            <span className="flex-1">{ring.length} of {MAX_ITEMS}. The first one sits at the top, the others follow clockwise. At least {MIN_ITEMS}.</span>
            <Button variant="outline" size="sm" disabled={isDefault} onClick={resetRing} data-testid="quick-picker-reset"><RotateCcw /> Back to the default</Button>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">You can add</h2>
        <ul className="divide-y divide-border rounded-xl border border-border bg-card" data-testid="quick-picker-catalogue">
          {rest.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">Everything is in the ring.</li>}
          {rest.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-4 py-2" data-testid="quick-picker-catalogue-item" data-id={a.id}>
              <a.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{a.label}</span>
                <span className="block text-xs text-muted-foreground">{a.hint}</span>
              </span>
              <Button variant="outline" size="sm" disabled={full} onClick={() => setRing([...ring, a.id])} title={full ? `The ring holds ${MAX_ITEMS}. Take one out first.` : undefined} data-testid="quick-picker-add"><Plus /> Add</Button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
