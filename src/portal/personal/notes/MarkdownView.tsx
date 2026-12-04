/**
 * The reading view of a note (PA Studio Notes): the markdown read by src/notes/markdown.ts, built as elements (never
 * HTML from text). `[[links]]` open the note they name (a missing one is shown fainter and is made when opened); task
 * boxes can be ticked; images are the note's own files.
 */
import { Fragment, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { headingSlug, parseMarkdown, type Block, type Inline } from '@/notes/markdown'

export interface MarkdownViewProps {
  md: string
  /** whether a link names an existing note */
  exists(target: string): boolean
  onLink(target: string, heading: string | null): void
  onToggleTask?(line: number): void
  imageUrl(att: string): string
  className?: string
}

export function MarkdownView(p: MarkdownViewProps) {
  return <div className={cn('note-md space-y-3 text-[15px] leading-7 text-foreground', p.className)} data-testid="note-reading">{blocks(parseMarkdown(p.md), p)}</div>
}

function blocks(list: Block[], p: MarkdownViewProps): ReactNode {
  return list.map((b, i) => <Fragment key={i}>{block(b, p)}</Fragment>)
}

const H = ['text-2xl', 'text-xl', 'text-lg', 'text-base', 'text-base', 'text-sm']

function block(b: Block, p: MarkdownViewProps): ReactNode {
  switch (b.k) {
    case 'h': {
      const Tag = `h${Math.min(b.level, 6)}` as 'h1'
      return <Tag id={`h-${headingSlug(b.text)}`} data-heading={b.text} className={cn('font-semibold tracking-tight', H[b.level - 1], b.level <= 2 ? 'pt-2' : 'pt-1')}>{inline(b.kids, p)}</Tag>
    }
    case 'p': return <p className="break-words">{inline(b.kids, p)}</p>
    case 'hr': return <hr className="border-border" />
    case 'code': return <pre className="overflow-x-auto rounded-md border border-border bg-muted/60 p-3 font-mono text-[13px] leading-6"><code>{b.text}</code></pre>
    case 'quote': return <blockquote className="space-y-2 border-l-2 border-border pl-3 text-muted-foreground">{blocks(b.blocks, p)}</blockquote>
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead><tr>{b.head.map((c, i) => <th key={i} className="border border-border bg-muted/50 px-2 py-1 text-left font-medium">{inline(c, p)}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="border border-border px-2 py-1 align-top">{inline(c, p)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )
    case 'list': {
      const Tag = b.ordered ? 'ol' : 'ul'
      const tasks = b.items.some((i) => i.task !== null)
      return (
        <Tag start={b.ordered && b.start !== 1 ? b.start : undefined} className={cn('space-y-1 pl-6', b.ordered ? 'list-decimal' : tasks ? 'list-none pl-1' : 'list-disc', 'marker:text-muted-foreground')}>
          {b.items.map((it, i) => (
            <li key={i} className={cn(it.task !== null && 'flex items-start gap-2')}>
              {it.task !== null && (
                <input
                  type="checkbox" checked={it.task} disabled={!p.onToggleTask} onChange={() => p.onToggleTask?.(it.line)}
                  className="mt-[7px] size-4 shrink-0 accent-primary" aria-label={it.task ? 'Done: clear' : 'Not done: tick'} data-testid="note-task"
                />
              )}
              <div className={cn('min-w-0 flex-1', it.task && 'text-muted-foreground line-through decoration-muted-foreground/60')}>
                {inline(it.kids, p)}
                {it.sub.length > 0 && <div className="mt-1 space-y-1">{blocks(it.sub, p)}</div>}
              </div>
            </li>
          ))}
        </Tag>
      )
    }
  }
}

function inline(list: Inline[], p: MarkdownViewProps): ReactNode {
  return list.map((x, i) => {
    switch (x.k) {
      case 'text': return <Fragment key={i}>{x.v}</Fragment>
      case 'br': return <br key={i} />
      case 'b': return <strong key={i} className="font-semibold">{inline(x.kids, p)}</strong>
      case 'i': return <em key={i}>{inline(x.kids, p)}</em>
      case 's': return <s key={i}>{inline(x.kids, p)}</s>
      case 'mark': return <mark key={i} className="rounded-sm bg-amber-100 px-0.5 text-foreground dark:bg-amber-400/25">{inline(x.kids, p)}</mark>
      case 'code': return <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.88em]">{x.v}</code>
      case 'link': return <a key={i} href={x.href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 hover:decoration-2">{inline(x.kids, p)}</a>
      case 'img': {
        const src = p.imageUrl(x.att)
        return src ? <img key={i} src={src} alt={x.alt} className="my-1 inline-block max-h-96 max-w-full rounded-md border border-border" /> : <span key={i} className="text-muted-foreground">[{x.alt || 'image'}]</span>
      }
      case 'wiki': {
        const there = p.exists(x.target)
        return (
          <a
            key={i} href="#" role="link" data-testid="note-wikilink" data-target={x.target} data-missing={there ? undefined : 'true'}
            title={there ? `Open ${x.target}` : `${x.target} does not exist yet: open to make it`}
            onClick={(e) => { e.preventDefault(); p.onLink(x.target, x.heading) }}
            className={cn('underline-offset-2', there ? 'text-primary hover:underline' : 'text-muted-foreground underline decoration-dashed hover:text-foreground')}
          >{x.label}</a>
        )
      }
    }
  })
}
