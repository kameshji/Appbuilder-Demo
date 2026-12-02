/**
 * Own templates and template status (docs/dev/templates.md "Own templates", "Status").
 *
 * A person saves one of their assets as a template: the server snapshots the asset's definition and the definitions of
 * the tables it uses (columns, settings, events, relationships; never rows), into ab_user_templates. Kinds: app, table,
 * flow (automation), dashboard, print template, whiteboard, note, connection (its settings without any secret, token,
 * password or key). Using one makes a copy with a new name, through the same functions the asset's own routes and the
 * package imports use (addApp, ensurePkgTables, the flow store and validation, the print service, ...): tables it
 * carries are created when no table of that name exists, otherwise the existing table is reused; flows arrive turned
 * off. Every change is audited (template.own.*).
 *
 * Every template has a status: draft, published or inactive. Own templates keep it in their row; a built-in template is
 * published unless ab_template_status says otherwise. Only a published template can be used (409 otherwise).
 */
import type { AppDef } from '../../../src/contracts.ts'
import type { TableDef } from '../../../src/platform/contracts.ts'
import type { FlowDefinition } from '../../../src/platform/flows.ts'
import { SYS } from '../../../src/platform/system-tables.ts'
import { TEMPLATE_STATUSES, type TemplateStatus } from '../../../src/templates/format.ts'
import { OWN_KINDS, OWN_KIND_LABEL, type OwnTemplate, type OwnTemplateKind, type UseOwnTemplateResult } from '../../../src/templates/own.ts'
import type { Ctx, Services, SqlDb, UserContext } from '../contracts.ts'
import { HttpError } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { limitMessage } from '../limits.ts'
import { personalFor } from '../personal/edition.ts'
import { boardName, sceneText } from '../whiteboards/index.ts'
import type { Flows } from '../flows/index.ts'
import type { FlowDoc } from '../flows/store.ts'
import { exportFlows } from '../flows/alm.ts'
import { applyDashboards, dashboardTables, exportDashboards, readPkgDashboards } from '../dashboards/alm.ts'
import { canView, dashboardRow } from '../dashboards/compute.ts'
import { exportPrintTemplates, readPkgPrintTemplates } from '../print/alm.ts'
import { addApp, appEntry, ensurePkgTables, importPkgEventsAsCopies, readPkgApp, readPkgTables, tableEntry, tablesUsedBy } from '../../routes/meta/packages.ts'
import { audit } from '../../routes/meta/tables-core.ts'
import { toIdentifier, uniqueIdentifier, uniqueLabel } from '../../routes/meta/util.ts'
import { findTemplate } from './catalogue.ts'

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const invalid = (m: string, field?: string) => new HttpError(422, 'invalid', m, field)
const notFound = (m = 'Template not found.') => new HttpError(404, 'not-found', m)
const me = (ctx: Ctx): UserContext => {
  if (!ctx.user) throw new HttpError(401, 'unauthenticated', 'Please sign in.')
  return ctx.user
}
const db = (s: Services): SqlDb => {
  const d = (s as CoreServices).state?.db
  if (!d) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
  return d
}
const T = (t: string): string => `"${currentEnvironment().schema}"."${t}"`
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const flowsOf = (s: Services): Flows | undefined => (s as unknown as { flows?: Flows }).flows

export const NAME_MAX = 100
export const DESCRIPTION_MAX = 1000

/* ------------------------------------------------------------------ status */

export function readStatus(v: unknown, fallback?: TemplateStatus): TemplateStatus {
  if (v === undefined && fallback) return fallback
  if (!TEMPLATE_STATUSES.includes(v as TemplateStatus)) throw invalid('The status is draft, published or inactive.', 'status')
  return v as TemplateStatus
}

const NOT_PUBLISHED: Record<Exclude<TemplateStatus, 'published'>, string> = {
  draft: 'is a draft: publish it before using it',
  inactive: 'is inactive: publish it again before using it',
}
const refuseUnpublished = (name: string, status: TemplateStatus): HttpError =>
  new HttpError(409, 'conflict', `The template "${name}" ${NOT_PUBLISHED[status as 'draft']}.`, 'status')

/** built-in template id -> its status here (only the ones that are not published have a row) */
export async function builtinStatuses(s: Services): Promise<Map<string, TemplateStatus>> {
  const rows = await db(s).query<{ template_id: string; status: TemplateStatus }>(`SELECT template_id, status FROM ${T('ab_template_status')}`)
  return new Map(rows.map((r) => [r.template_id, r.status]))
}

/** 409 when a built-in template is not published here (the plan and install routes call it) */
export async function assertBuiltinPublished(s: Services, id: string): Promise<void> {
  const r = await db(s).query<{ status: TemplateStatus }>(`SELECT status FROM ${T('ab_template_status')} WHERE template_id = $1`, [id])
  const st = r[0]?.status
  if (st && st !== 'published') throw refuseUnpublished(findTemplate(id)?.pkg.name ?? id, st)
}

export async function setBuiltinStatus(s: Services, ctx: Ctx, id: string, raw: unknown): Promise<{ id: string; status: TemplateStatus }> {
  const u = me(ctx)
  if (!findTemplate(id)) throw notFound()
  const status = readStatus(raw)
  if (status === 'published') await db(s).exec(`DELETE FROM ${T('ab_template_status')} WHERE template_id = $1`, [id])
  else {
    await db(s).exec(
      `INSERT INTO ${T('ab_template_status')} (template_id, status, modified_by, modified_on) VALUES ($1, $2, $3, now())
       ON CONFLICT (template_id) DO UPDATE SET status = EXCLUDED.status, modified_by = EXCLUDED.modified_by, modified_on = EXCLUDED.modified_on`,
      [id, status, u.user.id],
    )
  }
  await audit(s, ctx, 'template.status', { template: id, status })
  return { id, status }
}

/* ------------------------------------------------------------------ the snapshot */

/** what a definition holds: the tables (package table entries without rows) and the asset itself */
interface OwnDefinition {
  format: 'appbuilder/own-template'
  formatVersion: 1
  tables: Record<string, unknown>[]
  item: Record<string, unknown>
}

/** setting names that may hold a secret: dropped from a connection template */
const SECRET_KEY = /pass|pwd|secret|token|key|credential|cookie|signature|bearer|session|otp/i
/** ...but not the ones that only NAME where a secret goes (apiKeyName, tokenHeader, authMode) */
const SECRET_NAME_ONLY = /(name|header|mode|type|in|location|field|param)$/i
/** the settings of a connection with every secret dropped (also user:password@ inside a URL) */
export function withoutSecrets(settings: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(settings)) {
    if (typeof v !== 'string' || (SECRET_KEY.test(k) && !SECRET_NAME_ONLY.test(k))) continue
    out[k] = v.replace(/(\/\/)[^/@\s]*@/g, '$1')
  }
  return out
}

/** the non-system tables a definition names (by name or id), with the tables their lookups point at */
function tablesNamed(value: unknown, all: TableDef[]): TableDef[] {
  const words = new Set<string>()
  const walk = (v: unknown): void => {
    if (typeof v === 'string') { if (v.length <= 200) words.add(v.toLowerCase()) } else if (Array.isArray(v)) v.forEach(walk)
    else if (isObj(v)) Object.values(v).forEach(walk)
  }
  walk(value)
  return withLookups(all.filter((t) => !t.system && (words.has(t.name.toLowerCase()) || words.has(t.id.toLowerCase()))), all)
}

function withLookups(start: TableDef[], all: TableDef[]): TableDef[] {
  const byName = new Map(all.map((t) => [t.name.toLowerCase(), t]))
  const out = new Map(start.map((t) => [t.id, t]))
  const queue = [...start]
  while (queue.length) {
    const t = queue.pop()!
    for (const c of t.columns) {
      const target = c.type === 'lookup' && c.lookupTable ? byName.get(c.lookupTable.toLowerCase()) ?? all.find((x) => x.id === c.lookupTable) : undefined
      if (target && !target.system && !out.has(target.id)) { out.set(target.id, target); queue.push(target) }
    }
  }
  return [...out.values()]
}

async function entries(s: Services, defs: TableDef[]): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  for (const t of defs) out.push(await tableEntry(s, null, t, false))
  return out
}

/** the snapshot of one asset (404 when it is not there or the caller may not read it) */
async function snapshot(s: Services, user: UserContext, kind: OwnTemplateKind, id: string): Promise<{ def: OwnDefinition; sourceName: string }> {
  const all = await s.meta.tables.list()
  const wrap = (tables: Record<string, unknown>[], item: Record<string, unknown>): OwnDefinition => ({ format: 'appbuilder/own-template', formatVersion: 1, tables, item })
  switch (kind) {
    case 'app': {
      const app = await appEntry(s, id)
      return { def: wrap(await entries(s, tablesUsedBy(app.definition, all)), { app }), sourceName: app.name }
    }
    case 'table': {
      const t = all.find((x) => x.id === id)
      if (!t) throw notFound('Table not found.')
      if (t.system) throw invalid('A system table cannot be saved as a template.')
      return { def: wrap(await entries(s, withLookups([t], all)), { table: t.id }), sourceName: t.displayName || t.name }
    }
    case 'flow': {
      const f = (await exportFlows(s, [id]))[0]
      if (!f) throw notFound('Flow not found.')
      return { def: wrap(await entries(s, tablesNamed(f.definition, all)), { flow: { name: f.name, ...(f.description ? { description: f.description } : {}), runAs: f.runAs, definition: f.definition, connections: f.connections } }), sourceName: f.name }
    }
    case 'dashboard': {
      const row = await dashboardRow(db(s), id)
      if (!row || !canView(user, row)) throw notFound('Dashboard not found.')
      const d = (await exportDashboards(s, [id]))[0]!
      const used = dashboardTables(d.def)
      return { def: wrap(await entries(s, withLookups(all.filter((t) => !t.system && used.some((u) => u === t.id || u.toLowerCase() === t.name.toLowerCase())), all)), { dashboard: { name: d.name, def: d.def } }), sourceName: d.name }
    }
    case 'printTemplate': {
      const p = (await exportPrintTemplates(s, [id]))[0]
      if (!p) throw notFound('Print template not found.')
      const { id: _id, serviceAccount: _sa, ...rest } = p
      void _id; void _sa
      const src = p.doc.source
      const used = src.kind === 'record' || src.kind === 'query' ? all.filter((t) => !t.system && (t.id === src.table || t.name.toLowerCase() === src.table.toLowerCase())) : []
      return { def: wrap(await entries(s, withLookups(used, all)), { print: rest }), sourceName: p.name }
    }
    case 'whiteboard': {
      if (!personalFor(s).personal) throw notFound('Whiteboard not found.')
      const r = await db(s).query<{ name: string; scene: string }>(`SELECT name, scene FROM ${T('ab_whiteboards')} WHERE id = $1`, [id])
      if (!r.length) throw notFound('Whiteboard not found.')
      return { def: wrap([], { scene: JSON.parse(r[0]!.scene) }), sourceName: r[0]!.name }
    }
    case 'note': {
      const acts = await s.meta.tables.get(SYS.activities)
      if (!acts) throw notFound('Note not found.')
      const res = await s.data.query(user, acts, { where: { and: [{ col: 'id', op: 'eq', value: id }, { col: 'Type', op: 'eq', value: 'Note' }] }, top: 1 })
      const n = res.rows[0] as Record<string, unknown> | undefined
      if (!n) throw notFound('Note not found.')
      return { def: wrap([], { subject: String(n.Subject ?? ''), body: String(n.Body ?? '') }), sourceName: String(n.Subject ?? '') || 'Note' }
    }
    case 'connection': {
      const c = await s.meta.connections.get(id)
      if (!c) throw notFound('Connection not found.')
      if (c.isDefault || c.connector === 'files') throw invalid('The default database and the Data files connection cannot be saved as a template.')
      // the secret is a field of its own; settings that look like one are dropped too
      return { def: wrap([], { connection: { name: c.name, connector: c.connector, settings: withoutSecrets(c.settings ?? {}) } }), sourceName: c.name }
    }
  }
}

/* ------------------------------------------------------------------ list, save, edit, delete */

interface Row { id: string; kind: OwnTemplateKind; name: string; description: string; status: TemplateStatus; source_id: string | null; definition: OwnDefinition; created_by: string | null; created_on: unknown; modified_on: unknown; origin?: OwnOrigin | null }

function containsOf(r: Row): string[] {
  const d = r.definition
  const names = (d.tables ?? []).map((t) => (isObj(t.schema) ? String(t.schema.displayName || t.schema.name || '') : '')).filter(Boolean)
  const item = d.item ?? {}
  const own = r.kind === 'app' && isObj(item.app) ? `App ${String(item.app.name ?? '')}` : OWN_KIND_LABEL[r.kind]
  return [own, ...(names.length ? [`${names.length === 1 ? 'Table' : 'Tables'} ${names.join(', ')}`] : [])]
}

const toOwn = (r: Row): OwnTemplate => ({
  id: r.id, kind: r.kind, name: r.name, description: r.description, status: r.status, sourceId: r.source_id, contains: containsOf(r),
  createdBy: r.created_by, createdOn: iso(r.created_on), modifiedOn: iso(r.modified_on),
  ...(r.origin ? { origin: { from: r.origin.from, name: r.origin.name, via: r.origin.via } } : {}),
})

async function row(s: Services, id: string): Promise<Row> {
  const r = await db(s).query<Row>(`SELECT * FROM ${T('ab_user_templates')} WHERE id = $1`, [id])
  if (!r.length) throw notFound()
  return r[0]!
}

export async function listOwn(s: Services): Promise<OwnTemplate[]> {
  return (await db(s).query<Row>(`SELECT * FROM ${T('ab_user_templates')} ORDER BY lower(name), id`)).map(toOwn)
}

function readName(v: unknown): string {
  const name = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''
  if (!name) throw invalid('Give the template a name.', 'name')
  if (name.length > NAME_MAX) throw invalid(`A name has at most ${NAME_MAX} characters.`, 'name')
  return name
}
function readDescription(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') throw invalid('The description is text.', 'description')
  if (v.length > DESCRIPTION_MAX) throw invalid(`A description has at most ${DESCRIPTION_MAX} characters.`, 'description')
  return v.trim()
}
async function assertNameFree(s: Services, name: string, self?: string): Promise<void> {
  const r = await db(s).query<{ id: string }>(`SELECT id FROM ${T('ab_user_templates')} WHERE lower(name) = lower($1) AND id <> $2`, [name, self ?? ''])
  if (r.length) throw new HttpError(409, 'conflict', `A template named "${name}" already exists.`, 'name')
}

export async function saveOwn(s: Services, ctx: Ctx, b: Record<string, unknown>): Promise<OwnTemplate> {
  const u = me(ctx)
  if (!OWN_KINDS.includes(b.kind as OwnTemplateKind)) throw invalid(`The kind is one of ${OWN_KINDS.join(', ')}.`, 'kind')
  const kind = b.kind as OwnTemplateKind
  if (typeof b.sourceId !== 'string' || !b.sourceId || b.sourceId.length > 80) throw invalid('Name the asset to save (sourceId).', 'sourceId')
  const name = readName(b.name)
  const description = readDescription(b.description)
  const status = readStatus(b.status, 'draft')
  await assertNameFree(s, name)
  const snap = await snapshot(s, u, kind, b.sourceId)
  const id = s.uid('utpl')
  await db(s).exec(
    `INSERT INTO ${T('ab_user_templates')} (id, kind, name, description, status, source_id, definition, created_by, created_on, modified_by, modified_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, now(), $8, now())`,
    [id, kind, name, description, status, b.sourceId, JSON.stringify(snap.def), u.user.id],
  )
  await audit(s, ctx, 'template.own.save', { template: id, kind, name, status, source: b.sourceId, sourceName: snap.sourceName, tables: snap.def.tables.length })
  return toOwn(await row(s, id))
}

export async function updateOwn(s: Services, ctx: Ctx, id: string, b: Record<string, unknown>): Promise<OwnTemplate> {
  const u = me(ctx)
  const cur = await row(s, id)
  const name = b.name === undefined ? cur.name : readName(b.name)
  const description = b.description === undefined ? cur.description : readDescription(b.description)
  const status = b.status === undefined ? cur.status : readStatus(b.status)
  if (name !== cur.name) await assertNameFree(s, name, id)
  await db(s).exec(`UPDATE ${T('ab_user_templates')} SET name = $2, description = $3, status = $4, modified_by = $5, modified_on = now() WHERE id = $1`, [id, name, description, status, u.user.id])
  await audit(s, ctx, 'template.own.update', { template: id, ...(name !== cur.name ? { name } : {}), ...(description !== cur.description ? { description: true } : {}), ...(status !== cur.status ? { status, from: cur.status } : {}) })
  return toOwn(await row(s, id))
}

export async function deleteOwn(s: Services, ctx: Ctx, id: string): Promise<{ ok: true }> {
  const cur = await row(s, id)
  await db(s).exec(`DELETE FROM ${T('ab_user_templates')} WHERE id = $1`, [id])
  await audit(s, ctx, 'template.own.delete', { template: id, kind: cur.kind, name: cur.name })
  return { ok: true }
}

/* ------------------------------------------------------------------ PA Studio community: a template travels (C5) */

/** who a template came from: the person's handle and name, how it came, and what it was there (a conversation and message, or a listing) */
export interface OwnOrigin { from: string; name: string; via: 'conversation' | 'listing'; ref: string; at: string }
/** a template as it travels to somebody else: never a connection (the settings of somebody's systems) */
export interface OwnPackage { kind: OwnTemplateKind; name: string; description: string; definition: OwnDefinition }
export const TRAVEL_KINDS: OwnTemplateKind[] = OWN_KINDS.filter((k) => k !== 'connection')
/** a package from outside, as JSON: more than this is refused before anything is read */
export const PACKAGE_JSON_MAX = 5_000_000

/** one of the person's own templates, ready to travel. One that came from somebody else stays here: it is theirs to share. */
export async function packageOfOwn(s: Services, id: string): Promise<OwnPackage & { contains: string[] }> {
  const r = await row(s, id)
  if (r.origin) throw new HttpError(403, 'denied', `"${r.name}" came from @${r.origin.from}. Only its maker can share it or make it public.`)
  if (!TRAVEL_KINDS.includes(r.kind)) throw invalid('A connection is not shared: it holds the settings of your own systems.')
  if (r.status !== 'published') throw new HttpError(409, 'conflict', `"${r.name}" is ${r.status === 'draft' ? 'a draft' : 'inactive'}. Publish it first.`)
  return { kind: r.kind, name: r.name, description: r.description, definition: r.definition, contains: containsOf(r) }
}

/** a package that arrived from somebody else becomes a template here. Nothing in it is trusted: its shape is checked now, its content when it is used (useOwn). */
export async function takeOwnPackage(s: Services, ctx: Ctx, raw: unknown, origin: OwnOrigin): Promise<OwnTemplate> {
  const u = me(ctx)
  const damaged = invalid('This package is damaged or was not made by PA Studio.')
  if (!isObj(raw) || !TRAVEL_KINDS.includes(raw.kind as OwnTemplateKind) || typeof raw.name !== 'string' || !isObj(raw.definition)) throw damaged
  const def = raw.definition
  if (def.format !== 'appbuilder/own-template' || def.formatVersion !== 1 || !Array.isArray(def.tables) || def.tables.length > 300 || !def.tables.every(isObj) || !isObj(def.item)) throw damaged
  if (JSON.stringify(def).length > PACKAGE_JSON_MAX) throw damaged
  const base = readName(raw.name.slice(0, NAME_MAX - 6))
  const description = typeof raw.description === 'string' ? raw.description.slice(0, DESCRIPTION_MAX).trim() : ''
  const taken = new Set((await db(s).query<{ name: string }>(`SELECT name FROM ${T('ab_user_templates')}`)).map((x) => x.name.toLowerCase()))
  let name = base
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`
  const id = s.uid('utpl')
  await db(s).exec(
    `INSERT INTO ${T('ab_user_templates')} (id, kind, name, description, status, source_id, definition, created_by, created_on, modified_by, modified_on, origin)
     VALUES ($1, $2, $3, $4, 'published', NULL, $5::jsonb, $6, now(), $6, now(), $7::jsonb)`,
    [id, raw.kind, name, description, JSON.stringify({ format: def.format, formatVersion: 1, tables: def.tables, item: def.item }), u.user.id, JSON.stringify(origin)],
  )
  await audit(s, ctx, 'template.own.take', { template: id, kind: raw.kind, name, from: origin.from, via: origin.via, ref: origin.ref })
  return toOwn(await row(s, id))
}

/* ------------------------------------------------------------------ use */

/** every string equal to an old table id becomes the new id (definitions that name tables by id) */
function remapIds<T>(v: T, map: Map<string, string>): T {
  if (typeof v === 'string') return (map.get(v) ?? v) as T
  if (Array.isArray(v)) return v.map((x) => remapIds(x, map)) as T
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remapIds(x, map)])) as T
  return v
}

export async function useOwn(s: Services, ctx: Ctx, id: string, b: Record<string, unknown>): Promise<UseOwnTemplateResult> {
  const u = me(ctx)
  const t = await row(s, id)
  if (t.status !== 'published') throw refuseUnpublished(t.name, t.status)
  const def = t.definition
  if (!isObj(def) || def.format !== 'appbuilder/own-template' || !isObj(def.item)) throw invalid('This template is damaged and cannot be used.')
  const item = def.item
  const wanted = b.name === undefined ? '' : readName(b.name)
  const warnings: string[] = []
  return s.transaction(async () => {
    // 1. the tables it carries (a table template's own table is always a new copy under the new name)
    const pkgTables = readPkgTables(def.tables ?? [], s.now())
    const existing = await s.meta.tables.list()
    if (t.kind === 'table') {
      const main = pkgTables.find((p) => p.def.id === item.table)
      if (!main) throw invalid('This template is damaged and cannot be used.')
      const display = wanted || `${main.def.displayName || main.def.name} (copy)`
      main.def = { ...main.def, displayName: display, name: uniqueIdentifier(toIdentifier(display, 'Table'), existing.map((x) => x.name)) }
    }
    const { map, created } = await ensurePkgTables(s, pkgTables, u.user.id)
    await importPkgEventsAsCopies(s, pkgTables, map, created, u.user.id, warnings)
    const createdIds = new Set(created.map((c) => c.id))
    const after = await s.meta.tables.list()
    const tables: UseOwnTemplateResult['tables'] = { created: created.map((c) => ({ id: c.id, name: c.name })), reused: [] }
    for (const p of pkgTables) {
      const here = map.get(p.def.id)
      if (here && !createdIds.has(here)) tables.reused.push({ id: here, name: after.find((x) => x.id === here)?.name ?? p.def.name })
    }
    const ids = new Map([...map].filter(([a, c]) => a !== c))
    const it = remapIds(item, ids)
    // 2. the asset
    let made: { id: string; name: string }
    switch (t.kind) {
      case 'app': {
        const src = it.app as Record<string, unknown>
        const app = readPkgApp(src)
        const meta = await addApp(s, u.user.name, app.def as AppDef, wanted || `${app.name} (copy)`, app.description)
        made = { id: meta.id, name: meta.name }
        break
      }
      case 'table': {
        const here = after.find((x) => x.id === map.get(String(item.table)))!
        made = { id: here.id, name: here.name }
        break
      }
      case 'flow': {
        const fl = flowsOf(s)
        if (!fl) throw new HttpError(503, 'unavailable', 'Automations are not available on this server.')
        const f = it.flow as { name: string; description?: string; runAs: FlowDoc['runAs']; definition: FlowDefinition; connections: { ref: string; connectionId: string }[] }
        const taken = (await fl.store.list()).map((x) => x.name)
        const name = uniqueLabel(wanted || `${f.name} (copy)`, taken).slice(0, 100)
        // a service account never comes with a template: the copy runs as its owner
        const runAs = typeof f.runAs === 'object' ? 'owner' : f.runAs
        if (runAs !== f.runAs) warnings.push(`"${name}" ran as a service account; the copy runs as you. Change it in the designer if needed.`)
        const doc: FlowDoc = { name, ...(f.description ? { description: f.description } : {}), runAs, ...f.definition }
        const conns = []
        for (const c of f.connections ?? []) {
          const here = await s.meta.connections.get(c.connectionId)
          if (!here) { warnings.push(`The connection of "${c.ref}" is not here: choose one in the designer.`); continue }
          if (!u.privileges.isAdmin && !(await s.actions?.canUse(u, here.id).catch(() => false))) { warnings.push(`You may not use the connection "${here.name}": choose one in the designer.`); continue }
          conns.push({ ref: c.ref, connectionId: here.id, connector: here.connector })
        }
        const problems = (await fl.validate(doc, null, conns)).filter((p) => p.severity === 'error')
        if (problems.length) throw invalid(`The automation does not fit here: ${problems[0]!.step ? `step ${problems[0]!.step}, ` : ''}${problems[0]!.field ? `${problems[0]!.field}: ` : ''}${problems[0]!.message}`)
        const flowId = s.uid('flow')
        await fl.store.insert({ id: flowId, doc, ownerId: u.user.id, enabled: false, by: u.user.id, note: `from the template ${t.name}` })
        await fl.store.setConnections(flowId, conns.map((c) => ({ ref: c.ref, connectionId: c.connectionId, grantedBy: u.user.id })))
        await fl.syncSchedule((await fl.store.get(flowId))!)
        fl.invalidate()
        made = { id: flowId, name }
        break
      }
      case 'dashboard': {
        const d = it.dashboard as { name: string; def: unknown }
        const dashId = s.uid('dash')
        const pkg = readPkgDashboards([{ id: dashId, name: wanted || `${d.name} (copy)`, def: d.def, roles: [] }])![0]!
        await applyDashboards(s, u.user.id, { upsert: [{ pkg, existing: false, roles: [] }], remove: [] }, new Map())
        made = { id: dashId, name: pkg.name }
        break
      }
      case 'printTemplate': {
        const print = (s as CoreServices).print
        if (!print) throw new HttpError(503, 'unavailable', 'Print templates are not available on this server.')
        const p = readPkgPrintTemplates([{ ...(it.print as Record<string, unknown>), id: 'tpl_check' }])![0]!
        const taken = (await db(s).query<{ name: string }>(`SELECT name FROM ${T('ab_print_templates')}`)).map((r) => r.name)
        const name = uniqueLabel(wanted || `${p.name} (copy)`, taken).slice(0, 120)
        const full = await print.create({ name, ...(p.description ? { description: p.description } : {}), kind: p.kind, doc: p.doc, ...(p.docxBase64 ? { docxBase64: p.docxBase64, docxFileName: p.docxFileName } : {}), publish: true }, u)
        made = { id: full.id, name: full.name }
        break
      }
      case 'whiteboard': {
        if (!personalFor(s).personal) throw notFound('Whiteboards are not available here.')
        const name = boardName(wanted || `${t.name} (copy)`.slice(0, 120))
        const scene = sceneText(it.scene)
        const max = personalFor(s).entitlements.whiteboards
        const wbId = s.uid('wb')
        const r = await db(s).query<{ id: string }>(
          `INSERT INTO ${T('ab_whiteboards')} (id, name, scene, owner_id) SELECT $1, $2, $3, $4 WHERE $5::int IS NULL OR (SELECT count(*) FROM ${T('ab_whiteboards')}) < $5::int RETURNING id`,
          [wbId, name, scene, u.user.id, max],
        )
        if (!r.length) throw new HttpError(403, 'limit_reached', limitMessage('whiteboards', max ?? 0))
        made = { id: wbId, name }
        break
      }
      case 'note': {
        const acts = await s.meta.tables.get(SYS.activities)
        if (!acts) throw new HttpError(503, 'unavailable', 'Notes are not available here.')
        const n = it as { subject?: string; body?: string }
        const subject = (wanted || `${n.subject || t.name} (copy)`).slice(0, 200)
        const saved = await s.data.insert(u, acts, { Type: 'Note', Subject: subject, Body: String(n.body ?? '') })
        made = { id: String(saved.id), name: subject }
        break
      }
      case 'connection': {
        if (!u.privileges.isAdmin) throw new HttpError(403, 'denied', 'Only an administrator can create connections.')
        const c = it.connection as { name: string; connector: string; settings: Record<string, unknown> }
        const taken = (await s.meta.connections.list()).map((x) => x.name)
        const name = uniqueLabel((wanted || `${c.name} (copy)`).slice(0, 100), taken)
        const connId = s.uid('conn')
        await s.meta.connections.upsert({ id: connId, name, connector: c.connector as never, status: 'not-configured', settings: withoutSecrets(c.settings ?? {}), isDefault: false, scope: 'server' })
        warnings.push('The connection has no password or key: open it and enter them.')
        made = { id: connId, name }
        break
      }
      default:
        throw invalid('This template is damaged and cannot be used.')
    }
    s.security.invalidate()
    await audit(s, ctx, 'template.own.use', { template: t.id, kind: t.kind, name: t.name, created: made, tables: { created: tables.created.map((x) => x.id), reused: tables.reused.map((x) => x.id) } })
    return { kind: t.kind, created: made, tables, warnings }
  })
}
