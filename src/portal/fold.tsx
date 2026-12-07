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
 * A side pane inside a page. Folded it is a thin strip (an open button and optional icons); resting the pointer on it
 * opens the pane over the page, and the pin keeps it open beside the page.
 */
export function FoldPane({ name, label, side = 'left', width, strip, footer, className, testId, children }: {
  name: string; label: string; side?: 'left' | 'right'; width: string; strip?: ReactNode
  /** the pane's last line */
  footer?: ReactNode
  className?: string; testId?: string; children: ReactNode
}) {
  const [pinned, setPinned] = usePinned(name)
  const { peek, open, close, handlers } = usePeek()
  const expanded = pinned || peek
  const OpenIcon = side === 'left' ? PanelLeftOpen : PanelRightOpen
  return (
    <aside
      aria-label={label} data-testid={testId} data-folded={expanded ? 'false' : 'true'} data-pinned={pinned ? 'true' : 'false'}
      {...handlers}
      onKeyDown={(e) => { if (e.key === 'Escape' && !pinned) close() }}
      onClick={(e) => { if (!expanded && clickedEmpty(e)) open() }}
      className={cn('relative z-20 flex shrink-0 flex-col bg-background transition-[width] duration-300 ease-fluid motion-reduce:transition-none', side === 'left' ? 'border-r border-border' : 'border-l border-border', pinned ? width : 'w-11', !expanded && 'cursor-pointer', className)}
    >
      {!pinned && (
        <div className="flex flex-col items-center gap-1 py-2">
          <button
            type="button" onClick={open} aria-expanded={expanded} aria-label={`Show ${label.toLowerCase()}`} title={`Show ${label.toLowerCase()}`} data-testid={testId && `${testId}-fold`}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <OpenIcon className="size-4" aria-hidden />
          </button>
          {strip}
        </div>
      )}
      {expanded && (
        // the opened pane: over the page while it peeks, in the pane's own room once pinned
        <div className={cn('absolute inset-y-0 z-30 flex flex-col bg-background', width, side === 'left' ? 'left-0' : 'right-0', !pinned && cn('pa-peek shadow-xl', side === 'left' ? 'border-r border-border' : 'pa-peek-right border-l border-border'))}>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
          {footer && <div className="shrink-0 overflow-hidden border-t border-border px-1.5 py-1">{footer}</div>}
          <PinButton pinned={pinned} onToggle={() => { if (pinned) open(); setPinned(!pinned) }} label={label.toLowerCase()} side={side} testId={testId && `${testId}-pin`} />
        </div>
      )}
    </aside>
  )
}
