/**
 * PA Studio: app templates and print templates on one page, a pill bar on top to pick which. Each pill is its own address
 * (#templates, #printtemplates), so a link or the back button lands on the right one; the menu lists one "Templates".
 * A print template's designer (#printtemplate-<id>) is its own full page, without the bar.
 */
import { LayoutTemplate, Printer, type LucideIcon } from 'lucide-react'
import { go, type Route } from '@/router'
import { cn } from '@/lib/utils'
import { TemplatesPage } from '@/templates/TemplatesPage'
import { PrintTemplatesPage } from '@/print/PrintTemplatesPage'
import { LiquidMark } from '../liquid'
import { appColor, appTint } from './appColors'

export type TemplatesTab = 'apps' | 'print'
const TABS: { key: TemplatesTab; label: string; icon: LucideIcon; route: Route; color: string }[] = [
  { key: 'apps', label: 'App templates', icon: LayoutTemplate, route: { page: 'templates' }, color: 'templates' },
  { key: 'print', label: 'Print templates', icon: Printer, route: { page: 'printtemplates' }, color: 'printtemplates' },
]

export function TemplatesHub({ tab }: { tab: TemplatesTab }) {
  const current = TABS.find((t) => t.key === tab)!
  return (
    <div className="mx-auto w-full max-w-6xl" data-testid="templates-hub">
      <div className="px-6 pt-6 max-sm:px-4 max-sm:pt-4">
        <div role="tablist" aria-label="Templates" className="relative inline-flex items-center gap-0.5 rounded-full border border-border bg-background p-1 shadow-sm">
          <LiquidMark selector='[role="tab"][aria-selected="true"]' selected={tab} axis="x" color={appTint(current.color, 18)} className="rounded-full" testId="templates-liquid" />
          {TABS.map((t) => {
            const on = t.key === tab
            return (
              <button
                key={t.key} type="button" role="tab" aria-selected={on} data-testid={`templates-tab-${t.key}`}
                onClick={() => { if (!on) go(t.route) }}
                className={cn(
                  'relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40',
                  on ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <t.icon className="size-4" style={{ color: appColor(t.color) }} aria-hidden />
                {t.label}
              </button>
            )
          })}
        </div>
      </div>
      {/* the page itself brings its own heading and padding */}
      <div role="tabpanel" aria-label={current.label} className="-mt-2">
        {tab === 'apps' ? <TemplatesPage /> : <PrintTemplatesPage />}
      </div>
    </div>
  )
}
