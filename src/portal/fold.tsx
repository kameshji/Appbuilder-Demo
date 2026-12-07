/**
 * Menus that fold: the main menu (to a rail of icons) and the side panes inside pages (the assistant's rail, the notes
 * tree and graph). The choice is kept on this device per menu, so a person who likes more room keeps it.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { cn } from '@/lib/utils'

const KEY = 'pa-fold:'

export function readFold(name: string): boolean {
  try { return localStorage.getItem(KEY + name) === '1' } catch { return false }
}
function saveFold(name: string, folded: boolean): void {
  try { localStorage.setItem(KEY + name, folded ? '1' : '0') } catch { /* private window: the choice lasts this page */ }
}

/** whether a menu is folded, and a setter that remembers it */
export function useFold(name: string): [boolean, (folded: boolean) => void] {
  const [folded, set] = useState(() => readFold(name))
  const change = useCallback((v: boolean) => { saveFold(name, v); set(v) }, [name])
  return [folded, change]
}

/** the button that folds or opens a menu; side: where the menu is */
export function FoldButton({ folded, onToggle, label, side = 'left', className, testId }: { folded: boolean; onToggle(): void; label: string; side?: 'left' | 'right'; className?: string; testId?: string }) {
  const Icon = side === 'left' ? (folded ? PanelLeftOpen : PanelLeftClose) : (folded ? PanelRightOpen : PanelRightClose)
  const text = folded ? `Show ${label}` : `Hide ${label}`
  return (
    <button
      type="button" onClick={onToggle} aria-expanded={!folded} aria-label={text} title={text} data-testid={testId}
      className={cn('inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40', className)}
    >
      <Icon className="size-4" aria-hidden />
    </button>
  )
}

/**
 * A side pane inside a page that folds to a thin strip (its open button, and optional icons under it). The width
 * moves, so the page beside it slides rather than jumps.
 */
export function FoldPane({ name, label, side = 'left', width, strip, footer, className, testId, children }: {
  name: string; label: string; side?: 'left' | 'right'; width: string; strip?: ReactNode
  /** shown in the pane's last line, beside the button that folds it */
  footer?: ReactNode
  className?: string; testId?: string; children: ReactNode
}) {
  const [folded, setFolded] = useFold(name)
  return (
    <aside
      aria-label={label} data-testid={testId} data-folded={folded ? 'true' : 'false'}
      className={cn('relative flex shrink-0 flex-col overflow-hidden bg-background transition-[width] duration-200 ease-out motion-reduce:transition-none', side === 'left' ? 'border-r border-border' : 'border-l border-border', folded ? 'w-11' : width, className)}
    >
      {folded ? (
        <div className="flex flex-col items-center gap-1 py-2">
          <FoldButton folded onToggle={() => setFolded(false)} label={label.toLowerCase()} side={side} testId={testId && `${testId}-fold`} />
          {strip}
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
          <div className={cn('flex shrink-0 items-center gap-2 border-t border-border px-1.5 py-1', side === 'right' && 'flex-row-reverse')}>
            <div className="min-w-0 flex-1">{footer}</div>
            <FoldButton folded={false} onToggle={() => setFolded(true)} label={label.toLowerCase()} side={side} testId={testId && `${testId}-fold`} />
          </div>
        </>
      )}
    </aside>
  )
}
