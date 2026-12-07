/**
 * PA Studio, AI first (docs/plan/ai-first-restructure.md, phase 2): what a tool read or changed, shown in the chat as a
 * small table, a card or a bar chart. Built only from the tool's own result (viewFor in platform/assistant-ui.ts), never
 * from the model's text, so what the person sees is what the app holds.
 */
import { BarChart3, ExternalLink, Table2, FileText } from 'lucide-react'
import type { View } from '@/platform/assistant-ui'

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

export function ViewBlock({ view }: { view: View }) {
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
    </section>
  )
}
