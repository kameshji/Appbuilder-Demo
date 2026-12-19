/**
 * A person's app as a small tile on a phone (My apps and Today below 640 px; docs/plan/pa-phone-ui-redesign.md): a
 * round line icon in the colour of the page it is most like (appGlyph.ts), the name, when it last changed, and a round
 * play button that runs it. A tap anywhere on the tile runs it too.
 */
import { AppWindow, CalendarDays, Coins, ListChecks, NotebookPen, Package, Play, ReceiptText, Store, UsersRound, type LucideIcon } from 'lucide-react'
import type { AppMeta } from '@/platform'
import { cn } from '@/lib/utils'
import { fmtRelative } from '../kit'
import { openAppTab } from '../workspace'
import { appColor, appTint } from './appColors'
import { GLYPH_COLOR, glyphOf, type GlyphKind } from './appGlyph'

const GLYPH_ICON: Record<GlyphKind, LucideIcon> = {
  bill: ReceiptText, stock: Package, money: Coins, people: UsersRound, calendar: CalendarDays, tasks: ListChecks, shop: Store, notes: NotebookPen, app: AppWindow,
}

export function AppGlyph({ name, className }: { name: string; className?: string }) {
  const kind = glyphOf(name)
  const Icon = GLYPH_ICON[kind]
  const key = GLYPH_COLOR[kind]
  return (
    <span aria-hidden className={cn('grid size-10 shrink-0 place-items-center rounded-[14px]', className)} style={{ background: appTint(key, 16), color: appColor(key) }}>
      <Icon className="size-5" strokeWidth={1.9} />
    </span>
  )
}

/** `compact`: the narrower tile of Today's sideways row */
export function PhoneAppTile({ app, compact, testId }: { app: AppMeta; compact?: boolean; testId?: string }) {
  return (
    <div className={cn('relative flex flex-col rounded-2xl border border-border bg-card p-3 transition-colors active:bg-muted/60', compact ? 'w-[132px] shrink-0' : 'min-w-0')} data-testid={testId ?? `phone-app-${app.id}`}>
      {/* the whole tile runs the app; the play button says so */}
      <button type="button" onClick={() => openAppTab(app.id)} aria-label={`Run ${app.name}`} className="absolute inset-0 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
      <div className="pointer-events-none flex items-start justify-between">
        <AppGlyph name={app.name} />
        <span className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_6px_14px_-8px_oklch(0.45_0.2_280/0.9)]" data-testid={`phone-app-play-${app.id}`}>
          <Play className="ml-0.5 size-3.5 fill-current" aria-hidden />
        </span>
      </div>
      <div className="pointer-events-none mt-3 min-w-0">
        <div className="line-clamp-2 text-[13.5px] font-medium leading-snug">{app.name}</div>
        <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{fmtRelative(app.modifiedOn)}</div>
      </div>
    </div>
  )
}
