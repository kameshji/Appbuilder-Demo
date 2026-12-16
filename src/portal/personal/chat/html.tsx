/**
 * Answers written in simple HTML: read with the browser's parser (DOMParser, which never runs scripts or loads
 * anything), then rebuilt as React elements from a short allow-list. Every attribute is dropped except a link's
 * address, and a link is kept only when it goes to a help topic of this app or to an http(s) page (linkKind). An element
 * not on the list keeps its text and loses its tag. A half-written answer (while it streams in) reads fine: the parser
 * closes what is open.
 */
import type { ReactNode } from 'react'
import { linkKind } from '@/platform/assistant-ui'
import { LinkChip } from '../ChatElements'

const BLOCK_CLASS: Record<string, string> = {
  p: 'break-words',
  h2: 'pt-1 text-base font-semibold tracking-tight',
  h3: 'pt-1 text-[15px] font-semibold tracking-tight',
  h4: 'font-semibold',
  ul: 'list-disc space-y-0.5 pl-5',
  ol: 'list-decimal space-y-0.5 pl-5',
  li: 'break-words',
  blockquote: 'border-l-2 border-[var(--pa-accent-soft-2)] pl-3 text-muted-foreground',
  pre: 'overflow-x-auto rounded-xl bg-muted/60 p-3 font-mono text-[12px]',
  table: 'w-full border-collapse text-xs',
  thead: '',
  tbody: '',
  tr: 'border-b border-border/60 last:border-0',
  th: 'px-1.5 py-1 text-left font-medium text-muted-foreground',
  td: 'px-1.5 py-1 tabular-nums',
  hr: 'my-2 border-border',
}
const INLINE_CLASS: Record<string, string> = {
  strong: 'font-semibold', b: 'font-semibold', em: '', i: '', u: 'underline underline-offset-2', s: 'line-through',
  code: 'rounded bg-muted px-1 font-mono text-[12px]', mark: 'rounded bg-[var(--pa-accent-soft)] px-0.5 text-[var(--pa-accent-ink)]',
  small: 'text-xs text-muted-foreground', kbd: 'rounded border border-border bg-muted px-1 font-mono text-[11px]', span: '', sub: '', sup: '',
}
const TAG_OF: Record<string, string> = { b: 'strong', i: 'em', h1: 'h2', h5: 'h4', h6: 'h4' }
const ALLOWED_HTML = /<\/?(p|br|strong|b|em|i|u|s|code|pre|ul|ol|li|h[1-6]|blockquote|table|thead|tbody|tr|th|td|a|hr|span|mark|small|kbd|sub|sup)\b[^>]*>/i

/** an answer that is HTML (it has at least one tag of the list), not markdown */
export function looksHtml(text: string): boolean {
  return ALLOWED_HTML.test(text)
}

function build(node: Node, key: string): ReactNode {
  if (node.nodeType === 3) return node.textContent
  if (node.nodeType !== 1) return null
  const el = node as Element
  let tag = el.tagName.toLowerCase()
  const kids = () => Array.from(el.childNodes, (c, i) => build(c, `${key}.${i}`))
  if (tag === 'script' || tag === 'style' || tag === 'template' || tag === 'iframe' || tag === 'object' || tag === 'svg' || tag === 'math') return null
  if (tag === 'br') return <br key={key} />
  if (tag === 'a') {
    const href = el.getAttribute('href') ?? ''
    const kind = linkKind(href)
    return kind ? <LinkChip key={key} href={href.trim()} kind={kind}>{el.textContent || href}</LinkChip> : <span key={key}>{kids()}</span>
  }
  tag = TAG_OF[tag] ?? tag
  if (tag === 'table') {
    return <div key={key} className="overflow-x-auto"><table className={BLOCK_CLASS.table} data-testid="assistant-html-table">{kids()}</table></div>
  }
  if (tag === 'hr') return <hr key={key} className={BLOCK_CLASS.hr} />
  if (tag in BLOCK_CLASS || tag in INLINE_CLASS) {
    const Tag = tag as 'p'
    const cls = BLOCK_CLASS[tag] ?? INLINE_CLASS[tag]
    return <Tag key={key} className={cls || undefined}>{kids()}</Tag>
  }
  // a tag not on the list: its text stays
  return <span key={key}>{kids()}</span>
}

export function HtmlAnswer({ html }: { html: string }) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  return <div className="space-y-2 [&_li>p]:inline" data-testid="assistant-html">{Array.from(doc.body.childNodes, (n, i) => build(n, String(i)))}</div>
}
