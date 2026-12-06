/**
 * Reading a mail message (RFC 5322, MIME RFC 2045-2049, encoded words RFC 2047, parameters RFC 2231) for PA Studio Mail
 * (D93). No dependency: Node's TextDecoder (full ICU) decodes the charsets. Tolerant: a broken part becomes an
 * attachment or is skipped; nothing here throws on bad input.
 */

export interface Address { name: string; address: string }

export interface AttachmentInfo {
  /** position among the attachments (the download route's index) */
  index: number
  fileName: string
  contentType: string
  size: number
  contentId: string | null
  inline: boolean
}

export interface ParsedMessage {
  subject: string
  from: Address[]
  to: Address[]
  cc: Address[]
  replyTo: Address[]
  date: Date | null
  messageId: string
  inReplyTo: string
  references: string
  text: string
  /** the HTML as sent (not cleaned; see sanitize.ts) */
  html: string
  attachments: AttachmentInfo[]
  /** the attachments' bytes, same order (kept in memory only while the message is being read) */
  attachmentData: Buffer[]
}

/* ------------------------------------------------------------------ charsets and encodings */

export function decodeCharset(b: Buffer, charset: string | undefined): string {
  const cs = (charset ?? '').trim().toLowerCase().replace(/^"|"$/g, '')
  const label = !cs || cs === 'us-ascii' || cs === 'ascii' ? 'utf-8' : cs === 'latin1' ? 'iso-8859-1' : cs
  try {
    return new TextDecoder(label).decode(b)
  } catch {
    return new TextDecoder('utf-8').decode(b)
  }
}

export function decodeQuotedPrintable(s: string, header = false): Buffer {
  const src = header ? s.replace(/_/g, ' ') : s.replace(/=\r?\n/g, '')
  const out: number[] = []
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!
    if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(src.slice(i + 1, i + 3))) {
      out.push(parseInt(src.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      const code = src.charCodeAt(i)
      if (code < 256) out.push(code)
      else for (const b of Buffer.from(c, 'utf8')) out.push(b)
    }
  }
  return Buffer.from(out)
}

/** RFC 2047 encoded words in a header value (whitespace between two encoded words is dropped) */
export function decodeWords(v: string): string {
  return v
    .replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g, '$1')
    .replace(/=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g, (all, cs: string, enc: string, text: string) => {
      try {
        const charset = cs.split('*')[0]
        const bytes = enc.toUpperCase() === 'B' ? Buffer.from(text, 'base64') : decodeQuotedPrintable(text, true)
        return decodeCharset(bytes, charset)
      } catch {
        return all
      }
    })
}

/* ------------------------------------------------------------------ headers */

export type Headers = Map<string, string[]>

/** header bytes as text: UTF-8 when valid (RFC 6532), otherwise Latin-1 */
function headerText(b: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    return b.toString('latin1')
  }
}

export function splitMessage(raw: Buffer): { head: Buffer; body: Buffer } {
  let i = raw.indexOf('\r\n\r\n')
  let skip = 4
  const lf = raw.indexOf('\n\n')
  if (lf >= 0 && (i < 0 || lf < i)) { i = lf; skip = 2 }
  if (i < 0) return { head: raw, body: Buffer.alloc(0) }
  return { head: raw.subarray(0, i), body: raw.subarray(i + skip) }
}

export function parseHeaders(head: Buffer): Headers {
  const out: Headers = new Map()
  const lines = headerText(head).split(/\r?\n/)
  let cur = ''
  const flush = () => {
    const c = cur.indexOf(':')
    if (c > 0) {
      const k = cur.slice(0, c).trim().toLowerCase()
      const v = cur.slice(c + 1).trim()
      const list = out.get(k) ?? []
      list.push(v)
      out.set(k, list)
    }
    cur = ''
  }
  for (const l of lines) {
    if (/^[ \t]/.test(l) && cur) cur += ' ' + l.trim()
    else { if (cur) flush(); cur = l }
  }
  if (cur) flush()
  return out
}
const first = (h: Headers, k: string): string => h.get(k)?.[0] ?? ''

/** a structured value with parameters: `text/plain; charset="utf-8"; name*=UTF-8''%E2%82%AC.txt` */
export function parseParams(v: string): { value: string; params: Record<string, string> } {
  const parts: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < v.length; i++) {
    const c = v[i]!
    if (c === '"' && v[i - 1] !== '\\') q = !q
    if (c === ';' && !q) { parts.push(cur); cur = '' } else cur += c
  }
  parts.push(cur)
  const value = (parts.shift() ?? '').trim().toLowerCase()
  const raw: Record<string, string> = {}
  for (const p of parts) {
    const e = p.indexOf('=')
    if (e < 0) continue
    const k = p.slice(0, e).trim().toLowerCase()
    let val = p.slice(e + 1).trim()
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1).replace(/\\(.)/g, '$1')
    raw[k] = val
  }
  // RFC 2231: name*=charset'lang'%XX..., name*0=..., name*1*=...
  const params: Record<string, string> = {}
  const cont = new Map<string, { n: number; v: string; enc: boolean }[]>()
  for (const [k, val] of Object.entries(raw)) {
    const m = /^([^*]+)\*(\d+)?(\*)?$/.exec(k)
    if (!m) { params[k] = decodeWords(val); continue }
    const list = cont.get(m[1]!) ?? []
    list.push({ n: m[2] === undefined ? 0 : Number(m[2]), v: val, enc: m[3] === '*' || (m[2] === undefined) })
    cont.set(m[1]!, list)
  }
  for (const [k, list] of cont) {
    list.sort((a, b) => a.n - b.n)
    let charset = 'utf-8'
    const bytes: number[] = []
    list.forEach((part, i) => {
      let s = part.v
      if (i === 0 && part.enc) {
        const m = /^([^']*)'[^']*'(.*)$/.exec(s)
        if (m) { charset = m[1] || 'utf-8'; s = m[2]! }
      }
      if (part.enc) {
        for (let j = 0; j < s.length; j++) {
          if (s[j] === '%' && /^[0-9A-Fa-f]{2}$/.test(s.slice(j + 1, j + 3))) { bytes.push(parseInt(s.slice(j + 1, j + 3), 16)); j += 2 } else bytes.push(...Buffer.from(s[j]!, 'utf8'))
        }
      } else bytes.push(...Buffer.from(s, 'utf8'))
    })
    params[k] = decodeCharset(Buffer.from(bytes), charset)
  }
  return { value, params }
}

/** an address list: `"Doe, Jane" <jane@x.com>, bob@y.org, Team: a@b.c;` */
export function parseAddresses(v: string): Address[] {
  const out: Address[] = []
  const items: string[] = []
  let cur = ''
  let q = false
  let angle = 0
  let paren = 0
  for (let i = 0; i < v.length; i++) {
    const c = v[i]!
    if (c === '"' && v[i - 1] !== '\\') q = !q
    else if (!q && c === '<') angle++
    else if (!q && c === '>') angle = Math.max(0, angle - 1)
    else if (!q && c === '(') paren++
    else if (!q && c === ')') paren = Math.max(0, paren - 1)
    if (!q && !angle && !paren && (c === ',' || c === ';')) { items.push(cur); cur = ''; continue }
    cur += c
  }
  items.push(cur)
  for (let it of items) {
    it = it.trim()
    if (!it) continue
    // a group's name ("Team: a@b.c")
    const g = /^[^"<]*?:\s*(.*)$/.exec(it)
    if (g && !/^[^:]*@/.test(it)) it = g[1]!.trim()
    if (!it) continue
    const m = /^(.*?)<([^>]*)>\s*(\(.*\))?$/.exec(it)
    let name = ''
    let address = ''
    if (m) {
      name = m[1]!.trim()
      address = m[2]!.trim()
    } else {
      const c = /^(\S+@\S+?)\s*\((.*)\)$/.exec(it)
      if (c) { address = c[1]!; name = c[2]! } else address = it.replace(/\s+/g, '')
    }
    name = decodeWords(name.replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1')).trim()
    if (!/@/.test(address)) { if (name || address) out.push({ name: name || address, address: '' }); continue }
    out.push({ name, address })
  }
  return out.filter((a) => a.address || a.name)
}

/* ------------------------------------------------------------------ bodies */

function transferDecode(body: Buffer, enc: string): Buffer {
  const e = enc.trim().toLowerCase()
  if (e === 'base64') return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64')
  if (e === 'quoted-printable') return decodeQuotedPrintable(body.toString('latin1'))
  return body
}

/** the parts between boundary lines */
function splitMultipart(body: Buffer, boundary: string): Buffer[] {
  const s = body.toString('latin1')
  const marker = '--' + boundary
  const parts: Buffer[] = []
  let pos = 0
  let start = -1
  for (;;) {
    const at = s.indexOf(marker, pos)
    if (at < 0) break
    // a boundary must start a line
    if (at > 0 && s[at - 1] !== '\n') { pos = at + marker.length; continue }
    if (start >= 0) {
      let end = at
      if (s[end - 1] === '\n') end--
      if (s[end - 1] === '\r') end--
      parts.push(body.subarray(start, end))
    }
    const closing = s.startsWith('--', at + marker.length)
    if (closing) return parts
    const nl = s.indexOf('\n', at)
    if (nl < 0) break
    start = nl + 1
    pos = start
  }
  if (start >= 0 && start < body.length) parts.push(body.subarray(start))
  return parts
}

interface Walk { text: string[]; html: string[]; attachments: AttachmentInfo[]; data: Buffer[]; depth: number }

function fileNameOf(h: Headers, ct: { params: Record<string, string> }): string {
  const cd = parseParams(first(h, 'content-disposition'))
  return (cd.params.filename || ct.params.name || '').replace(/[\\/]/g, '_').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200)
}

function walk(raw: Buffer, w: Walk, parentType = ''): void {
  if (w.depth > 20 || w.attachments.length > 200) return
  const { head, body } = splitMessage(raw)
  const h = parseHeaders(head)
  const ctRaw = first(h, 'content-type')
  const ct = parseParams(ctRaw || (parentType === 'multipart/digest' ? 'message/rfc822' : 'text/plain'))
  const type = ct.value || 'text/plain'
  const disp = parseParams(first(h, 'content-disposition')).value
  if (type.startsWith('multipart/') && ct.params.boundary) {
    const parts = splitMultipart(body, ct.params.boundary)
    w.depth++
    if (type === 'multipart/alternative') {
      // the richest text and the richest html; other parts (calendar, attachments inside) as usual
      for (const p of parts) walk(p, w, type)
    } else for (const p of parts) walk(p, w, type)
    w.depth--
    return
  }
  const data = transferDecode(body, first(h, 'content-transfer-encoding'))
  const name = fileNameOf(h, ct)
  const isAttachment = disp === 'attachment' || (!!name && type !== 'text/plain' && type !== 'text/html') || (!type.startsWith('text/plain') && !type.startsWith('text/html'))
  if (!isAttachment) {
    const text = decodeCharset(data, ct.params.charset)
    if (type === 'text/html') w.html.push(text)
    else w.text.push(text)
    return
  }
  const cid = first(h, 'content-id').replace(/^<|>$/g, '').trim()
  w.attachments.push({
    index: w.attachments.length,
    fileName: name || (type === 'message/rfc822' ? 'message.eml' : `part-${w.attachments.length + 1}`),
    contentType: type.slice(0, 100),
    size: data.length,
    contentId: cid || null,
    inline: disp === 'inline' || (!disp && !!cid),
  })
  w.data.push(data)
}

export function parseMessage(raw: Buffer): ParsedMessage {
  const { head } = splitMessage(raw)
  const h = parseHeaders(head)
  const w: Walk = { text: [], html: [], attachments: [], data: [], depth: 0 }
  walk(raw, w)
  const dateRaw = first(h, 'date')
  const d = dateRaw ? new Date(dateRaw.replace(/\s*\([^)]*\)\s*$/, '')) : null
  return {
    subject: decodeWords(first(h, 'subject')).replace(/[\r\n]+/g, ' ').trim(),
    from: parseAddresses(first(h, 'from')),
    to: (h.get('to') ?? []).flatMap(parseAddresses),
    cc: (h.get('cc') ?? []).flatMap(parseAddresses),
    replyTo: parseAddresses(first(h, 'reply-to')),
    date: d && !Number.isNaN(d.getTime()) ? d : null,
    messageId: first(h, 'message-id').trim().slice(0, 500),
    inReplyTo: first(h, 'in-reply-to').trim().slice(0, 500),
    references: first(h, 'references').replace(/\s+/g, ' ').trim().slice(0, 4000),
    text: w.text.join('\n\n'),
    html: w.html.join('\n'),
    attachments: w.attachments,
    attachmentData: w.data,
  }
}

/** plain text of HTML, for the snippet and search (not for display) */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => { const c = Number(n); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ' ' })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim()
}

export function snippetOf(text: string, html: string): string {
  const t = (text.trim() ? text : htmlToText(html)).replace(/^>.*$/gm, '').replace(/\s+/g, ' ').trim()
  return t.slice(0, 200)
}
