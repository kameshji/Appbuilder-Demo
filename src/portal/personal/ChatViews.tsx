/**
 * PA Studio, AI first (docs/plan/ai-first-restructure.md, phase 2): what a tool read or changed, shown in the chat as a
 * small table, a card or a bar chart. Built only from the tool's own result (viewFor in platform/assistant-ui.ts), never
 * from the model's text, so what the person sees is what the app holds.
 */
import { useState } from 'react'
import { BarChart3, ExternalLink, Table2, FileText, LayoutGrid, ListPlus, MessageCircle } from 'lucide-react'
import { platform } from '@/platform'
import { whatsappLink, type View } from '@/platform/assistant-ui'
import { Button } from '@/components/ui/button'
import { createAutoApp } from '@/autoapp/create'
import { errMsg, useToast } from '../kit'
import { openAppTab } from '../workspace'

const BOX = 'w-full max-w-2xl overflow-hidden rounded-lg border border-border bg-background text-sm'
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })

function Head({ icon: Icon, title, href, note }: { icon: typeof Table2; title: string; href?: string; note?: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      {note && <span className="shrink-0 text-[11px] text-muted-foreground">{note}</span>}
      {href && (
        <a href={href} className="inline-flex shrink-0 items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" data-testid="assistant-view-open">
          Open <ExternalLink className="size-3" aria-hidden />
        </a>
      )}
    </div>
  )
}

/** lists the assistant just made: their columns, and one click to make an app for them (the same generator as Today's kits) */
function ListsView({ view }: { view: Extract<View, { type: 'lists' }> }) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<string | null>(null)
  const make = async () => {
    setBusy(true)
    try {
      await platform.tables.refreshDefs?.()
      const known = new Set(platform.getState().tables.map((t) => t.name))
      const tables = view.lists.map((l) => l.table).filter((t) => known.has(t))
      if (!tables.length) throw new Error('These lists are not here any more.')
      const name = view.lists.length === 1 ? `${view.lists[0]!.title} app` : `${view.lists.slice(0, 3).map((l) => l.title).join(', ')} app`
      const { meta } = await createAutoApp({ name, device: 'desktop', width: 1280, height: 800, tables })
      setMade(meta.id)
      openAppTab(meta.id)
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={BOX} data-testid="assistant-view" data-view="lists">
      <Head icon={ListPlus} title={view.title} href="#tables" />
      <ul className="grid gap-1.5 px-3 py-2">
        {view.lists.map((l) => (
          <li key={l.table} className="text-xs" data-testid="assistant-view-list" data-table={l.table}>
            <span className="font-medium">{l.title}</span>
            <span className="text-muted-foreground">: {l.columns.join(', ')}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        {made
          ? <Button size="sm" variant="outline" onClick={() => openAppTab(made)} data-testid="assistant-open-app"><LayoutGrid /> Open the app</Button>
          : <Button size="sm" disabled={busy} onClick={() => void make()} data-testid="assistant-make-app"><LayoutGrid /> {busy ? 'Making the app...' : view.lists.length === 1 ? 'Make an app for it' : 'Make an app for them'}</Button>}
        <span className="text-[11px] text-muted-foreground">Or tell the assistant the first entries.</span>
      </div>
    </section>
  )
}

/** a WhatsApp message to send: the text, and the link that opens WhatsApp with it written (sending stays the person's tap) */
function ShareView({ view }: { view: Extract<View, { type: 'share' }> }) {
  return (
    <section className={`${BOX} max-w-md`} data-testid="assistant-view" data-view="share">
      <Head icon={MessageCircle} title={view.title} note={view.phone ? `+${view.phone}` : undefined} />
      <p className="whitespace-pre-wrap break-words px-3 py-2 text-sm" data-testid="assistant-share-text">{view.text}</p>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        <Button size="sm" asChild>
          <a href={whatsappLink(view.text, view.phone)} target="_blank" rel="noopener noreferrer" data-testid="assistant-share-whatsapp"><MessageCircle /> Open in WhatsApp</a>
        </Button>
        <span className="text-[11px] text-muted-foreground">{view.phone ? 'You send it from WhatsApp.' : 'Pick the chat in WhatsApp, then send.'}</span>
      </div>
    </section>
  )
}

export function ViewBlock({ view }: { view: View }) {
  if (view.type === 'lists') return <ListsView view={view} />
  if (view.type === 'share') return <ShareView view={view} />
  if (view.type === 'table') {
    return (
      <section className={BOX} data-testid="assistant-view" data-view="table">
        <Head icon={Table2} title={view.title} href={view.href} note={`${view.rows.length}${view.more ? '+' : ''} ${view.rows.length === 1 ? 'row' : 'rows'}`} />
        {view.rows.length === 0 ? <p className="px-3 py-2 text-xs text-muted-foreground">Nothing here yet.</p> : (
          <div className="max-h-80 overflow-auto">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-background">
                <tr>{view.columns.map((c, i) => <th key={i} scope="col" className="border-b border-border px-3 py-1.5 text-left font-medium text-muted-foreground">{c}</th>)}</tr>
              </thead>
              <tbody>
                {view.rows.map((r, i) => (
                  <tr key={i} className="border-b border-border/60 last:border-0">
                    {r.map((v, j) => <td key={j} className="max-w-56 truncate px-3 py-1.5" title={v}>{v || <span className="text-muted-foreground">-</span>}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {view.more && <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">Showing the first {view.rows.length}. Open the list to see all.</p>}
      </section>
    )
  }
  if (view.type === 'card') {
    return (
      <section className={`${BOX} max-w-md`} data-testid="assistant-view" data-view="card">
        <Head icon={FileText} title={view.title} href={view.href} />
        <dl className="grid gap-1 px-3 py-2">
          {view.fields.map(([k, v], i) => (
            <div key={i} className="grid grid-cols-[7rem_1fr] gap-2 text-xs">
              <dt className="truncate text-muted-foreground">{k}</dt>
              <dd className="min-w-0 whitespace-pre-wrap break-words">{v || <span className="text-muted-foreground">-</span>}</dd>
            </div>
          ))}
        </dl>
      </section>
    )
  }
  const top = Math.max(0, ...view.values)
  return (
    <section className={BOX} data-testid="assistant-view" data-view="chart">
      <Head icon={BarChart3} title={view.title} href={view.href} note={view.measure} />
      {view.labels.length === 0 ? <p className="px-3 py-2 text-xs text-muted-foreground">Nothing to count yet.</p> : (
        <ul className="grid gap-1.5 px-3 py-2" aria-label={`${view.title}: ${view.measure}`}>
          {view.labels.map((l, i) => {
            const v = view.values[i] ?? 0
            return (
              <li key={i} className="grid grid-cols-[minmax(5rem,9rem)_1fr_auto] items-center gap-2 text-xs">
                <span className="truncate text-muted-foreground" title={l}>{l}</span>
                <span className="h-2.5 overflow-hidden rounded-sm bg-muted" aria-hidden>
                  <span className="block h-full rounded-sm bg-primary/70" style={{ width: `${top > 0 ? Math.max(2, (Math.max(0, v) / top) * 100) : 0}%` }} />
                </span>
                <span className="tabular-nums">{fmt(v)}</span>
              </li>
            )
          })}
        </ul>
      )}
      {view.total !== undefined && view.labels.length > 1 && <p className="border-t border-border px-3 py-1.5 text-xs" data-testid="assistant-view-total">Total: <span className="font-medium tabular-nums">{fmt(view.total)}</span></p>}
    </section>
  )
}
