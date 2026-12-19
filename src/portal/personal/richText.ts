/**
 * Clips keep their format (docs/plan/pa-clipboard-v2.md, "Formats"): rich text is shown from its copied HTML through a
 * strict allow-list, and web addresses in plain text are links. No DOM is needed (the same code runs in tests).
 *
 * The allow-list: text formatting, lists, headings, quotes, code, tables and links (http, https, mailto: opened in a
 * new tab, without the page knowing where it came from). Scripts, styles sheets, frames, forms, events (on...),
 * classes, ids and every other attribute are dropped; so are pictures that would be fetched from elsewhere (only
 * pictures carried inside the copy, data: PNG/JPEG/GIF/WebP, stay). Inline style keeps only colour, weight, slant,
 * underline and alignment, and never anything with url(.
 */

const ALLOWED = new Set([
  'a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'mark', 'small', 'sub', 'sup', 'span', 'font',
  'p', 'div', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'kbd',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'img',
])
/** dropped with everything inside them */
const DROPPED = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'noscript', 'template', 'head', 'title', 'textarea', 'select', 'option', 'svg', 'math', 'canvas', 'audio', 'video', 'applet', 'xml'])
const VOID = new Set(['br', 'hr', 'img'])
const STYLE_PROPS = new Set(['color', 'background-color', 'font-weight', 'font-style', 'text-decoration', 'text-decoration-line', 'text-align'])

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', tab: '\t', newline: '\n' }
/** an attribute value as the browser would read it (so &#106;avascript: is seen for what it is) */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeText = (s: string) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** a web address a link may go to: http, https or mailto; anything else (javascript:, data:, file:...) is null */
export function safeHref(raw: string): string | null {
  // control characters and spaces inside the scheme are how "java\tscript:" slips through elsewhere
  const v = decodeEntities(raw).replace(/[\u0000- \u007f-\u009f]/g, '')
  return /^(https?:\/\/|mailto:)/i.test(v) ? v : null
}

function safeStyle(raw: string): string {
  const out: string[] = []
  for (const decl of decodeEntities(raw).split(';')) {
    const i = decl.indexOf(':')
    if (i < 0) continue
    const prop = decl.slice(0, i).trim().toLowerCase()
    const value = decl.slice(i + 1).trim()
    if (!STYLE_PROPS.has(prop) || !value || value.length > 60) continue
    if (/url|expression|javascript|[\\<>"'@]/i.test(value) || !/^[#a-z0-9 ,.%()-]+$/i.test(value)) continue
    out.push(`${prop}: ${value}`)
  }
  return out.join('; ')
}

const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
function cleanTag(name: string, attrs: string): string | null {
  const kept: string[] = []
  for (const m of attrs.matchAll(ATTR)) {
    const key = m[1]!.toLowerCase()
    const value = m[2] ?? m[3] ?? m[4] ?? ''
    if (name === 'a' && key === 'href') {
      const href = safeHref(value)
      if (href) kept.push(`href="${escapeAttr(href)}"`, 'target="_blank"', 'rel="noopener noreferrer nofollow"')
    } else if (name === 'img' && key === 'src') {
      const src = decodeEntities(value).trim()
      if (/^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(src)) kept.push(`src="${escapeAttr(src.replace(/\s/g, ''))}"`)
    } else if (name === 'img' && key === 'alt') {
      kept.push(`alt="${escapeAttr(decodeEntities(value).slice(0, 200))}"`)
    } else if ((name === 'td' || name === 'th') && (key === 'colspan' || key === 'rowspan') && /^\d{1,3}$/.test(value)) {
      kept.push(`${key}="${value}"`)
    } else if (key === 'style') {
      const st = safeStyle(value)
      if (st) kept.push(`style="${escapeAttr(st)}"`)
    }
  }
  // a picture from elsewhere would be fetched from outside this device: left out
  if (name === 'img' && !kept.some((k) => k.startsWith('src='))) return null
  return `<${name}${kept.length ? ' ' + kept.join(' ') : ''}>`
}

/** Windows puts the copied part between StartFragment and EndFragment markers: only that part is the copy */
function fragmentOf(html: string): string {
  const start = html.indexOf('<!--StartFragment-->')
  const end = html.indexOf('<!--EndFragment-->')
  if (start >= 0 && end > start) return html.slice(start + '<!--StartFragment-->'.length, end)
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)
  return body ? body[1]! : html
}

/** copied HTML made safe to show: only the allow-list above; text is kept, everything else is dropped */
export function sanitizeHtml(html: string): string {
  const src = fragmentOf(html)
  const out: string[] = []
  const token = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\?[^>]*>|<\/?([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
  let at = 0
  let skipping: string | null = null
  for (const m of src.matchAll(token)) {
    const before = src.slice(at, m.index)
    at = m.index! + m[0].length
    if (!skipping && before) out.push(escapeText(before))
    const name = m[1]?.toLowerCase()
    if (!name) continue // a comment, a doctype, a processing instruction
    const closing = m[0][1] === '/'
    if (skipping) {
      if (closing && name === skipping) skipping = null
      continue
    }
    if (DROPPED.has(name)) {
      if (!closing && !/\/\s*>$/.test(m[0])) skipping = name
      continue
    }
    if (!ALLOWED.has(name)) continue
    if (closing) {
      if (!VOID.has(name)) out.push(`</${name}>`)
      continue
    }
    const tag = cleanTag(name, m[2] ?? '')
    if (tag) out.push(tag)
  }
  if (!skipping) out.push(escapeText(src.slice(at)))
  return out.join('').trim()
}

/** plain text cut into words and web addresses, so the addresses can be shown as links */
export type TextPart = { text: string; href?: string }
const URLS = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = []
  let at = 0
  for (const m of text.matchAll(URLS)) {
    // a sentence's full stop or closing bracket is not part of the address
    let url = m[0].replace(/[.,;:!?)\]}'"]+$/, '')
    if (url.endsWith('(')) url = url.slice(0, -1)
    if (!url) continue
    if (m.index! > at) parts.push({ text: text.slice(at, m.index) })
    const href = safeHref(url.startsWith('www.') ? `https://${url}` : url)
    parts.push(href ? { text: url, href } : { text: url })
    at = m.index! + url.length
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}
