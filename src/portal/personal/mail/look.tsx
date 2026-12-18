/**
 * The quiet palette of mailboxes and categories (server/core/mail/ddl.ts MAIL_COLORS), written out whole so Tailwind
 * keeps the classes: a dot, the thin bar on the left of a row, and a chip. The one accent of the page is `primary`.
 */
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Category, MailAccount } from './api'

export const PALETTE = {
  sky: { dot: 'bg-sky-500', bar: 'border-l-sky-500', chip: 'bg-sky-500/10 text-sky-700 dark:text-sky-300' },
  emerald: { dot: 'bg-emerald-500', bar: 'border-l-emerald-500', chip: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  amber: { dot: 'bg-amber-500', bar: 'border-l-amber-500', chip: 'bg-amber-500/10 text-amber-700 dark:text-amber-300' },
  violet: { dot: 'bg-violet-500', bar: 'border-l-violet-500', chip: 'bg-violet-500/10 text-violet-700 dark:text-violet-300' },
  rose: { dot: 'bg-rose-500', bar: 'border-l-rose-500', chip: 'bg-rose-500/10 text-rose-700 dark:text-rose-300' },
  teal: { dot: 'bg-teal-500', bar: 'border-l-teal-500', chip: 'bg-teal-500/10 text-teal-700 dark:text-teal-300' },
  orange: { dot: 'bg-orange-500', bar: 'border-l-orange-500', chip: 'bg-orange-500/10 text-orange-700 dark:text-orange-300' },
  indigo: { dot: 'bg-indigo-500', bar: 'border-l-indigo-500', chip: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300' },
} as const
export type PaletteKey = keyof typeof PALETTE
export const PALETTE_KEYS = Object.keys(PALETTE) as PaletteKey[]
export const paint = (c: string | undefined) => PALETTE[(c && c in PALETTE ? c : 'sky') as PaletteKey]
/** a mailbox's colour: the one chosen in Accounts, else one by its place in the list */
export const accountPaint = (accounts: MailAccount[], id: string) => {
  const i = accounts.findIndex((a) => a.id === id)
  return paint(accounts[i]?.color || PALETTE_KEYS[Math.max(0, i) % PALETTE_KEYS.length])
}
export const firstFreeColor = (accounts: MailAccount[]) => PALETTE_KEYS.find((k) => !accounts.some((a) => a.color === k)) ?? PALETTE_KEYS[accounts.length % PALETTE_KEYS.length]!

export function ColorDot({ color, className }: { color: string | undefined; className?: string }) {
  return <span className={cn('size-2 shrink-0 rounded-full', paint(color).dot, className)} aria-hidden />
}

export function CategoryChip({ c, onRemove }: { c: Category; onRemove?(): void }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-px text-[11px] font-medium', paint(c.color).chip)} data-testid="mail-category-chip">
      {c.name}
      {onRemove && <button type="button" className="-mr-0.5 rounded opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Remove ${c.name}`} onClick={onRemove}><X className="size-3" /></button>}
    </span>
  )
}

/** swatches of the palette; the chosen one has a ring */
export function ColorPicker({ value, onChange, label, testId }: { value: string; onChange(c: PaletteKey): void; label: string; testId: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={label} data-testid={testId}>
      {PALETTE_KEYS.map((k) => (
        <button
          key={k} type="button" role="radio" aria-checked={value === k} aria-label={k} title={k} onClick={() => onChange(k)} data-color={k}
          className={cn('size-5 rounded-full ring-offset-2 ring-offset-background transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none', PALETTE[k].dot, value === k ? 'ring-2 ring-foreground/60' : 'hover:ring-2 hover:ring-border')}
        />
      ))}
    </div>
  )
}
