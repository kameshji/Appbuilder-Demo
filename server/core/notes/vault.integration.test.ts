/**
 * Notes as a vault (folders, names, links) against the sandbox PostgreSQL (APPBUILDER_TEST_DB), over HTTP:
 *  - the vault lists every note with its folder and link targets, never a body; an old note (no folder) is at the root;
 *  - empty folders are kept per person; a folder with notes cannot be deleted;
 *  - renaming or moving a note rewrites the links to it in markdown notes (alias and heading kept), not in rich-text ones
 *    and not links that mean another note of the same name; a name taken in the folder is refused;
 *  - moving a folder moves its notes and the folders in it, and path links follow.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL, SKIP_PG } from '../testdb.ts'
import { startHarness } from '../kernel-testkit.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { bodyToMarkdown, markdownToBody } from '../../../src/notes/vault.ts'

setQuiet(true)
/* eslint-disable @typescript-eslint/no-explicit-any */

describe.skipIf(!PG_URL)(PG_URL ? 'notes vault (PostgreSQL)' : `notes vault (PostgreSQL) ${SKIP_PG}`, () => {
  let h: KernelHarness
  const ids: Record<string, string> = {}
  const ok = (r: { status: number; data: any }) => {
    expect(r.status, JSON.stringify(r.data).slice(0, 400)).toBe(200)
    return r.data
  }
  const make = async (title: string, md: string, folder?: string) => ok(await h.admin.post('/data/Activities/rows', { values: { Type: 'Note', Subject: title, Body: markdownToBody(md) || null, ...(folder ? { Category: folder } : {}) } })).row.id as string
  const mdOf = async (id: string) => bodyToMarkdown(String((await h.q<any>(`SELECT "Body" FROM env_default.sys_activities WHERE id = $1`, [id]))[0].Body ?? ''))
  const vault = async () => ok(await h.admin.get('/notes/vault'))

  beforeAll(async () => {
    h = await startHarness('notes_vault')
    // an old note, made before folders: rich text, no Category
    ids.old = ok(await h.admin.post('/data/Activities/rows', { values: { Type: 'Note', Subject: 'Old note', Body: '<h2>Plan</h2><p>See [[Home]]</p>' } })).row.id
    ids.home = await make('Home', '# Home\nGo to [[Plan]], [[Plan|the plan]] and [[Plan#Next]].\n`[[Plan]]` stays.\n[[Work/Plan]]', '')
    ids.plan = await make('Plan', 'Back to [[Home]]', 'Work')
    ids.other = await make('Plan', 'Another plan', 'Personal/Ideas')
    ids.side = await make('Side', 'Mine is [[Plan]] here', 'Personal/Ideas')
  }, 180_000)

  afterAll(async () => {
    await h?.close()
  }, 60_000)

  it('lists the notes with folders and link targets, never the bodies; an old note is at the root', async () => {
    const v = await vault()
    const by = new Map<string, any>(v.notes.map((n: any) => [n.id, n]))
    expect(by.get(ids.old)).toMatchObject({ title: 'Old note', folder: '', links: ['Home'] })
    expect(by.get(ids.home)).toMatchObject({ folder: '', links: ['Plan', 'Work/Plan'] })
    expect(by.get(ids.plan)).toMatchObject({ folder: 'Work', links: ['Home'] })
    expect(JSON.stringify(v)).not.toContain('Another plan')
    expect(v.folders).toEqual([])
  })

  it('keeps empty folders; a folder with notes is not deleted', async () => {
    ok(await h.admin.post('/notes/folders', { path: ' Archive / 2025 ' }))
    expect((await vault()).folders).toEqual(['Archive/2025'])
    expect((await h.admin.post('/notes/folders', { path: 'a/../b' })).status).toBe(422)
    const refused = await h.admin.post('/notes/folders/delete', { path: 'Work' })
    expect(refused.status).toBe(409)
    ok(await h.admin.post('/notes/folders/delete', { path: 'Archive' }))
    expect((await vault()).folders).toEqual([])
  })

  it('renaming a note rewrites the links that mean it, in markdown notes only', async () => {
    ok(await h.admin.post('/data/Activities/rows', { values: { Type: 'Note', Subject: 'Clash', Category: 'Work' } }))
    ok(await h.admin.post('/data/Activities/rows', { values: { Type: 'Note', Subject: 'Elsewhere', Category: 'Other' } }))
    expect((await h.admin.post(`/notes/${ids.plan}/rename`, { title: 'clash' })).status).toBe(409)
    expect((await h.admin.post(`/notes/${ids.plan}/rename`, { title: 'a/b' })).status).toBe(422)
    // the same name in another folder is allowed; a bare link would then mean the other note, so it gets the path
    ok(await h.admin.post(`/notes/${ids.plan}/rename`, { title: 'Elsewhere' }))
    expect(await mdOf(ids.home)).toContain('Go to [[Work/Elsewhere]], [[Work/Elsewhere|the plan]]')
    ok(await h.admin.post(`/notes/${ids.plan}/rename`, { title: 'Plan' }))
    expect(await mdOf(ids.home)).toContain('Go to [[Work/Plan]], [[Work/Plan|the plan]]')

    const r = ok(await h.admin.post(`/notes/${ids.plan}/rename`, { title: 'Roadmap' }))
    expect(r).toMatchObject({ title: 'Roadmap', folder: 'Work' })
    expect(r.relinked).toBeGreaterThanOrEqual(1)
    expect(await mdOf(ids.home)).toBe('# Home\nGo to [[Work/Roadmap]], [[Work/Roadmap|the plan]] and [[Work/Roadmap#Next]].\n`[[Plan]]` stays.\n[[Work/Roadmap]]')
    // Side, in Personal/Ideas, meant its own folder's Plan: untouched
    expect(await mdOf(ids.side)).toBe('Mine is [[Plan]] here')
  })

  it('moving a note to another folder rewrites path links', async () => {
    ok(await h.admin.post(`/notes/${ids.plan}/rename`, { folder: 'Projects' }))
    expect(await mdOf(ids.home)).toContain('[[Projects/Roadmap]]')
    expect((await vault()).notes.find((n: any) => n.id === ids.plan).folder).toBe('Projects')
  })

  it('moving a folder moves what it holds; path links follow; a folder cannot go inside itself', async () => {
    ok(await h.admin.post('/notes/folders', { path: 'Personal/Ideas/Empty' }))
    expect((await h.admin.post('/notes/folders/move', { from: 'Personal', to: 'Personal/x' })).status).toBe(422)
    expect((await h.admin.post('/notes/folders/move', { from: 'Personal', to: 'projects' })).status).toBe(409)
    const r = ok(await h.admin.post('/notes/folders/move', { from: 'Personal', to: 'Life' }))
    expect(r.moved).toBe(2)
    const v = await vault()
    expect(v.notes.find((n: any) => n.id === ids.other).folder).toBe('Life/Ideas')
    expect(v.notes.find((n: any) => n.id === ids.side).folder).toBe('Life/Ideas')
    expect(v.folders).toContain('Life/Ideas/Empty')
    expect(v.folders.some((f: string) => f.startsWith('Personal'))).toBe(false)
    // the old rich-text note is left as it was
    expect(String((await h.q<any>(`SELECT "Body" FROM env_default.sys_activities WHERE id = $1`, [ids.old]))[0].Body)).toBe('<h2>Plan</h2><p>See [[Home]]</p>')
  })
})
