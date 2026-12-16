/**
 * The assistant's knowledge index (Appbuilder Personal P6): retrieval over the person's own notes, tasks, text clips
 * and the tables they choose. Everything is stored and searched in the device database (ab_assistant_chunks).
 *
 *  - By words: always. PostgreSQL full-text search with the 'simple' configuration (no language is assumed), any of
 *    the question's words, the beginning of a word counts.
 *  - By meaning: when an embedding model is set (the same provider; with Ollama it runs on this device). The vectors
 *    are kept in the database and compared here (no extension is needed). If the embedding model fails, search by
 *    words still works and the failure is reported.
 *  - Both lists are merged by rank (reciprocal rank fusion).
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
import { keptClipsSql } from '../clipboard/index.ts'
import type { AssistantSettings } from './settings.ts'
import type { Provider } from './provider.ts'

export const CHUNK_CHARS = 1200
export const CHUNK_OVERLAP = 150
export const MAX_ITEMS_PER_SOURCE = 5000
export const MAX_CHUNKS = 20_000
export const MAX_VECTORS = 5000
export const EMBED_BATCH = 16
const TEXT_TYPES = new Set(['text', 'multiline', 'email', 'url', 'phone', 'number', 'decimal', 'currency', 'date', 'datetime', 'choice', 'boolean', 'autonumber'])

export interface SourceItem { kind: string; sourceId: string; title: string; text: string }
export interface Hit { kind: string; sourceId: string; title: string; text: string; by: 'words' | 'meaning' | 'both' }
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

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'were', 'be', 'my', 'me', 'i', 'it', 'what', 'which', 'who', 'how', 'do', 'does', 'did', 'with', 'about', 'at', 'by', 'from', 'that', 'this', 'have', 'has', 'any', 'all'])
/** the words of a question that are searched: letters and digits of any script, no filler words, at most 12 */
export function queryTerms(q: string): string[] {
  const words = (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 2 && !STOP.has(w))
  return [...new Set(words)].slice(0, 12)
}
/** any of the words, the beginning of a word counts: the text of a PostgreSQL tsquery, or '' */
export const tsQuery = (q: string): string => queryTerms(q).map((w) => `'${w.replace(/'/g, '')}':*`).join(' | ')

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
      const res = await services.data.query(user, acts, { where: { col: 'Type', op: 'in', value: types }, select: ['id', 'Type', 'Subject', 'Description', 'Body', 'Status', 'DueOn'], top: MAX_ITEMS_PER_SOURCE })
      for (const r of res.rows) {
        const note = str(r.Type) === 'Note'
        const body = note ? noteToPlain(str(r.Body)) : [str(r.Description), str(r.Status) ? `Status: ${str(r.Status)}` : '', str(r.DueOn) ? `Due: ${str(r.DueOn).slice(0, 10)}` : ''].filter(Boolean).join('\n')
        items.push({ kind: note ? 'note' : 'task', sourceId: str(r.id), title: str(r.Subject), text: body })
      }
    }
    if (s.knowledge.clips) {
      const rows = await d.query<{ id: string; text: string }>(`SELECT id, text FROM ${CLIPS()} WHERE kind = 'text' AND NOT private AND ${keptClipsSql()} ORDER BY used_on DESC LIMIT ${MAX_ITEMS_PER_SOURCE}`)
      for (const r of rows) items.push({ kind: 'clip', sourceId: r.id, title: str(r.text).split('\n')[0]!.slice(0, 80), text: str(r.text) })
    }
    for (const name of s.knowledge.tables) {
      const t = tables.find((x) => !x.system && (x.name.toLowerCase() === name.toLowerCase() || x.displayName.toLowerCase() === name.toLowerCase()))
      if (!t) continue
      const res = await services.data.query(user, t, { top: MAX_ITEMS_PER_SOURCE })
      for (const r of res.rows) items.push({ kind: `row:${t.name}`, sourceId: str(r.id), title: `${t.displayName}: ${str(r[t.primaryColumn]) || str(r.id)}`, text: rowText(t, r) })
    }
    return items
  }

  /** brings the index in line with the sources; embeds up to `embedMax` pieces that have no vector of the current model */
  function refresh(d: SqlDb, user: UserContext, s: AssistantSettings, provider: Provider | null, o: { embedMax: number }): Promise<IndexStats> {
    return one(async () => {
      const items = await gather(d, user, s)
      const want = new Map<string, { kind: string; sourceId: string; part: number; title: string; text: string; hash: string }>()
      for (const it of items) {
        const pieces = chunkText(it.text || it.title)
        for (const [part, text] of pieces.entries()) {
          if (want.size >= MAX_CHUNKS) break
          want.set(`${it.kind}:${it.sourceId}:${part}`, { kind: it.kind, sourceId: it.sourceId, part, title: it.title.slice(0, 300), text, hash: sha(`${it.title}\n${text}`) })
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
            `INSERT INTO ${T()} (id, kind, source_id, part, title, text, hash, tsv, embedding, embed_model, indexed_on)
             VALUES ($1, $2, $3, $4, $5, $6, $7, to_tsvector('simple', $5 || ' ' || $6), NULL, '', now())
             ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, text = EXCLUDED.text, hash = EXCLUDED.hash, tsv = EXCLUDED.tsv, embedding = NULL, embed_model = '', indexed_on = now()`,
            [id, c.kind, c.sourceId, c.part, c.title, c.text, c.hash],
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

  interface Row { id: string; kind: string; source_id: string; title: string; text: string }
  /** the pieces that fit a question best. problem: why search by meaning was left out, or '' */
  async function search(d: SqlDb, s: AssistantSettings, provider: Provider | null, query: string, topIn?: number): Promise<{ hits: Hit[]; problem: string }> {
    // a refresh under way (a chat request starts one beside its run) finishes first, so what was just written is found
    await busy
    const top = Math.min(12, Math.max(1, Math.floor(topIn ?? s.knowledge.results)))
    const rows = new Map<string, Row>()
    const lists: string[][] = []
    const tq = tsQuery(query)
    let words: string[] = []
    if (tq) {
      const found = await d.query<Row>(`SELECT id, kind, source_id, title, text FROM ${T()}, to_tsquery('simple', $1) q WHERE tsv @@ q ORDER BY ts_rank_cd(tsv, q) DESC, id LIMIT 30`, [tq])
      for (const r of found) rows.set(r.id, r)
      words = found.map((r) => r.id)
      lists.push(words)
    }
    let meaning: string[] = []
    let problem = ''
    const model = s.knowledge.embeddingModel
    if (model && provider && query.trim()) {
      try {
        const vectors = await d.query<{ id: string; embedding: number[] }>(`SELECT id, embedding FROM ${T()} WHERE embedding IS NOT NULL AND embed_model = $1 ORDER BY indexed_on DESC LIMIT ${MAX_VECTORS}`, [model])
        if (vectors.length) {
          const [qv] = await provider.embed(model, [query])
          meaning = vectors.map((v) => ({ id: v.id, score: cosine(qv!, v.embedding.map(Number)) })).filter((v) => v.score > 0.2).sort((x, y) => y.score - x.score).slice(0, 30).map((v) => v.id)
          lists.push(meaning)
          const missing = meaning.filter((id) => !rows.has(id))
          if (missing.length) for (const r of await d.query<Row>(`SELECT id, kind, source_id, title, text FROM ${T()} WHERE id = ANY($1::text[])`, [missing])) rows.set(r.id, r)
        }
      } catch (e) {
        problem = `Searched by words only: ${e instanceof Error ? e.message : 'the embedding model failed'}`
      }
    }
    const hits: Hit[] = []
    for (const id of fuse(lists).slice(0, top)) {
      const r = rows.get(id)
      if (r) hits.push({ kind: r.kind, sourceId: r.source_id, title: r.title, text: r.text, by: words.includes(id) && meaning.includes(id) ? 'both' : meaning.includes(id) ? 'meaning' : 'words' })
    }
    return { hits, problem }
  }

  return {
    refresh, search,
    status: (d: SqlDb, s: AssistantSettings) => counts(d, s.knowledge.embeddingModel),
    /** before a request: bring the index up to date unless that was done in the last minute; never fails the request */
    async refreshIfStale(d: SqlDb, user: UserContext, s: AssistantSettings, provider: Provider | null, maxAgeMs = 60_000): Promise<void> {
      if (Date.now() - (lastRefresh.get(currentEnvironment().schema) ?? 0) < maxAgeMs) return
      await refresh(d, user, s, provider, { embedMax: 64 }).catch(() => {})
    },
    /** tests: the next request re-reads the sources */
    forget: () => lastRefresh.clear(),
  }
}
export type Knowledge = ReturnType<typeof createKnowledge>
