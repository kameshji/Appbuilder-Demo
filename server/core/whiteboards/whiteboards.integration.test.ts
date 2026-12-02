/**
 * Whiteboards of Appbuilder Personal (package P3), in a real install against the sandbox PostgreSQL:
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/whiteboards
 * Not there in the suite; in Personal: create up to the Free limit, save with the version check (a stale save changes
 * nothing), what a scene may hold, a 5 MB image comes back byte for byte, delete makes room, no limit after an upgrade.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { Client, startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { ENTITLEMENTS } from '../personal/edition.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { NAME_MAX, SCENE_MAX_ELEMENTS, boardName, sceneText } from './index.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core/whiteboards integration] ${SKIP_PG}\n`)

const code = (r: { data: { error?: { code?: string } } }) => r.data?.error?.code
const rect = (id: string, x = 0) => ({ id, type: 'rectangle', x, y: 10, width: 100, height: 60, version: 1 })
const png = (bytes: number) => `data:image/png;base64,${randomBytes(bytes).toString('base64')}`

describe('what a scene may hold', () => {
  it('keeps elements, a few view settings and embedded images; drops the rest of the editor state', () => {
    const out = JSON.parse(sceneText({
      elements: [rect('a')],
      appState: { viewBackgroundColor: '#fff', zoom: { value: 1.5 }, scrollX: 12, collaborators: { x: 1 }, openDialog: 'help', selectedElementIds: { a: true }, theme: 'dark' },
      files: { f1: { id: 'f1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA', created: 1 } },
      somethingElse: 'dropped',
    }))
    expect(out).toEqual({
      elements: [rect('a')], appState: { viewBackgroundColor: '#fff', zoom: { value: 1.5 }, scrollX: 12, theme: 'dark' },
      files: { f1: { id: 'f1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA', created: 1 } },
    })
    expect(JSON.parse(sceneText({ elements: [] }))).toEqual({ elements: [], appState: {}, files: {} })
  })
  it('refuses what is not a drawing: wrong shapes, too many elements, files that are not embedded images', () => {
    const bad = (v: unknown, msg: RegExp) => expect(() => sceneText(v), JSON.stringify(v)?.slice(0, 80)).toThrow(msg)
    for (const v of [null, 'x', 42, []]) bad(v, /must be an object/)
    bad({}, /needs its elements/)
    bad({ elements: 'x' }, /needs its elements/)
    for (const e of [null, 'x', [], {}, { id: 1, type: 'rectangle' }, { id: 'a' }]) bad({ elements: [e] }, /not a drawing element/)
    bad({ elements: Array.from({ length: SCENE_MAX_ELEMENTS + 1 }, (_x, i) => rect(String(i))) }, /at most/)
    bad({ elements: [], files: [] }, /files must be an object/)
    for (const dataURL of ['https://example.test/x.png', 'data:text/html;base64,PHNjcmlwdD4=', 'data:application/pdf;base64,AAAA', 'javascript:alert(1)', 'data:image/png,notbase64', '']) {
      bad({ elements: [], files: { f: { dataURL } } }, /images only/)
    }
    bad({ elements: [], files: { f: null } }, /images only/)
  })
  it('names: trimmed, one space between words, not empty, not endless', () => {
    expect(boardName('  Plan   for  the week ')).toBe('Plan for the week')
    for (const v of ['', '   ', null, undefined, 5, {}]) expect(() => boardName(v), String(v)).toThrow(/Give the whiteboard a name/)
    expect(() => boardName('x'.repeat(NAME_MAX + 1))).toThrow(/at most/)
    expect(boardName('x'.repeat(NAME_MAX))).toHaveLength(NAME_MAX)
  })
})

describe.skipIf(!PG_URL)('the suite has no whiteboards', () => {
  let h: KernelHarness
  beforeAll(async () => { h = await startHarness('wb0') }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)
  it('every whiteboard route answers 404', async () => {
    const routes = h.app.router.routes().filter((r) => r.pattern.startsWith('/whiteboards'))
    expect(routes.map((r) => r.key).sort()).toEqual(['DELETE /whiteboards/:id', 'GET /whiteboards', 'GET /whiteboards/:id', 'POST /whiteboards', 'PUT /whiteboards/:id'])
    for (const r of routes) {
      const res = await h.admin.req(r.method, r.pattern.replace(':id', 'x'), r.method === 'GET' ? undefined : { name: 'x', version: 1 })
      expect([res.status, code(res)], r.key).toEqual([404, 'not-found'])
    }
  })
})

describe.skipIf(!PG_URL)('whiteboards in Appbuilder Personal (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  const max = ENTITLEMENTS.free.whiteboards!
  const put = (id: string, body: unknown) => h.admin.req('PUT', `/whiteboards/${id}`, body)
  beforeAll(async () => {
    p = await startPersonalHarness('wb1', 'free')
    h = p.h
  }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  it('needs a sign-in', async () => {
    const anon = new Client(h.base)
    expect((await anon.get('/whiteboards')).status).toBe(401)
    expect((await anon.post('/whiteboards', { name: 'x' })).status).toBe(401)
  })

  it('create, open, save, save again: the scene comes back as it was saved and the version counts up', async () => {
    expect((await h.admin.get('/whiteboards')).data).toEqual({ whiteboards: [], limit: max })
    const c = await h.admin.post('/whiteboards', { name: '  Week   plan ' })
    expect(c.status, JSON.stringify(c.data)).toBe(200)
    expect(c.data).toMatchObject({ name: 'Week plan', version: 1 })
    const id = c.data.id
    expect((await h.admin.get(`/whiteboards/${id}`)).data).toMatchObject({ id, name: 'Week plan', version: 1, scene: { elements: [], appState: {}, files: {} } })
    const scene = { elements: [rect('a'), rect('b', 200)], appState: { viewBackgroundColor: '#fffbe6' }, files: {} }
    const s1 = await put(id, { version: 1, scene })
    expect(s1.data).toMatchObject({ version: 2, name: 'Week plan' })
    expect((await h.admin.get(`/whiteboards/${id}`)).data.scene).toEqual(scene)
    const s2 = await put(id, { version: 2, name: 'Renamed' })
    expect(s2.data).toMatchObject({ version: 3, name: 'Renamed' })
    // a rename keeps the drawing
    expect((await h.admin.get(`/whiteboards/${id}`)).data).toMatchObject({ name: 'Renamed', version: 3, scene })
    const list = (await h.admin.get('/whiteboards')).data.whiteboards
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id, name: 'Renamed', version: 3 })
    expect(list[0]).not.toHaveProperty('scene')
    expect(list[0].bytes).toBeGreaterThan(50)
  })

  it('two windows on one board: the second save is refused and nothing of the first is lost', async () => {
    const id = (await h.admin.get('/whiteboards')).data.whiteboards[0].id
    const first = { elements: [rect('first window')], appState: {}, files: {} }
    expect((await put(id, { version: 3, scene: first })).data.version).toBe(4)
    const stale = await put(id, { version: 3, scene: { elements: [rect('second window')], appState: {}, files: {} } })
    expect([stale.status, code(stale)]).toEqual([409, 'conflict'])
    expect(stale.data.error.message).toMatch(/changed in another window/)
    expect((await h.admin.get(`/whiteboards/${id}`)).data).toMatchObject({ version: 4, scene: first })
    // also at the same moment: exactly one of two saves on the same version wins
    const both = await Promise.all([put(id, { version: 4, name: 'A' }), put(id, { version: 4, name: 'B' })])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await h.admin.get(`/whiteboards/${id}`)).data.version).toBe(5)
  })

  it('refused saves change nothing: wrong version field, nothing to save, a scene that is not a drawing, an unknown board', async () => {
    const id = (await h.admin.get('/whiteboards')).data.whiteboards[0].id
    const before = (await h.admin.get(`/whiteboards/${id}`)).data
    for (const body of [{}, { version: 0, name: 'x' }, { version: '5', name: 'x' }, { version: 5 }, { version: 5, name: '  ' }, { version: 5, scene: { elements: [{ nope: true }] } }, { version: 5, scene: { elements: [], files: { f: { dataURL: 'https://example.test/x.png' } } } }]) {
      expect((await put(id, body)).status, JSON.stringify(body)).toBe(422)
    }
    expect((await h.admin.get(`/whiteboards/${id}`)).data).toEqual(before)
    expect((await put('wb_nope', { version: 1, name: 'x' })).status).toBe(404)
    expect((await h.admin.get('/whiteboards/wb_nope')).status).toBe(404)
    expect((await h.admin.del('/whiteboards/wb_nope')).status).toBe(404)
    expect((await h.admin.post('/whiteboards', {})).status).toBe(422)
  })

  it('a 5 MB image in a board comes back byte for byte', async () => {
    const id = (await h.admin.get('/whiteboards')).data.whiteboards[0].id
    const v = (await h.admin.get(`/whiteboards/${id}`)).data.version
    const dataURL = png(5 * 1024 * 1024)
    const scene = { elements: [{ id: 'img', type: 'image', fileId: 'f1', x: 0, y: 0, width: 400, height: 300 }], appState: {}, files: { f1: { id: 'f1', mimeType: 'image/png', dataURL, created: 1 } } }
    const s = await put(id, { version: v, scene })
    expect(s.status, JSON.stringify(s.data).slice(0, 200)).toBe(200)
    const back = (await h.admin.get(`/whiteboards/${id}`)).data
    expect(back.scene.files.f1.dataURL === dataURL).toBe(true)
    expect(back.scene.elements).toEqual(scene.elements)
    expect((await h.admin.get('/whiteboards')).data.whiteboards[0].bytes).toBeGreaterThan(6_000_000)
  }, 60_000)

  it('Free: boards up to the limit, then refused; deleting one makes room; after an upgrade there is no limit', async () => {
    const have = (await h.admin.get('/whiteboards')).data.whiteboards.length
    const ids: string[] = []
    for (let i = have; i < max; i++) {
      const c = await h.admin.post('/whiteboards', { name: `Board ${i}` })
      expect(c.status, `${i}`).toBe(200)
      ids.push(c.data.id)
    }
    const over = await h.admin.post('/whiteboards', { name: 'One too many' })
    expect([over.status, code(over)]).toEqual([403, 'limit_reached'])
    expect(over.data.error.message).toMatch(new RegExp(`allows ${max} whiteboards`))
    // several at once for the free places, round after round: exactly as many get one as there are places, never more
    const stored = async () => (await h.q<{ n: number }>(`SELECT count(*)::int AS n FROM env_default.ab_whiteboards`))[0]!.n
    let free = [ids[0]!]
    for (let round = 0; round < 12; round++) {
      const places = round % 4 === 3 ? 2 : 1
      if (places === 2) free.push((await h.admin.get('/whiteboards')).data.whiteboards.find((b: { id: string }) => !free.includes(b.id)).id)
      for (const id of free) expect((await h.admin.del(`/whiteboards/${id}`)).status).toBe(200)
      const race = await Promise.all(Array.from({ length: 8 }, (_x, i) => h.admin.post('/whiteboards', { name: `Race ${round}.${i}` })))
      const won = race.filter((r) => r.status === 200)
      expect(race.map((r) => r.status).sort(), `round ${round}`).toEqual([...Array(places).fill(200), ...Array(8 - places).fill(403)])
      for (const r of race) if (r.status !== 200) expect(code(r), `round ${round}`).toBe('limit_reached')
      expect(await stored(), `round ${round}`).toBe(max)
      free = [won[0]!.data.id]
    }
    // existing boards can still be saved at the limit
    const any = (await h.admin.get('/whiteboards')).data.whiteboards[0]
    expect((await put(any.id, { version: any.version, name: 'Still editable' })).status).toBe(200)

    await p.cli('plan', 'set', p.licenceId, 'personal-hero')
    await p.check()
    expect((await h.admin.get('/whiteboards')).data.limit).toBeNull()
    for (let i = 0; i < 3; i++) expect((await h.admin.post('/whiteboards', { name: `Hero ${i}` })).status).toBe(200)
    // back on Free with more boards than the limit: nothing is taken away, a new one is refused
    await p.cli('plan', 'set', p.licenceId, 'personal-free')
    await p.check()
    expect((await h.admin.get('/whiteboards')).data.whiteboards).toHaveLength(max + 3)
    expect((await h.admin.post('/whiteboards', { name: 'No' })).status).toBe(403)
  }, 60_000)
})
