/**
 * The "rich" answer (src/platform/assistant-answer.ts): a board of formatted text, not a card. Headings, paragraphs,
 * lists, checklists, tables, facts, figures, notes, quotes and code, each in the chat's look (accent colour, density).
 * The same blocks show while the answer is still coming in.
 */
import { createContext, useContext, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CornerDownRight, CheckCircle2, ChevronRight, Circle, Info, Lightbulb, OctagonAlert, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { inlineMd } from '@/platform/assistant-ui'
import type { AnswerDoc, ListItem, RichBlock, Tone } from '@/platform/assistant-answer'
import { Inlines } from '../ChatElements'

const T = ({ s }: { s: string }) => <Inlines c={inlineMd(s)} />

/** a cell that reads as an amount or a count is set right, in even digits */
const NUMERIC = /^\s*[-+]?(?:[₹$€£]\s?)?[\d,.]+\s*(?:%|[kKmMlL]|cr|lakh)?\s*$/

const CALLOUT: Record<Tone, { icon: typeof Info; box: string; icon2: string }> = {
  info: { icon: Info, box: 'border-[var(--pa-accent-soft-2)] bg-[var(--pa-accent-soft)]', icon2: 'text-[var(--pa-accent-ink)]' },
  success: { icon: Lightbulb, box: 'border-emerald-500/25 bg-emerald-500/10', icon2: 'text-emerald-700 dark:text-emerald-300' },
  warning: { icon: AlertTriangle, box: 'border-amber-500/30 bg-amber-500/10', icon2: 'text-amber-700 dark:text-amber-300' },
  danger: { icon: OctagonAlert, box: 'border-red-500/25 bg-red-500/10', icon2: 'text-red-700 dark:text-red-300' },
}

function List({ items, ordered }: { items: ListItem[]; ordered: boolean }) {
  const L = ordered ? 'ol' : 'ul'
  return (
    <L className={cn('space-y-1 pl-5 marker:text-[var(--pa-accent)]', ordered ? 'list-decimal marker:font-semibold' : 'list-disc')}>
      {items.map((it, i) => (
        <li key={i} className="break-words pl-0.5">
          <T s={it.text} />
          {it.items?.length ? <ul className="mt-1 list-[circle] space-y-0.5 pl-5 text-[0.95em] text-foreground/85 marker:text-muted-foreground">{it.items.map((x, j) => <li key={j} className="break-words"><T s={x} /></li>)}</ul> : null}
        </li>
      ))}
    </L>
  )
}

function Block({ b }: { b: RichBlock }) {
  switch (b.type) {
    case 'heading': {
      const H = b.level === 1 ? 'h2' : b.level === 2 ? 'h3' : 'h4'
      return <H className={cn('font-semibold tracking-tight text-foreground', b.level === 1 ? 'pt-1 text-xl' : b.level === 2 ? 'pt-1 text-[17px]' : 'text-[15px]')} data-block="heading"><T s={b.text} /></H>
    }
    case 'paragraph':
      return <p className="whitespace-pre-line break-words" data-block="paragraph"><T s={b.text} /></p>
    case 'bullets':
    case 'numbered':
      return <div data-block={b.type}><List items={b.items} ordered={b.type === 'numbered'} /></div>
    case 'checklist':
      return (
        <ul className="space-y-1" data-block="checklist">
          {b.items.map((it, i) => (
            <li key={i} className="flex items-start gap-2">
              {it.done ? <CheckCircle2 className="mt-[3px] size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Done" /> : <Circle className="mt-[3px] size-4 shrink-0 text-muted-foreground" aria-label="To do" />}
              <span className={cn('break-words', it.done && 'text-muted-foreground line-through')}><T s={it.text} /></span>
            </li>
          ))}
        </ul>
      )
    case 'table':
      return <TableBlock b={b} />
    case 'facts':
      return (
        <dl className="grid grid-cols-[minmax(6rem,max-content)_1fr] gap-x-4 gap-y-1.5" data-block="facts">
          {b.items.map((it, i) => (
            <div key={i} className="contents">
              <dt className="text-[13px] text-muted-foreground"><T s={it.label} /></dt>
              <dd className="min-w-0 break-words"><T s={it.value} /></dd>
            </div>
          ))}
        </dl>
      )
    case 'stats':
      return (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-2" data-block="stats">
          {b.items.map((it, i) => (
            <div key={i} className="rounded-2xl border border-[var(--pa-accent-soft-2)] bg-[var(--pa-accent-soft)] px-3.5 py-2.5">
              <p className="text-xs text-muted-foreground">{it.label}</p>
              <p className="text-xl font-semibold tabular-nums tracking-tight text-[var(--pa-accent-ink)]">{it.value}</p>
              {(it.change || it.note) && (
                <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  {it.change && (
                    <span className={cn('inline-flex items-center gap-0.5 rounded-full px-1.5 py-px font-semibold tabular-nums', it.good === false ? 'bg-red-500/12 text-red-700 dark:text-red-300' : it.good ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-foreground/80')} data-testid="assistant-stat-change" data-good={it.good}>
                      {/^\s*[-−↓]/.test(it.change) ? <ArrowDownRight className="size-3" aria-hidden /> : <ArrowUpRight className="size-3" aria-hidden />}{it.change.replace(/^\s*[↑↓]\s*/, '')}
                    </span>
                  )}
                  {it.note}
                </p>
              )}
            </div>
          ))}
        </div>
      )
    case 'callout': {
      const c = CALLOUT[b.tone]
      const Icon = c.icon
      return (
        <div className={cn('flex gap-2.5 rounded-2xl border px-3.5 py-2.5', c.box)} role={b.tone === 'danger' || b.tone === 'warning' ? 'note' : undefined} data-block="callout" data-tone={b.tone}>
          <Icon className={cn('mt-[3px] size-4 shrink-0', c.icon2)} aria-hidden />
          <div className="min-w-0 space-y-0.5">
            {b.title && <p className="font-semibold"><T s={b.title} /></p>}
            {b.text && <p className="break-words"><T s={b.text} /></p>}
          </div>
        </div>
      )
    }
    case 'quote':
      return (
        <blockquote className="border-l-[3px] border-[var(--pa-accent)] pl-3.5 italic text-foreground/85" data-block="quote">
          <T s={b.text} />
          {b.by && <footer className="mt-0.5 text-xs not-italic text-muted-foreground">{b.by}</footer>}
        </blockquote>
      )
    case 'code':
      return <pre className="overflow-x-auto rounded-2xl bg-muted/60 p-3 font-mono text-[12px] leading-relaxed" data-block="code" data-language={b.language}><code>{b.text}</code></pre>
    case 'divider':
      return <hr className="border-border/70" data-block="divider" />
    case 'actions':
      return <ActionsBlock items={b.items} />
  }
}

function Table({ b, rows }: { b: Extract<RichBlock, { type: 'table' }>; rows: string[][] }) {
  const numeric = b.columns.map((_, c) => b.rows.length > 0 && b.rows.every((r) => !r[c] || NUMERIC.test(r[c]!)))
  return (
    <div className="overflow-x-auto rounded-2xl border border-border/70 bg-card/60">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
            {b.columns.map((c, i) => <th key={i} scope="col" className={cn('px-3 py-2 font-medium', numeric[i] && 'text-right')}><T s={c} /></th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-border/60">
              {b.columns.map((_, c) => <td key={c} className={cn('px-3 py-1.5 align-top', numeric[c] && 'text-right tabular-nums', c === 0 && 'font-medium')}><T s={r[c] ?? ''} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** a table; with show, only its first rows, and "See all" opens every row in a window with a search */
function TableBlock({ b }: { b: Extract<RichBlock, { type: 'table' }> }) {
  const [all, setAll] = useState(false)
  const [q, setQ] = useState('')
  const top = b.show ? b.rows.slice(0, b.show) : b.rows
  const found = q.trim() ? b.rows.filter((r) => r.some((c) => c.toLowerCase().includes(q.trim().toLowerCase()))) : b.rows
  return (
    <figure className="space-y-1.5" data-block="table" data-show={b.show}>
      {b.caption && <figcaption className="text-xs font-medium text-muted-foreground"><T s={b.caption} /></figcaption>}
      <Table b={b} rows={top} />
      {b.show && (
        <button type="button" onClick={() => setAll(true)} data-testid="assistant-table-all"
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[13px] font-medium text-[var(--pa-accent-ink)] outline-none hover:bg-[var(--pa-accent-soft)] focus-visible:ring-2 focus-visible:ring-ring/40">
          See all {b.rows.length}<ChevronRight className="size-3.5" aria-hidden />
        </button>
      )}
      {all && (
        <Dialog open onOpenChange={(o) => { if (!o) { setAll(false); setQ('') } }}>
          <DialogContent className="grid max-h-[85vh] w-[min(52rem,calc(100vw-2rem))] max-w-none grid-rows-[auto_auto_1fr] gap-3 rounded-[24px] sm:max-w-none" data-testid="assistant-table-dialog">
            <DialogTitle>{b.caption ? plain(b.caption) : `All ${b.rows.length}`}</DialogTitle>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search the rows" className="h-9 rounded-full pl-9" />
            </div>
            <div className="min-h-0 overflow-y-auto">
              {found.length ? <Table b={b} rows={found} /> : <p className="py-6 text-center text-sm text-muted-foreground">No row has that.</p>}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </figure>
  )
}

const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1')

/**
 * Who sends a next step as the person's message: the chat page, for its latest answer only (an older answer's buttons,
 * and the chat look's preview, show them but do nothing).
 */
export const SayContext = createContext<((text: string) => void) | null>(null)

function ActionsBlock({ items }: { items: { label: string; say: string }[] }) {
  const say = useContext(SayContext)
  return (
    <div className="flex flex-wrap gap-2 pt-0.5" data-block="actions">
      {items.map((it, i) => (
        <button key={i} type="button" disabled={!say} onClick={() => say?.(it.say)} title={it.say !== it.label ? it.say : undefined}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[var(--pa-accent-soft-2)] bg-card/85 px-4 py-1.5 text-sm font-medium text-[var(--pa-accent-ink)] backdrop-blur transition-[background-color,transform] hover:bg-[var(--pa-accent-soft)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-60 disabled:hover:bg-card/85"
          data-testid="assistant-action">
          <CornerDownRight className="size-3.5" aria-hidden />{it.label}
        </button>
      ))}
    </div>
  )
}

export function RichAnswer({ doc }: { doc: AnswerDoc }) {
  return (
    <div className="space-y-3" data-testid="assistant-rich" data-ui={doc.ui}>
      {doc.blocks.map((b, i) => <Block key={i} b={b} />)}
    </div>
  )
}
