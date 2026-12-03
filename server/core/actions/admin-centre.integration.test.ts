/**
 * The "Admin Centre" solution package (admin-centre/admin-centre.solution.yaml) end to end: imported into a PA Studio
 * server on the sandbox PostgreSQL, its "Licence server" connection pointed at the PHP licence server under PHP's own web
 * server (gateway-testkit.ts) with an owner token as the secret; the refresh flow fills the tables, every button command
 * runs through the command flow and changes the licence server, errors come back as the server's message, the dashboard
 * reads the tables and the app's formulas parse. Skipped without PostgreSQL (APPBUILDER_TEST_DB) or php.
 *
 *   ADMIN_CENTRE_WRITE=1 also rebuilds the package from admin-centre.build.ts through the API and writes the file first.
 */
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { runInEnvironment } from '../env-context.ts'
import { fromYaml, toYaml } from '../../routes/meta/util.ts'
import { newDeviceKey, signRequest } from '../cloud/gateway-sign.ts'
import { havePhp, startTestGateway, type TestGateway } from '../cloud/gateway-testkit.ts'
import { fx } from '../../../src/fx/index.ts'
import {
  APP_NAME, CONNECTION_NAME, DASHBOARD_NAME, FLOW_COMMAND, FLOW_REFRESH_NOW, FLOW_REFRESH_SCHEDULE, SHIPPED_SETTINGS, TABLES, buildAdminCentre,
} from './admin-centre.build.ts'

/* eslint-disable @typescript-eslint/no-explicit-any */
setQuiet(true)
const root = path.resolve(import.meta.dirname, '..', '..', '..')
const PACKAGE = path.join(root, 'admin-centre', 'admin-centre.solution.yaml')
const WRITE = process.env.ADMIN_CENTRE_WRITE === '1'
if (!PG_URL) process.stderr.write(`[admin centre] ${SKIP_PG}\n`)
if (!havePhp) console.warn('admin-centre.integration.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const drainAll = async (h: KernelHarness) => {
  for (let i = 0; i < 12; i++) {
    await h.app.services.kernel.drain({ timeoutMs: 60_000 })
    const n = await runInEnvironment('default', () => h.app.services.flows.sweep(true))
    if (!n) break
  }
}

describe.skipIf(!PG_URL || !WRITE)('Admin Centre: build the package', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('acbuild') }, 120_000)
  afterAll(async () => { await h?.close() }, 60_000)

  it('builds every part through the API, exports the solution and writes the package (shipped settings, no secret)', async () => {
    // built against an address that answers nothing, so building contacts no licence server; the shipped settings replace it
    const { solutionId } = await buildAdminCentre(h.admin, { ...SHIPPED_SETTINGS, baseUrl: 'http://127.0.0.1:9', allowedHosts: '127.0.0.1', allowPrivateNetwork: 'true' })
    const pkg = await h.admin.get(`/solutions/${solutionId}/package`)
    expect(pkg.status, JSON.stringify(pkg.data)).toBe(200)
    const doc = fromYaml(pkg.data.yaml) as any
    expect(doc.connections).toHaveLength(1)
    doc.connections[0].settings = { ...SHIPPED_SETTINGS }
    for (const f of doc.flows ?? []) f.enabled = false
    fs.mkdirSync(path.dirname(PACKAGE), { recursive: true })
    fs.writeFileSync(PACKAGE, toYaml(doc))
  }, 120_000)
})

describe.skipIf(!PG_URL || !havePhp)('Admin Centre package (PostgreSQL, PHP licence server)', { timeout: 300_000 }, () => {
  let h: KernelHarness
  let gw: TestGateway
  let yaml = ''
  let token = ''
  const admin = newDeviceKey()
  const flows: Record<string, string> = {}
  const sql = (statement: string) => {
    const r = spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec($argv[2]);', gw.databaseFile, statement], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(r.stderr)
  }
  const signed = async (b: object) => {
    const text = JSON.stringify(b)
    const headers = { ...signRequest(admin, { audience: gw.audience, method: 'POST', uri: '/v1/admin', body: text }), 'X-Ab-Device': 'adm_' + createHash('sha256').update(admin.publicKey, 'utf8').digest('hex').slice(0, 24) }
    return (await fetch(gw.base + '/v1/admin', { method: 'POST', headers, body: text })).json() as Promise<any>
  }
  const rows = (table: string) => h.q<any>(`SELECT * FROM env_default.t_lic${table.toLowerCase()} ORDER BY "createdOn"`)
  const runFlow = async (name: string, inputs: Record<string, unknown> = {}) => {
    const r = await h.admin.post(`/flows/${flows[name]}/run`, { inputs })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    await drainAll(h)
    const d = (await h.admin.get(`/flows/runs/${r.data.runId}`)).data.run
    expect(d.status, JSON.stringify({ error: d.error, steps: d.steps.filter((s: any) => s.status === 'failed').map((s: any) => [s.key, s.error]) })).toBe('succeeded')
    return d
  }
  /** a button: the command flow's answer, after the refresh it starts has finished */
  const command = async (inputs: Record<string, unknown>) => (await runFlow(FLOW_COMMAND, inputs)).response as { Ok: boolean; Message: string }
  const show = async (licenceId: string) => signed({ cmd: 'show', licenceId })

  beforeAll(async () => {
    yaml = fs.readFileSync(PACKAGE, 'utf8')
    gw = await startTestGateway([
      `'licence_signing_seed' => '${randomBytes(32).toString('base64')}'`, `'admin_public_keys' => ['${admin.publicKey}']`,
      `'cap_free' => 5`, `'cap_hero' => 3`, `'cap_superhero' => 2`,
    ], { licencePublicKey: '' })
    h = await startHarness('admincentre')
  }, 120_000)
  afterAll(async () => { await h?.close(); gw?.stop() }, 60_000)

  it('the package points at the live licence server, holds no secret and no private-network opt-in', () => {
    const doc = fromYaml(yaml) as any
    expect(doc.kind).toBe('appbuilder/solution')
    expect(doc.connections).toEqual([expect.objectContaining({ name: CONNECTION_NAME, connector: 'http', settings: SHIPPED_SETTINGS })])
    expect(doc.connections[0].settings.allowedHosts).toBe('cloud.pothipath.com')
    expect(yaml).not.toMatch(/allowPrivateNetwork|abo_[A-Za-z0-9_-]{20}|secret_sealed|127\.0\.0\.1/)
    expect(doc.connections[0].actions.map((a: any) => a.id).sort()).toEqual(['audit', 'cancel', 'create', 'delete', 'delete-order', 'list', 'messages', 'mod-queue', 'mod-resolve', 'orders', 'plan', 'release', 'reservations', 'resume', 'revoke', 'show', 'stamp', 'stats', 'suspend', 'unreserve', 'updates', 'updates-for-life'])
    // within the Free edition's limits (25 tables, 10 flows)
    expect(doc.tables).toHaveLength(TABLES.length)
    expect(TABLES.length).toBeLessThanOrEqual(25)
    expect(doc.flows).toHaveLength(3)
    expect(doc.flows.every((f: any) => f.enabled === false)).toBe(true)
  })

  it('first the connection "Licence server" with the token as its API key, then the normal import: it reuses that connection, the flows arrive switched off', async () => {
    // README step 1: the owner makes a token with the signed admin key
    const t = await signed({ cmd: 'token-new', label: 'PA Studio' })
    expect(t.token).toMatch(/^abo_/)
    token = t.token
    // README step 2: the connection, made by hand (here it points at the test licence server instead of cloud.pothipath.com)
    const conn = await h.admin.post('/connections', { name: CONNECTION_NAME, connector: 'http', settings: { ...SHIPPED_SETTINGS, baseUrl: gw.base, allowedHosts: '127.0.0.1', allowPrivateNetwork: 'true' }, secret: JSON.stringify({ apiKey: token }) })
    expect(conn.status, JSON.stringify(conn.data)).toBe(200)
    expect(JSON.stringify(conn.data)).not.toContain(token)
    // README step 4: the import
    const plan = await h.admin.post('/solutions/import/plan', { yaml })
    expect(plan.data.problems, JSON.stringify(plan.data)).toEqual([])
    expect(plan.data.items.find((i: any) => i.kind === 'connection')).toMatchObject({ id: conn.data.id, change: 'unchanged' })
    const imp = await h.admin.post('/solutions/import', { yaml })
    expect(imp.status, JSON.stringify(imp.data)).toBe(200)
    const kinds = imp.data.components.map((c: { kind: string }) => c.kind)
    expect(kinds.filter((k: string) => k === 'table')).toHaveLength(TABLES.length)
    for (const k of ['connection', 'app', 'dashboard']) expect(kinds.filter((x: string) => x === k)).toHaveLength(1)
    expect(kinds.filter((k: string) => k === 'flow')).toHaveLength(3)
    // the package's custom actions are now on the owner's connection; its settings and secret are untouched
    const acts = (await h.admin.get(`/connections/${conn.data.id}/actions`)).data.items.map((a: { id: string }) => a.id)
    expect(acts).toHaveLength(23)
    const sealed = await h.q<any>('SELECT secret_sealed, settings FROM env_default.ab_connections WHERE id = $1', [conn.data.id])
    expect(sealed[0].secret_sealed).toMatch(/^v1:/)
    for (const f of (await h.admin.get('/flows')).data.items) {
      flows[f.name] = f.id
      expect(f.enabled).toBe(false)
    }
    expect(Object.keys(flows).sort()).toEqual([FLOW_COMMAND, FLOW_REFRESH_SCHEDULE, FLOW_REFRESH_NOW].sort())
    // README step 5: switch the flows on
    for (const id of Object.values(flows)) expect((await h.admin.post(`/flows/${id}/enable`)).status).toBe(200)
    const sched = (await h.admin.get(`/flows/${flows[FLOW_REFRESH_SCHEDULE]}`)).data.flow
    expect(sched.definition?.trigger ?? sched.trigger).toMatchObject({ type: 'schedule', everyMinutes: 30, timeZone: 'Asia/Kolkata' })
  })

  it('the refresh flow fills the tables from the licence server', async () => {
    const now = Date.now()
    sql(`INSERT INTO lic_signups (email, licence_id, created_at, last_issued_at) VALUES ('a@example.com', 'lic_a', ${now}, ${now})`)
    sql(`INSERT INTO lic_orders (order_id, email, edition, licence_id, reservation_id, reservation_made, amount, currency, created_at, refunded_at) VALUES ('o1', 'a@example.com', 'hero', 'lic_a', NULL, 0, '29.99', 'USD', ${now}, NULL), ('o2', 'b@example.com', 'hero', 'lic_b', NULL, 0, '29.99', 'USD', ${now - 86400000 * 2}, NULL)`)
    sql(`INSERT INTO lic_checkins (id, at, licence_id, install_id, version, outcome) VALUES ('c1', ${now}, 'lic_a', 'i1', '1.1.0', 'ok'), ('c2', ${now}, 'lic_a', 'i2', '1.1.0', 'ok')`)
    sql(`INSERT INTO lic_reservations (id, edition, email, name, note, created_at, token_hash, confirmed_at, place) VALUES ('res_1', 'hero', 'r@example.com', 'Ravi', 'founding', ${now}, 'x', ${now}, 1)`)
    // a community report waiting in the moderation queue (a reported message: the text is what the reporter's computer opened)
    sql(`INSERT INTO pf_reports (id, at, reporter, kind, ref, target, reason, evidence, state, resolution, resolved_at) VALUES ('rep1', ${now}, '', 'message', 'cnv_x:1', '', 'A threat', 'Pay me or else', 'new', '', 0)`)
    // and an appeal by the person concerned (its text is kept where a report keeps its evidence)
    sql(`INSERT INTO pf_reports (id, at, reporter, kind, ref, target, reason, evidence, state, resolution, resolved_at, appeal) VALUES ('app1', ${now + 1000}, '', 'post', 'pst_x', '', 'Appeal', 'It breaks no rule', 'new', '', 0, 1)`)
    sql(`INSERT INTO lic_messages (id, kind, email, topic, message, meta, created_at) VALUES ('m1', 'contact', 'm@example.com', 'help', 'Hello there', NULL, ${now})`)
    const d = await runFlow(FLOW_REFRESH_NOW)
    expect(d.response).toMatchObject({ Ok: true })
    const [sum] = await rows('Summary')
    expect(sum).toMatchObject({ Orders: 2, Signups: 1, Active7d: 2, Messages: 1, RevenueText: 'USD 59.98', FreeLeft: 5, HeroLeft: 2, SuperHeroLeft: 2 })
    expect(Number(sum.Revenue)).toBeCloseTo(59.98)
    expect(Math.abs(new Date(sum.RefreshedOn).getTime() - now)).toBeLessThan(120_000)
    const days = await rows('DailyStats')
    expect(days).toHaveLength(30)
    expect(days.reduce((n: number, r: any) => n + Number(r.Orders), 0)).toBe(2)
    expect(days.find((r: any) => Number(r.ActiveInstalls) === 2)).toBeTruthy()
    expect((await rows('Places')).map((r: any) => [r.Edition, r.Cap, r.Taken, r.Left])).toEqual(expect.arrayContaining([['Free', 5, 0, 5], ['Hero', 3, 1, 2], ['Super Hero', 2, 0, 2]]))
    const res = await rows('Reservations')
    expect(res).toEqual([expect.objectContaining({ ReservationId: 'res_1', Edition: 'hero', Place: 1, Name: 'Ravi' })])
    expect(Math.abs(new Date(res[0].ConfirmedAt).getTime() - now)).toBeLessThan(60_001)
    expect((await rows('Orders')).map((r: any) => [r.OrderId, Number(r.Amount), r.Currency]).sort()).toEqual([['o1', 29.99, 'USD'], ['o2', 29.99, 'USD']])
    expect(await rows('Messages')).toEqual([expect.objectContaining({ MessageId: 'm1', Message: 'Hello there', Email: 'm@example.com' })])
    const reports = await rows('Reports')
    expect(reports).toHaveLength(2)
    expect(reports).toEqual(expect.arrayContaining([
      expect.objectContaining({ ReportId: 'rep1', Kind: 'message', Reason: 'A threat', Content: 'Pay me or else', Reports: 1, Hidden: 'No', Appeal: 'No' }),
      // an appeal: the reason is what the person wrote
      expect.objectContaining({ ReportId: 'app1', Kind: 'post', Reason: 'It breaks no rule', Content: '(deleted)', Hidden: 'No', Appeal: 'Yes' }),
    ]))
    // a second refresh replaces the rows (no duplicates)
    await runFlow(FLOW_REFRESH_NOW)
    expect(await rows('Orders')).toHaveLength(2)
    expect(await rows('Summary')).toHaveLength(1)
  })

  let lic = ''
  it('Create licence: the licence is made, its licence file is saved in a table, the tables refresh', async () => {
    const r = await command({ Command: 'create', Plan: 'personal-hero', Note: 'from the admin centre' })
    expect(r.Ok, r.Message).toBe(true)
    const files = await rows('LicenceFiles')
    expect(files).toHaveLength(1)
    lic = files[0].LicenceId
    expect(lic).toMatch(/^lic_/)
    expect(r.Message).toContain(lic)
    expect(JSON.parse(files[0].FileJson)).toMatchObject({}) // the licence file as JSON text
    expect(files[0].FileJson.length).toBeGreaterThan(50)
    expect(files[0].Plan).toBe('personal-hero')
    expect((await rows('Licences')).map((x: any) => [x.LicenceId, x.Plan, x.State, x.Note])).toEqual([[lic, 'personal-hero', 'active', 'from the admin centre']])
    expect((await rows('AuditLog')).map((x: any) => x.Command)).toContain('create')
    expect((await rows('Summary'))[0].Licences).toBe(1)
  })

  it('Change plan, Extend updates (a date, for life), Suspend, Resume, Cancel, New licence file', async () => {
    expect(await command({ Command: 'plan', LicenceId: lic, Plan: 'personal-superhero' })).toMatchObject({ Ok: true })
    expect((await show(lic)).licence.plan).toBe('personal-superhero')
    expect((await rows('Licences'))[0].Plan).toBe('personal-superhero')
    expect(await command({ Command: 'updates', LicenceId: lic, UpdatesUntil: '2030-06-15' })).toMatchObject({ Ok: true, Message: expect.stringContaining('2030-06-15') })
    expect((await show(lic)).licence.updatesUntil).toMatch(/^2030-06-15T23:59:59/)
    expect(await command({ Command: 'updates-for-life', LicenceId: lic })).toMatchObject({ Ok: true, Message: expect.stringContaining('for life') })
    expect((await show(lic)).licence.updatesUntil).toBeNull()
    expect((await rows('Licences'))[0].UpdatesUntil).toBe('For life')
    expect(await command({ Command: 'suspend', LicenceId: lic, NoticeDays: 7, Message: 'Please renew' })).toMatchObject({ Ok: true })
    expect((await show(lic)).licence.state).toBe('suspended')
    expect((await rows('Licences'))[0].State).toBe('suspended')
    expect(await command({ Command: 'resume', LicenceId: lic })).toMatchObject({ Ok: true })
    expect((await show(lic)).licence.state).toBe('active')
    expect(await command({ Command: 'cancel', LicenceId: lic })).toEqual({ Ok: true, Message: `${lic} is cancelled.` })
    expect((await show(lic)).licence.state).toBe('cancelled')
    await command({ Command: 'resume', LicenceId: lic })
    expect(await command({ Command: 'stamp', LicenceId: lic })).toMatchObject({ Ok: true })
    expect(await rows('LicenceFiles')).toHaveLength(2)
    expect((await show(lic)).keys).toHaveLength(2)
  })

  it('Show installs, Release install, Revoke keys', async () => {
    const now = Date.now()
    sql(`INSERT INTO lic_installs (licence_id, install_id, first_seen, last_seen, version, released) VALUES ('${lic}', 'ins_one', ${now - 3600000}, ${now}, '1.1.0', 0)`)
    const s = await command({ Command: 'show', LicenceId: lic })
    expect(s).toMatchObject({ Ok: true, Message: `${lic}: 1 install(s), 2 key(s).` })
    expect(await rows('Installs')).toEqual([expect.objectContaining({ LicenceId: lic, InstallId: 'ins_one', Version: '1.1.0', Released: false })])
    expect(await command({ Command: 'release', LicenceId: lic, InstallId: 'ins_one' })).toMatchObject({ Ok: true })
    expect((await show(lic)).installs[0].released).toBe(1)
    expect(await command({ Command: 'revoke', LicenceId: lic })).toMatchObject({ Ok: true, Message: `2 install key(s) of ${lic} revoked.` })
    expect((await show(lic)).keys.every((k: any) => k.revoked_at !== null)).toBe(true)
  })

  it('Reports: a decision made in the Admin Centre reaches the licence server and empties the queue', async () => {
    expect(await command({ Command: 'mod-resolve', ReportId: 'rep1', Action: 'dismiss' })).toMatchObject({ Ok: true, Message: 'Done: dismiss.' })
    // the appeal still waits; answering it empties the queue
    expect(await rows('Reports')).toEqual([expect.objectContaining({ ReportId: 'app1', Appeal: 'Yes' })])
    expect(await command({ Command: 'mod-resolve', ReportId: 'app1', Action: 'dismiss' })).toMatchObject({ Ok: true, Message: 'Done: dismiss.' })
    expect(await rows('Reports')).toEqual([])
    expect((await signed({ cmd: 'mod-queue', state: 'done' })).reports).toMatchObject([{ id: 'app1', appeal: true, state: 'done', resolution: 'dismiss' }, { id: 'rep1', appeal: false, state: 'done', resolution: 'dismiss' }])
    expect((await rows('AuditLog')).map((x: any) => x.Command)).toContain('mod-dismiss')
    expect(await command({ Command: 'mod-resolve', ReportId: 'nothing', Action: 'hide' })).toMatchObject({ Ok: false })
  })

  it('Free a place, Delete an order', async () => {
    expect(await command({ Command: 'unreserve', ReservationId: 'res_1' })).toMatchObject({ Ok: true })
    expect(await rows('Reservations')).toEqual([])
    expect((await rows('Places')).find((r: any) => r.Edition === 'Hero').Left).toBe(3)
    expect(await command({ Command: 'delete-order', OrderId: 'o1' })).toMatchObject({ Ok: true })
    expect((await rows('Orders')).map((r: any) => r.OrderId)).toEqual(['o2'])
    expect((await signed({ cmd: 'orders' })).orders.map((o: any) => o.order_id)).toEqual(['o2'])
  })

  it('errors: the licence server\'s message comes back; nothing else changes', async () => {
    expect(await command({ Command: 'plan', LicenceId: 'lic_nope', Plan: 'personal-hero' })).toEqual({ Ok: false, Message: 'There is no such licence.' })
    expect(await command({ Command: 'delete-order', OrderId: 'nope' })).toEqual({ Ok: false, Message: 'There is no such order.' })
    expect(await command({ Command: 'fly' })).toEqual({ Ok: false, Message: 'Unknown command: fly' })
    expect(await rows('Licences')).toHaveLength(1)
  })

  it('the dashboard reads the tables: every tile answers, the numbers match', async () => {
    const list = (await h.admin.get('/dashboards')).data.items
    const db = list.find((d: any) => d.name === DASHBOARD_NAME)
    expect(db).toBeTruthy()
    const tables = new Set(TABLES.map((t) => t.name))
    for (const t of db.def.tiles) if (t.query) expect(tables.has(t.query.table), t.id).toBe(true)
    const tok = await h.admin.post(`/dashboards/${db.id}/tokens`, { label: 'test' })
    expect(tok.status, JSON.stringify(tok.data)).toBe(200)
    const r = await fetch(`${h.base}/api/v1/dashboards/kiosk/query`, { method: 'POST', headers: { Authorization: `Bearer ${tok.data.token}`, 'Content-Type': 'application/json' }, body: '{}' })
    const b = await r.json() as any
    expect(r.status, JSON.stringify(b)).toBe(200)
    expect(b.errors).toEqual({})
    const byId = Object.fromEntries(b.results.map((x: any) => [x.id, x]))
    for (const t of db.def.tiles.filter((x: any) => x.query)) expect(byId[`${t.id}:main`]?.ok, `${t.id} ${JSON.stringify(byId[`${t.id}:main`])}`).toBe(true)
    expect(Number(byId['orders:main'].rows[0].Orders)).toBe(1)
    expect(Number(byId['heroLeft:main'].rows[0].Left)).toBe(3)
    expect(byId['plans:main'].rows).toEqual([expect.objectContaining({ Plan: 'personal-superhero' })])
    expect(byId['ordersDaily:main'].rows.length).toBeGreaterThanOrEqual(1)
  })

  it('Delete licence', async () => {
    expect(await command({ Command: 'delete', LicenceId: lic })).toMatchObject({ Ok: true })
    expect((await signed({ cmd: 'list' })).licences).toEqual([])
    expect(await rows('Licences')).toEqual([])
  })

  it('the app: known UI components, every formula parses, it names only the package\'s tables and flows', async () => {
    const apps = (await h.q<any>(`SELECT id FROM env_default.ab_apps WHERE name = $1`, [APP_NAME]).catch(() => []))
    const appId = apps[0]?.id ?? (await h.admin.get('/apps')).data.find?.((a: any) => a.name === APP_NAME)?.id
    const a = await h.admin.get(`/apps/${appId}`)
    expect(a.status, JSON.stringify(a.data)).toBe(200)
    const def = a.data.definition
    const known = new Set([...fs.readFileSync(path.join(root, 'docs', 'reference', 'ui-components.md'), 'utf8').matchAll(/^Type: `(\w+)`/gm)].map((m) => m[1]))
    const screens = def.screens.map((s: any) => s.name)
    expect(screens).toEqual(['OverviewScreen', 'LicencesScreen', 'CreateScreen', 'PlacesScreen', 'OrdersScreen', 'MessagesScreen', 'ReportsScreen', 'AuditScreen'])
    expect(def.dataSources.sort()).toEqual(TABLES.map((t) => t.name).sort())
    const problems: string[] = []
    const flowNames = new Set<string>()
    const visit = (n: any) => {
      if (!known.has(n.type)) problems.push(`${n.name}: unknown type ${n.type}`)
      for (const [k, v] of Object.entries(n.props as Record<string, string>)) {
        const d = fx.check(v)
        if (d.length) problems.push(`${n.name}.${k}: ${d[0].message} in ${v}`)
        for (const m of v.matchAll(/RunFlow\("([^"]+)"/g)) flowNames.add(m[1])
      }
      n.children.forEach(visit)
    }
    def.screens.forEach(visit)
    for (const v of Object.values(def.appProps as Record<string, string>)) expect(fx.check(v)).toEqual([])
    expect(problems).toEqual([])
    expect([...flowNames].sort()).toEqual([FLOW_COMMAND, FLOW_REFRESH_NOW].sort())
  })
})
