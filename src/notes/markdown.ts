/**
 * The markdown of a note, read into blocks and inline pieces for the reading view (docs/dev/notes.md). The page builds
 * elements from these (never HTML from text). What is read: headings, paragraphs (a single new line is a line break,
 * as in Obsidian), lists and task lists (nested by indent), quotes, fenced code, rules, pipe tables; inline bold,
 * italic, strike, ==highlight==, code, links (http, https, mailto only), bare web addresses, `[[links]]` and images of
 * the note's own files (`![name](att:att_...)`).
 */
import { splitLink } from './vault.ts'

export type Inline =
  | { k: 'text'; v: string }
  | { k: 'br' }
  | { k: 'b' | 'i' | 's' | 'mark'; kids: Inline[] }
  | { k: 'code'; v: string }
  | { k: 'link'; href: string; kids: Inline[] }
  | { k: 'wiki'; target: string; heading: string | null; label: string; embed: boolean }
  | { k: 'img'; att: string; alt: string }

export interface ListItem { line: number; task: boolean | null; kids: Inline[]; sub: Block[] }
export type Block =
  | { k: 'h'; level: number; kids: Inline[]; text: string }
  | { k: 'p'; kids: Inline[] }
  | { k: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { k: 'quote'; blocks: Block[] }
  | { k: 'code'; lang: string; text: string }
  | { k: 'hr' }
  | { k: 'table'; head: Inline[][]; rows: Inline[][][] }

const SAFE_HREF = /^(https?:\/\/|mailto:)/i
const ATT = /^att:(att_[A-Za-z0-9_-]{1,64})$/

/* ------------------------------------------------------------------ inline */

/** inline markdown of one line (or several joined by new lines: those become line breaks) */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = []
  let text = ''
  const push = (x: Inline) => {
    if (text) out.push({ k: 'text', v: text })
    text = ''
    out.push(x)
  }
  let i = 0
  while (i < src.length) {
    const rest = src.slice(i)
    const c = src[i]
    let m: RegExpExecArray | null
    if (c === '\n') { push({ k: 'br' }); i++; continue }
    if (c === '\\' && i + 1 < src.length && /[\\`*_~=[\]()!#|-]/.test(src[i + 1])) { text += src[i + 1]; i += 2; continue }
    if (c === '`' && (m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest))) { push({ k: 'code', v: m[2] }); i += m[0].length; continue }
    if ((c === '[' || c === '!') && (m = /^(!?)\[\[([^[\]\n]+?)\]\]/.exec(rest))) {
      const l = splitLink(m[2])
      if (l.target) {
        push({ k: 'wiki', target: l.target, heading: l.heading, label: l.alias ?? (l.heading ? `${l.target} › ${l.heading}` : l.target), embed: m[1] === '!' })
        i += m[0].length
        continue
      }
    }
    if (c === '!' && (m = /^!\[([^\]\n]*)\]\(([^)\s]+)\)/.exec(rest))) {
      const att = ATT.exec(m[2])
      if (att) { push({ k: 'img', att: att[1], alt: m[1] }); i += m[0].length; continue }
    }
    if (c === '[' && (m = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(rest))) {
      if (SAFE_HREF.test(m[2])) push({ k: 'link', href: m[2], kids: parseInline(m[1]) })
      else push({ k: 'text', v: m[1] })
      i += m[0].length
      continue
    }
    if ((c === 'h' || c === 'H') && (!i || /[\s(]/.test(src[i - 1])) && (m = /^https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/i.exec(rest))) {
      push({ k: 'link', href: m[0], kids: [{ k: 'text', v: m[0] }] })
      i += m[0].length
      continue
    }
    const pair = (mark: string, kind: 'b' | 'i' | 's' | 'mark'): boolean => {
      if (!rest.startsWith(mark)) return false
      const end = rest.indexOf(mark, mark.length + 1)
      if (end < 0) return false
      const inner = rest.slice(mark.length, end)
      if (!inner.trim() || /^\s|\s$/.test(inner)) return false
      // "_" inside a word (snake_case) is text
      if (mark === '_' && ((i > 0 && /\w/.test(src[i - 1])) || /\w/.test(rest[end + 1] ?? ''))) return false
      push({ k: kind, kids: parseInline(inner) })
      i += end + mark.length
      return true
    }
    if (pair('**', 'b') || pair('__', 'b') || pair('~~', 's') || pair('==', 'mark') || pair('*', 'i') || pair('_', 'i')) continue
    text += c
    i++
  }
  if (text) out.push({ k: 'text', v: text })
  return out
}

/* ------------------------------------------------------------------ blocks */

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+-]*)/
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const ITEM = /^(\s*)([-*+]|(\d{1,9})[.)])\s+(\[( |x|X)\]\s+)?(.*)$/
const QUOTE = /^\s{0,3}>\s?(.*)$/
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

const cells = (line: string): string[] => {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
}

const indentOf = (s: string) => s.replace(/\t/g, '    ').length

/** the blocks of a markdown text; `offset` is the line number of its first line (task lines are found by it) */
export function parseMarkdown(md: string, offset = 0): Block[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    let m: RegExpExecArray | null
    if ((m = FENCE.exec(line))) {
      const mark = m[1]
      const body: string[] = []
      i++
      while (i < lines.length && !(lines[i].trim().startsWith(mark[0].repeat(mark.length)) && FENCE.exec(lines[i])?.[1][0] === mark[0])) body.push(lines[i++])
      i++
      out.push({ k: 'code', lang: m[2] ?? '', text: body.join('\n') })
      continue
    }
    if ((m = HEADING.exec(line))) { out.push({ k: 'h', level: m[1].length, kids: parseInline(m[2]), text: m[2] }); i++; continue }
    if (HR.test(line)) { out.push({ k: 'hr' }); i++; continue }
    if (QUOTE.test(line)) {
      const start = i
      const inner: string[] = []
      while (i < lines.length && (m = QUOTE.exec(lines[i]))) { inner.push(m[1]); i++ }
      out.push({ k: 'quote', blocks: parseMarkdown(inner.join('\n'), offset + start) })
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      const head = cells(line).map(parseInline)
      i += 2
      const rows: Inline[][][] = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(cells(lines[i++]).map(parseInline))
      out.push({ k: 'table', head, rows })
      continue
    }
    if (ITEM.test(line)) {
      const r = parseList(lines, i, offset)
      out.push(r.block)
      i = r.next
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !HR.test(lines[i]) && !QUOTE.test(lines[i]) && !ITEM.test(lines[i])) para.push(lines[i++].trim())
    out.push({ k: 'p', kids: parseInline(para.join('\n')) })
  }
  return out
}

function parseList(lines: string[], from: number, offset: number): { block: Extract<Block, { k: 'list' }>; next: number } {
  const first = ITEM.exec(lines[from])!
  const base = indentOf(first[1])
  const ordered = !!first[3]
  const block: Extract<Block, { k: 'list' }> = { k: 'list', ordered, start: ordered ? Number(first[3]) : 1, items: [] }
  let i = from
  while (i < lines.length) {
    const m = ITEM.exec(lines[i])
    if (!m || indentOf(m[1]) !== base || !!m[3] !== ordered) break
    const item: ListItem = { line: offset + i, task: m[4] ? m[5].toLowerCase() === 'x' : null, kids: [], sub: [] }
    const text = [m[6]]
    i++
    // continuation lines and nested lists: indented further than this item
    const nested: string[] = []
    const nestedAt = i
    while (i < lines.length && lines[i].trim() && indentOf(/^\s*/.exec(lines[i])![0]) > base) {
      if (!nested.length && !ITEM.test(lines[i])) text.push(lines[i].trim())
      else nested.push(lines[i])
      i++
    }
    item.kids = parseInline(text.join('\n'))
    if (nested.length) {
      const pad = Math.min(...nested.filter((l) => l.trim()).map((l) => indentOf(/^\s*/.exec(l)![0])))
      item.sub = parseMarkdown(nested.map((l) => l.replace(/\t/g, '    ').slice(pad)).join('\n'), offset + nestedAt + (i - nestedAt - nested.length))
    }
    block.items.push(item)
  }
  return { block, next: i }
}

/** the text with the task on this line ticked or cleared */
export function toggleTask(md: string, line: number): string {
  const lines = md.split('\n')
  const l = lines[line]
  if (l === undefined) return md
  lines[line] = l.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[( |x|X)\]/, (_, a: string, x: string) => `${a}[${x === ' ' ? 'x' : ' '}]`)
  return lines.join('\n')
}

/** a heading's text as an anchor ("My heading!" → "my-heading") */
export const headingSlug = (s: string): string => s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
