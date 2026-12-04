/**
 * Notes as a vault (PA Studio, docs/dev/notes.md "Folders, links and the graph"): markdown notes in folders, linked by
 * `[[Note name]]`. Pure functions, shared by the server (the /notes/vault routes) and the page.
 *
 *  - A note's folder is its Activities `Category` ("Projects/2026"); empty = the root. Old notes have none, so they sit
 *    at the root. Empty folders are kept per person on the server (they hold no note to carry the path).
 *  - The markdown is stored as the note body with one `<p>` per line (exactly what the sanitiser keeps, and what the
 *    assistant writes), so search, snippets and the assistant keep working. A body made with the rich-text editor is
 *    shown as markdown converted from it; it is only rewritten when it is edited here.
 *  - Links: `[[Name]]`, `[[Name|shown text]]`, `[[Name#Heading]]`, `[[Folder/Name]]` and embeds `![[Name]]`; never
 *    inside code. A name is found case-insensitively, the same folder first, then the shallowest.
 *
 * Only relative imports: the server runs this file directly.
 */
import { parseNoteHtml, serializeNote, type NoteNode } from './sanitize.ts'

/** longest folder path and longest single name (folder or note) */
export const FOLDER_PATH_MAX = 200
export const NAME_MAX = 120
/** characters a note or folder name cannot hold: they mean something in a link or a path */
const BAD_NAME = /[\\/[\]#^|]/

/* ------------------------------------------------------------------ names and paths */

/** what is wrong with a note or folder name, or null */
export function nameProblem(name: string): string | null {
  const n = name.trim()
  if (!n) return 'A name is needed.'
  if (n.length > NAME_MAX) return `A name has at most ${NAME_MAX} characters.`
  if (BAD_NAME.test(n)) return 'A name cannot hold / \\ [ ] # ^ or |.'
  if (n === '.' || n === '..') return 'This name cannot be used.'
  return null
}

/** a folder path cleaned ("a / b/" → "a/b"; "" is the root), or null when it cannot be one */
export function cleanFolder(path: string | null | undefined): string | null {
  if (path === null || path === undefined) return ''
  const parts = String(path).split('/').map((p) => p.trim()).filter(Boolean)
  for (const p of parts) if (nameProblem(p)) return null
  const out = parts.join('/')
  return out.length > FOLDER_PATH_MAX ? null : out
}

export const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
export const joinPath = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name)
/** the folder itself or one inside it */
export const isInside = (path: string, folder: string): boolean => folder === '' || path === folder || path.startsWith(`${folder}/`)
/** a path moved from one folder to another ("a/b/c", "a", "x" → "x/b/c") */
export const rebase = (path: string, from: string, to: string): string => (path === from ? to : joinPath(to, path.slice(from.length + 1)))

const key = (s: string) => s.trim().toLowerCase()

/** "Untitled", "Untitled 1", ... : the first not taken (compared case-insensitively) */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const t = new Set([...taken].map(key))
  if (!t.has(key(base))) return base
  for (let i = 1; ; i++) if (!t.has(key(`${base} ${i}`))) return `${base} ${i}`
}

/* ------------------------------------------------------------------ links */

export interface WikiLink {
  /** the note named, as written ("Folder/Name"), without ".md" */
  target: string
  heading: string | null
  alias: string | null
  embed: boolean
  /** where `[[` (or `![[`) starts and where `]]` ends, in the text given */
  start: number
  end: number
}

const LINK = /(!?)\[\[([^[\]\n]+?)\]\]/g

/** the parts of a text that are code: fenced blocks and inline code spans (links there are text) */
function codeRanges(md: string): [number, number][] {
  const out: [number, number][] = []
  let fence: { mark: string; at: number } | null = null
  let pos = 0
  for (const line of md.split('\n')) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (m && m[1][0] === fence.mark[0] && m[1].length >= fence.mark.length) {
        out.push([fence.at, pos + line.length])
        fence = null
      }
    } else if (m) fence = { mark: m[1], at: pos }
    else {
      const re = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g
      let c: RegExpExecArray | null
      while ((c = re.exec(line))) out.push([pos + c.index, pos + c.index + c[0].length])
    }
    pos += line.length + 1
  }
  if (fence) out.push([fence.at, md.length])
  return out
}

/** one link's inside: "Name#Heading|alias" */
export function splitLink(inner: string): { target: string; heading: string | null; alias: string | null } {
  const bar = inner.indexOf('|')
  const ref = bar >= 0 ? inner.slice(0, bar) : inner
  const alias = bar >= 0 ? inner.slice(bar + 1).trim() || null : null
  const hash = ref.indexOf('#')
  let target = (hash >= 0 ? ref.slice(0, hash) : ref).trim()
  const heading = hash >= 0 ? ref.slice(hash + 1).replace(/^\^/, '').trim() || null : null
  if (/\.md$/i.test(target)) target = target.slice(0, -3).trim()
  target = target.split('/').map((p) => p.trim()).filter(Boolean).join('/')
  return { target, heading, alias }
}

/** every `[[link]]` of a markdown text, in order (a link to a heading of the same note, `[[#x]]`, has no target and is left out) */
export function parseLinks(md: string): WikiLink[] {
  const code = codeRanges(md)
  const inCode = (i: number) => code.some(([a, b]) => i >= a && i < b)
  const out: WikiLink[] = []
  LINK.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = LINK.exec(md))) {
    if (inCode(m.index)) continue
    const { target, heading, alias } = splitLink(m[2])
    if (!target) continue
    out.push({ target, heading, alias, embed: m[1] === '!', start: m.index, end: m.index + m[0].length })
  }
  return out
}

/** the notes a text links to, each once (case-insensitive), as first written */
export function linkTargets(md: string): string[] {
  const seen = new Map<string, string>()
  for (const l of parseLinks(md)) if (!seen.has(key(l.target))) seen.set(key(l.target), l.target)
  return [...seen.values()]
}

/**
 * a text with its links to one note renamed or moved (alias, heading and embed kept; links in code left alone; a link
 * whose name stays the same, but for capitals, is kept as written). `refersTo` says which targets mean that note (by
 * default: the same path, or the same name for a link without a path); `usePath` writes every renamed link with the
 * note's path (when its bare name would mean another note).
 */
export function renameLinksIn(
  md: string, from: { title: string; folder: string }, to: { title: string; folder: string },
  opts: { refersTo?: (target: string) => boolean; usePath?: boolean } = {},
): string {
  const refersTo = opts.refersTo
  const fromPath = key(joinPath(from.folder, from.title))
  const is = refersTo ?? ((t: string) => (t.includes('/') ? key(t) === fromPath : key(t) === key(from.title)))
  let out = ''
  let at = 0
  for (const l of parseLinks(md)) {
    if (!is(l.target)) continue
    const name = l.target.includes('/') || opts.usePath ? joinPath(to.folder, to.title) : to.title
    if (key(name) === key(l.target)) continue
    out += md.slice(at, l.start) + `${l.embed ? '!' : ''}[[${name}${l.heading ? `#${l.heading}` : ''}${l.alias ? `|${l.alias}` : ''}]]`
    at = l.end
  }
  return at ? out + md.slice(at) : md
}

/* ------------------------------------------------------------------ the note set: resolving, tree, graph */

export interface VaultNote {
  id: string
  title: string
  /** "" = the root */
  folder: string
  modifiedOn?: string | null
  /** the link targets of its text (linkTargets) */
  links: string[]
}

const depth = (folder: string) => (folder ? folder.split('/').length : 0)

/** the note a link names, or null. "Folder/Name" names one place; "Name" prefers the linking note's folder, then the shallowest */
export function resolveLink(target: string, notes: readonly VaultNote[], fromFolder = ''): VaultNote | null {
  const t = key(splitLink(target).target)
  if (!t) return null
  if (t.includes('/')) {
    const exact = notes.find((n) => key(joinPath(n.folder, n.title)) === t)
    if (exact) return exact
    // a path given from inside the vault ("b/Name" for "a/b/Name")
    const tail = notes.filter((n) => key(joinPath(n.folder, n.title)).endsWith(`/${t}`))
    return tail.sort((a, b) => depth(a.folder) - depth(b.folder) || a.folder.localeCompare(b.folder))[0] ?? null
  }
  const same = notes.filter((n) => key(n.title) === t)
  if (same.length <= 1) return same[0] ?? null
  return same.find((n) => n.folder === fromFolder) ?? [...same].sort((a, b) => depth(a.folder) - depth(b.folder) || a.folder.localeCompare(b.folder) || a.id.localeCompare(b.id))[0]
}

export interface TreeFolder {
  path: string
  name: string
  folders: TreeFolder[]
  notes: VaultNote[]
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

/** the folders (those of the notes and the empty ones kept) and their notes, sorted: folders first, then notes, by name */
export function buildTree(notes: readonly VaultNote[], folders: readonly string[] = []): TreeFolder {
  const root: TreeFolder = { path: '', name: '', folders: [], notes: [] }
  const all = new Map<string, TreeFolder>([['', root]])
  const ensure = (path: string): TreeFolder => {
    const have = all.get(path)
    if (have) return have
    const parent = ensure(parentOf(path))
    const f: TreeFolder = { path, name: baseName(path), folders: [], notes: [] }
    parent.folders.push(f)
    all.set(path, f)
    return f
  }
  for (const p of folders) {
    const c = cleanFolder(p)
    if (c) ensure(c)
  }
  for (const n of notes) ensure(cleanFolder(n.folder) ?? '').notes.push(n)
  const sort = (f: TreeFolder) => {
    f.folders.sort((a, b) => byName(a.name, b.name))
    f.notes.sort((a, b) => byName(a.title, b.title) || a.id.localeCompare(b.id))
    f.folders.forEach(sort)
  }
  sort(root)
  return root
}

/** every folder path of a tree, the root first ("" included), in tree order */
export function folderList(tree: TreeFolder): string[] {
  const out: string[] = []
  const walk = (f: TreeFolder) => {
    out.push(f.path)
    f.folders.forEach(walk)
  }
  walk(tree)
  return out
}

/** the folders that hold the note (to open them in the tree) */
export const ancestorsOf = (folder: string): string[] => {
  const parts = folder ? folder.split('/') : []
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

export interface GraphNode { id: string; title: string; folder: string; degree: number }
export interface GraphEdge { source: string; target: string }
export interface GraphData { nodes: GraphNode[]; edges: GraphEdge[] }

/** notes as nodes and the links that resolve as edges (one edge per pair, either way; none to itself) */
export function buildGraph(notes: readonly VaultNote[]): GraphData {
  const edges: GraphEdge[] = []
  const seen = new Set<string>()
  const degree = new Map<string, number>()
  for (const n of notes) {
    for (const t of n.links) {
      const to = resolveLink(t, notes, n.folder)
      if (!to || to.id === n.id) continue
      const pair = n.id < to.id ? `${n.id}\n${to.id}` : `${to.id}\n${n.id}`
      if (seen.has(pair)) continue
      seen.add(pair)
      edges.push({ source: n.id, target: to.id })
      degree.set(n.id, (degree.get(n.id) ?? 0) + 1)
      degree.set(to.id, (degree.get(to.id) ?? 0) + 1)
    }
  }
  return { nodes: notes.map((n) => ({ id: n.id, title: n.title, folder: n.folder, degree: degree.get(n.id) ?? 0 })), edges }
}

/** the part of a graph within `hops` links of a note (the graph view's "This note") */
export function localGraph(g: GraphData, id: string | null, hops = 2): GraphData {
  if (!id || !g.nodes.some((n) => n.id === id)) return { nodes: [], edges: [] }
  const near = new Set([id])
  let edge = new Set([id])
  for (let h = 0; h < hops; h++) {
    const next = new Set<string>()
    for (const e of g.edges) {
      if (edge.has(e.source) && !near.has(e.target)) next.add(e.target)
      if (edge.has(e.target) && !near.has(e.source)) next.add(e.source)
    }
    next.forEach((x) => near.add(x))
    edge = next
  }
  return { nodes: g.nodes.filter((n) => near.has(n.id)), edges: g.edges.filter((e) => near.has(e.source) && near.has(e.target)) }
}

/** the notes that link to this one (backlinks), by name */
export function backlinksOf(id: string, notes: readonly VaultNote[]): VaultNote[] {
  return notes
    .filter((n) => n.id !== id && n.links.some((t) => resolveLink(t, notes, n.folder)?.id === id))
    .sort((a, b) => byName(a.title, b.title))
}

/* ------------------------------------------------------------------ the stored body */

type El = Extract<NoteNode, { t: 'el' }>
const isText = (n: NoteNode): n is Extract<NoteNode, { t: 'text' }> => n.t === 'text'

/** a body that is markdown lines: only paragraphs of text and line breaks (an empty body is one too) */
export function isMarkdownBody(html: string): boolean {
  return parseNoteHtml(html).every((n) => n.t === 'el' && n.tag === 'p' && n.kids.every((k) => isText(k) || (k.t === 'el' && k.tag === 'br')))
}

/** markdown as a note body: one paragraph per line (the sanitiser keeps it exactly) */
export function markdownToBody(md: string): string {
  const text = md.replace(/\r\n?/g, '\n')
  if (!text.trim()) return ''
  return serializeNote(text.split('\n').map((l) => ({ t: 'el' as const, tag: 'p' as const, attrs: {}, kids: l ? [{ t: 'text' as const, v: l }] : [] })))
}

/** a note body as markdown: lines as they are, or a rich-text body converted */
export function bodyToMarkdown(html: string): string {
  const nodes = parseNoteHtml(html)
  if (nodes.every((n) => n.t === 'el' && n.tag === 'p' && n.kids.every((k) => isText(k) || (k.t === 'el' && k.tag === 'br')))) {
    return nodes.map((p) => ((p as El).kids.map((k) => (isText(k) ? k.v : '\n')).join(''))).join('\n')
  }
  return htmlToMarkdown(nodes)
}

function inlineMd(nodes: NoteNode[]): string {
  let out = ''
  for (const n of nodes) {
    if (n.t === 'text') { out += n.v; continue }
    const inner = () => inlineMd(n.kids)
    switch (n.tag) {
      case 'br': out += '\n'; break
      case 'b': out += wrap(inner(), '**'); break
      case 'i': out += wrap(inner(), '*'); break
      case 's': out += wrap(inner(), '~~'); break
      case 'code': out += '`' + inner() + '`'; break
      case 'a': {
        const text = inner()
        const href = n.attrs.href ?? ''
        out += !href ? text : text === href ? href : `[${text}](${href})`
        break
      }
      case 'img': out += n.attrs['data-att'] ? `![image](att:${n.attrs['data-att']})` : ''; break
      case 'span':
        if (n.attrs['data-mention']) out += `@${inner().replace(/^@/, '')}`
        else if (n.attrs['data-record']) out += `[record](record:${n.attrs['data-record']})`
        else out += inner()
        break
      default: out += inner()
    }
  }
  return out
}
const wrap = (s: string, m: string) => (s.trim() ? `${m}${s}${m}` : s)

function blocksMd(nodes: NoteNode[], lines: string[], indent = ''): void {
  let inline: NoteNode[] = []
  const flush = () => {
    if (!inline.length) return
    for (const l of inlineMd(inline).split('\n')) lines.push(indent + l)
    inline = []
  }
  for (const n of nodes) {
    if (n.t === 'text' || !['p', 'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'pre', 'blockquote', 'table'].includes(n.tag)) { inline.push(n); continue }
    flush()
    switch (n.tag) {
      case 'p': for (const l of inlineMd(n.kids).split('\n')) lines.push(indent + l); break
      case 'h1': case 'h2': case 'h3': lines.push(`${indent}${'#'.repeat(Number(n.tag[1]))} ${inlineMd(n.kids).replace(/\n/g, ' ')}`); break
      case 'pre': lines.push(indent + '```', ...inlineMd(n.kids).replace(/\n$/, '').split('\n').map((l) => indent + l), indent + '```'); break
      case 'blockquote': {
        const inner: string[] = []
        blocksMd(n.kids, inner)
        for (const l of inner) lines.push(`${indent}> ${l}`.trimEnd())
        break
      }
      case 'ul': case 'ol': {
        const check = n.attrs['data-type'] === 'checklist'
        let i = 1
        for (const li of n.kids) {
          if (li.t !== 'el') continue
          const mark = n.tag === 'ol' ? `${i++}. ` : check ? `- [${li.attrs['data-checked'] === 'true' ? 'x' : ' '}] ` : '- '
          const own: NoteNode[] = []
          const nested: NoteNode[] = []
          for (const k of li.kids) (k.t === 'el' && (k.tag === 'ul' || k.tag === 'ol') ? nested : own).push(k)
          const first: string[] = []
          blocksMd(own, first)
          lines.push(indent + mark + (first[0] ?? ''))
          const pad = indent + ' '.repeat(mark.length)
          for (const l of first.slice(1)) lines.push(pad + l)
          blocksMd(nested, lines, pad)
        }
        break
      }
      case 'li': blocksMd(n.kids, lines, indent); break
      case 'table': {
        const rows: string[][] = []
        const walk = (k: NoteNode) => {
          if (k.t !== 'el') return
          if (k.tag === 'tr') rows.push(k.kids.filter((c): c is El => c.t === 'el').map((c) => inlineMd(c.kids).replace(/\n/g, ' ').replace(/\|/g, '\\|').trim()))
          else k.kids.forEach(walk)
        }
        n.kids.forEach(walk)
        if (!rows.length) break
        const w = Math.max(...rows.map((r) => r.length))
        const row = (r: string[]) => `${indent}| ${[...r, ...Array(w - r.length).fill('')].join(' | ')} |`
        lines.push(row(rows[0]), `${indent}|${' --- |'.repeat(w)}`, ...rows.slice(1).map(row))
        break
      }
    }
  }
  flush()
}

/** a rich-text body as markdown (headings, lists, checklists, quotes, code, tables, links, images as `att:` links) */
export function htmlToMarkdown(input: string | NoteNode[]): string {
  const lines: string[] = []
  blocksMd(typeof input === 'string' ? parseNoteHtml(input) : input, lines)
  return lines.join('\n')
}
