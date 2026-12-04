import { useEffect, useRef, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react'

export interface MenuItem { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean }

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = () => onClose()
    const key = (e: KeyboardEvent) => (e.key === 'Escape' || e.key === 'Tab') && onClose()
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', key)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', close)
    }
  }, [onClose])
  // focus the first action so the arrow keys work; give focus back on close
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const menu = ref.current
    menu?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    return () => {
      if (menu?.contains(document.activeElement) || document.activeElement === document.body) before?.focus?.({ preventScroll: true })
    }
  }, [])
  const onKeyDown = (e: RKeyboardEvent) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    if (!buttons.length) return
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const go = (n: number) => {
      e.preventDefault()
      buttons[(n + buttons.length) % buttons.length].focus()
    }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(-1)
  }
  const left = Math.max(4, Math.min(x, window.innerWidth - 190))
  const top = Math.max(4, Math.min(y, window.innerHeight - items.length * 30 - 16))
  return (
    <div
      ref={ref}
      role="menu"
      data-testid="context-menu"
      className="fixed z-[200] min-w-[170px] rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      style={{ left, top }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          disabled={it.disabled}
          onClick={() => {
            onClose()
            it.onSelect()
          }}
          className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground disabled:opacity-40 ${it.danger ? 'text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive' : ''}`}
        >
          <span className="size-3.5 shrink-0 [&_svg]:size-3.5">{it.icon}</span>
          {it.label}
        </button>
      ))}
    </div>
  )
}
