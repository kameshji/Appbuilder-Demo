/**
 * A change made offline and sent later (docs/plan/personal-spec.md section 5; data.ts sameAsBase), against the sandbox
 * PostgreSQL:
 *   APPBUILDER_TEST_DB=postgres://... npx vitest run server/core/offline-merge
 * The conflict rules: a change of other columns is merged; a change of the same column is a conflict and nothing is
 * overwritten; without the values it was made from a stale change is refused as before; sent twice it is applied once;
 * a row that was deleted meanwhile is not brought back; clocks decide nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from './testdb.ts'
import { startHarness, type KernelHarness } from './kernel-testkit.ts'
import { setQuiet } from './util.ts'

setQuiet(true)
if (!PG_URL) process.stderr.write(`[server/core offline merge] ${SKIP_PG}\n`)

describe.skipIf(!PG_URL)('a change made offline meets a row that changed meanwhile (PostgreSQL)', () => {
  let h: KernelHarness
  type Row = { id: string; Title: string; Qty: number | null; Note: string | null; Due: string | null; Done: boolean | null; modifiedOn: string }
  const create = async (values: Record<string, unknown>): Promise<Row> => (await h.admin.post('/data/Jobs/rows', { values })).data.row
  const read = async (id: string): Promise<Row> => (await h.admin.post('/query', { plan: { version: 2, table: 'Jobs', filter: { col: 'id', op: 'eq', value: id } } })).data.rows[0]
  const patch = (id: string, body: Record<string, unknown>, key?: string) => fetch(`${h.base}/api/v1/data/Jobs/rows/${encodeURIComponent(id)}`, {
    method: 'PATCH', headers: { 'X-Appbuilder': '1', Cookie: h.admin.cookie, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, body: JSON.stringify(body),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }).then(async (r) => ({ status: r.status, data: (await r.json()) as any }))
  /** the computer changes the row after the phone read it */
  const meanwhile = async (id: string, changes: Record<string, unknown>) => { expect((await patch(id, { changes })).status).toBe(200) }

  beforeAll(async () => {
    h = await startHarness('merge')
    const t = await h.admin.post('/tables', { displayName: 'Jobs', name: 'Jobs', columns: [{ displayName: 'Title', name: 'Title', type: 'text', required: true }, { displayName: 'Qty', name: 'Qty', type: 'number' }, { displayName: 'Note', name: 'Note', type: 'text' }, { displayName: 'Due', name: 'Due', type: 'date' }, { displayName: 'Done', name: 'Done', type: 'boolean' }] })
    expect(t.status, JSON.stringify(t.data)).toBe(200)
  }, 60_000)
  afterAll(async () => { await h?.close() }, 60_000)

  it('other columns changed on the computer: both changes are kept (column merge)', async () => {
    const seen = await create({ Title: 'Pump', Qty: 1, Note: 'old note' })
    await meanwhile(seen.id, { Note: 'changed on the computer' })
    const r = await patch(seen.id, { changes: { Qty: 5 }, ifModifiedOn: seen.modifiedOn, base: { Qty: 1 } })
    expect(r.status, JSON.stringify(r.data)).toBe(200)
    expect(r.data.row).toMatchObject({ Qty: 5, Note: 'changed on the computer', Title: 'Pump' })
    expect(await read(seen.id)).toMatchObject({ Qty: 5, Note: 'changed on the computer' })
    expect(Date.parse(r.data.row.modifiedOn)).toBeGreaterThan(Date.parse(seen.modifiedOn))
  })

  it('the same column changed on the computer: a conflict; the computer\'s value stays and comes back with the answer', async () => {
    const seen = await create({ Title: 'Valve', Qty: 1, Note: 'n' })
    await meanwhile(seen.id, { Qty: 9 })
    const r = await patch(seen.id, { changes: { Qty: 5 }, ifModifiedOn: seen.modifiedOn, base: { Qty: 1 } })
    expect([r.status, r.data.error.code, r.data.error.field]).toEqual([409, 'conflict', 'modifiedOn'])
    expect(r.data.current).toMatchObject({ Qty: 9, Note: 'n' })
    expect((await read(seen.id)).Qty).toBe(9)
    // several columns in one change: one overlap refuses all of it (nothing is applied in part)
    const two = await patch(seen.id, { changes: { Qty: 5, Note: 'mine' }, ifModifiedOn: seen.modifiedOn, base: { Qty: 1, Note: 'n' } })
    expect(two.status).toBe(409)
    expect(await read(seen.id)).toMatchObject({ Qty: 9, Note: 'n' })
    // the person decides "keep mine": sent again against the version the answer showed, it goes through
    const mine = await patch(seen.id, { changes: { Qty: 5 }, ifModifiedOn: r.data.current.modifiedOn })
    expect(mine.status).toBe(200)
    expect((await read(seen.id)).Qty).toBe(5)
  })

  it('without the values it was made from, a stale change is refused as before; a base that leaves a column out is an overlap', async () => {
    const seen = await create({ Title: 'Filter', Qty: 1, Note: 'n' })
    await meanwhile(seen.id, { Note: 'other' })
    expect((await patch(seen.id, { changes: { Qty: 5 }, ifModifiedOn: seen.modifiedOn })).status).toBe(409)
    expect((await patch(seen.id, { changes: { Qty: 5 }, ifModifiedOn: seen.modifiedOn, base: {} })).status).toBe(409)
    expect((await patch(seen.id, { changes: { Qty: 5, Title: 'x' }, ifModifiedOn: seen.modifiedOn, base: { Qty: 1 } })).status).toBe(409)
    for (const base of ['Qty', 5, [1], null]) expect((await patch(seen.id, { changes: { Qty: 5 }, ifModifiedOn: seen.modifiedOn, base })).status, JSON.stringify(base)).toBe(409)
    expect(await read(seen.id)).toMatchObject({ Qty: 1, Note: 'other', Title: 'Filter' })
    // a base does not replace the version: without ifModifiedOn it is an ordinary save
    expect((await patch(seen.id, { changes: { Qty: 2 }, base: { Qty: 999 } })).status).toBe(200)
  })

  it('what counts as "the same value": empty and nothing, a number as text, one date written two ways, true and false', async () => {
    const seen = await create({ Title: 'Gauge', Qty: 3, Due: '2026-12-01', Done: false })
    await meanwhile(seen.id, { Title: 'Gauge (renamed on the computer)' })
    // Note was empty when the phone read it: the phone may say null or ''
    expect((await patch(seen.id, { changes: { Note: 'from the phone' }, ifModifiedOn: seen.modifiedOn, base: { Note: '' } })).status).toBe(200)
    const v2 = await read(seen.id)
    await meanwhile(seen.id, { Title: 'Gauge 2' })
    expect((await patch(seen.id, { changes: { Qty: 4 }, ifModifiedOn: v2.modifiedOn, base: { Qty: '3' } })).status).toBe(200)
    const v3 = await read(seen.id)
    await meanwhile(seen.id, { Title: 'Gauge 3' })
    expect((await patch(seen.id, { changes: { Due: '2026-12-24' }, ifModifiedOn: v3.modifiedOn, base: { Due: v3.Due } })).status).toBe(200)
    const v4 = await read(seen.id)
    await meanwhile(seen.id, { Title: 'Gauge 4' })
    expect((await patch(seen.id, { changes: { Done: true }, ifModifiedOn: v4.modifiedOn, base: { Done: false } })).status).toBe(200)
    // and what does not: another number, true for false, a value where there was none
    const v5 = await read(seen.id)
    await meanwhile(seen.id, { Title: 'Gauge 5' })
    for (const [changes, base] of [[{ Qty: 8 }, { Qty: 3 }], [{ Done: false }, { Done: false }], [{ Note: 'x' }, { Note: null }], [{ Qty: 8 }, { Qty: true }]] as const) {
      expect((await patch(seen.id, { changes, ifModifiedOn: v5.modifiedOn, base })).status, JSON.stringify([changes, base])).toBe(409)
    }
    expect(await read(seen.id)).toMatchObject({ Title: 'Gauge 5', Qty: 4, Note: 'from the phone', Done: true })
  })

  it('a column that changed and was changed back is "the same": what matters is the value now, not how often it was saved', async () => {
    const seen = await create({ Title: 'Seal', Qty: 1 })
    await meanwhile(seen.id, { Qty: 2 })
    await meanwhile(seen.id, { Qty: 1 })
    expect((await patch(seen.id, { changes: { Qty: 7 }, ifModifiedOn: seen.modifiedOn, base: { Qty: 1 } })).status).toBe(200)
    expect((await read(seen.id)).Qty).toBe(7)
  })

  it('sent twice (the answer was lost on the way): applied once, the same answer both times', async () => {
    const seen = await create({ Title: 'Belt', Qty: 1, Note: 'n' })
    await meanwhile(seen.id, { Note: 'computer' })
    const body = { changes: { Qty: 5 }, ifModifiedOn: seen.modifiedOn, base: { Qty: 1 } }
    const a = await patch(seen.id, body, 'item-1.0')
    // meanwhile the computer changes the same column: the repeated request must not be judged again
    await meanwhile(seen.id, { Qty: 50 })
    const b = await patch(seen.id, body, 'item-1.0')
    expect([a.status, b.status]).toEqual([200, 200])
    expect(b.data.row).toEqual(a.data.row)
    expect((await read(seen.id)).Qty).toBe(50)
    // two different phones' changes of the same column at the same moment: one wins, the other is a conflict
    const cur = await read(seen.id)
    await meanwhile(seen.id, { Note: 'again' })
    const both = await Promise.all([patch(seen.id, { changes: { Qty: 60 }, ifModifiedOn: cur.modifiedOn, base: { Qty: 50 } }, 'phone-1.0'), patch(seen.id, { changes: { Qty: 70 }, ifModifiedOn: cur.modifiedOn, base: { Qty: 50 } }, 'phone-2.0')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect([60, 70]).toContain((await read(seen.id)).Qty)
  })

  it('a row deleted on the computer is not brought back by a change from the phone', async () => {
    const seen = await create({ Title: 'Gone', Qty: 1 })
    expect((await h.admin.post('/data/Jobs/delete', { ids: [seen.id] })).status).toBe(200)
    const r = await patch(seen.id, { changes: { Qty: 5 }, ifModifiedOn: seen.modifiedOn, base: { Qty: 1 } })
    expect(r.status).toBe(404)
    expect(await read(seen.id)).toBeUndefined()
  })

  it('clocks decide nothing: a version from the future or the past is only ever compared for being the same', async () => {
    const seen = await create({ Title: 'Clock', Qty: 1, Note: 'n' })
    await meanwhile(seen.id, { Note: 'computer' })
    // a phone whose clock is wrong sends a made-up, later "version": it is not the row's version, so only the base decides
    const future = new Date(Date.now() + 365 * 86_400_000).toISOString()
    expect((await patch(seen.id, { changes: { Note: 'phone wins by clock?' }, ifModifiedOn: future, base: { Note: 'n' } })).status).toBe(409)
    expect((await patch(seen.id, { changes: { Qty: 5 }, ifModifiedOn: future, base: { Qty: 1 } })).status).toBe(200)
    expect(await read(seen.id)).toMatchObject({ Qty: 5, Note: 'computer' })
    expect((await patch(seen.id, { changes: { Qty: 6 }, ifModifiedOn: 'yesterday', base: { Qty: 5 } })).status).toBe(422)
  })
})
