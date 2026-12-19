/**
 * PA Studio (Appbuilder Personal) lists only the built-in templates of its allow-list (routes.ts
 * PERSONAL_BUILTIN_TEMPLATES: the WhatsApp CRM and the Timesheet), against the sandbox PostgreSQL (APPBUILDER_TEST_DB):
 *  - GET /templates lists those two only; every other built-in id is an unknown template (404) for describe, plan,
 *    install and status, and nothing is written;
 *  - the WhatsApp CRM installs from the Marketplace with its SAMPLE rows: its three tables, its two apps (the WhatsApp
 *    link), the message templates; "Remove sample data" takes the SAMPLE rows out and keeps the messages;
 *  - the Timesheet installs from the Marketplace: its table, its one phone app (an ordinary app: GET /apps lists it, so
 *    the phone's app tray and widgets open it), the SAMPLE week; it uninstalls cleanly;
 *  - the person's own templates work as before: save, publish, use;
 *  - a template installed earlier that is not on the list is not stranded: it is listed (without an upgrade offer), its
 *    upgrade is refused like an install, and it can be uninstalled.
 * The suite keeps its whole catalogue: templates.integration.test.ts and the other suites of this folder.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import type { Client, KernelHarness } from '../kernel-testkit.ts'
import type { Ctx, Services } from '../contracts.ts'
import { setQuiet } from '../util.ts'
import { runInEnvironment } from '../env-context.ts'
import { identityIn } from '../dashboards/tokens.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { registerTestTemplates } from './catalogue.ts'
import { PERSONAL_BUILTIN_TEMPLATES, builtinRefusal } from './routes.ts'
import { installTemplate, listCatalogue, planTemplate } from './service.ts'
import type { TemplatePackage } from '../../../src/templates/format.ts'
import builtinTracker from './builtin/request-tracker.json' with { type: 'json' }

setQuiet(true)
if (!PG_URL) process.stderr.write(`[templates in PA Studio integration] ${SKIP_PG}\n`)

const S = 'env_default'
const TRACKER = 'builtin.request-tracker'
const CRM = 'builtin.pa-whatsapp-crm'
const TIMESHEET = 'builtin.pa-timesheet'
const LISTED = [CRM, TIMESHEET]

describe('builtinRefusal', () => {
  it('refuses nothing outside PA Studio (the suite is unchanged)', () => {
    expect(builtinRefusal({})).toBeNull()
    expect(builtinRefusal({}, TRACKER)).toBeNull()
  })
  it('PA Studio lists the WhatsApp CRM and the Timesheet', () => {
    expect(PERSONAL_BUILTIN_TEMPLATES).toEqual(LISTED)
  })
})

describe.skipIf(!PG_URL)(PG_URL ? 'PA Studio lists only its allowed built-in templates (PostgreSQL)' : `templates in PA Studio ${SKIP_PG}`, { timeout: 300_000 }, () => {
  let p: PersonalHarness
  let h: KernelHarness
  let A: Client
  const unregister: (() => void)[] = []
  const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data }
  /** the error without the request id */
  const err = (r: { data: any }) => ({ code: r.data?.error?.code, message: r.data?.error?.message })

  beforeAll(async () => {
    p = await startPersonalHarness('tplpers', 'free')
    h = p.h
    A = h.admin
  }, 180_000)
  afterAll(async () => {
    for (const u of unregister) u()
    await p?.close()
  }, 120_000)

  it('the catalogue lists the WhatsApp CRM and the Timesheet; every other built-in id is an unknown template', async () => {
    // the other packages are still shipped in the repository
    const shipped = listCatalogue()
    expect(shipped.some((t) => t.id === TRACKER)).toBe(true)
    expect(shipped.some((t) => t.id === CRM)).toBe(true)
    expect(shipped.some((t) => t.id === TIMESHEET)).toBe(true)
    expect(builtinRefusal(h.app.services)).toMatchObject({ status: 404 })
    expect(builtinRefusal(h.app.services, TRACKER)).toMatchObject({ status: 404 })
    expect(builtinRefusal(h.app.services, CRM)).toBeNull()
    expect(builtinRefusal(h.app.services, TIMESHEET)).toBeNull()

    const listed = ok(await A.get('/templates')).items
    expect(listed.map((t: any) => t.id).sort()).toEqual([...LISTED].sort())
    expect(listed.find((t: any) => t.id === CRM)).toMatchObject({ kind: 'solution', name: 'WhatsApp CRM', integrity: 'builtin', status: 'published' })
    expect(listed.find((t: any) => t.id === TIMESHEET)).toMatchObject({ kind: 'solution', name: 'Timesheet', integrity: 'builtin', status: 'published' })
    const unknown = await A.get('/templates/no-such-template')
    expect([unknown.status, err(unknown).code]).toEqual([404, 'not-found'])
    for (const id of shipped.map((t) => t.id).filter((id) => !LISTED.includes(id))) {
      for (const r of [
        await A.get(`/templates/${id}`),
        await A.post(`/templates/${id}/plan`, {}),
        await A.post(`/templates/${id}/install`, {}),
        await A.req('PUT', `/templates/${id}/status`, { status: 'inactive' }),
      ]) {
        expect(r.status, `${id} ${JSON.stringify(r.data)}`).toBe(404)
        // the same answer as an id that never existed
        expect(err(r)).toEqual(err(unknown))
      }
    }
    expect(await h.q(`SELECT * FROM ${S}.ab_template_status`)).toEqual([])
    expect(ok(await A.get('/templates/installed'))).toEqual({ items: [] })
  })

  it('the WhatsApp CRM installs with its sample data: tables, apps, messages; the sample data can be removed', async () => {
    const d = ok(await A.get(`/templates/${CRM}`))
    expect(d).toMatchObject({ id: CRM, kind: 'solution', sampleRows: 25 })
    expect(d.dependencies ?? []).toEqual([])
    const p = ok(await A.post(`/templates/${CRM}/plan`, { mode: 'linked', sample: true }))
    expect(p.plan.problems).toEqual([])
    const rec = ok(await A.post(`/templates/${CRM}/install`, { mode: 'linked', bindings: p.bindings, sample: true, confirm: p.plan.token, proceedWithoutBackup: true })).install
    expect(rec).toMatchObject({ templateId: CRM, status: 'installed' })
    expect(rec.dependsOn ?? []).toEqual([])

    // the tables, with their columns
    const tables = Object.fromEntries(rec.created.tables.map((t: any) => [t.slot, t]))
    expect(Object.keys(tables).sort()).toEqual(['Contacts', 'Messages', 'Notes'])
    expect(rec.created.tables.map((t: any) => t.name).sort()).toEqual(['CrmContacts', 'CrmMessageTemplates', 'CrmNotes'])
    const def = async (slot: string) => (await h.q<any>(`SELECT source, def FROM ${S}.ab_tables WHERE id = $1`, [tables[slot].id]))[0]
    const contacts = await def('Contacts')
    const cols = Object.fromEntries(contacts.def.columns.map((c: any) => [c.name, c]))
    for (const [name, type] of [['Name', 'text'], ['Phone', 'phone'], ['Email', 'email'], ['Company', 'text'], ['Source', 'choice'], ['Tags', 'text'], ['Stage', 'choice'], ['DealValue', 'currency'], ['LastContacted', 'datetime'], ['NextFollowUp', 'date'], ['Notes', 'multiline']]) expect(cols[name]?.type, name).toBe(type)
    expect(cols.Stage.choices).toEqual(['New lead', 'Contacted', 'Interested', 'Quote sent', 'Won', 'Lost'])
    const notes = await def('Notes')
    expect(notes.def.columns.find((c: any) => c.name === 'Contact')).toMatchObject({ type: 'lookup', lookupTable: 'CrmContacts' })
    const messages = await def('Messages')

    // the rows: 12 SAMPLE contacts on every stage, 13 SAMPLE notes, 8 messages (reference rows, not SAMPLE)
    const rows = async (t: any) => h.q<any>(`SELECT * FROM ${S}."${t.source}"`)
    const people = await rows(contacts)
    expect(people).toHaveLength(12)
    expect(people.every((r) => r.Name.startsWith('SAMPLE ') && /^\+91 90000 1\d{4}$/.test(r.Phone))).toBe(true)
    expect([...new Set(people.map((r) => r.Stage))].sort()).toEqual(['Contacted', 'Interested', 'Lost', 'New lead', 'Quote sent', 'Won'])
    expect((await rows(notes)).every((r) => r.Note.startsWith('SAMPLE ') && people.some((x) => x.id === r.Contact))).toBe(true)
    expect(await rows(notes)).toHaveLength(13)
    const msgs = await rows(messages)
    expect(msgs.map((r) => r.Title).sort()).toEqual(['Checking in', 'Festival offer', 'Greeting', 'Namaste', 'Order ready', 'Payment reminder', 'Price quote', 'Thank you'])
    expect(msgs.every((r) => r.Body.includes('{name}'))).toBe(true)
    expect(rec.created.sampleRows).toBe(25)

    // the apps: desktop and phone, bound to the new tables, with the WhatsApp link
    expect(rec.created.apps.map((a: any) => a.name).sort()).toEqual(['WhatsApp CRM', 'WhatsApp CRM on the phone'])
    for (const a of rec.created.apps) {
      const app = ok(await A.get(`/apps/${a.id}`))
      const text = JSON.stringify(app)
      expect(text).not.toMatch(/Slot_/)
      expect(text).toContain('https://wa.me/')
      expect(text).toContain('Launch(')
      expect(text).toContain('EncodeUrl(')
      expect(text).toContain('CrmContacts')
    }
    expect(rec.created.flows).toEqual([])
    expect(rec.created.roles).toEqual([])

    // listed as installed, newest version, removable sample data
    const inst = ok(await A.get('/templates/installed')).items.find((x: any) => x.id === rec.id)
    expect(inst).toMatchObject({ templateId: CRM, status: 'installed', sampleRemaining: 25 })
    expect(ok(await A.post(`/templates/installed/${rec.id}/upgrade/plan`, {})).plan.problems.join(' ')).toMatch(/is the newest/)
    const rm = ok(await A.post(`/templates/installed/${rec.id}/sample/remove`, {}))
    expect([rm.removed, rm.kept]).toEqual([25, []])
    expect(await rows(contacts)).toEqual([])
    expect(await rows(notes)).toEqual([])
    expect(await rows(messages)).toHaveLength(8)

    // uninstall, deleting its tables: nothing of it is left
    const u = ok(await A.post(`/templates/installed/${rec.id}/uninstall/plan`, { deleteTables: true }))
    expect(u.problems).toEqual([])
    ok(await A.post(`/templates/installed/${rec.id}/uninstall`, { confirm: u.token, deleteTables: true, confirmText: u.confirmText, proceedWithoutBackup: true }))
    for (const a of rec.created.apps) expect((await A.get(`/apps/${a.id}`)).status).toBe(404)
    for (const t of rec.created.tables) expect(await h.q(`SELECT 1 FROM ${S}.ab_tables WHERE id = $1`, [t.id])).toEqual([])
  })

  it('the Timesheet installs with its sample week: the table, the phone app (listed by GET /apps), and uninstalls', async () => {
    const d = ok(await A.get(`/templates/${TIMESHEET}`))
    expect(d).toMatchObject({ id: TIMESHEET, kind: 'solution', name: 'Timesheet', sampleRows: 11 })
    const p = ok(await A.post(`/templates/${TIMESHEET}/plan`, { mode: 'linked', sample: true }))
    expect(p.plan.problems).toEqual([])
    const rec = ok(await A.post(`/templates/${TIMESHEET}/install`, { mode: 'linked', bindings: p.bindings, sample: true, confirm: p.plan.token, proceedWithoutBackup: true })).install
    expect(rec).toMatchObject({ templateId: TIMESHEET, status: 'installed' })

    // the table and its columns
    expect(rec.created.tables.map((t: any) => [t.slot, t.name])).toEqual([['Entries', 'TimeEntries']])
    const t = (await h.q<any>(`SELECT source, def FROM ${S}.ab_tables WHERE id = $1`, [rec.created.tables[0].id]))[0]
    const cols = Object.fromEntries(t.def.columns.map((c: any) => [c.name, c.type]))
    expect(cols).toMatchObject({ Project: 'text', Note: 'text', WorkDate: 'date', Started: 'datetime', Ended: 'datetime', Hours: 'decimal', Billable: 'boolean' })

    // the SAMPLE week: 11 entries Monday 14 to Saturday 19 December 2026, 28.5 hours of which 26 billable
    const rows = await h.q<any>(`SELECT * FROM ${S}."${t.source}"`)
    expect(rows).toHaveLength(11)
    expect(rows.every((r) => r.Project.startsWith('SAMPLE '))).toBe(true)
    expect(rows.reduce((n, r) => n + Number(r.Hours), 0)).toBeCloseTo(28.5, 5)
    expect(rows.filter((r) => r.Billable).reduce((n, r) => n + Number(r.Hours), 0)).toBeCloseTo(26, 5)
    expect(rows.filter((r) => r.Started === null).map((r) => r.Project)).toEqual(['SAMPLE Admin'])

    // one app, bound to the new table, an ordinary app of this person: GET /apps lists it (the phone's tray and widgets)
    expect(rec.created.apps).toEqual([expect.objectContaining({ name: 'Timesheet', key: 'Timesheet', phone: true })])
    const app = ok(await A.get(`/apps/${rec.created.apps[0].id}`))
    const text = JSON.stringify(app)
    expect(text).not.toMatch(/Slot_/)
    expect(text).toContain('TimeEntries')
    expect(text).toContain('Download(')
    const mine = ok(await A.get('/apps'))
    expect(JSON.stringify(mine)).toContain(rec.created.apps[0].id)

    // uninstall, deleting its table: nothing of it is left
    const u = ok(await A.post(`/templates/installed/${rec.id}/uninstall/plan`, { deleteTables: true }))
    expect(u.problems).toEqual([])
    ok(await A.post(`/templates/installed/${rec.id}/uninstall`, { confirm: u.token, deleteTables: true, confirmText: u.confirmText, proceedWithoutBackup: true }))
    expect((await A.get(`/apps/${rec.created.apps[0].id}`)).status).toBe(404)
    expect(await h.q(`SELECT 1 FROM ${S}.ab_tables WHERE id = $1`, [rec.created.tables[0].id])).toEqual([])
  })

  it('own templates still work: save, publish, use', async () => {
    const table = ok(await A.post('/tables', { displayName: 'Pb Tasks', name: 'PbTasks', columns: [{ displayName: 'Title', type: 'text' }] }))
    const t = ok(await A.post('/templates/own', { kind: 'table', sourceId: table.id, name: 'My task list' })).template
    expect(t).toMatchObject({ kind: 'table', name: 'My task list', status: 'draft' })
    expect((await A.post(`/templates/own/${t.id}/use`, {})).status).toBe(409)
    ok(await A.patch(`/templates/own/${t.id}`, { status: 'published' }))
    const used = ok(await A.post(`/templates/own/${t.id}/use`, { name: 'Pb Tasks two' }))
    expect(used.created.name).toBe('PbTasksTwo')
    expect(ok(await A.get('/templates/own')).items.map((x: any) => x.id)).toEqual([t.id])
    // the built-in catalogue is still the allow-list
    expect(ok(await A.get('/templates')).items.map((x: any) => x.id).sort()).toEqual([...LISTED].sort())
  })

  it('a template installed earlier is listed, cannot be upgraded, and can be uninstalled', async () => {
    // as an earlier copy of the product installed it: through the service, not through the gated route
    const s = h.app.services as unknown as Services
    const rec = await runInEnvironment('default', async () => {
      const [u] = await s.meta.users.list()
      const ctx = { user: await identityIn(h.app.services, u!.id), services: s, environmentId: 'default' } as unknown as Ctx
      const req = { mode: 'linked' as const, bindings: { Requests: { mode: 'create' as const, name: 'EarlierRequests' } }, appName: 'Earlier tracker' }
      const pc = await planTemplate(s, ctx, TRACKER, req)
      expect(pc.response.plan.problems).toEqual([])
      return (await installTemplate(s, ctx, TRACKER, { ...req, bindings: pc.response.bindings, confirm: pc.response.plan.token, proceedWithoutBackup: true })).install
    })
    expect(rec).toMatchObject({ templateId: TRACKER, mode: 'linked', status: 'installed' })
    // a newer version exists in the catalogue: the suite would offer the upgrade
    const v2 = JSON.parse(JSON.stringify(builtinTracker)) as TemplatePackage
    v2.version = '1.1.0'
    unregister.push(registerTestTemplates([v2]))

    const listed = ok(await A.get('/templates/installed')).items.filter((x: any) => x.templateId === TRACKER)
    expect(listed.map((x: any) => x.id)).toEqual([rec.id])
    expect(listed[0]).toMatchObject({ templateId: TRACKER, status: 'installed', canUninstall: true })
    expect(listed[0]).not.toHaveProperty('upgradeTo')
    const unknown = await A.get('/templates/no-such-template')
    for (const r of [await A.post(`/templates/installed/${rec.id}/upgrade/plan`, {}), await A.post(`/templates/installed/${rec.id}/upgrade`, { confirm: 'x' })]) {
      expect(r.status, JSON.stringify(r.data)).toBe(404)
      expect(err(r)).toEqual(err(unknown))
    }
    expect(rec.created.apps[0]!.name).toBe('Earlier tracker')
    ok(await A.get(`/apps/${rec.created.apps[0]!.id}`))

    const plan = ok(await A.post(`/templates/installed/${rec.id}/uninstall/plan`, {}))
    expect(plan.problems).toEqual([])
    ok(await A.post(`/templates/installed/${rec.id}/uninstall`, { confirm: plan.token, proceedWithoutBackup: true }))
    expect((await A.get(`/apps/${rec.created.apps[0]!.id}`)).status).toBe(404)
    expect(ok(await A.get('/templates/installed')).items.find((x: any) => x.id === rec.id).status).toBe('uninstalled')
  })
})
