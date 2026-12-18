/**
 * Saved links: web addresses the person keeps for the assistant, each with what it is in their own words ("GST portal,
 * for monthly returns"). They are part of what the assistant knows (rag.ts indexes them as kind "link"), so "open the
 * GST portal" finds the address and opens it (open_web_page).
 *
 * Saved by the person with the chat command "/save-link <address> <what it is>" (index.ts, no model needed), or by the
 * assistant's save_link tool when the person asks for it. The same address saved again keeps one link, with the newer
 * words. Only addresses the assistant may open are kept (web.ts webAddress: public web pages, not this computer or the
 * home network). Its name comes from the person's words; only when they gave none is the page read once, for its title.
 */
import { HttpError, type SqlDb } from '../contracts.ts'
import { currentEnvironment } from '../env-context.ts'
import { pageTags } from '../community/link-preview.ts'
import { webAddress, webGet, type WebDeps } from './web.ts'

export const LINKS_MAX = 2000
export const LINK_TITLE_MAX = 200
export const LINK_DESCRIPTION_MAX = 1000
export const SAVE_LINK_COMMAND = '/save-link'
export const SAVE_LINK_USAGE = 'Type /save-link, the address, then what it is. For example: /save-link https://www.gst.gov.in GST portal, for the monthly returns'

const T = (): string => `"${currentEnvironment().schema}"."ab_assistant_links"`

export interface SavedLink { id: string; url: string; host: string; title: string; description: string; savedOn: string }
interface Row { id: string; url: string; title: string; description: string; created_on: unknown; modified_on: unknown }

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : '')
const oneLine = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max)
const hostOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, '') } catch { return '' } }
const asLink = (r: Row): SavedLink => ({ id: r.id, url: r.url, host: hostOf(r.url), title: r.title, description: r.description, savedOn: iso(r.modified_on) || iso(r.created_on) })

/** an address the assistant may open, as it is kept (no #part); a 422 otherwise */
export function linkAddress(input: unknown): string {
  const w = webAddress(input)
  if ('problem' in w) throw new HttpError(422, 'invalid', w.problem, 'url')
  w.url.hash = ''
  const s = w.url.href
  if (s.length > 2000) throw new HttpError(422, 'invalid', 'This address is too long to keep.', 'url')
  return s
}

/** "/save-link <address> <what it is>" (the address may also come last): null when the text is not this command */
export function parseSaveLink(text: string): { url: string; description: string } | { problem: string } | null {
  const m = /^\/save-link(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!m) return null
  const rest = (m[1] ?? '').trim()
  const words = rest.split(/\s+/).filter(Boolean)
  // a bracket or quote before the address is not part of it
  const bare = words.map((w) => w.replace(/^[(<"'[]+/, ''))
  // the address: the first word with a scheme, else the first that looks like a host name ("gst.gov.in/returns")
  const at = bare.findIndex((w) => /^https?:\/\//i.test(w))
  const i = at >= 0 ? at : bare.findIndex((w) => /^[a-z0-9-]+(\.[a-z0-9-]+)+(?::\d+)?(\/\S*)?[,.;:!?)>"']*$/i.test(w))
  if (i < 0) return { problem: SAVE_LINK_USAGE }
  // a full stop or comma after the address is not part of it; a closing bracket only when it closes nothing in it
  let url = bare[i]!.replace(/[>"',.;:!?]+$/, '')
  while (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1).replace(/[,.;:!?]+$/, '')
  const description = oneLine(words.filter((_, j) => j !== i).join(' ').replace(/^[-–—:,|]+\s*/, ''), LINK_DESCRIPTION_MAX)
  return { url, description }
}

/** a short name from the person's words ("GST portal, for the monthly returns" -> "GST portal"): what they will ask for it by; else the page's title */
export function nameFrom(description: string): string {
  const first = description.split(/[,.;:(]|\s[-–—|]\s/)[0]!.trim().split(/\s+/).slice(0, 6).join(' ')
  return first.slice(0, 60)
}

/** the page's own title and description, if it answers within a few seconds; never fails */
export async function pageAbout(url: string, deps: WebDeps = {}): Promise<{ title: string; description: string }> {
  try {
    const got = await webGet(new URL(url), deps)
    const t = pageTags(got.body)
    return { title: oneLine(t.title, LINK_TITLE_MAX), description: oneLine(t.description, LINK_DESCRIPTION_MAX) }
  } catch {
    return { title: '', description: '' }
  }
}

/**
 * Keeps a link: the same address again keeps one link, with the newer words (made: false). title: what the link is
 * called (the page's title, else the site); description: the person's words. Returns what was before, for Undo.
 */
export async function saveLink(d: SqlDb, id: string, input: { url: unknown; title?: unknown; description?: unknown }): Promise<{ link: SavedLink; made: boolean; before: SavedLink | null }> {
  const url = linkAddress(input.url)
  const title = oneLine(typeof input.title === 'string' ? input.title : '', LINK_TITLE_MAX) || hostOf(url)
  const description = oneLine(typeof input.description === 'string' ? input.description : '', LINK_DESCRIPTION_MAX)
  const old = (await d.query<Row>(`SELECT id, url, title, description, created_on, modified_on FROM ${T()} WHERE url = $1`, [url]))[0]
  if (old) {
    const rows = await d.query<Row>(`UPDATE ${T()} SET title = $2, description = $3, modified_on = now() WHERE id = $1 RETURNING id, url, title, description, created_on, modified_on`,
      [old.id, title, description || old.description])
    return { link: asLink(rows[0]!), made: false, before: asLink(old) }
  }
  const n = Number((await d.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${T()}`))[0]?.n ?? 0)
  if (n >= LINKS_MAX) throw new HttpError(422, 'invalid', `At most ${LINKS_MAX} links are kept. Remove some first.`)
  const rows = await d.query<Row>(`INSERT INTO ${T()} (id, url, title, description) VALUES ($1, $2, $3, $4) RETURNING id, url, title, description, created_on, modified_on`, [id, url, title, description])
  return { link: asLink(rows[0]!), made: true, before: null }
}

/** every saved link, newest first; with words: those whose title, description or address has all of them */
export async function listLinks(d: SqlDb, words = '', limit = LINKS_MAX): Promise<SavedLink[]> {
  const terms = words.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1).slice(0, 8)
  const where = terms.map((_, i) => `lower(title || ' ' || description || ' ' || url) LIKE $${i + 1}`).join(' AND ')
  const rows = await d.query<Row>(`SELECT id, url, title, description, created_on, modified_on FROM ${T()}${where ? ` WHERE ${where}` : ''} ORDER BY modified_on DESC, id LIMIT ${Math.max(1, Math.min(limit, LINKS_MAX))}`,
    terms.map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`))
  return rows.map(asLink)
}

export async function deleteLink(d: SqlDb, id: string): Promise<SavedLink> {
  const rows = await d.query<Row>(`DELETE FROM ${T()} WHERE id = $1 RETURNING id, url, title, description, created_on, modified_on`, [id])
  if (!rows[0]) throw new HttpError(404, 'not-found', 'This link is not saved any more.')
  return asLink(rows[0])
}

/** Undo of a save: a new link goes, a link saved again gets its earlier words back */
export async function undoSaveLink(d: SqlDb, id: string, before: { title: string; description: string } | null): Promise<boolean> {
  if (!before) return (await d.exec(`DELETE FROM ${T()} WHERE id = $1`, [id])).affectedRows > 0
  return (await d.exec(`UPDATE ${T()} SET title = $2, description = $3, modified_on = now() WHERE id = $1`, [id, before.title, before.description])).affectedRows > 0
}

/** what the index keeps of a link (rag.ts): found by its name, its words and its site */
export const linkText = (l: SavedLink): string => [l.description, `Site: ${l.host}`, `Address: ${l.url}`].filter(Boolean).join('\n')
