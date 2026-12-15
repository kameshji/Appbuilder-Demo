/**
 * Menus that fold: the main menu (to a rail of icons) and the side panes inside pages (the assistant's rail, the notes
 * tree and graph). Folded by default; resting the pointer on one for a moment opens it over the page, and its pin keeps
 * it open beside the page. The pin is kept on this device per menu.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { PanelLeftOpen, PanelRightOpen, Pin } from 'lucide-react'
import { cn } from '@/lib/utils'

const KEY = 'pa-pin:'
/** how long the pointer rests on a folded menu before it opens */
export const PEEK_DELAY = 800

export function readPinned(name: string): boolean {
  try { return localStorage.getItem(KEY + name) === '1' } catch { return false }
}

/** whether a menu is pinned open, and a setter that remembers it */
export function usePinned(name: string): [boolean, (pinned: boolean) => void] {
  const [pinned, set] = useState(() => readPinned(name))
  const change = useCallback((v: boolean) => {
    try { localStorage.setItem(KEY + name, v ? '1' : '0') } catch { /* private window: the choice lasts this page */ }
    set(v)
  }, [name])
  return [pinned, change]
}

/**
 * Opens a folded menu once the pointer has rested on it for `delay` ms (moving restarts the wait), and closes it a
 * moment after the pointer leaves.
 */
export function usePeek(delay = PEEK_DELAY) {
  const [peek, setPeek] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null } }
  useEffect(() => clear, [])
  const arm = () => { clear(); timer.current = setTimeout(() => setPeek(true), delay) }
  const open = useCallback(() => { clear(); setPeek(true) }, [])
  const close = useCallback(() => { clear(); setPeek(false) }, [])
  const handlers = {
    onMouseEnter: () => { if (peek) clear(); else arm() },
    onMouseMove: () => { if (!peek) arm() },
    onMouseLeave: () => { clear(); if (peek) timer.current = setTimeout(() => setPeek(false), 200) },
  }
  return { peek, open, close, handlers }
}

/** a click on a folded menu's empty space (not on one of its buttons or links) opens it */
export function clickedEmpty(e: { target: EventTarget }): boolean {
  return !(e.target as Element).closest('button, a, input, select, textarea, [role="button"]')
}

/** the pin on the edge of an opened menu, at its top: pinned, the menu stays open beside the page */
export function PinButton({ pinned, onToggle, label, side = 'left', className, testId }: { pinned: boolean; onToggle(): void; label: string; side?: 'left' | 'right'; className?: string; testId?: string }) {
  const text = pinned ? `Unpin ${label}` : `Pin ${label} open`
  return (
    <button
      type="button" onClick={onToggle} aria-pressed={pinned} aria-label={text} title={text} data-testid={testId}
      className={cn(
        'pa-pop absolute top-3 z-10 grid size-6 place-items-center rounded-full border border-border bg-background shadow-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40',
        side === 'left' ? '-right-3' : '-left-3',
        pinned ? 'text-primary' : 'text-muted-foreground',
        className,
      )}
    >
      <Pin className={cn('size-3.5 transition-transform duration-300 ease-fluid motion-reduce:transition-none', pinned ? 'fill-current' : 'rotate-45')} aria-hidden />
    </button>
  )
}

/**
 * A side pane inside a page; resting the pointer on it (or a click on its empty space) opens it over the page, and the
 * pin keeps it open beside the page. The pane's box widens and narrows with the menus' ease.
 *
 * children as a function (folded => ...): one layout, folded or open, that only widens: what shows in the thin pane
 * (icons) keeps its place as it opens, and the rest fades in beside it (the assistant's rail). Otherwise the folded pane
 * is a thin strip (an open button and optional icons) and the pane's own content is revealed as it widens, without
 * moving (the notes tree and graph).
 */
export function FoldPane({ name, label, side = 'left', width, strip, footer, className, box, testId, children }: {
  name: string; label: string; side?: 'left' | 'right'; width: string; strip?: ReactNode
  /** the pane's last line */
  footer?: ReactNode
  className?: string
  /** classes for the pane's own box (PA Studio floats it as a card) */
  box?: string
  testId?: string; children: ReactNode | ((folded: boolean) => ReactNode)
}) {
  const [pinned, setPinned] = usePinned(name)
  const { peek, open, close, handlers } = usePeek()
  const expanded = pinned || peek
  const unified = typeof children === 'function'
  const folded = unified ? 'w-14' : 'w-11'
  const left = side === 'left'
  // the content stays while the pane narrows, so it is clipped away rather than gone at once
  const [mounted, setMounted] = useState(expanded)
  useEffect(() => {
    if (expanded) { setMounted(true); return }
    const t = setTimeout(() => setMounted(false), 320)
    return () => clearTimeout(t)
  }, [expanded])
  const OpenIcon = left ? PanelLeftOpen : PanelRightOpen
  const ease = 'duration-300 ease-fluid motion-reduce:transition-none'
  return (
    <aside
      aria-label={label} data-testid={testId} data-folded={expanded ? 'false' : 'true'} data-pinned={pinned ? 'true' : 'false'}
      {...handlers}
      onFocus={(e) => { if (!expanded && (e.target as HTMLElement).matches(':focus-visible')) open() }}
      onBlur={(e) => { if (!pinned && !e.currentTarget.contains(e.relatedTarget as Node | null)) close() }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !pinned) close() }}
      onClick={(e) => { if (!expanded && clickedEmpty(e)) open() }}
      className={cn('relative z-20 flex shrink-0 flex-col transition-[width]', ease, pinned ? width : folded, !expanded && 'cursor-pointer', className)}
    >
      {/* the pane's box: as wide as the pane when pinned, over the page while it peeks */}
      <div className={cn('absolute inset-y-0 z-30 flex flex-col overflow-hidden bg-background transition-[width,box-shadow]', ease, left ? 'left-0 border-r border-border' : 'right-0 border-l border-border', expanded ? width : folded, peek && !pinned && 'shadow-xl', box)}>
        {unified ? (
          <>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children(!expanded)}</div>
            {footer && <div className={cn('shrink-0 overflow-hidden whitespace-nowrap border-t border-border px-1.5 py-1 transition-opacity', ease, !expanded && 'opacity-0')}>{footer}</div>}
          </>
        ) : (
          <>
            <div className={cn('absolute inset-y-0 flex w-11 flex-col items-center gap-1 py-2 transition-opacity', ease, left ? 'left-0' : 'right-0', expanded && 'pointer-events-none opacity-0')} inert={expanded}>
              <button
                type="button" onClick={open} aria-expanded={expanded} aria-label={`Show ${label.toLowerCase()}`} title={`Show ${label.toLowerCase()}`} data-testid={testId && `${testId}-fold`}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <OpenIcon className="size-4" aria-hidden />
              </button>
              {strip}
            </div>
            {(expanded || mounted) && (
              // laid out at the pane's full width and anchored to its side: widening reveals it, nothing slides
              <div className={cn('absolute inset-y-0 flex flex-col transition-opacity', ease, width, left ? 'left-0' : 'right-0', !expanded && 'pointer-events-none opacity-0')} inert={!expanded}>
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
                {footer && <div className="shrink-0 overflow-hidden border-t border-border px-1.5 py-1">{footer}</div>}
              </div>
            )}
          </>
        )}
      </div>
      {/* the pin rides the box's edge, outside its clipping */}
      <div className={cn('pointer-events-none absolute inset-y-0 z-40 transition-[width]', ease, left ? 'left-0' : 'right-0', expanded ? width : folded)}>
        {expanded && <PinButton pinned={pinned} onToggle={() => { if (pinned) open(); setPinned(!pinned) }} label={label.toLowerCase()} side={side} className="pointer-events-auto" testId={testId && `${testId}-pin`} />}
      </div>
    </aside>
  )
}
