/**
 * Several changes waiting at once: one big card in the middle of the screen, the rest stacked behind it. The top card is
 * swiped to decide: right approves, left says no, up leaves it for later (the deck closes; the card waits in the chat),
 * down takes it out of the plan. The same five decisions are round buttons at the foot, and the speech-bubble button
 * opens a line for a comment that goes with the decision to the assistant. Keys: Enter approves, Delete removes,
 * Escape is "later", arrows swipe.
 */
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, CheckCheck, ChevronsUp, ListChecks, MessageSquarePlus, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { approvalItem } from '@/platform/assistant-ui'
import { CardIcon, Chip, Pill } from './ui'

export interface DeckCall { callId: string; title: string; name: string; args: string; preview?: string; more: number; same?: { id: string; preview: string }[] }
export type DeckDecision = 'approve' | 'reject' | 'remove'

const firstLine = (s: string) => s.split('\n')[0]!.trim()
const parse = (s: string): unknown => { try { return JSON.parse(s) } catch { return null } }
const SWIPE = 110

export function ApprovalDeck({ call, busy, inline, onDecide, onApproveAll, onLater }: {
  call: DeckCall; busy: boolean
  /** inside another dialog (the chat look's preview): over that dialog, not the whole screen */
  inline?: boolean
  onDecide(d: DeckDecision, note?: string): void
  onApproveAll?(): void
  onLater(): void
}) {
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const [fly, setFly] = useState<'' | 'right' | 'left' | 'up' | 'down'>('')
  const [commenting, setCommenting] = useState(false)
  const [note, setNote] = useState('')
  const start = useRef<{ x: number; y: number } | null>(null)
  const head = useId()
  const item = approvalItem(call.name, parse(call.args))
  const fields = item?.fields ?? []
  const same = call.same ?? []
  const behind = Math.min(2, same.length + Math.max(0, call.more - same.length))
  const total = 1 + Math.max(call.more, same.length)
  // a new top card comes in fresh
  useEffect(() => { setFly(''); setDrag(null); setNote(''); setCommenting(false) }, [call.callId])

  const decide = (dir: 'right' | 'left' | 'up' | 'down') => {
    if (busy) return
    setFly(dir)
    const n = note.trim() || undefined
    window.setTimeout(() => {
      if (dir === 'up') { onLater(); return }
      onDecide(dir === 'right' ? 'approve' : dir === 'left' ? 'reject' : 'remove', n)
    }, 220)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (commenting && e.key !== 'Escape') return
      if (e.key === 'Escape') { e.preventDefault(); if (commenting) setCommenting(false); else decide('up') }
      else if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); decide('right') }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); decide('left') }
      else if (e.key === 'ArrowUp') { e.preventDefault(); decide('up') }
      else if (e.key === 'Delete' || e.key === 'ArrowDown') { e.preventDefault(); decide('down') }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const down = (e: ReactPointerEvent) => { if (busy || (e.target as HTMLElement).closest('button, input, textarea')) return; start.current = { x: e.clientX, y: e.clientY }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) }
  const move = (e: ReactPointerEvent) => { if (start.current) setDrag({ x: e.clientX - start.current.x, y: e.clientY - start.current.y }) }
  const up = () => {
    const d = drag
    start.current = null
    setDrag(null)
    if (!d) return
    if (Math.abs(d.x) > Math.abs(d.y) && Math.abs(d.x) > SWIPE) decide(d.x > 0 ? 'right' : 'left')
    else if (Math.abs(d.y) > SWIPE) decide(d.y < 0 ? 'up' : 'down')
  }
  // what a drag will do, to show on the card while it moves
  const hint = drag ? (Math.abs(drag.x) > Math.abs(drag.y) ? (drag.x > 40 ? 'right' : drag.x < -40 ? 'left' : '') : drag.y < -40 ? 'up' : drag.y > 40 ? 'down' : '') : ''
  const HINT = { right: ['Approve', 'success'], left: ['No', 'danger'], up: ['Later', 'neutral'], down: ['Take out', 'warn'] } as const
  const flyTo = { right: 'translate(130%, 0) rotate(18deg)', left: 'translate(-130%, 0) rotate(-18deg)', up: 'translate(0, -130%)', down: 'translate(0, 130%)' } as const
  const transform = fly ? flyTo[fly] : drag ? `translate(${drag.x}px, ${drag.y}px) rotate(${drag.x / 18}deg)` : ''

  const view = (
    <div className={cn(inline ? 'absolute' : 'fixed', 'inset-0 z-[300] grid place-items-center bg-background/45 p-4 backdrop-blur-md')} role="dialog" aria-modal="true" aria-labelledby={head} data-testid="assistant-deck">
      <div className="flex w-full max-w-md flex-col items-center gap-5">
        <div className="flex w-full items-center justify-between px-1">
          <p className="text-sm font-medium">{total} changes wait for you</p>
          {same.length > 0 && onApproveAll && <Pill kind="soft" size="sm" disabled={busy} onClick={onApproveAll} data-testid="assistant-deck-approve-all"><CheckCheck /> Approve all {same.length + 1}</Pill>}
        </div>
        <div className="relative isolate h-[22rem] w-full">
          {/* the cards behind: a hint of how many are left */}
          {Array.from({ length: behind }, (_, k) => (
            <div key={k} aria-hidden className="pa-chat-card absolute inset-0 rounded-[24px] border border-border/60 bg-card/70 backdrop-blur-xl"
              style={{ transform: `translateY(${(k + 1) * 12}px) scale(${1 - (k + 1) * 0.05})`, zIndex: -k - 1, opacity: 1 - (k + 1) * 0.25 }}>
              {k === 0 && same[0] && <p className="absolute inset-x-5 bottom-3 truncate text-xs text-muted-foreground">Next: {firstLine(same[0].preview)}</p>}
            </div>
          ))}
          <section aria-labelledby={head} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
            className={cn('pa-chat-card absolute inset-0 flex touch-none select-none flex-col rounded-[24px] border border-[var(--pa-accent-soft-2)] bg-card p-5 text-sm', !drag && 'transition-[transform,opacity] duration-200 ease-out', fly && 'opacity-0', !busy && 'cursor-grab active:cursor-grabbing')}
            style={{ transform }} data-testid="assistant-deck-card">
            {hint && <Chip tone={HINT[hint][1]} className="absolute right-4 top-4 text-sm font-semibold">{HINT[hint][0]}</Chip>}
            <div className="mb-3 flex items-start gap-3">
              <CardIcon icon={ListChecks} />
              <div className="min-w-0 flex-1">
                <h3 id={head} className="text-base font-semibold tracking-tight">{call.title}</h3>
                {call.preview && <p className="mt-0.5 break-words text-muted-foreground">{firstLine(call.preview)}</p>}
              </div>
            </div>
            {fields.length > 0 && (
              <dl className="grid min-h-0 flex-1 content-start gap-1.5 overflow-y-auto rounded-2xl bg-muted/40 p-3">
                {fields.map((f) => (
                  <div key={f.path} className="grid grid-cols-[6.5rem_1fr] gap-2">
                    <dt className="text-xs text-muted-foreground">{f.label}</dt>
                    <dd className={cn('min-w-0 break-words', !f.value && 'text-muted-foreground')}>{f.value || '-'}</dd>
                  </div>
                ))}
              </dl>
            )}
            {commenting && (
              <textarea autoFocus value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} rows={2} placeholder="A word for the assistant, sent with your choice"
                aria-label="Comment" data-testid="assistant-deck-note"
                className="mt-3 w-full resize-none rounded-xl border border-border bg-background/70 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40" />
            )}
            <p className="mt-auto pt-3 text-center text-[11px] text-muted-foreground">Swipe: right approve · left no · up later · down take out</p>
          </section>
        </div>
        <div className="flex items-center gap-3" role="group" aria-label="Decide">
          <DeckButton label="No" tone="danger" onClick={() => decide('left')} disabled={busy} testId="assistant-deck-reject"><X /></DeckButton>
          <DeckButton label="Take it out" tone="warn" onClick={() => decide('down')} disabled={busy} testId="assistant-deck-remove"><Trash2 /></DeckButton>
          <DeckButton label={commenting ? 'Hide the comment' : 'Add a comment'} tone="neutral" pressed={commenting} onClick={() => setCommenting(!commenting)} testId="assistant-deck-comment"><MessageSquarePlus /></DeckButton>
          <DeckButton label="Later" tone="neutral" onClick={() => decide('up')} disabled={busy} testId="assistant-deck-later"><ChevronsUp /></DeckButton>
          <DeckButton label="Approve" tone="success" big onClick={() => decide('right')} disabled={busy} testId="assistant-deck-approve"><Check /></DeckButton>
        </div>
      </div>
    </div>
  )
  return inline ? view : createPortal(view, document.body)
}

function DeckButton({ label, tone, big, pressed, disabled, onClick, testId, children }: { label: string; tone: 'success' | 'danger' | 'warn' | 'neutral'; big?: boolean; pressed?: boolean; disabled?: boolean; onClick(): void; testId: string; children: React.ReactNode }) {
  const tones = {
    success: 'bg-emerald-500 text-white shadow-[0_10px_24px_-10px_rgb(16_185_129)] hover:bg-emerald-600',
    danger: 'border border-red-500/30 bg-card text-red-600 hover:bg-red-500/10 dark:text-red-400',
    warn: 'border border-amber-500/35 bg-card text-amber-700 hover:bg-amber-500/10 dark:text-amber-300',
    neutral: 'border border-border bg-card text-muted-foreground hover:text-foreground',
  }
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick} data-testid={testId}
      className={cn('grid place-items-center rounded-full outline-none transition-[transform,background-color] active:scale-95 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40', big ? 'size-14 [&_svg]:size-6' : 'size-11 [&_svg]:size-5', tones[tone], pressed && 'ring-2 ring-[var(--pa-accent)]')}>
      {children}
    </button>
  )
}
