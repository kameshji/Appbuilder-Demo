/**
 * The clipboard of PA Studio (docs/plan/pa-clipboard-v2.md; docs/dev/personal.md). A history of what the person
 * copied or kept: text, images and files, in the database of this computer. The phone's pages come from here too, so
 * both devices read the same history. Nothing leaves this computer.
 *
 *   GET    /api/v1/clipboard?q=&kind=&only=     the clips (only: unsorted, favourite, pinned), pinned first, newest first
 *   GET    /api/v1/clipboard/latest?after=&wait= the newest copy for the other device's clipboard, files sent here, unsorted count;
 *                                                with wait (seconds, at most 120) the answer waits for a new copy (the phone's background link)
 *   POST   /api/v1/clipboard/text               { text, html?, private?, via?, copiedAt?, send?, sync? } -> the clip
 *                                                (html: rich text as copied, kept next to the text; the page shows it sanitized)
 *   POST   /api/v1/clipboard/file?name=&private=1&via=&copiedAt=&send=1   raw body -> the clip (an image by its bytes)
 *   GET    /api/v1/clipboard/:id                one clip, text in full
 *   GET    /api/v1/clipboard/:id/data           its bytes; shown in a page only when it is an image, a download otherwise
 *   PATCH  /api/v1/clipboard/:id                { pinned?, favourite?, private? }
 *   POST   /api/v1/clipboard/:id/file           { to: note | task | link | memory | keep } -> where it went
 *   POST   /api/v1/clipboard/:id/send           to the other device (its clipboard for text and images, a download for files)
 *   POST   /api/v1/clipboard/:id/received       the other device took a clip sent to it
 *   POST   /api/v1/clipboard/sorted             every unsorted clip stays as it is
 *   DELETE /api/v1/clipboard/:id
 *   POST   /api/v1/clipboard/clear              removes every clip that is neither pinned nor favourite
 *
 * Rules (CLIP_LIMITS): the same content again is the same clip and moves to the top. The history keeps the newest
 * `history` clips that are neither pinned nor favourite; the oldest of those goes first. Pinned and favourite clips
 * never drop off (at most `kept` of them). The total size drops the oldest of the history too; when pinned and
 * favourite clips alone fill it, a new clip is refused.
 *
 * Where a clip came from: `source` is the device of the session ('phone' for a paired phone's session, 'pc'
 * otherwise), `via` how it came ('page', 'copy', 'share', 'menu'). A copied, shared or menu clip is unsorted: the
 * person decides where it goes (POST /:id/file); nothing is filed on its own.
 *
 * Sync: a copied (or sent) text or image that is not private and fits `syncBytes` gets `sync_on`; the other device
 * asks GET /latest and puts the newest one on its own clipboard. Files never sync; "send" makes one a download on the
 * other device.
 *
 * `private` hides the text in the list; private clips never sync and no reader other than the person (the assistant)
 * sees them. Copied text that looks like a password or key is kept as private.
 *
 * Personal only: outside Personal every route answers 404.
 */
import { createHash } from 'node:crypto'
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { personalFor } from '../personal/edition.ts'
import { SYS } from '../../../src/platform/system-tables.ts'
import { linkAddress, pageAbout, saveLink } from '../assistant/links.ts'

export { CLIPBOARD_TABLES, clipboardEnvironmentDdl } from './ddl.ts'

const MB = 1024 * 1024
/** changed by tests only */
export const CLIP_LIMITS = {
  /** one image or file kept */
  clipBytes: 25 * MB,
  /** one file sent to the other device */
  sendBytes: 100 * MB,
  /** an image that syncs to the other device's clipboard */
  syncBytes: 10 * MB,
  /** one text */
  textBytes: 1 * MB,
  /** clips that are neither pinned nor favourite */
  history: 50,
  /** pinned and favourite clips */
  kept: 500,
  /** all clips together */
  totalBytes: 1024 * MB,
}
/** characters of a text shown in the list; the whole text comes from GET /clipboard/:id */
export const PREVIEW_CHARS = 2000
export const FILE_NAME_MAX = 200
const ROUTE_MAX_MB = 101

export type ClipKind = 'text' | 'image' | 'file'
const KINDS: ClipKind[] = ['text', 'image', 'file']
export type ClipSource = 'pc' | 'phone'
export type ClipVia = 'page' | 'copy' | 'share' | 'menu'
const VIAS: ClipVia[] = ['page', 'copy', 'share', 'menu']
export type FileTo = 'note' | 'task' | 'link' | 'memory' | 'keep'
const FILE_TO: FileTo[] = ['note', 'task', 'link', 'memory', 'keep']

const C = (): string => `"${currentEnvironment().schema}"."ab_clips"`
const B = (): string => `"${currentEnvironment().schema}"."ab_clip_blobs"`
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const notFound = () => new HttpError(404, 'not-found', 'Clip not found.')
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const other = (s: ClipSource): ClipSource => (s === 'phone' ? 'pc' : 'phone')
const sourceOf = (ctx: Ctx): ClipSource => (ctx.user?.device ? 'phone' : 'pc')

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

/** a list shows the HTML of a rich text clip up to this size; a larger one comes with the clip on its own */
export const LIST_HTML_CHARS = 50_000

/** rich text as copied, or null: a string within the text limit (it is never served as a page, only shown sanitized) */
export function clipHtml(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string') throw new HttpError(422, 'invalid', 'html is text.', 'html')
  if (v.includes('\u0000')) throw new HttpError(422, 'invalid', 'This rich text cannot be kept: it holds a character that is not text.', 'html')
  if (Buffer.byteLength(v, 'utf8') > CLIP_LIMITS.textBytes) throw new HttpError(413, 'invalid', `The formatting of a text clip holds at most ${CLIP_LIMITS.textBytes / MB} MB.`, 'html')
  return v.trim() ? v : null
}

/** a text clip: a string with something in it, within the limit; 422 otherwise */
export function clipText(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(422, 'invalid', 'There is no text to keep.', 'text')
  if (v.includes('\u0000')) throw new HttpError(422, 'invalid', 'This text cannot be kept: it holds a character that is not text.', 'text')
  if (Buffer.byteLength(v, 'utf8') > CLIP_LIMITS.textBytes) throw new HttpError(413, 'invalid', `A text clip holds at most ${CLIP_LIMITS.textBytes / MB} MB. Keep it as a file instead.`, 'text')
  return v
}

/**
 * Does this copied text look like a password or a key? One word of 12 to 128 characters that mixes at least three
 * of: small letters, capitals, digits, signs. Not a web or mail address. Such a copy is kept as private.
 */
export function looksSecret(text: string): boolean {
  const t = text.trim()
  if (t.length < 12 || t.length > 128 || /\s/.test(t)) return false
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^www\./i.test(t) || /^[^@]+@[^@]+\.[a-z]{2,}$/i.test(t)) return false
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(t)).length
  return classes >= 3
}

/** a web address the whole text is (http or https, or www.), or null */
export function linkOf(text: string): string | null {
  const t = text.trim()
  if (!t || /\s/.test(t) || t.length > 2000) return null
  const withScheme = /^www\./i.test(t) ? `https://${t}` : t
  try {
    const u = new URL(withScheme)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.') ? u.href : null
  } catch {
    return null
  }
}

/** the first line of a text, short: a note's or task's title */
export function titleOf(text: string, max = 80): string {
  const line = text.trim().split('\n')[0]!.trim().replace(/\s+/g, ' ')
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const paragraphs = (text: string): string => text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')

function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

interface Row {
  id: string; kind: ClipKind; text: string | null; file_name: string; mime: string; bytes: number | string; pinned: boolean; private: boolean
  favourite: boolean; source: ClipSource; via: ClipVia; sorted: boolean; filed_to: string | null; filed_ref: string | null; remember: boolean
  sync_on: unknown; sent_to: ClipSource | null; received_on: unknown; html: string | null
  created_on: unknown; used_on: unknown; inserted?: boolean; more?: boolean
}
const COLS = 'id, kind, file_name, mime, bytes, pinned, private, favourite, source, via, sorted, filed_to, filed_ref, remember, sync_on, sent_to, received_on, created_on, used_on, html'
/** a clip as the API gives it. text: the preview in a list, all of it for one clip; left out for a private clip in a list */
function clip(r: Row, o: { list: boolean }) {
  const out: Record<string, unknown> = {
    id: r.id, kind: r.kind, bytes: Number(r.bytes), pinned: r.pinned, favourite: r.favourite, private: r.private,
    source: r.source, via: r.via, sorted: r.sorted, filedTo: r.filed_to, remember: r.remember,
    syncOn: r.sync_on ? iso(r.sync_on) : null, sentTo: r.sent_to, receivedOn: r.received_on ? iso(r.received_on) : null,
    createdOn: iso(r.created_on), usedOn: iso(r.used_on),
  }
  if (r.kind === 'text') {
    if (!(o.list && r.private)) out.text = r.text ?? ''
    if (o.list) out.more = !!r.more
    out.link = !r.private && r.text ? linkOf(r.text) : null
    // rich text: its HTML (a list leaves out a private clip's and a very long one's; the clip on its own has it)
    out.rich = !!r.html
    if (r.html && !(o.list && (r.private || r.html.length > LIST_HTML_CHARS))) out.html = r.html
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

interface NewClip {
  kind: ClipKind; text: string | null; fileName: string; mime: string; data: Buffer; private: boolean
  /** rich text: the HTML as copied */
  html?: string | null
  source: ClipSource; via: ClipVia; copiedAt?: Date; send?: boolean
  /** false: kept in the history only, not put on the other device's clipboard (Phone Link on the PC already moves it) */
  sync?: boolean
}
/** the way to add a clip of each server (set by clipboardRoutes), for other parts of the server (the assistant's tool) */
/** the most a waiting /clipboard/latest is held (the phone's background link asks again right away) */
export const LATEST_WAIT_MAX_S = 120
/** who waits for the next synced copy: woken by add() once it is stored (per server, so per workspace of this process) */
const waiting = new WeakMap<CoreServices, Set<() => void>>()
function waitersOf(services: CoreServices): Set<() => void> {
  let w = waiting.get(services)
  if (!w) waiting.set(services, (w = new Set()))
  return w
}
/** waits until the next synced copy is stored, the time is up or the asker has gone; true when a copy came */
export function nextSyncedCopy(services: CoreServices, ms: number, gone?: { once(e: 'close', f: () => void): unknown; off?(e: 'close', f: () => void): unknown }): Promise<boolean> {
  const w = waitersOf(services)
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const done = (came: boolean) => {
      if (!w.delete(wake)) return
      if (timer) clearTimeout(timer)
      gone?.off?.('close', left)
      resolve(came)
    }
    const wake = () => done(true)
    const left = () => done(false)
    w.add(wake)
    timer = setTimeout(left, ms)
    gone?.once('close', left)
  })
}
function wakeWaiters(services: CoreServices): void {
  for (const f of [...waitersOf(services)]) f()
}

const adders = new WeakMap<CoreServices, (d: SqlDb, userId: string, c: NewClip) => Promise<Record<string, unknown>>>()
/** a text clip added by the server itself, under the same rules as POST /clipboard/text (sorted, no sync) */
export function addTextClip(services: CoreServices, d: SqlDb, userId: string, text: string): Promise<Record<string, unknown>> {
  const add = adders.get(services)
  if (!add) throw new HttpError(503, 'unavailable', 'The clipboard is not available.')
  const t = clipText(text)
  return add(d, userId, { kind: 'text', text: t, fileName: '', mime: 'text/plain', data: Buffer.from(t, 'utf8'), private: false, source: 'pc', via: 'page' })
}

/** a time the device says it copied something: within the last day and not later than now; otherwise now */
export function copiedAt(v: unknown, now = Date.now()): Date {
  const t = typeof v === 'string' && v ? Date.parse(v) : NaN
  return Number.isFinite(t) && t <= now && t > now - 24 * 3600_000 ? new Date(t) : new Date(now)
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
  const viaOf = (v: unknown): ClipVia => {
    if (v === undefined || v === null || v === '') return 'page'
    if (!VIAS.includes(v as ClipVia)) throw new HttpError(422, 'invalid', 'via is page, copy, share or menu.', 'via')
    return v as ClipVia
  }

  /**
   * Adds a clip, or moves the same clip to the top; then makes room: the oldest clips of the history (neither pinned
   * nor favourite) until it is within its limits. Refused (and nothing changed) when pinned and favourite clips alone
   * fill the total size.
   */
  async function add(d: SqlDb, userId: string, c: NewClip): Promise<Record<string, unknown>> {
    const bytes = c.data.length
    const hash = sha256(c.data)
    const full = new HttpError(422, 'invalid', 'The clipboard is full of pinned and favourite clips. Unpin or delete some to make room.')
    // a secret-looking copy is kept as private; private clips never sync
    const priv = c.private || (c.kind === 'text' && c.via !== 'page' && looksSecret(c.text ?? ''))
    const syncs = !priv && c.sync !== false && (c.via === 'copy' || !!c.send) && (c.kind === 'text' || (c.kind === 'image' && bytes <= CLIP_LIMITS.syncBytes))
    const at = c.copiedAt ?? new Date()
    // the newest synced copy coming back from the other device (it was put on that clipboard) keeps where it came from
    const keepSync = `EXCLUDED.sync_on IS NULL OR (c.sync_on IS NOT NULL AND c.sync_on >= (SELECT max(sync_on) FROM ${C()}))`
    const stored = await oneWriter(() => d.tx(async (t) => {
      const rows = await t.query<Row>(
        `INSERT INTO ${C()} AS c (id, kind, text, file_name, mime, bytes, sha256, private, owner_id, source, via, sorted, sync_on, sent_to, html, created_on, used_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, clock_timestamp(), clock_timestamp())
         ON CONFLICT (sha256, kind, file_name) DO UPDATE SET used_on = clock_timestamp(), private = c.private OR EXCLUDED.private,
           html = COALESCE(EXCLUDED.html, c.html),
           source = CASE WHEN ${keepSync} THEN c.source ELSE EXCLUDED.source END,
           sync_on = CASE WHEN ${keepSync} THEN c.sync_on ELSE EXCLUDED.sync_on END,
           sent_to = COALESCE(EXCLUDED.sent_to, c.sent_to),
           received_on = CASE WHEN EXCLUDED.sent_to IS NOT NULL THEN NULL ELSE c.received_on END
         RETURNING ${COLS}, text, (xmax = 0) AS inserted`,
        [services.uid('clip'), c.kind, c.text, c.fileName, c.mime, bytes, hash, priv, userId, c.source, c.via, c.via === 'page', syncs ? at : null, c.send ? other(c.source) : null, c.kind === 'text' ? (c.html ?? null) : null],
      )
      const row = rows[0]!
      if (row.inserted) {
        if (c.kind !== 'text') await t.exec(`INSERT INTO ${B()} (clip_id, data) VALUES ($1, $2)`, [row.id, c.data])
        const others = await t.query<{ id: string; bytes: string; kept: boolean }>(`SELECT id, bytes, (pinned OR favourite) AS kept FROM ${C()} WHERE id <> $1 ORDER BY (pinned OR favourite) DESC, used_on ASC, id`, [row.id])
        let history = others.filter((o) => !o.kept).length + 1
        let total = others.reduce((n, o) => n + Number(o.bytes), bytes)
        const drop: string[] = []
        for (const o of others) {
          if (history <= CLIP_LIMITS.history && total <= CLIP_LIMITS.totalBytes) break
          if (o.kept) continue
          drop.push(o.id)
          history--
          total -= Number(o.bytes)
        }
        // throwing undoes the insert as well
        if (total > CLIP_LIMITS.totalBytes) throw full
        if (drop.length) await t.exec(`DELETE FROM ${C()} WHERE id = ANY($1::text[])`, [drop])
      }
      return { ...clip(row, { list: false }), again: !row.inserted }
    }))
    // after the commit: a device waiting for the other one's copy asks again now
    if (syncs || c.send) wakeWaiters(services)
    return stored
  }

  adders.set(services, add)

  router.add('GET', '/clipboard', async (ctx) => {
    const d = db()
    const where = ['TRUE']
    const params: unknown[] = [PREVIEW_CHARS]
    const kind = ctx.query.get('kind')
    if (kind) {
      if (!KINDS.includes(kind as ClipKind)) throw new HttpError(422, 'invalid', 'kind is text, image or file.', 'kind')
      params.push(kind)
      where.push(`kind = $${params.length}`)
    }
    const only = ctx.query.get('only')
    if (only) {
      const cond = ({ unsorted: 'NOT sorted', favourite: 'favourite', pinned: 'pinned' } as Record<string, string>)[only]
      if (!cond) throw new HttpError(422, 'invalid', 'only is unsorted, favourite or pinned.', 'only')
      where.push(cond)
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
    const all = await d.query<{ n: number; bytes: string; unsorted: number }>(`SELECT count(*)::int AS n, COALESCE(sum(bytes), 0) AS bytes, (count(*) FILTER (WHERE NOT sorted))::int AS unsorted FROM ${C()}`)
    return { clips: rows.map((r) => clip(r, { list: true })), count: all[0]!.n, totalBytes: Number(all[0]!.bytes), unsorted: all[0]!.unsorted, limits: { ...CLIP_LIMITS } }
  }, { auth: 'user' })

  /**
   * What this device needs, asked every few seconds: the newest copy made on the other device (text in full) when it
   * is newer than `after`, the clips the other device sent here that this one has not taken, and how many wait to be sorted.
   */
  router.add('GET', '/clipboard/latest', async (ctx) => {
    const d = db()
    const me = sourceOf(ctx)
    const afterRaw = ctx.query.get('after')
    const after = afterRaw && Number.isFinite(Date.parse(afterRaw)) ? Date.parse(afterRaw) : null
    const waitRaw = ctx.query.get('wait')
    const wait = waitRaw === null ? 0 : Number(waitRaw)
    if (!Number.isInteger(wait) || wait < 0 || wait > LATEST_WAIT_MAX_S) throw new HttpError(422, 'invalid', `wait is a whole number of seconds, 0 to ${LATEST_WAIT_MAX_S}.`, 'wait')
    const answer = await latest(d, me, after)
    // nothing new: held until the other device's next copy (or the time is up); then answered as it stands
    if (!wait || answer.clip) return answer
    const came = await nextSyncedCopy(services, wait * 1000, ctx.req)
    return came && !ctx.req.destroyed ? latest(d, me, after) : answer
  }, { auth: 'user' })

  async function latest(d: SqlDb, me: ClipSource, after: number | null) {
    const newest = await d.query<Row>(
      `SELECT ${COLS}, text FROM ${C()} WHERE sync_on IS NOT NULL AND NOT private AND (kind = 'text' OR (kind = 'image' AND bytes <= $1)) ORDER BY sync_on DESC, id DESC LIMIT 1`,
      [CLIP_LIMITS.syncBytes],
    )
    const n = newest[0]
    const fresh = !!n && n.source !== me && (after === null || Date.parse(iso(n.sync_on)) > after)
    const sent = await d.query<Row>(`SELECT ${COLS}, left(text, 200) AS text FROM ${C()} WHERE sent_to = $1 AND received_on IS NULL ORDER BY used_on DESC LIMIT 20`, [me])
    const count = await d.query<{ unsorted: number }>(`SELECT (count(*) FILTER (WHERE NOT sorted))::int AS unsorted FROM ${C()}`)
    return {
      me,
      clip: fresh ? clip(n, { list: false }) : null,
      // where the newest synced copy is, so a device can tell that its own copy is the newest
      newest: n ? { id: n.id, source: n.source, syncOn: iso(n.sync_on) } : null,
      sent: sent.map((r) => clip(r, { list: true })),
      unsorted: count[0]!.unsorted,
    }
  }

  router.add('POST', '/clipboard/text', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const text = clipText(b.text)
    return add(d, ctx.user!.user.id, {
      kind: 'text', text, html: clipHtml(b.html), fileName: '', mime: 'text/plain', data: Buffer.from(text, 'utf8'), private: flag(b.private, 'private') ?? false,
      source: sourceOf(ctx), via: viaOf(b.via), copiedAt: copiedAt(b.copiedAt), send: flag(b.send, 'send') ?? false, sync: flag(b.sync, 'sync') ?? true,
    })
  }, { auth: 'user', maxBodyMB: 8 })

  router.add('POST', '/clipboard/file', async (ctx) => {
    const d = db()
    const send = ctx.query.get('send') === '1'
    const via = viaOf(ctx.query.get('via'))
    const limit = send ? CLIP_LIMITS.sendBytes : CLIP_LIMITS.clipBytes
    const tooBig = send ? `A file sent to the other device is at most ${Math.round(limit / MB)} MB.` : `A clip holds at most ${Math.round(limit / MB)} MB.`
    const data = ctx.readBody ? await ctx.readBody(limit).catch((e: unknown) => {
      if (e instanceof HttpError && e.status === 413) e.message = tooBig
      throw e
    }) : (ctx.rawBody ?? Buffer.alloc(0))
    if (data.length > limit) throw new HttpError(413, 'invalid', tooBig)
    if (!data.length) throw new HttpError(422, 'invalid', 'The file is empty.')
    const image = imageMime(data)
    const fileName = clipFileName(ctx.query.get('name'), image ? `image.${IMAGE_EXT[image]}` : 'file')
    return add(d, ctx.user!.user.id, {
      kind: image ? 'image' : 'file', text: null, fileName, mime: image ?? 'application/octet-stream', data, private: ctx.query.get('private') === '1',
      source: sourceOf(ctx), via, copiedAt: copiedAt(ctx.query.get('copiedAt')), send, sync: ctx.query.get('sync') !== '0',
    })
  }, { auth: 'user', raw: true, streamBody: true, maxBodyMB: ROUTE_MAX_MB })

  router.add('POST', '/clipboard/clear', async () => {
    const d = db()
    const r = await oneWriter(() => d.exec(`DELETE FROM ${C()} WHERE NOT pinned AND NOT favourite`))
    return { deleted: r.affectedRows }
  }, { auth: 'user' })

  router.add('POST', '/clipboard/sorted', async () => {
    const d = db()
    const r = await oneWriter(() => d.exec(`UPDATE ${C()} SET sorted = true, filed_to = COALESCE(filed_to, 'keep') WHERE NOT sorted`))
    return { sorted: r.affectedRows }
  }, { auth: 'user' })

  router.add('GET', '/clipboard/:id', async (ctx) => {
    const rows = await db().query<Row>(`SELECT ${COLS}, text FROM ${C()} WHERE id = $1`, [ctx.params.id])
    if (!rows.length) throw notFound()
    return clip(rows[0]!, { list: false })
  }, { auth: 'user' })

  router.add('GET', '/clipboard/:id/data', async (ctx) => {
    const d = db()
    const rows = await d.query<Row & { data: Buffer | null }>(
      `SELECT c.id, c.kind, c.text, c.file_name, c.mime, b.data FROM ${C()} c LEFT JOIN ${B()} b ON b.clip_id = c.id WHERE c.id = $1`, [ctx.params.id],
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
    const favourite = flag(b.favourite, 'favourite')
    const priv = flag(b.private, 'private')
    if (pinned === undefined && priv === undefined && favourite === undefined) throw new HttpError(422, 'invalid', 'Nothing to change: give pinned, favourite or private.')
    const rows = await oneWriter(() => d.tx(async (t) => {
      const was = await t.query<{ kept: boolean }>(`SELECT (pinned OR favourite) AS kept FROM ${C()} WHERE id = $1 FOR UPDATE`, [ctx.params.id])
      if (!was.length) throw notFound()
      if (!was[0]!.kept && (pinned || favourite)) {
        const n = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${C()} WHERE pinned OR favourite`)
        if (n[0]!.n >= CLIP_LIMITS.kept) throw new HttpError(422, 'invalid', `At most ${CLIP_LIMITS.kept} clips can be pinned or favourite. Unpin some first.`)
      }
      // a clip that leaves the kept ones comes back into the history as the newest, so it is not dropped at once
      return t.query<Row>(
        `UPDATE ${C()} SET pinned = COALESCE($2, pinned), favourite = COALESCE($3, favourite), private = COALESCE($4, private),
                sync_on = CASE WHEN COALESCE($4, private) THEN NULL ELSE sync_on END,
                used_on = CASE WHEN (pinned OR favourite) AND NOT (COALESCE($2, pinned) OR COALESCE($3, favourite)) THEN clock_timestamp() ELSE used_on END,
                sorted = sorted OR COALESCE($2, false) OR COALESCE($3, false)
          WHERE id = $1 RETURNING ${COLS}, text`,
        [ctx.params.id, pinned ?? null, favourite ?? null, priv ?? null],
      )
    }))
    return clip(rows[0]!, { list: false })
  }, { auth: 'user' })

  /** the person decides where a clip goes: a note, a task, a saved link, the assistant's knowledge, or it stays as it is */
  router.add('POST', '/clipboard/:id/file', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const to = b.to as FileTo
    if (!FILE_TO.includes(to)) throw new HttpError(422, 'invalid', 'to is note, task, link, memory or keep.', 'to')
    const rows = await d.query<Row>(`SELECT ${COLS}, text FROM ${C()} WHERE id = $1`, [ctx.params.id])
    const r = rows[0]
    if (!r) throw notFound()
    const text = r.text ?? ''
    if (to !== 'keep' && r.kind !== 'text') throw new HttpError(422, 'invalid', 'Only text can go to a note, a task, a link or the assistant.', 'to')
    let filed: { to: FileTo; id: string | null; title: string } = { to, id: null, title: '' }
    if (to === 'note' || to === 'task') {
      const acts = (await services.meta.tables.list()).find((x) => x.id === SYS.activities)
      if (!acts) throw new HttpError(422, 'invalid', 'Tasks and notes are not available in this workspace.')
      const title = titleOf(text, to === 'note' ? 80 : 200)
      const row = to === 'note'
        ? await services.data.insert(ctx.user!, acts, { Type: 'Note', Subject: title, Body: paragraphs(text), Status: 'Open' })
        : await services.data.insert(ctx.user!, acts, { Type: 'Task', Subject: title, ...(text.trim().includes('\n') ? { Description: text.trim() } : {}), Priority: 'Normal', Status: 'Open', AssignedTo: ctx.user!.user.id })
      filed = { to, id: String(row.id), title }
    } else if (to === 'link') {
      const url = linkOf(text)
      if (!url) throw new HttpError(422, 'invalid', 'This text is not a web address.', 'to')
      const address = linkAddress(url)
      const about = await pageAbout(address)
      const saved = await saveLink(d, services.uid('link'), { url: address, title: about.title, description: about.description })
      filed = { to, id: saved.link.id, title: saved.link.title }
    } else if (to === 'memory') {
      if (r.private) throw new HttpError(422, 'invalid', 'A private clip is never given to the assistant. Make it not private first.', 'to')
      filed = { to, id: null, title: titleOf(text) }
    }
    const done = await oneWriter(() => d.query<Row>(
      `UPDATE ${C()} SET sorted = true, filed_to = $2, filed_ref = $3, remember = remember OR $4 WHERE id = $1 RETURNING ${COLS}, text`,
      [r.id, to, filed.id, to === 'memory'],
    ))
    if (!done.length) throw notFound()
    return { clip: clip(done[0]!, { list: false }), filed }
  }, { auth: 'user' })

  /** to the other device: its clipboard for text and images (not private), a download there for every kind */
  router.add('POST', '/clipboard/:id/send', async (ctx) => {
    const d = db()
    const me = sourceOf(ctx)
    const syncs = `NOT private AND (kind = 'text' OR (kind = 'image' AND bytes <= $4))`
    const rows = await oneWriter(() => d.query<Row>(
      `UPDATE ${C()} SET sent_to = $2, received_on = NULL, used_on = clock_timestamp(),
              source = CASE WHEN ${syncs} THEN $3 ELSE source END,
              sync_on = CASE WHEN ${syncs} THEN clock_timestamp() ELSE sync_on END
        WHERE id = $1 RETURNING ${COLS}, text`,
      [ctx.params.id, other(me), me, CLIP_LIMITS.syncBytes],
    ))
    if (!rows.length) throw notFound()
    return clip(rows[0]!, { list: false })
  }, { auth: 'user' })

  router.add('POST', '/clipboard/:id/received', async (ctx) => {
    const d = db()
    const r = await oneWriter(() => d.exec(`UPDATE ${C()} SET received_on = clock_timestamp() WHERE id = $1 AND sent_to = $2`, [ctx.params.id, sourceOf(ctx)]))
    if (!r.affectedRows) throw notFound()
    return { ok: true }
  }, { auth: 'user' })

  router.add('DELETE', '/clipboard/:id', async (ctx) => {
    const d = db()
    const r = await oneWriter(() => d.exec(`DELETE FROM ${C()} WHERE id = $1`, [ctx.params.id]))
    if (!r.affectedRows) throw notFound()
    return { ok: true }
  }, { auth: 'user' })
}
