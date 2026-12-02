/**
 * Own templates and template status (docs/dev/templates.md "Own templates", "Status"), in Appbuilder Personal against
 * the sandbox PostgreSQL (APPBUILDER_TEST_DB):
 *  - every kind is saved as a template (app, table, flow, dashboard, print template, whiteboard, note, connection);
 *  - status rules: own templates start as drafts, a draft or inactive template is refused (409) and a published one is
 *    used;
 *  - an app template carries its tables: used after the tables were deleted it creates them (without the rows), used
 *    again it reuses them; a flow arrives turned off;
 *  - a connection template carries no secret, token, password or key.
 * The status of a built-in template is checked in the suite (PA Studio has no built-in templates for now, see
 * personal-builtin.integration.test.ts): set inactive it is refused by plan and install, listed with its status, and
 * published again.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { startHarness, type Client, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { runInEnvironment } from '../env-context.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { withoutSecrets } from './own.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[own templates integration] ${SKIP_PG}\n`)

const S = 'env_default'
const SECRET = 'S3cr3t-Value-Never-Copied'
const settings = { concurrency: 'parallel', timeoutMinutes: 60, retentionDays: 30, onError: 'fail' }

describe('withoutSecrets', () => {
  it('drops secret-looking settings and credentials inside URLs, keeps the names of where a secret goes', () => {
    expect(withoutSecrets({ baseUrl: 'https://bob:pw@api.example.com/v1', password: 'x', apiKey: 'y', accessToken: 'z', apiKeyName: 'X-Api-Key', authMode: 'apiKey', host: 'db', n: 3 }))
      .toEqual({ baseUrl: 'https://api.example.com/v1', apiKeyName: 'X-Api-Key', authMode: 'apiKey', host: 'db' })
  })
})

describe.skipIf(!PG_URL)(PG_URL ? 'own templates (PostgreSQL)' : `own templates ${SKIP_PG}`, { timeout: 300_000 }, () => {
  let p: PersonalHarness
  let h: KernelHarness
  let A: Client
  const ids: Record<string, string> = {}
  const tpl: Record<string, string> = {}

  const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data }
  const save = (kind: string, sourceId: string, name: string, extra: Record<string, unknown> = {}) => A.post('/templates/own', { kind, sourceId, name, ...extra })
  const publish = (id: string) => A.patch(`/templates/own/${id}`, { status: 'published' })
  const tableByName = async (name: string) => (await h.q<{ id: string; name: string; source: string }>(`SELECT id, name, source FROM ${S}.ab_tables WHERE lower(name) = lower($1)`, [name]))[0]

  beforeAll(async () => {
    p = await startPersonalHarness('owntpl', 'hero')
    h = p.h
    A = h.admin
    ids.customers = ok(await A.post('/tables', { displayName: 'Ot Customers', name: 'OtCustomers', columns: [{ displayName: 'Name', type: 'text' }] })).id
    ids.orders = ok(await A.post('/tables', { displayName: 'Ot Orders', name: 'OtOrders', columns: [{ displayName: 'Title', type: 'text' }, { displayName: 'Amount', type: 'number' }, { displayName: 'Region', type: 'text' }, { displayName: 'Customer', type: 'lookup', lookupTable: 'OtCustomers' }] })).id
    ok(await A.post('/data/OtCustomers/rows', { values: { Name: 'Row that must not travel' } }))
    // an app that reads OtOrders
    const app = ok(await A.post('/apps', { name: 'Order desk', width: 1280, height: 800 }))
    ids.app = app.id
    const cur = ok(await A.get(`/apps/${app.id}`))
    ok(await A.req('PUT', `/apps/${app.id}`, { definition: { ...cur.definition, dataSources: ['OtOrders'] } }))
    ids.flow = ok(await A.post('/flows', { name: 'Log order', enabled: true, settings, trigger: { type: 'manual', inputs: [], from: 'any' }, steps: [{ id: 'c', name: 'C', kind: 'data.create', table: 'OtOrders', values: { Title: '"From flow"' } }] })).flow.id
    ids.dashboard = ok(await A.post('/dashboards', { def: { version: 1, title: 'Order board', range: 'all', filters: [], tiles: [{ id: 'n', title: 'Orders', kind: 'kpi', layout: { x: 0, y: 0, w: 3, h: 3 }, query: { table: 'OtOrders', measures: [{ id: 'N', fn: 'count' }] } }] } })).id
    const doc = { version: 1, page: { size: 'A4', orientation: 'portrait', margins: { top: 15, right: 15, bottom: 15, left: 15 } }, source: { kind: 'record', table: 'OtOrders' }, styles: { fontSize: 10, color: '#1e293b', accent: '#4f46e5', headingColor: '#0f172a', tableStyle: 'zebra' }, header: { blocks: [] }, footer: { blocks: [] }, body: [], fileName: 'Order {Title}' }
    ids.print = ok(await A.post('/print/templates', { name: 'Order sheet', kind: 'pdf', doc, publish: true })).template.id
    const wb = ok(await A.post('/whiteboards', { name: 'Plan' }))
    ids.whiteboard = wb.id
    ok(await A.req('PUT', `/whiteboards/${wb.id}`, { version: 1, scene: { elements: [{ id: 'r1', type: 'rectangle', x: 1, y: 2, width: 30, height: 20 }], appState: { viewBackgroundColor: '#fffbe6' }, files: {} } }))
    ids.note = ok(await A.post('/data/Activities/rows', { values: { Type: 'Note', Subject: 'Weekly notes', Body: '<p>Call the supplier</p>' } })).row.id
    const conn = ok(await A.post('/connections', { name: 'Shop API', connector: 'http', settings: { baseUrl: 'https://api.example.com', authMode: 'apiKey', apiKeyName: 'X-Api-Key' }, secret: JSON.stringify({ apiKey: SECRET }) }))
    ids.connection = conn.id ?? conn.connection?.id
  }, 180_000)
  afterAll(async () => { await p?.close() }, 120_000)

  it('saves every kind as a template: a draft, with the tables it uses and without rows', async () => {
    for (const [kind, key] of [['app', 'app'], ['table', 'orders'], ['flow', 'flow'], ['dashboard', 'dashboard'], ['printTemplate', 'print'], ['whiteboard', 'whiteboard'], ['note', 'note'], ['connection', 'connection']] as const) {
      const t = ok(await save(kind, ids[key]!, `My ${kind}`, { description: `The ${kind}` })).template
      expect(t).toMatchObject({ kind, name: `My ${kind}`, description: `The ${kind}`, status: 'draft', sourceId: ids[key] })
      tpl[kind] = t.id
    }
    const list = ok(await A.get('/templates/own')).items
    expect(list).toHaveLength(8)
    const app = list.find((x: any) => x.id === tpl.app)
    expect(app.contains).toEqual(['App Order desk', 'Tables Ot Orders, Ot Customers'])
    expect(list.find((x: any) => x.id === tpl.flow).contains[1]).toContain('Ot Orders')
    expect(list.find((x: any) => x.id === tpl.dashboard).contains[1]).toContain('Ot Orders')
    expect(list.find((x: any) => x.id === tpl.printTemplate).contains[1]).toContain('Ot Orders')
    const stored = JSON.stringify(await h.q(`SELECT definition FROM ${S}.ab_user_templates`))
    expect(stored).not.toContain('Row that must not travel')
    // the name is unique; a system table, an unknown asset and an unknown kind are refused
    expect((await save('app', ids.app!, 'my APP')).status).toBe(409)
    expect((await save('table', 'sys_activities', 'System')).status).toBe(422)
    expect((await save('app', 'app_missing', 'Missing')).status).toBe(404)
    expect((await save('report', ids.app!, 'Kind')).status).toBe(422)
    expect((await save('app', ids.app!, 'Bad status', { status: 'live' })).status).toBe(422)
    const audit = await h.q<{ action: string }>(`SELECT action FROM ${S}.ab_audit WHERE action LIKE 'template.own.%'`)
    expect(audit.filter((a) => a.action === 'template.own.save')).toHaveLength(8)
  })

  it('a connection template carries no secret, token, password or key', async () => {
    const [r] = await h.q<{ definition: any }>(`SELECT definition FROM ${S}.ab_user_templates WHERE id = $1`, [tpl.connection])
    const text = JSON.stringify(r!.definition)
    expect(text).not.toContain(SECRET)
    expect(text).not.toMatch(/"secret"/)
    expect(r!.definition.item.connection).toMatchObject({ name: 'Shop API', connector: 'http', settings: { baseUrl: 'https://api.example.com', apiKeyName: 'X-Api-Key' } })
    ok(await publish(tpl.connection!))
    const used = ok(await A.post(`/templates/own/${tpl.connection}/use`, {}))
    expect(used.created.name).toBe('Shop API (copy)')
    expect(used.warnings.join(' ')).toContain('password or key')
    const [c] = await h.q<{ settings: unknown; status: string }>(`SELECT settings, status FROM ${S}.ab_connections WHERE id = $1`, [used.created.id])
    expect(JSON.stringify(c)).not.toContain(SECRET)
    expect(c!.status).toBe('not-configured')
  })

  it('status: a draft and an inactive template are refused, a published one is used', async () => {
    const draft = await A.post(`/templates/own/${tpl.whiteboard}/use`, {})
    expect(draft.status).toBe(409)
    expect(draft.data.error?.message ?? JSON.stringify(draft.data)).toContain('draft')
    ok(await A.patch(`/templates/own/${tpl.whiteboard}`, { status: 'inactive' }))
    const inactive = await A.post(`/templates/own/${tpl.whiteboard}/use`, {})
    expect(inactive.status).toBe(409)
    expect(JSON.stringify(inactive.data)).toContain('inactive')
    expect((await A.patch(`/templates/own/${tpl.whiteboard}`, { status: 'gone' })).status).toBe(422)
    ok(await publish(tpl.whiteboard!))
    const used = ok(await A.post(`/templates/own/${tpl.whiteboard}/use`, { name: 'Plan for May' }))
    expect(used.created.name).toBe('Plan for May')
    expect(ok(await A.get(`/whiteboards/${used.created.id}`)).scene.elements).toHaveLength(1)
  })

  it('an app template creates the tables that are missing (without rows) and reuses them the next time', async () => {
    ok(await A.del(`/tables/${ids.orders}`))
    ok(await A.del(`/tables/${ids.customers}`))
    expect(await tableByName('OtOrders')).toBeUndefined()
    ok(await publish(tpl.app!))
    const first = ok(await A.post(`/templates/own/${tpl.app}/use`, {}))
    expect(first.created.name).toBe('Order desk (copy)')
    expect(first.tables.created.map((t: any) => t.name).sort()).toEqual(['OtCustomers', 'OtOrders'])
    expect(first.tables.reused).toEqual([])
    const customers = await tableByName('OtCustomers')
    expect(await h.q(`SELECT * FROM ${S}."${customers!.source}"`)).toEqual([])
    const orders = (await runInEnvironment('default', () => h.app.services.meta.tables.get((first.tables.created as any[]).find((t) => t.name === 'OtOrders').id)))!
    expect(orders.columns.find((c) => c.name === 'Customer')).toMatchObject({ type: 'lookup' })
    const app = ok(await A.get(`/apps/${first.created.id}`))
    expect(app.definition.dataSources).toEqual(['OtOrders'])
    const second = ok(await A.post(`/templates/own/${tpl.app}/use`, { name: 'Order desk 2' }))
    expect(second.created.name).toBe('Order desk 2')
    expect(second.tables.created).toEqual([])
    expect(second.tables.reused.map((t: any) => t.name).sort()).toEqual(['OtCustomers', 'OtOrders'])
  })

  it('uses the other kinds: a table copy under a new name, a flow turned off, a dashboard, a print template, a note', async () => {
    for (const k of ['table', 'flow', 'dashboard', 'printTemplate', 'note']) ok(await publish(tpl[k]!))
    const table = ok(await A.post(`/templates/own/${tpl.table}/use`, { name: 'Ot Orders archive' }))
    expect(table.created.name).toBe('OtOrdersArchive')
    expect(table.tables.reused.map((t: any) => t.name)).toEqual(['OtCustomers'])
    const flow = ok(await A.post(`/templates/own/${tpl.flow}/use`, {}))
    expect(flow.created.name).toBe('Log order (copy)')
    const [f] = await h.q<{ enabled: boolean }>(`SELECT enabled FROM ${S}.ab_flows WHERE id = $1`, [flow.created.id])
    expect(f!.enabled).toBe(false)
    const dash = ok(await A.post(`/templates/own/${tpl.dashboard}/use`, {}))
    expect(dash.created.name).toBe('Order board (copy)')
    expect(ok(await A.get(`/dashboards/${dash.created.id}`))).toBeTruthy()
    const print = ok(await A.post(`/templates/own/${tpl.printTemplate}/use`, {}))
    expect(print.created.name).toBe('Order sheet (copy)')
    const note = ok(await A.post(`/templates/own/${tpl.note}/use`, { name: 'Notes for June' }))
    const [n] = await h.q<{ Subject: string; Body: string }>(`SELECT "Subject", "Body" FROM ${S}.sys_activities WHERE id = $1`, [note.created.id])
    expect(n).toEqual({ Subject: 'Notes for June', Body: '<p>Call the supplier</p>' })
  })

  it('edits and deletes an own template', async () => {
    const t = ok(await A.patch(`/templates/own/${tpl.note}`, { name: 'Weekly notes template', description: 'For Mondays' })).template
    expect(t).toMatchObject({ name: 'Weekly notes template', description: 'For Mondays', status: 'published' })
    ok(await A.del(`/templates/own/${tpl.note}`))
    expect((await A.post(`/templates/own/${tpl.note}/use`, {})).status).toBe(404)
    expect(ok(await A.get('/templates/own')).items).toHaveLength(7)
  })
})

describe.skipIf(!PG_URL)(PG_URL ? 'the status of built-in templates (the suite, PostgreSQL)' : `built-in template status ${SKIP_PG}`, { timeout: 300_000 }, () => {
  let h: KernelHarness
  let A: Client
  const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data }

  beforeAll(async () => {
    h = await startHarness('owntplb')
    A = h.admin
  }, 180_000)
  afterAll(async () => { await h?.close() }, 120_000)

  it('built-in templates: published by default, set inactive refuses plan and install, published again works', async () => {
    const items = ok(await A.get('/templates')).items
    expect(items.length).toBeGreaterThan(0)
    expect(items.every((t: any) => t.status === 'published')).toBe(true)
    const id = items.find((t: any) => t.kind === 'dataModel')?.id ?? items[0].id
    expect(ok(await A.req('PUT', `/templates/${id}/status`, { status: 'inactive' }))).toEqual({ id, status: 'inactive' })
    expect(ok(await A.get('/templates')).items.find((t: any) => t.id === id).status).toBe('inactive')
    expect((await A.post(`/templates/${id}/plan`, {})).status).toBe(409)
    expect((await A.post(`/templates/${id}/install`, {})).status).toBe(409)
    expect((await A.req('PUT', `/templates/${id}/status`, { status: 'nope' })).status).toBe(422)
    expect((await A.req('PUT', '/templates/no-such-template/status', { status: 'draft' })).status).toBe(404)
    ok(await A.req('PUT', `/templates/${id}/status`, { status: 'published' }))
    expect((await A.post(`/templates/${id}/plan`, {})).status).toBe(200)
    expect(await h.q(`SELECT * FROM ${S}.ab_template_status`)).toEqual([])
  })
})
