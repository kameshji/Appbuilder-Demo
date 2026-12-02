/**
 * PA Studio (Appbuilder Personal) is delivered without built-in templates for now (routes.ts builtinRefusal), against
 * the sandbox PostgreSQL (APPBUILDER_TEST_DB):
 *  - the packages are still in the repository, but GET /templates is empty and a built-in id is an unknown template
 *    (404) for describe, plan, install and status; nothing is written;
 *  - the person's own templates work as before: save, publish, use;
 *  - a template installed earlier is not stranded: it is listed (without an upgrade offer), its upgrade is refused like
 *    an install, and it can be uninstalled.
 * The suite keeps its catalogue: templates.integration.test.ts and the other suites of this folder.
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
import { builtinRefusal } from './routes.ts'
import { installTemplate, listCatalogue, planTemplate } from './service.ts'
import type { TemplatePackage } from '../../../src/templates/format.ts'
import builtinTracker from './builtin/request-tracker.json' with { type: 'json' }

setQuiet(true)
if (!PG_URL) process.stderr.write(`[templates in PA Studio integration] ${SKIP_PG}\n`)

const S = 'env_default'
const TRACKER = 'builtin.request-tracker'

describe('builtinRefusal', () => {
  it('refuses nothing outside PA Studio (the suite is unchanged)', () => {
    expect(builtinRefusal({})).toBeNull()
  })
})

describe.skipIf(!PG_URL)(PG_URL ? 'PA Studio has no built-in templates (PostgreSQL)' : `templates in PA Studio ${SKIP_PG}`, { timeout: 300_000 }, () => {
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

  it('the catalogue is empty and a built-in id is an unknown template', async () => {
    // the packages are still shipped in the repository
    const shipped = listCatalogue()
    expect(shipped.length).toBeGreaterThan(0)
    expect(shipped.some((t) => t.id === TRACKER)).toBe(true)
    expect(builtinRefusal(h.app.services)).toMatchObject({ status: 404 })

    expect(ok(await A.get('/templates'))).toEqual({ items: [] })
    const unknown = await A.get('/templates/no-such-template')
    expect([unknown.status, err(unknown).code]).toEqual([404, 'not-found'])
    for (const id of shipped.map((t) => t.id)) {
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

  it('own templates still work: save, publish, use', async () => {
    const table = ok(await A.post('/tables', { displayName: 'Pb Tasks', name: 'PbTasks', columns: [{ displayName: 'Title', type: 'text' }] }))
    const t = ok(await A.post('/templates/own', { kind: 'table', sourceId: table.id, name: 'My task list' })).template
    expect(t).toMatchObject({ kind: 'table', name: 'My task list', status: 'draft' })
    expect((await A.post(`/templates/own/${t.id}/use`, {})).status).toBe(409)
    ok(await A.patch(`/templates/own/${t.id}`, { status: 'published' }))
    const used = ok(await A.post(`/templates/own/${t.id}/use`, { name: 'Pb Tasks two' }))
    expect(used.created.name).toBe('PbTasksTwo')
    expect(ok(await A.get('/templates/own')).items.map((x: any) => x.id)).toEqual([t.id])
    // the built-in catalogue did not come back with it
    expect(ok(await A.get('/templates')).items).toEqual([])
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

    const listed = ok(await A.get('/templates/installed')).items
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
