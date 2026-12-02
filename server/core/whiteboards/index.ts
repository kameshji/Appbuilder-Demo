/**
 * Whiteboards of Appbuilder Personal (docs/plan/personal-spec.md section 10, package P3; docs/dev/personal.md).
 * A board is one row: a name and the scene (the drawing as Excalidraw's own JSON: elements, a few view settings, and
 * embedded images). Nothing leaves the device.
 *
 *   GET    /api/v1/whiteboards          the boards (no scenes), how many the licence allows
 *   POST   /api/v1/whiteboards          { name } -> a new empty board; refused beyond the licence's limit
 *   GET    /api/v1/whiteboards/:id      one board with its scene
 *   PUT    /api/v1/whiteboards/:id      { version, name?, scene? }: saved only when `version` is the stored one,
 *                                       otherwise 409 (another window saved first; nothing is overwritten)
 *   DELETE /api/v1/whiteboards/:id
 *
 * Personal only: outside Personal every route answers 404. The table (ab_whiteboards, per environment) is created with
 * the other metadata tables (meta-store.ts environmentDdl), so backups and restores carry it.
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { creationLock, limitMessage } from '../limits.ts'
import { personalFor } from '../personal/edition.ts'

export { WHITEBOARD_TABLES, whiteboardsEnvironmentDdl } from './ddl.ts'

/** a scene with its embedded images; larger drawings are refused instead of being cut */
export const SCENE_MAX_BYTES = 30 * 1024 * 1024
export const SCENE_MAX_ELEMENTS = 50_000
export const NAME_MAX = 120

const T = (): string => `"${currentEnvironment().schema}"."ab_whiteboards"`
const EMPTY_SCENE = JSON.stringify({ elements: [], appState: {}, files: {} })
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const notFound = () => new HttpError(404, 'not-found', 'Whiteboard not found.')

/** view settings of a scene that are kept (everything else in appState is per-session state of the editor) */
const APP_STATE_KEYS = ['viewBackgroundColor', 'gridSize', 'gridStep', 'gridModeEnabled', 'scrollX', 'scrollY', 'zoom', 'theme'] as const

/**
 * A scene as stored: elements (objects with an id), the kept view settings, and embedded files (data: URLs of images
 * only). Throws 422 for anything else. Returns the JSON text.
 */
export function sceneText(input: unknown): string {
  const bad = (msg: string) => new HttpError(422, 'invalid', msg, 'scene')
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('The scene must be an object.')
  const s = input as { elements?: unknown; appState?: unknown; files?: unknown }
  if (!Array.isArray(s.elements)) throw bad('The scene needs its elements.')
  if (s.elements.length > SCENE_MAX_ELEMENTS) throw bad(`A whiteboard holds at most ${SCENE_MAX_ELEMENTS} elements.`)
  for (const e of s.elements) {
    if (!e || typeof e !== 'object' || Array.isArray(e) || typeof (e as { id?: unknown }).id !== 'string' || typeof (e as { type?: unknown }).type !== 'string') throw bad('The scene has an element that is not a drawing element.')
  }
  const appState: Record<string, unknown> = {}
  if (s.appState && typeof s.appState === 'object' && !Array.isArray(s.appState)) {
    for (const k of APP_STATE_KEYS) {
      const v = (s.appState as Record<string, unknown>)[k]
      if (v !== undefined && (v === null || ['string', 'number', 'boolean'].includes(typeof v) || (k === 'zoom' && typeof v === 'object'))) appState[k] = v
    }
  }
  const files: Record<string, unknown> = {}
  if (s.files !== undefined && s.files !== null) {
    if (typeof s.files !== 'object' || Array.isArray(s.files)) throw bad('The scene\'s files must be an object.')
    for (const [id, f] of Object.entries(s.files as Record<string, unknown>)) {
      const o = f as { dataURL?: unknown; mimeType?: unknown } | null
      // images only, embedded: a file entry never points anywhere outside the scene
      if (!o || typeof o !== 'object' || typeof o.dataURL !== 'string' || !/^data:image\/(png|jpeg|gif|webp|svg\+xml|bmp|x-icon|avif|jfif);base64,/.test(o.dataURL)) throw bad('A whiteboard can hold images only.')
      files[id] = f
    }
  }
  const text = JSON.stringify({ elements: s.elements, appState, files })
  if (Buffer.byteLength(text, 'utf8') > SCENE_MAX_BYTES) throw bad(`This whiteboard is larger than ${SCENE_MAX_BYTES / 1024 / 1024} MB with its images. Remove or shrink an image.`)
  return text
}

export function boardName(v: unknown): string {
  const name = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''
  if (!name) throw new HttpError(422, 'invalid', 'Give the whiteboard a name.', 'name')
  if (name.length > NAME_MAX) throw new HttpError(422, 'invalid', `A name has at most ${NAME_MAX} characters.`, 'name')
  return name
}

interface Row { id: string; name: string; version: number; modified_on: unknown; created_on: unknown; bytes?: number; scene?: string }
const summary = (r: Row) => ({ id: r.id, name: r.name, version: r.version, createdOn: iso(r.created_on), modifiedOn: iso(r.modified_on), ...(r.bytes !== undefined ? { bytes: Number(r.bytes) } : {}) })

/**
 * A new board, refused beyond the licence's limit (`max`; null = no limit). The count and the insert run in one
 * transaction behind the creation lock (limits.ts): several windows at once cannot take more than the free places.
 * Joins the caller's transaction when there is one.
 */
export function addWhiteboard(d: SqlDb, b: { id: string; name: string; scene: string; ownerId: string }, max: number | null): Promise<Row> {
  return d.tx(async (t) => {
    if (max !== null) await creationLock(t, 'whiteboards', currentEnvironment().schema)
    const rows = await t.query<Row>(
      `INSERT INTO ${T()} (id, name, scene, owner_id) SELECT $1, $2, $3, $4 WHERE $5::int IS NULL OR (SELECT count(*) FROM ${T()}) < $5::int
       RETURNING id, name, version, created_on, modified_on`,
      [b.id, b.name, b.scene, b.ownerId, max],
    )
    if (!rows.length) throw new HttpError(403, 'limit_reached', limitMessage('whiteboards', max ?? 0))
    return rows[0]!
  })
}

export function whiteboardRoutes(router: Router, services: CoreServices): void {
  const db = (): SqlDb => {
    // Personal only: in the suite these routes do not exist
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const d = services.state.db
    if (!d) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
    return d
  }
  const limit = (): number | null => personalFor(services).entitlements.whiteboards
  const body = (ctx: Ctx): Record<string, unknown> => {
    const b = ctx.body
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(422, 'invalid', 'Request body must be a JSON object.')
    return b as Record<string, unknown>
  }

  router.add('GET', '/whiteboards', async () => {
    const rows = await db().query<Row>(`SELECT id, name, version, created_on, modified_on, octet_length(scene) AS bytes FROM ${T()} ORDER BY modified_on DESC, id`)
    return { whiteboards: rows.map(summary), limit: limit() }
  }, { auth: 'user' })

  router.add('POST', '/whiteboards', async (ctx) => {
    const d = db()
    const name = boardName(body(ctx).name)
    return summary(await addWhiteboard(d, { id: services.uid('wb'), name, scene: EMPTY_SCENE, ownerId: ctx.user!.user.id }, limit()))
  }, { auth: 'user' })

  router.add('GET', '/whiteboards/:id', async (ctx) => {
    const rows = await db().query<Row>(`SELECT id, name, version, created_on, modified_on, scene FROM ${T()} WHERE id = $1`, [ctx.params.id])
    if (!rows.length) throw notFound()
    let scene: unknown
    try {
      scene = JSON.parse(rows[0]!.scene!)
    } catch {
      throw new HttpError(500, 'storage', 'This whiteboard cannot be read.')
    }
    return { ...summary(rows[0]!), scene }
  }, { auth: 'user' })

  router.add('PUT', '/whiteboards/:id', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (!Number.isInteger(b.version) || (b.version as number) < 1) throw new HttpError(422, 'invalid', 'version is the version this change was made on.', 'version')
    const name = b.name === undefined ? null : boardName(b.name)
    const scene = b.scene === undefined ? null : sceneText(b.scene)
    if (name === null && scene === null) throw new HttpError(422, 'invalid', 'Nothing to save: give a name or a scene.')
    const rows = await d.query<Row>(
      `UPDATE ${T()} SET name = COALESCE($3, name), scene = COALESCE($4, scene), version = version + 1, modified_on = now()
        WHERE id = $1 AND version = $2 RETURNING id, name, version, created_on, modified_on`,
      [ctx.params.id, b.version, name, scene],
    )
    if (rows.length) return summary(rows[0]!)
    const cur = await d.query<Row>(`SELECT version FROM ${T()} WHERE id = $1`, [ctx.params.id])
    if (!cur.length) throw notFound()
    throw new HttpError(409, 'conflict', 'This whiteboard was changed in another window. Open it again to see that version; your last change was not saved.', undefined, { version: cur[0]!.version })
  }, { auth: 'user', maxBodyMB: 40 })

  router.add('DELETE', '/whiteboards/:id', async (ctx) => {
    const r = await db().exec(`DELETE FROM ${T()} WHERE id = $1`, [ctx.params.id])
    if (!r.affectedRows) throw notFound()
    return { ok: true }
  }, { auth: 'user' })
}
