/**
 * The assistant's knowledge index (Appbuilder Personal P6): retrieval over the person's own notes, tasks, text clips
 * and the tables they choose. Everything is stored and searched in the device database (ab_assistant_chunks).
 *
 *  - By words: always. PostgreSQL full-text search with the 'simple' configuration (no language is assumed), any of
 *    the question's words, the beginning of a word counts.
 *  - By meaning: when an embedding model is set (the same provider; with Ollama it runs on this device). The vectors
 *    are kept in the database and compared here (no extension is needed). If the embedding model fails, search by
 *    words still works and the failure is reported.
 *  - Both lists are merged by rank (reciprocal rank fusion). The model may search with up to three wordings at once
 *    (other words, the other language the person writes in); every list goes into the same merge.
 *  - Search by words is ranked again here: a piece that holds more of the question's words comes first (one shared word
 *    is a weak fit, not a match), a word in the title counts more, and words are matched by their stem ("payments"
 *    finds "payment"). Each piece found is marked a strong or a weak fit.
 *  - What is found is put together per source: two pieces of one note come as one passage, with the source's date.
 *  - Recall: before the model is called, the person's message is searched too; strong fits only are given to the model
 *    with the message, so a question about what the person wrote is answered from it even when no search was asked.
 *
 * Private clips are never indexed. A source that changed is re-indexed by its content hash; a source that is gone
 * loses its pieces. What the index holds was read with the person's own rights.
 */
import { createHash } from 'node:crypto'
import type { SqlDb, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { TableDef } from '../../../src/platform/contracts.ts'
import { SYS } from '../../../src/platform/system-tables.ts'
import { noteToPlain } from '../../../src/notes/sanitize.ts'
import { currentEnvironment } from '../env-context.ts'
import type { AssistantSettings } from './settings.ts'
import type { Provider } from './provider.ts'
import { linkText, listLinks } from './links.ts'

export const CHUNK_CHARS = 1200
export const CHUNK_OVERLAP = 150
export const MAX_ITEMS_PER_SOURCE = 5000
export const MAX_CHUNKS = 20_000
export const MAX_VECTORS = 5000
export const EMBED_BATCH = 16
/** a piece this close by meaning to the question is a strong fit */
export const MEANING_STRONG = 0.5
/** recall: at most this many sources, each cut to this many characters */
export const RECALL_MAX = 3
export const RECALL_CHARS = 700
/** a source in words: note, task, clip, or the list a row is in */
export const sourceWord = (kind: string): string => (kind.startsWith('row:') ? `row of ${kind.slice(4)}` : kind === 'link' ? 'saved link' : kind)
const TEXT_TYPES = new Set(['text', 'multiline', 'email', 'url', 'phone', 'number', 'decimal', 'currency', 'date', 'datetime', 'choice', 'boolean', 'autonumber'])

export interface SourceItem { kind: string; sourceId: string; title: string; text: string; on?: string }
export type Fit = 'strong' | 'weak'
export interface Hit { kind: string; sourceId: string; title: string; text: string; by: 'words' | 'meaning' | 'both'; fit: Fit; on: string }
export interface IndexStats { chunks: number; added: number; removed: number; embedded: number; withVectors: number; problem: string }

/** a text in pieces of about `size` characters, cut at paragraph, line or sentence ends where possible, each starting a little before the last ended */
export function chunkText(textIn: string, size = CHUNK_CHARS, overlap = CHUNK_OVERLAP): string[] {
  const text = textIn.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (!text) return []
  if (text.length <= size) return [text]
  const out: string[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(text.length, start + size)
    if (end < text.length) {
      const piece = text.slice(start, end)
      const cut = Math.max(piece.lastIndexOf('\n\n'), piece.lastIndexOf('\n'), piece.lastIndexOf('. '), piece.lastIndexOf(' '))
      // a cut point in the second half only: otherwise the piece would be very short
      if (cut > size / 2) end = start + cut + 1
    }
    const piece = text.slice(start, end).trim()
    if (piece) out.push(piece)
    if (end >= text.length) break
    start = Math.max(end - overlap, start + 1)
  }
  return out
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'were', 'be', 'my', 'me', 'i', 'it', 'what', 'which', 'who', 'how', 'do', 'does', 'did', 'with', 'about', 'at', 'by', 'from', 'that', 'this', 'have', 'has', 'any', 'all',
  // Hindi written in Latin letters, as owners in India type it: question and filler words that say nothing to look for
  'ji', 'ko', 'ka', 'ki', 'ke', 'se', 'mein', 'me', 'hai', 'hain', 'tha', 'thi', 'the', 'kya', 'kitna', 'kitni', 'kitne', 'kab', 'kaise', 'kaun', 'kahan', 'kyun', 'mera', 'meri', 'mere', 'hamara', 'hamari', 'aur', 'ya', 'bhi', 'nahi', 'ho', 'kar', 'karna', 'kiya', 'diya', 'liya', 'wala', 'wali', 'wale', 'batao', 'bata', 'bolo', 'tha', 'ab', 'abhi', 'woh', 'wo', 'yeh', 'ye'])
/** the words of a question that are searched: letters and digits of any script, no filler words, at most 12 */
export function queryTerms(q: string): string[] {
  const words = (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 2 && !STOP.has(w))
  return [...new Set(words)].slice(0, 12)
}
/**
 * the stem of a word as a beginning to look for: English endings taken off a word in Latin letters (payments ->
 * payment, companies -> compan, booked -> book, paying -> pay). Other scripts and short words stay as they are.
 */
export function stem(w: string): string {
  if (!/^[a-z]+$/.test(w) || w.length <= 4) return w
  const cut = (n: number) => (w.length - n >= 3 ? w.slice(0, -n) : w)
  if (w.endsWith('ies')) return cut(3)
  if (/(ss|x|ch|sh)es$/.test(w)) return cut(2)
  if (w.endsWith('ing') && w.length > 5) return cut(3)
  if (w.endsWith('ed') && !w.endsWith('eed')) return cut(2)
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) return cut(1)
  return w
}
/** the beginnings searched for a question: stems, no repeats */
export const searchTerms = (q: string): string[] => [...new Set(queryTerms(q).map(stem))]
/** any of the words, the beginning of a word counts: the text of a PostgreSQL tsquery, or '' */
export const tsQuery = (q: string): string => searchTerms(q).map((w) => `'${w.replace(/'/g, '')}':*`).join(' | ')

/** how many of the beginnings a text holds at the start of a word */
function holds(text: string, terms: string[]): number {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  return terms.filter((t) => words.some((w) => w.startsWith(t))).length
}
export interface WordCandidate { id: string; title: string; text: string; rank: number }
/**
 * search by words ranked again: the share of the question's words a piece holds first (a piece with one of five words
 * is behind one with four), the title's share next, PostgreSQL's rank last. Strong: most of the words, or the one word.
 */
export function rankByWords(terms: string[], found: WordCandidate[]): { id: string; fit: Fit }[] {
  if (!terms.length) return []
  const scored = found.map((r) => {
    const inText = holds(`${r.title} ${r.text}`, terms)
    const inTitle = holds(r.title, terms)
    const cover = inText / terms.length
    const fit: Fit = (terms.length === 1 ? inText === 1 : cover >= 0.6 && inText >= 2) ? 'strong' : 'weak'
    return { id: r.id, fit, score: cover * 3 + (inTitle / terms.length) + Math.min(1, r.rank) * 0.5 }
  })
  return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).map(({ id, fit }) => ({ id, fit }))
}

/** pieces of one source in their order as one passage: the overlap of two pieces that follow each other is kept once */
export function joinParts(parts: { part: number; text: string }[]): string {
  const sorted = [...parts].sort((a, b) => a.part - b.part)
  let out = ''
  let last = -2
  for (const p of sorted) {
    if (!out) out = p.text
    else if (p.part === last + 1) {
      let k = Math.min(CHUNK_OVERLAP + 50, out.length, p.text.length)
      while (k > 10 && !out.endsWith(p.text.slice(0, k))) k--
      out += k > 10 ? p.text.slice(k) : `\n${p.text}`
    } else out += `\n[...]\n${p.text}`
    last = p.part
  }
  return out
}

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return -1
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]! }
  return na && nb ? dot / Math.sqrt(na * nb) : -1
}
/** merges ranked lists of ids: an id high in any list comes first (reciprocal rank fusion) */
export function fuse(lists: string[][], k = 60): string[] {
  const score = new Map<string, number>()
  for (const list of lists) list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)))
  return [...score.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).map(([id]) => id)
}

const sha = (s: string): string => createHash('sha1').update(s).digest('hex')
/** changed when the way pieces are stored changes: every piece is written again (v2: the title weighs more) */
const INDEX_VERSION = 'v2'
const str = (v: unknown): string => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v))
const T = (): string => `"${currentEnvironment().schema}"."ab_assistant_chunks"`
const CLIPS = (): string => `"${currentEnvironment().schema}"."ab_clips"`

/** a table row as text: its named values, one a line */
export function rowText(t: TableDef, row: Record<string, unknown>): string {
  const lines: string[] = []
  for (const c of t.columns) {
    if (!TEXT_TYPES.has(c.type)) continue
    const v = str(row[c.name]).trim()
    if (v) lines.push(`${c.displayName || c.name}: ${v}`)
  }
  return lines.join('\n')
}

export function createKnowledge(services: CoreServices) {
  let busy: Promise<unknown> = Promise.resolve()
  const one = <R>(fn: () => Promise<R>): Promise<R> => {
    const run = busy.then(fn, fn)
    busy = run.catch(() => {})
    return run
  }
  const lastRefresh = new Map<string, number>()

  /** everything that belongs in the index now, read as the person */
  async function gather(d: SqlDb, user: UserContext, s: AssistantSettings): Promise<SourceItem[]> {
    const items: SourceItem[] = []
    const tables = await services.meta.tables.list()
    const acts = tables.find((t) => t.id === SYS.activities)
    if (acts && (s.knowledge.notes || s.knowledge.tasks)) {
      const types = [...(s.knowledge.notes ? ['Note'] : []), ...(s.knowledge.tasks ? ['Task'] : [])]
      const res = await services.data.query(user, acts, { where: { col: 'Type', op: 'in', value: types }, select: ['id', 'Type', 'Subject', 'Description', 'Body', 'Status', 'DueOn', 'modifiedOn'], top: MAX_ITEMS_PER_SOURCE })
      for (const r of res.rows) {
        const note = str(r.Type) === 'Note'
        const body = note ? noteToPlain(str(r.Body)) : [str(r.Description), str(r.Status) ? `Status: ${str(r.Status)}` : '', str(r.DueOn) ? `Due: ${str(r.DueOn).slice(0, 10)}` : ''].filter(Boolean).join('\n')
        items.push({ kind: note ? 'note' : 'task', sourceId: str(r.id), title: str(r.Subject), text: body, on: str(r.modifiedOn) })
      }
    }
    {
      // clips the person kept for the assistant always; pinned and favourite ones when "use my clipboard" is on. What
      // is merely copied is not read (docs/plan/pa-clipboard-v2.md)
      const rows = await d.query<{ id: string; text: string; used_on: unknown }>(`SELECT id, text, used_on FROM ${CLIPS()} WHERE kind = 'text' AND NOT private AND (remember${s.knowledge.clips ? ' OR pinned OR favourite' : ''}) ORDER BY used_on DESC LIMIT ${MAX_ITEMS_PER_SOURCE}`)
      for (const r of rows) items.push({ kind: 'clip', sourceId: r.id, title: str(r.text).split('\n')[0]!.slice(0, 80), text: str(r.text), on: str(r.used_on) })
    }
    // links the person saved (links.ts): always, they were saved for the assistant
    for (const l of await listLinks(d, '', MAX_ITEMS_PER_SOURCE)) items.push({ kind: 'link', sourceId: l.id, title: l.title, text: linkText(l), on: l.savedOn })
    for (const name of s.knowledge.tables) {
      const t = tables.find((x) => !x.system && (x.name.toLowerCase() === name.toLowerCase() || x.displayName.toLowerCase() === name.toLowerCase()))
      if (!t) continue
      const res = await services.data.query(user, t, { top: MAX_ITEMS_PER_SOURCE })
      for (const r of res.rows) items.push({ kind: `row:${t.name}`, sourceId: str(r.id), title: `${t.displayName}: ${str(r[t.primaryColumn]) || str(r.id)}`, text: rowText(t, r), on: str(r.modifiedOn) })
    }
    return items
  }

  /** brings the index in line with the sources; embeds up to `embedMax` pieces that have no vector of the current model */
  function refresh(d: SqlDb, user: UserContext, s: AssistantSettings, provider: Provider | null, o: { embedMax: number }): Promise<IndexStats> {
    return one(async () => {
      const items = await gather(d, user, s)
      const want = new Map<string, { kind: string; sourceId: string; part: number; title: string; text: string; hash: string; on: string | null }>()
      for (const it of items) {
        const pieces = chunkText(it.text || it.title)
        for (const [part, text] of pieces.entries()) {
          if (want.size >= MAX_CHUNKS) break
          want.set(`${it.kind}:${it.sourceId}:${part}`, { kind: it.kind, sourceId: it.sourceId, part, title: it.title.slice(0, 300), text, hash: sha(`${INDEX_VERSION}\n${it.title}\n${text}`), on: it.on && !Number.isNaN(Date.parse(it.on)) ? it.on : null })
        }
      }
      const have = new Map((await d.query<{ id: string; hash: string }>(`SELECT id, hash FROM ${T()}`)).map((r) => [r.id, r.hash]))
      const gone = [...have.keys()].filter((id) => !want.has(id))
      let added = 0
      await d.tx(async (t) => {
        if (gone.length) await t.exec(`DELETE FROM ${T()} WHERE id = ANY($1::text[])`, [gone])
        for (const [id, c] of want) {
          if (have.get(id) === c.hash) continue
          added++
          await t.exec(
            `INSERT INTO ${T()} (id, kind, source_id, part, title, text, hash, tsv, embedding, embed_model, indexed_on, changed_on)
             VALUES ($1, $2, $3, $4, $5, $6, $7, setweight(to_tsvector('simple', $5), 'A') || setweight(to_tsvector('simple', $6), 'B'), NULL, '', now(), $8::timestamptz)
             ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, text = EXCLUDED.text, hash = EXCLUDED.hash, tsv = EXCLUDED.tsv, embedding = NULL, embed_model = '', indexed_on = now(), changed_on = EXCLUDED.changed_on`,
            [id, c.kind, c.sourceId, c.part, c.title, c.text, c.hash, c.on],
          )
        }
      })
      let embedded = 0
      let problem = ''
      const model = s.knowledge.embeddingModel
      if (model && provider && o.embedMax > 0) {
        const todo = await d.query<{ id: string; title: string; text: string }>(`SELECT id, title, text FROM ${T()} WHERE embedding IS NULL OR embed_model <> $1 ORDER BY indexed_on DESC LIMIT ${Math.floor(o.embedMax)}`, [model])
        try {
          for (let i = 0; i < todo.length; i += EMBED_BATCH) {
            const batch = todo.slice(i, i + EMBED_BATCH)
            const vectors = await provider.embed(model, batch.map((c) => `${c.title}\n${c.text}`))
            for (const [j, c] of batch.entries()) await d.exec(`UPDATE ${T()} SET embedding = $2::real[], embed_model = $3 WHERE id = $1`, [c.id, vectors[j], model])
            embedded += batch.length
          }
        } catch (e) {
          problem = `Search by meaning is not up to date: ${e instanceof Error ? e.message : 'the embedding model failed'}`
        }
      }
      lastRefresh.set(currentEnvironment().schema, Date.now())
      return { ...(await counts(d, model)), added, removed: gone.length, embedded, problem }
    })
  }

  async function counts(d: SqlDb, model: string): Promise<{ chunks: number; withVectors: number }> {
    const r = await d.query<{ n: number; v: number }>(`SELECT count(*)::int AS n, count(*) FILTER (WHERE embedding IS NOT NULL AND embed_model = $1 AND $1 <> '')::int AS v FROM ${T()}`, [model])
    return { chunks: r[0]!.n, withVectors: r[0]!.v }
  }

  interface Row { id: string; kind: string; source_id: string; part: number; title: string; text: string; changed_on: unknown; rank?: number }
  const COLS = 'id, kind, source_id, part, title, text, changed_on'
  /**
   * the sources that fit a question best, each as one passage (at most two pieces of it). queries: the question and up
   * to two other wordings. problem: why search by meaning was left out, or ''. wait: false does not wait for a refresh
   * under way (recall before the first model call must not)
   */
  async function search(d: SqlDb, s: AssistantSettings, provider: Provider | null, queryIn: string | string[], topIn?: number, o: { wait?: boolean } = {}): Promise<{ hits: Hit[]; problem: string }> {
    // a refresh under way (a chat request starts one beside its run) finishes first, so what was just written is found
    if (o.wait !== false) await busy
    const queries = [...new Set((Array.isArray(queryIn) ? queryIn : [queryIn]).map((q) => q.trim()).filter(Boolean))].slice(0, 3)
    const top = Math.min(12, Math.max(1, Math.floor(topIn ?? s.knowledge.results)))
    const rows = new Map<string, Row>()
    const lists: string[][] = []
    const byWords = new Set<string>()
    const strong = new Set<string>()
    for (const q of queries) {
      const tq = tsQuery(q)
      if (!tq) continue
      const found = await d.query<Row>(`SELECT ${COLS}, ts_rank_cd(tsv, q, 1) AS rank FROM ${T()}, to_tsquery('simple', $1) q WHERE tsv @@ q ORDER BY rank DESC, id LIMIT 60`, [tq])
      for (const r of found) rows.set(r.id, r)
      const ranked = rankByWords(searchTerms(q), found.map((r) => ({ id: r.id, title: r.title, text: r.text, rank: Number(r.rank) || 0 })))
      for (const x of ranked) { byWords.add(x.id); if (x.fit === 'strong') strong.add(x.id) }
      lists.push(ranked.slice(0, 30).map((x) => x.id))
    }
    const byMeaning = new Set<string>()
    let problem = ''
    const model = s.knowledge.embeddingModel
    if (model && provider && queries.length) {
      try {
        const vectors = await d.query<{ id: string; embedding: number[] }>(`SELECT id, embedding FROM ${T()} WHERE embedding IS NOT NULL AND embed_model = $1 ORDER BY indexed_on DESC LIMIT ${MAX_VECTORS}`, [model])
        if (vectors.length) {
          const qvs = await provider.embed(model, queries)
          const missing = new Set<string>()
          for (const qv of qvs) {
            const near = vectors.map((v) => ({ id: v.id, score: cosine(qv, v.embedding.map(Number)) })).filter((v) => v.score > 0.2).sort((x, y) => y.score - x.score).slice(0, 30)
            for (const v of near) { byMeaning.add(v.id); if (v.score >= MEANING_STRONG) strong.add(v.id); if (!rows.has(v.id)) missing.add(v.id) }
            lists.push(near.map((v) => v.id))
          }
          if (missing.size) for (const r of await d.query<Row>(`SELECT ${COLS} FROM ${T()} WHERE id = ANY($1::text[])`, [[...missing]])) rows.set(r.id, r)
        }
      } catch (e) {
        problem = `Searched by words only: ${e instanceof Error ? e.message : 'the embedding model failed'}`
      }
    }
    // per source, in the order of the merge: its best pieces (at most two) as one passage
    const sources = new Map<string, Row[]>()
    for (const id of fuse(lists)) {
      const r = rows.get(id)
      if (!r) continue
      const key = `${r.kind}\u0000${r.source_id}`
      const have = sources.get(key)
      if (have) { if (have.length < 2) have.push(r) } else if (sources.size < top) sources.set(key, [r])
    }
    const hits: Hit[] = []
    for (const parts of sources.values()) {
      const first = parts[0]!
      const ids = parts.map((p) => p.id)
      const w = ids.some((id) => byWords.has(id)), m = ids.some((id) => byMeaning.has(id))
      const on = first.changed_on instanceof Date ? first.changed_on.toISOString() : first.changed_on ? String(first.changed_on) : ''
      hits.push({ kind: first.kind, sourceId: first.source_id, title: first.title, text: joinParts(parts), by: w && m ? 'both' : m ? 'meaning' : 'words', fit: ids.some((id) => strong.has(id)) ? 'strong' : 'weak', on: on.slice(0, 10) })
    }
    return { hits, problem }
  }

  /**
   * what the person wrote that fits a message well, as a note for the model given with the message (strong fits only,
   * at most three, each cut short), or '' when nothing fits well or recall is off. Never fails a request.
   */
  async function recall(d: SqlDb, s: AssistantSettings, provider: Provider | null, message: string): Promise<string> {
    if (!s.knowledge.auto || searchTerms(message).length === 0) return ''
    try {
      const { hits } = await search(d, s, provider, message.slice(0, 500), RECALL_MAX, { wait: false })
      const good = hits.filter((h) => h.fit === 'strong')
      if (!good.length) return ''
      return `From the person's own ${good.length === 1 ? 'note or list' : 'notes and lists'} (found for this message; use only what answers it, say which one you used by its title, and use search_knowledge for more): ${good.map((h, i) => `[${i + 1}] ${sourceWord(h.kind)} "${h.title}"${h.on ? ` (${h.on})` : ''}: ${h.text.length > RECALL_CHARS ? `${h.text.slice(0, RECALL_CHARS)}...` : h.text}`).join('\n')}${good.some((h) => h.kind === 'link') ? '\nA saved link is opened with open_web_page and its Address, when the person asks to open, show or go to it.' : ''}`
    } catch {
      return ''
    }
  }

  return {
    refresh, search, recall,
    status: (d: SqlDb, s: AssistantSettings) => counts(d, s.knowledge.embeddingModel),
    /** before a request: bring the index up to date unless that was done in the last minute; never fails the request */
    async refreshIfStale(d: SqlDb, user: UserContext, s: AssistantSettings, provider: Provider | null, maxAgeMs = 60_000): Promise<void> {
      if (Date.now() - (lastRefresh.get(currentEnvironment().schema) ?? 0) < maxAgeMs) return
      await refresh(d, user, s, provider, { embedMax: 64 }).catch(() => {})
    },
    /** a source changed here (a link saved): the next refresh is not put off */
    stale: () => { lastRefresh.delete(currentEnvironment().schema) },
    /** tests: the next request re-reads the sources */
    forget: () => lastRefresh.clear(),
  }
}
export type Knowledge = ReturnType<typeof createKnowledge>
