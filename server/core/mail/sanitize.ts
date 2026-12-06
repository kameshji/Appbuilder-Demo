/**
 * Cleaning a mail's HTML before it is shown (PA Studio Mail, D93). An allow-list: known layout and text tags with
 * known attributes are written again from scratch; everything else is dropped (with its content for script, style
 * sheets of other kinds, frames, objects, forms' fields, SVG and MathML). Links keep http, https, mailto and tel only and
 * open outside the app; images keep data: and cid: (made data: from the message's own parts); remote images are
 * removed and counted, so the page can say "remote images hidden". Inline CSS loses url(), expression(), behavior and
 * @import.
 *
 * This is one layer of three: the result is also served with a `sandbox` content security policy that allows no
 * script and no remote fetch, inside an `<iframe sandbox>` (routes.ts, MailPage.tsx).
 */

const KEEP = new Set([
  'a', 'abbr', 'address', 'article', 'b', 'big', 'blockquote', 'br', 'caption', 'center', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'div', 'dl', 'dt',
  'em', 'figcaption', 'figure', 'font', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'label', 'li', 'main', 'mark',
  'ol', 'p', 'pre', 'q', 's', 'section', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'tt', 'u', 'ul',
  'style', 'body', 'html', 'wbr',
])
/** dropped together with everything inside them */
const DROP_WITH_CONTENT = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg', 'math', 'template', 'title', 'textarea', 'select', 'noembed', 'noframes', 'xmp', 'plaintext', 'head', 'canvas', 'audio', 'video', 'picture'])
const VOID = new Set(['br', 'hr', 'img', 'col', 'wbr'])
const ATTRS = new Set([
  'align', 'valign', 'width', 'height', 'border', 'cellpadding', 'cellspacing', 'bgcolor', 'color', 'face', 'size', 'colspan', 'rowspan', 'dir', 'lang',
  'title', 'alt', 'start', 'type', 'class', 'style', 'href', 'src', 'nowrap', 'span', 'cite', 'datetime', 'scope', 'headers', 'summary', 'background',
])

const escAttr = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** entities and control characters out, for checking a URL's scheme */
function plainUrl(v: string): string {
  return v
    .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16) % 0x110000))
    .replace(/&#(\d+);?/g, (_, d: string) => String.fromCodePoint(Number(d) % 0x110000))
    .replace(/&colon;/gi, ':').replace(/&tab;|&newline;/gi, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x20\x7f]/g, '')
    .toLowerCase()
}

export function cleanCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/expression\s*\(/gi, 'x(')
    .replace(/behavior\s*:/gi, 'x:')
    .replace(/-moz-binding/gi, 'x')
    .replace(/url\s*\(\s*(['"]?)(?!data:image\/)[^)]*\)/gi, 'none')
    .replace(/<\/?style/gi, '')
}

export interface CleanResult { html: string; remoteImages: number }

/**
 * `cid` maps a Content-ID (without <>) to a data: URL of the message's own image part.
 */
export function cleanHtml(input: string, cid: Record<string, string> = {}): CleanResult {
  let out = ''
  let remoteImages = 0
  const s = input.length > 2_000_000 ? input.slice(0, 2_000_000) : input
  let i = 0
  const open: string[] = []
  while (i < s.length) {
    const lt = s.indexOf('<', i)
    if (lt < 0) { out += s.slice(i).replace(/>/g, '&gt;'); break }
    out += s.slice(i, lt).replace(/>/g, '&gt;')
    i = lt
    if (s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i + 4)
      i = end < 0 ? s.length : end + 3
      continue
    }
    if (/^<[!?]/.test(s.slice(i, i + 2))) {
      const end = s.indexOf('>', i)
      i = end < 0 ? s.length : end + 1
      continue
    }
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/.exec(s.slice(i, i + 20_000))
    if (!m) { out += '&lt;'; i++; continue }
    i += m[0].length
    const closing = m[1] === '/'
    const tag = m[2]!.toLowerCase()
    if (DROP_WITH_CONTENT.has(tag)) {
      if (!closing && m[4] !== '/') {
        const re = new RegExp(`</${tag}\\s*>`, 'i')
        const rest = re.exec(s.slice(i))
        i = rest ? i + rest.index + rest[0].length : s.length
      }
      continue
    }
    if (tag === 'style') {
      if (closing) continue
      const end = /<\/style\s*>/i.exec(s.slice(i))
      const css = end ? s.slice(i, i + end.index) : s.slice(i)
      i = end ? i + end.index + end[0].length : s.length
      out += `<style>${cleanCss(css)}</style>`
      continue
    }
    if (!KEEP.has(tag)) continue
    if (tag === 'html' || tag === 'body') {
      // their content stays; their attributes (bgcolor) go to a wrapper
      if (closing) { if (tag === 'body') out += '</div>'; continue }
      if (tag === 'body') {
        const bg = /\bbgcolor\s*=\s*["']?([#\w]+)/i.exec(m[3] ?? '')
        out += `<div class="mail-body"${bg ? ` style="background-color:${escAttr(bg[1]!)}"` : ''}>`
      }
      continue
    }
    if (closing) {
      if (VOID.has(tag)) continue
      const at = open.lastIndexOf(tag)
      if (at < 0) continue
      while (open.length > at) out += `</${open.pop()}>`
      continue
    }
    const attrs: string[] = []
    const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g
    let a: RegExpExecArray | null
    let drop = false
    while ((a = re.exec(m[3] ?? ''))) {
      const name = a[1]!.toLowerCase()
      const value = a[2] ?? a[3] ?? a[4] ?? ''
      if (!ATTRS.has(name)) continue
      if (name === 'style') { attrs.push(`style="${escAttr(cleanCss(value))}"`); continue }
      if (name === 'background') continue
      if (name === 'href') {
        if (tag !== 'a') continue
        const u = plainUrl(value)
        if (/^(https?:|mailto:|tel:)/.test(u)) attrs.push(`href="${escAttr(value)}"`, 'target="_blank"', 'rel="noopener noreferrer"')
        continue
      }
      if (name === 'src') {
        if (tag !== 'img') continue
        const u = plainUrl(value)
        if (u.startsWith('cid:')) {
          const data = cid[value.trim().slice(4).replace(/^<|>$/g, '')]
          if (data) attrs.push(`src="${escAttr(data)}"`)
          else drop = true
        } else if (/^data:image\/(png|jpeg|gif|webp);/.test(u)) attrs.push(`src="${escAttr(value)}"`)
        else { remoteImages++; drop = true }
        continue
      }
      attrs.push(value === '' && !a[2] && !a[3] && !a[4] ? name : `${name}="${escAttr(value)}"`)
    }
    if (tag === 'img' && (drop || !attrs.some((x) => x.startsWith('src=')))) continue
    out += `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>`
    if (!VOID.has(tag) && m[4] !== '/') open.push(tag)
  }
  while (open.length) out += `</${open.pop()}>`
  return { html: out, remoteImages }
}

/** plain text as safe HTML (a message without HTML) */
export function textToHtml(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<pre style="white-space:pre-wrap;font-family:inherit;margin:0">${esc.replace(/\b(https?:\/\/[^\s<>"]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')}</pre>`
}
