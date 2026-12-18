/**
 * The Marketplace (docs/dev/templates.md "Marketplace"): every PUBLISHED template ready to use, built in and the
 * person's own, as a card grid with search and a kind filter. Draft and inactive templates are managed on the
 * Templates page and never show here. Online templates from others come later; there are no payments.
 *
 * PA Studio (Appbuilder Personal) lists only the built-in templates of its allow-list (server/core/templates/routes.ts
 * PERSONAL_BUILTIN_TEMPLATES: the WhatsApp CRM); the server filters the catalogue, so the page asks for it as everywhere.
 */
import { useEffect, useMemo, useState } from 'react'
import { LayoutTemplate, Search, Store, type LucideIcon } from 'lucide-react'
import { usePlatform } from '@/platform'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Empty, PageHeader, useToast } from '@/portal/kit'
import { KIND_LABEL, type TemplateKind, type TemplateSummary } from './format'
import { OWN_KIND_LABEL, type OwnTemplate, type OwnTemplateKind } from './own'
import { fetchCatalogue, fetchOwnTemplates } from './api'
import { UseTemplateDialog } from './UseTemplateDialog'
import { UseOwnTemplateDialog } from './OwnTemplateDialogs'
import { KIND_ICON, OpenInStudioDialog } from './TemplatesPage'
import { useOnePerson } from '@/portal/personal/onePerson'

/** one card of the grid, built in or own */
interface Card { key: string; source: 'builtin' | 'mine'; kindLabel: string; name: string; description: string; contains: string[]; icon: LucideIcon; builtin?: TemplateSummary; own?: OwnTemplate }

const filterKey = (c: Card): string => c.kindLabel

export function MarketplacePage() {
  const { fail } = useToast()
  const mode = usePlatform((s) => s.mode)
  const onePerson = useOnePerson()
  const [builtin, setBuiltin] = useState<TemplateSummary[] | null>(null)
  const [mine, setMine] = useState<OwnTemplate[] | null>(null)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('all')
  const [useBuiltin, setUseBuiltin] = useState<string | null>(null)
  const [inStudio, setInStudio] = useState<TemplateSummary | null>(null)
  const [useOwn, setUseOwn] = useState<OwnTemplate | null>(null)
  useEffect(() => {
    if (mode !== 'server') return
    void fetchCatalogue().then(setBuiltin, (e) => { setBuiltin([]); fail(e) })
    void fetchOwnTemplates().then(setMine, () => setMine([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, onePerson])
  const cards = useMemo<Card[]>(() => [
    ...(mine ?? []).filter((t) => t.status === 'published').map((t): Card => ({ key: `own:${t.id}`, source: 'mine', kindLabel: OWN_KIND_LABEL[t.kind as OwnTemplateKind], name: t.name, description: t.description, contains: t.contains, icon: LayoutTemplate, own: t })),
    ...(builtin ?? []).filter((t) => (t.status ?? 'published') === 'published' && t.integrity !== 'damaged' && !t.tooNew)
      .map((t): Card => ({ key: `builtin:${t.id}`, source: 'builtin', kindLabel: KIND_LABEL[t.kind as TemplateKind], name: t.name, description: t.description, contains: t.contains, icon: KIND_ICON[t.kind], builtin: t })),
  ], [mine, builtin])
  const kinds = useMemo(() => [...new Set(cards.map(filterKey))].sort(), [cards])
  const shown = cards.filter((c) => (kind === 'all' || filterKey(c) === kind) && (!q.trim() || `${c.name} ${c.description} ${c.kindLabel} ${c.contains.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase())))
  if (mode !== 'server') return <Empty icon={Store} title="The Marketplace needs the server" description="Templates are used in an environment on the server; it is not available in the demo." />
  const use = (c: Card) => {
    if (c.own) setUseOwn(c.own)
    else if (c.builtin) (c.builtin.kind === 'component' || c.builtin.kind === 'screen' ? setInStudio(c.builtin) : setUseBuiltin(c.builtin.id))
  }
  return (
    <div className="grid grid-cols-1 gap-4 p-6 max-sm:p-3" data-testid="marketplace-page">
      <PageHeader title="Marketplace" icon={Store} subtitle={onePerson ? 'Ready-made apps and the templates you published, ready to use. Online templates from others are coming later.' : 'Templates ready to use: the built-in ones and the ones you published. Online templates from others are coming later.'} />
      <div className="flex flex-wrap items-center gap-2">
        {['all', ...kinds].map((k) => (
          <Button key={k} size="sm" variant={kind === k ? 'default' : 'outline'} onClick={() => setKind(k)} data-testid={`mkt-kind-${k}`}>{k === 'all' ? 'All' : k}</Button>
        ))}
        <div className="relative ml-auto w-72 max-sm:ml-0 max-sm:w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-8 pl-8" placeholder="Search the Marketplace" value={q} onChange={(e) => setQ(e.target.value)} data-testid="mkt-search" />
        </div>
      </div>
      {!builtin || !mine ? <div className="grid place-items-center py-10"><Spinner /></div> : cards.length === 0 ? (
        onePerson
          ? <Empty icon={Store} title="Online templates are coming later" description="Until then, the templates you publish on the Templates page show here." />
          : <Empty icon={Store} title="Nothing to use yet" description="Publish a template on the Templates page to see it here." />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="mkt-grid">
          {shown.length === 0 && <p className="text-sm text-muted-foreground">No template matches.</p>}
          {shown.map((c) => {
            const Icon = c.icon
            return (
              <div key={c.key} className="grid min-w-0 content-start gap-2 rounded-xl border border-border bg-card p-4" data-testid={`mkt-card-${c.key}`}>
                <div className="flex items-start gap-2">
                  <div className="grid size-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary"><Icon className="size-4" /></div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{c.name}</p>
                    <p className="text-xs text-muted-foreground">{c.kindLabel}</p>
                  </div>
                  <Badge variant="outline" className={cn(c.source === 'mine' && 'border-primary/40 text-primary')}>{c.source === 'mine' ? 'Mine' : 'Built in'}</Badge>
                </div>
                {c.description && <p className="line-clamp-3 text-sm text-muted-foreground">{c.description}</p>}
                {c.contains.length > 0 && <ul className="text-xs text-muted-foreground">{c.contains.slice(0, 3).map((x) => <li key={x} className="truncate">{x}</li>)}</ul>}
                <div className="mt-1 flex justify-end">
                  <Button size="sm" onClick={() => use(c)} data-testid={`mkt-use-${c.key}`}><LayoutTemplate /> Use</Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Online templates from other people are coming later.</p>
      <UseTemplateDialog open={!!useBuiltin} onOpenChange={(o) => !o && setUseBuiltin(null)} templateId={useBuiltin} onInstalled={() => undefined} />
      <OpenInStudioDialog template={inStudio} onClose={() => setInStudio(null)} />
      <UseOwnTemplateDialog template={useOwn} onClose={() => setUseOwn(null)} />
    </div>
  )
}
