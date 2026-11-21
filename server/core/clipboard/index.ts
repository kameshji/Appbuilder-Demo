/**
 * The clipboard of Appbuilder Personal (docs/plan/personal-spec.md section 10, package P4; docs/dev/personal.md).
 * A history of what the person chose to keep: text, images and files. Everything is stored in the database of this
 * device; nothing leaves it. A clip is kept only when the person adds it (the Clipboard page: capture, paste, drop);
 * nothing watches the system clipboard.
 *
 *   GET    /api/v1/clipboard?q=&kind=     the clips, newest first, pinned first (text of a private clip is left out)
 *   POST   /api/v1/clipboard/text         { text, private? } -> the clip
 *   POST   /api/v1/clipboard/file?name=&private=1   raw body -> the clip (an image when the bytes are PNG, JPEG, GIF or WebP)
 *   GET    /api/v1/clipboard/:id          one clip, text in full
 *   GET    /api/v1/clipboard/:id/data     its bytes; shown in the page only when it is an image, a download otherwise
 *   PATCH  /api/v1/clipboard/:id          { pinned?, private? }
 *   DELETE /api/v1/clipboard/:id
 *   POST   /api/v1/clipboard/clear        removes every clip that is not pinned
 *
 * Rules (CLIP_LIMITS): the same content again is the same clip and moves to the top; a clip that is not pinned is
 * dropped after 30 days, or earlier when the history is full (the oldest first); pinned clips are never dropped: when
 * they alone fill the history, a new clip is refused.
 *
 * `private` is the mark for clips that hold something sensitive: their text is not in the list (the page shows it on
 * request) and any later reader that is not the person (the assistant of package P6) must skip them.
 *
 * Personal only: outside Personal every route answers 404.
 */
import { createHash } from 'node:crypto'
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { personalFor } from '../personal/edition.ts'

export { CLIPBOARD_TABLES, clipboardEnvironmentDdl } from './ddl.ts'

const MB = 1024 * 1024
/** changed by tests only */
export const CLIP_LIMITS = {
  /** one image or file */
  clipBytes: 25 * MB,
  /** one text */
  textBytes: 1 * MB,
  /** clips in the history */
  clips: 500,
  /** days a clip that is not pinned is kept after it was last added */
  unpinnedDays: 30,
  /** all clips together */
  totalBytes: 1024 * MB,
}
/** characters of a text shown in the list; the whole text comes from GET /clipboard/:id */
export const PREVIEW_CHARS = 2000
export const FILE_NAME_MAX = 200
const ROUTE_MAX_MB = 26

export type ClipKind = 'text' | 'image' | 'file'
const KINDS: ClipKind[] = ['text', 'image', 'file']

const C = (): string => `"${currentEnvironment().schema}"."ab_clips"`
const B = (): string => `"${currentEnvironment().schema}"."ab_clip_blobs"`
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const notFound = () => new HttpError(404, 'not-found', 'Clip not found.')
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

/** the image type of these bytes when a browser may show them in a page (by content, never by the name or header) */
export function imageMime(b: Buffer): string | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && (b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a')) return 'image/gif'
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}
const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** a file name as stored: the last part of a path, no control characters, not empty, not endless */
export function clipFileName(v: unknown, fallback = 'file'): string {
  let name = typeof v === 'string' ? v : ''
  name = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ')
  if (!name || name === '.' || name === '..') return fallback
  if (name.length > FILE_NAME_MAX) {
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : ''
    name = name.slice(0, FILE_NAME_MAX - ext.length) + ext
  }
  return name
}

/** a text clip: a string with something in it, within the limit; 422 otherwise */
export function clipText(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(422, 'invalid', 'There is no text to keep.', 'text')
  if (v.includes('\u0000')) throw new HttpError(422, 'invalid', 'This text cannot be kept: it holds a character that is not text.', 'text')
  if (Buffer.byteLength(v, 'utf8') > CLIP_LIMITS.textBytes) throw new HttpError(413, 'invalid', `A text clip holds at most ${CLIP_LIMITS.textBytes / MB} MB. Keep it as a file instead.`, 'text')
  return v
}

function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

interface Row {
  id: string; kind: ClipKind; text: string | null; file_name: string; mime: string; bytes: number | string; pinned: boolean; private: boolean
  created_on: unknown; used_on: unknown; inserted?: boolean; more?: boolean
}
const COLS = 'id, kind, file_name, mime, bytes, pinned, private, created_on, used_on'
/** a clip as the API gives it. text: the preview in a list, all of it for one clip; left out for a private clip in a list */
function clip(r: Row, o: { list: boolean }) {
  const out: Record<string, unknown> = {
    id: r.id, kind: r.kind, bytes: Number(r.bytes), pinned: r.pinned, private: r.private, createdOn: iso(r.created_on), usedOn: iso(r.used_on),
  }
  if (r.kind === 'text') {
    if (!(o.list && r.private)) out.text = r.text ?? ''
    if (o.list) out.more = !!r.more
  } else {
    out.fileName = r.file_name
    out.mime = r.mime
  }
  return out
}

/** one writer at a time: adding a clip and making room for it are several statements */
let writing: Promise<unknown> = Promise.resolve()
function oneWriter<T>(fn: () => Promise<T>): Promise<T> {
  const run = writing.then(fn, fn)
  writing = run.catch(() => {})
  return run
}

/** SQL: a clip that is kept (pinned, or added within the last days) */
export const keptClipsSql = (): string => `(pinned OR used_on > now() - make_interval(days => ${Math.max(0, Math.floor(CLIP_LIMITS.unpinnedDays))}))`

interface NewClip { kind: ClipKind; text: string | null; fileName: string; mime: string; data: Buffer; private: boolean }
/** the way to add a clip of each server (set by clipboardRoutes), for other parts of the server (the assistant's tool) */
const adders = new WeakMap<CoreServices, (d: SqlDb, userId: string, c: NewClip) => Promise<Record<string, unknown>>>()
/** a text clip added by the server itself, under the same rules as POST /clipboard/text */
export function addTextClip(services: CoreServices, d: SqlDb, userId: string, text: string): Promise<Record<string, unknown>> {
  const add = adders.get(services)
  if (!add) throw new HttpError(503, 'unavailable', 'The clipboard is not available.')
  const t = clipText(text)
  return add(d, userId, { kind: 'text', text: t, fileName: '', mime: 'text/plain', data: Buffer.from(t, 'utf8'), private: false })
}

export function clipboardRoutes(router: Router, services: CoreServices): void {
  const db = (): SqlDb => {
    // Personal only: in the suite these routes do not exist
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const d = services.state.db
    if (!d) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
    return d
  }
  const body = (ctx: Ctx): Record<string, unknown> => {
    const b = ctx.body
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(422, 'invalid', 'Request body must be a JSON object.')
    return b as Record<string, unknown>
  }
  const flag = (v: unknown, name: string): boolean | undefined => {
    if (v === undefined) return undefined
    if (typeof v !== 'boolean') throw new HttpError(422, 'invalid', `${name} is true or false.`, name)
    return v
  }
  const kept = keptClipsSql

  /**
   * Adds a clip, or moves the same clip to the top; then makes room: clips past their days, then the oldest that are
   * not pinned until the history is within its limits. Refused (and nothing changed) when pinned clips alone fill it.
   */
  async function add(d: SqlDb, userId: string, c: NewClip): Promise<Record<string, unknown>> {
    const bytes = c.data.length
    const hash = sha256(c.data)
    const full = new HttpError(422, 'invalid', 'The clipboard is full of pinned clips. Unpin or delete some to make room.')
    return oneWriter(() => d.tx(async (t) => {
      const rows = await t.query<Row>(
        `INSERT INTO ${C()} AS c (id, kind, text, file_name, mime, bytes, sha256, private, owner_id, created_on, used_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, clock_timestamp(), clock_timestamp())
         ON CONFLICT (sha256, kind, file_name) DO UPDATE SET used_on = clock_timestamp(), private = c.private OR EXCLUDED.private
         RETURNING ${COLS}, text, (xmax = 0) AS inserted`,
        [services.uid('clip'), c.kind, c.text, c.fileName, c.mime, bytes, hash, c.private, userId],
      )
      const row = rows[0]!
      if (row.inserted) {
        if (c.kind !== 'text') await t.exec(`INSERT INTO ${B()} (clip_id, data) VALUES ($1, $2)`, [row.id, c.data])
        await t.exec(`DELETE FROM ${C()} WHERE NOT ${kept()} AND id <> $1`, [row.id])
        const others = await t.query<{ id: string; bytes: string; pinned: boolean }>(`SELECT id, bytes, pinned FROM ${C()} WHERE id <> $1 ORDER BY pinned DESC, used_on ASC, id`, [row.id])
        let count = others.length + 1
        let total = others.reduce((n, o) => n + Number(o.bytes), bytes)
        const drop: string[] = []
        for (const o of others) {
          if (count <= CLIP_LIMITS.clips && total <= CLIP_LIMITS.totalBytes) break
          if (o.pinned) continue
          drop.push(o.id)
          count--
          total -= Number(o.bytes)
        }
        // throwing undoes the insert as well
        if (count > CLIP_LIMITS.clips || total > CLIP_LIMITS.totalBytes) throw full
        if (drop.length) await t.exec(`DELETE FROM ${C()} WHERE id = ANY($1::text[])`, [drop])
      }
      return { ...clip(row, { list: false }), again: !row.inserted }
    }))
  }

  adders.set(services, add)

  router.add('GET', '/clipboard', async (ctx) => {
    const d = db()
    const where = [kept()]
    const params: unknown[] = [PREVIEW_CHARS]
    const kind = ctx.query.get('kind')
    if (kind) {
      if (!KINDS.includes(kind as ClipKind)) throw new HttpError(422, 'invalid', 'kind is text, image or file.', 'kind')
      params.push(kind)
      where.push(`kind = $${params.length}`)
    }
    const q = (ctx.query.get('q') ?? '').trim().slice(0, 200)
    if (q) {
      // the words as typed: % and _ are not wildcards
      params.push('%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%')
      where.push(`(text ILIKE $${params.length} OR file_name ILIKE $${params.length})`)
    }
    const rows = await d.query<Row>(
      `SELECT ${COLS}, left(text, $1) AS text, (char_length(text) > $1) AS more FROM ${C()} WHERE ${where.join(' AND ')} ORDER BY pinned DESC, used_on DESC, id DESC`,
      params,
    )
    const all = await d.query<{ n: number; bytes: string }>(`SELECT count(*)::int AS n, COALESCE(sum(bytes), 0) AS bytes FROM ${C()} WHERE ${kept()}`)
    return { clips: rows.map((r) => clip(r, { list: true })), count: all[0]!.n, totalBytes: Number(all[0]!.bytes), limits: { ...CLIP_LIMITS } }
  }, { auth: 'user' })

  router.add('POST', '/clipboard/text', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const text = clipText(b.text)
    return add(d, ctx.user!.user.id, { kind: 'text', text, fileName: '', mime: 'text/plain', data: Buffer.from(text, 'utf8'), private: flag(b.private, 'private') ?? false })
  }, { auth: 'user', maxBodyMB: 8 })

  router.add('POST', '/clipboard/file', async (ctx) => {
    const d = db()
    const limit = CLIP_LIMITS.clipBytes
    const tooBig = `A clip holds at most ${Math.round(limit / MB)} MB.`
    const data = ctx.readBody ? await ctx.readBody(limit).catch((e: unknown) => {
      if (e instanceof HttpError && e.status === 413) e.message = tooBig
      throw e
    }) : (ctx.rawBody ?? Buffer.alloc(0))
    if (data.length > limit) throw new HttpError(413, 'invalid', tooBig)
    if (!data.length) throw new HttpError(422, 'invalid', 'The file is empty.')
    const image = imageMime(data)
    const fileName = clipFileName(ctx.query.get('name'), image ? `image.${IMAGE_EXT[image]}` : 'file')
    return add(d, ctx.user!.user.id, { kind: image ? 'image' : 'file', text: null, fileName, mime: image ?? 'application/octet-stream', data, private: ctx.query.get('private') === '1' })
  }, { auth: 'user', raw: true, streamBody: true, maxBodyMB: ROUTE_MAX_MB })

  router.add('POST', '/clipboard/clear', async () => {
    const d = db()
    const r = await oneWriter(() => d.exec(`DELETE FROM ${C()} WHERE NOT pinned`))
    return { deleted: r.affectedRows }
  }, { auth: 'user' })

  router.add('GET', '/clipboard/:id', async (ctx) => {
    const rows = await db().query<Row>(`SELECT ${COLS}, text FROM ${C()} WHERE id = $1 AND ${kept()}`, [ctx.params.id])
    if (!rows.length) throw notFound()
    return clip(rows[0]!, { list: false })
  }, { auth: 'user' })

  router.add('GET', '/clipboard/:id/data', async (ctx) => {
    const d = db()
    const rows = await d.query<Row & { data: Buffer | null }>(
      `SELECT c.id, c.kind, c.text, c.file_name, c.mime, b.data FROM ${C()} c LEFT JOIN ${B()} b ON b.clip_id = c.id WHERE c.id = $1 AND ${kept()}`, [ctx.params.id],
    )
    const r = rows[0]
    if (!r) throw notFound()
    const data = r.kind === 'text' ? Buffer.from(r.text ?? '', 'utf8') : r.data
    if (!data) throw new HttpError(500, 'storage', 'This clip cannot be read.')
    // only an image (decided by its bytes when it was added) is shown in a page; everything else is a download
    const inline = r.kind === 'image' && ctx.query.get('download') !== '1'
    return {
      raw: true as const,
      headers: {
        'Content-Type': r.kind === 'image' ? r.mime : r.kind === 'text' ? 'text/plain; charset=utf-8' : 'application/octet-stream',
        'Content-Length': String(data.length),
        'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', r.kind === 'text' ? 'clip.txt' : r.file_name),
        'X-Content-Type-Options': 'nosniff',
        // content the person put there, on our origin: it never runs script
        'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
        'Cache-Control': 'private, no-store',
      },
      body: data,
    }
  }, { auth: 'user' })

  router.add('PATCH', '/clipboard/:id', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const pinned = flag(b.pinned, 'pinned')
    const priv = flag(b.private, 'private')
    if (pinned === undefined && priv === undefined) throw new HttpError(422, 'invalid', 'Nothing to change: give pinned or private.')
    const rows = await oneWriter(() => d.query<Row>(
      `UPDATE ${C()} SET pinned = COALESCE($2, pinned), private = COALESCE($3, private),
              used_on = CASE WHEN $2::boolean IS FALSE AND pinned THEN clock_timestamp() ELSE used_on END
        WHERE id = $1 AND ${kept()} RETURNING ${COLS}, text`,
      [ctx.params.id, pinned ?? null, priv ?? null],
    ))
    if (!rows.length) throw notFound()
    return clip(rows[0]!, { list: false })
  }, { auth: 'user' })

  router.add('DELETE', '/clipboard/:id', async (ctx) => {
    const d = db()
    const r = await oneWriter(() => d.exec(`DELETE FROM ${C()} WHERE id = $1`, [ctx.params.id]))
    if (!r.affectedRows) throw notFound()
    return { ok: true }
  }, { auth: 'user' })
}
