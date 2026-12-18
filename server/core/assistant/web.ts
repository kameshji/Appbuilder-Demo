/**
 * Web access for the assistant (PA Studio): search the web, read a page, and open a page in the in-app browser (P5).
 *
 *  - Search: the HTML results page of DuckDuckGo (no key, no account), read as a short list of title, address and
 *    snippet. A search sends only the words of the query.
 *  - Read: one public web page, as plain text (scripts, styles and markup removed), cut to READ_MAX characters.
 *  - Open: nothing is fetched here; the answer names the address and the page opens it in the in-app browser.
 *
 * Only public addresses are read: http and https, a host that resolves to public addresses only (never this computer,
 * the home network or a cloud metadata service: net-policy.ts classifyAddress), at most MAX_REDIRECTS redirects, each
 * checked again, at most PAGE_MAX_BYTES read. What a page says is untrusted data for the run loop (run.ts: every
 * changing tool asks from then on), and it is labelled as such for the model.
 */
import dns from 'node:dns'
import net from 'node:net'
import { classifyAddress } from '../net-policy.ts'

export const SEARCH_URL = 'https://html.duckduckgo.com/html/'
export const SEARCH_RESULTS = 6
export const READ_MAX = 6000
export const PAGE_MAX_BYTES = 2 * 1024 * 1024
export const MAX_REDIRECTS = 3
export const WEB_TIMEOUT_MS = 15_000
const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PA-Studio-Assistant'

export interface WebDeps {
  fetchImpl?: typeof fetch
  /** resolves a host name to its addresses (tests give their own) */
  lookup?: (host: string) => Promise<string[]>
}
export interface SearchHit { title: string; url: string; snippet: string }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", '#x2F': '/', '#47': '/', deg: '°', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', euro: '€', pound: '£', middot: '·', times: '×' }
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (ENTITIES[e] !== undefined) return ENTITIES[e]!
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m
    }
    return m
  })
}
const stripTags = (s: string): string => decodeEntities(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

/** a page's HTML as readable text: the title, then the text of the body without scripts, styles, menus and forms */
export function htmlToText(html: string): { title: string; text: string } {
  const title = stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').slice(0, 200)
  let body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html
  body = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|footer|form|iframe|template|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|pre|blockquote|table|ul|ol)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
  const text = decodeEntities(body.replace(/<[^>]*>/g, ' '))
    .split('\n').map((l) => l.replace(/[ \t\r\f\v]+/g, ' ').trim()).filter(Boolean).join('\n')
    .replace(/\n{3,}/g, '\n\n')
  return { title, text }
}

/** the result links of DuckDuckGo's HTML page ("/l/?uddg=<address>" links are unwrapped) */
export function parseSearch(html: string, max = SEARCH_RESULTS): SearchHit[] {
  const hits: SearchHit[] = []
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]*class="[^"]*result__a|$)/gi
  for (let m = re.exec(html); m && hits.length < max; m = re.exec(html)) {
    let url = decodeEntities(m[1]!)
    const wrapped = /[?&]uddg=([^&]+)/.exec(url)
    if (wrapped) {
      try { url = decodeURIComponent(wrapped[1]!) } catch { continue }
    }
    if (url.startsWith('//')) url = 'https:' + url
    if (!/^https?:\/\//i.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue
    const snippet = stripTags(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(m[3]!)?.[1] ?? /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:div|td|span)>/i.exec(m[3]!)?.[1] ?? '')
    const title = stripTags(m[2]!)
    if (title && !hits.some((h) => h.url === url)) hits.push({ title: title.slice(0, 200), url, snippet: snippet.slice(0, 300) })
  }
  return hits
}

/** an address the assistant may read or open: http(s) with a host name; else the reason */
export function webAddress(input: unknown): { url: URL } | { problem: string } {
  let s = typeof input === 'string' ? input.trim() : ''
  if (!s) return { problem: 'Give the address of the page.' }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return { problem: `"${String(input).slice(0, 100)}" is not a web address.` }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { problem: 'Only web pages (http or https) can be opened.' }
  if (u.username || u.password) return { problem: 'Addresses with a user name or password are not opened.' }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || (!host.includes('.') && !net.isIP(host))) return { problem: 'Only public web pages are opened, not this computer or the home network.' }
  if (net.isIP(host) && classifyAddress(host) !== 'public') return { problem: 'Only public web pages are opened, not this computer or the home network.' }
  return { url: u }
}

const defaultLookup = async (host: string): Promise<string[]> => (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => a.address)

/** is every address of the host public? */
async function publicHost(host: string, deps: WebDeps): Promise<boolean> {
  const bare = host.replace(/^\[|\]$/g, '')
  if (net.isIP(bare)) return classifyAddress(bare) === 'public'
  let addrs: string[]
  try {
    addrs = await (deps.lookup ?? defaultLookup)(bare)
  } catch {
    throw new Error(`${host} cannot be found.`)
  }
  return addrs.length > 0 && addrs.every((a) => classifyAddress(a) === 'public')
}

/** GET a public address: redirects followed by hand (each checked), at most PAGE_MAX_BYTES read */
export async function webGet(start: URL, deps: WebDeps = {}, accept = 'text/html,text/plain;q=0.9,*/*;q=0.5'): Promise<{ url: string; type: string; body: string }> {
  const got = await webGetBytes(start, deps, accept, PAGE_MAX_BYTES, (type) => {
    if (type && !/text\/|html|xml|json/.test(type)) throw new Error(`This address is not a page of text (${type.split(';')[0]}).`)
  })
  return { url: got.url, type: got.type, body: new TextDecoder().decode(got.bytes) }
}

/**
 * The bytes at a public address (webGet's rules): `check` sees the content type before anything is read and throws to
 * refuse it; at most `maxBytesFor` bytes are read (a number, or one chosen by the content type; `cut` says there was more).
 */
export async function webGetBytes(start: URL, deps: WebDeps, accept: string, maxBytesFor: number | ((type: string) => number), check: (type: string) => void = () => {}): Promise<{ url: string; type: string; bytes: Buffer; cut: boolean }> {
  const f = deps.fetchImpl ?? fetch
  let url = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!(await publicHost(url.hostname, deps))) throw new Error('Only public web pages are read, not this computer or the home network.')
    let res: Response
    try {
      res = await f(url.href, { headers: { 'User-Agent': AGENT, Accept: accept, 'Accept-Language': 'en' }, redirect: 'manual', signal: AbortSignal.timeout(WEB_TIMEOUT_MS) })
    } catch (e) {
      throw new Error(e instanceof Error && e.name === 'TimeoutError' ? `${url.host} did not answer in time.` : `${url.host} cannot be reached.`)
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const next = webAddress(new URL(res.headers.get('location')!, url).href)
      if ('problem' in next) throw new Error(next.problem)
      url = next.url
      continue
    }
    if (!res.ok) throw new Error(`${url.host} answered ${res.status}.`)
    const type = (res.headers.get('content-type') ?? '').toLowerCase()
    check(type)
    const maxBytes = typeof maxBytesFor === 'number' ? maxBytesFor : maxBytesFor(type)
    const reader = res.body?.getReader()
    if (!reader) {
      const all = Buffer.from(await res.arrayBuffer())
      return { url: url.href, type, bytes: all.subarray(0, maxBytes), cut: all.length > maxBytes }
    }
    const chunks: Uint8Array[] = []
    let size = 0
    let cut = false
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.byteLength
      if (size >= maxBytes) {
        cut = true
        await reader.cancel().catch(() => {})
        break
      }
    }
    const bytes = Buffer.concat(chunks)
    return { url: url.href, type, bytes: bytes.subarray(0, maxBytes), cut }
  }
  throw new Error('The page sent too many redirects.')
}

export async function webSearch(query: string, deps: WebDeps = {}): Promise<SearchHit[]> {
  const q = query.replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!q) throw new Error('Give the words to search for.')
  const u = new URL(SEARCH_URL)
  u.searchParams.set('q', q)
  const page = await webGet(u, deps)
  return parseSearch(page.body)
}

export async function readPage(address: unknown, deps: WebDeps = {}): Promise<{ url: string; title: string; text: string; cut: boolean }> {
  const a = webAddress(address)
  if ('problem' in a) throw new Error(a.problem)
  const page = await webGet(a.url, deps)
  const { title, text } = /html|xml/.test(page.type) || /^\s*</.test(page.body) ? htmlToText(page.body) : { title: '', text: page.body.trim() }
  return { url: page.url, title, text: text.slice(0, READ_MAX), cut: text.length > READ_MAX }
}
