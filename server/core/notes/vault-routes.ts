/**
 * Notes as a vault: folders, names and links (PA Studio's Notes page; docs/dev/notes.md "Folders, links and the graph").
 * A note's folder is its Activities `Category`; an empty folder is kept per person (service.ts). Every note is read and
 * written through the DataService as the caller, so the security engine decides as for any other note write.
 *
 *   GET  /notes/vault                         every note the caller can read: id, title, folder, when, link targets
 *                                             (never a body), and the empty folders kept
 *   POST /notes/folders          { path }     make a folder
 *   POST /notes/folders/move     { from, to } rename or move a folder with all it holds; path links to its notes follow
 *   POST /notes/folders/delete   { path }     forget an empty folder (one that holds notes is refused)
 *   POST /notes/:id/rename       { title?, folder? }  rename or move a note; links to it in the caller's markdown notes follow
 *
 * Links are only rewritten in notes whose body is markdown lines (vault.ts), which converts back exactly; a note made
 * with the rich-text editor is left as it is.
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, UserContext } from '../contracts.ts'
import type { ApiRouter } from '../router.ts'
import type { CoreServices } from '../services.ts'
import type { TableDef } from '../../../src/platform/contracts.ts'
import type { QueryValue } from '../../../src/platform/http.ts'
import { SYS } from '../../../src/platform/system-tables.ts'
import {
  bodyToMarkdown, cleanFolder, isInside, isMarkdownBody, linkTargets, markdownToBody, nameProblem, rebase, renameLinksIn, resolveLink, type VaultNote,
} from '../../../src/notes/vault.ts'
import type { Notes } from './service.ts'

/** notes the vault reads at most */
export const VAULT_MAX = 5000

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
const iso = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const lower = (s: string) => s.trim().toLowerCase()
function body(ctx: Ctx): Record<string, unknown> {
  const b = ctx.body
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(422, 'invalid', 'Request body must be a JSON object.')
  return b as Record<string, unknown>
}
function folderArg(v: unknown, field: string, allowRoot: boolean): string {
  const p = cleanFolder(typeof v === 'string' ? v : '')
  if (p === null) throw new HttpError(422, 'invalid', 'A folder name cannot hold \\ [ ] # ^ or |, nor be . or .., and a path has at most 200 characters.', field)
  if (!p && !allowRoot) throw new HttpError(422, 'invalid', 'A folder name is needed.', field)
  return p
}

interface Row { id: string; title: string; folder: string; body: string; modifiedOn: string | null }

export function vaultRoutes(router: ApiRouter, s: CoreServices, notes: Notes): void {
  const isNote = { col: 'Type', op: 'eq' as const, value: 'Note' }
  async function rows(user: UserContext, acts: TableDef, withBody: boolean): Promise<Row[]> {
    const res = await s.data.query(user, acts, {
      where: isNote, select: ['Subject', 'Category', 'modifiedOn', ...(withBody ? ['Body'] : [])], orderBy: [{ col: 'modifiedOn', dir: 'desc' }], top: VAULT_MAX,
    })
    return res.rows.map((r) => ({ id: str(r.id), title: str(r.Subject), folder: cleanFolder(str(r.Category)) ?? '', body: str(r.Body), modifiedOn: iso(r.modifiedOn) }))
  }
  /** the notes as they were before a change: what links meant then */
  const asVault = (all: Row[]): VaultNote[] => all.map((r) => ({ id: r.id, title: r.title, folder: r.folder, links: [] }))
  const update = (user: UserContext, acts: TableDef, id: string, changes: Record<string, QueryValue>) => s.data.update(user, acts, id, changes)

  /** rewrites links in the markdown notes the caller may change; how many changed */
  async function relink(user: UserContext, acts: TableDef, all: Row[], skip: Set<string>, rewrite: (md: string, r: Row) => string): Promise<number> {
    let n = 0
    for (const r of all) {
      if (skip.has(r.id) || !r.body.includes('[[') || !isMarkdownBody(r.body)) continue
      const md = bodyToMarkdown(r.body)
      const next = rewrite(md, r)
      if (next === md || !(await notes.canUpdate(user, r.id))) continue
      await update(user, acts, r.id, { Body: markdownToBody(next) || null })
      n++
    }
    return n
  }

  router.add('GET', '/notes/vault', async (ctx) => {
    const user = ctx.user!
    const acts = await notes.table(SYS.activities)
    const all = await rows(user, acts, true)
    return {
      notes: all.map((r) => ({ id: r.id, title: r.title, folder: r.folder, modifiedOn: r.modifiedOn, links: r.body.includes('[[') ? linkTargets(bodyToMarkdown(r.body)).slice(0, 500) : [] })),
      folders: await notes.folders(user.user.id),
      truncated: all.length >= VAULT_MAX,
    }
  }, { auth: 'user' })

  router.add('POST', '/notes/folders', async (ctx) => {
    const path = folderArg(body(ctx).path, 'path', false)
    await notes.addFolder(ctx.user!.user.id, path)
    return { path }
  }, { auth: 'user' })

  router.add('POST', '/notes/folders/move', async (ctx) => {
    const user = ctx.user!
    const b = body(ctx)
    const from = folderArg(b.from, 'from', false)
    const to = folderArg(b.to, 'to', false)
    if (from === to) return { path: to, moved: 0, relinked: 0 }
    if (isInside(to, from)) throw new HttpError(422, 'invalid', 'A folder cannot go inside itself.', 'to')
    return s.transaction(async () => {
      const acts = await notes.table(SYS.activities)
      const all = await rows(user, acts, true)
      const kept = await notes.folders(user.user.id)
      // the same name there already (another folder, not this one with other capitals)
      const taken = [...all.map((r) => r.folder), ...kept].some((f) => f && !isInside(f, from) && (lower(f) === lower(to) || lower(f).startsWith(`${lower(to)}/`)))
      if (taken) throw new HttpError(409, 'conflict', 'A folder with this name is already there.', 'to')
      const moved = all.filter((r) => r.folder && isInside(r.folder, from))
      for (const r of moved) await update(user, acts, r.id, { Category: rebase(r.folder, from, to) })
      for (const f of kept.filter((k) => isInside(k, from))) await notes.addFolder(user.user.id, rebase(f, from, to))
      await notes.removeFolders(user.user.id, from)
      if (!kept.some((k) => isInside(k, from))) await notes.addFolder(user.user.id, to)
      // links written with a path ("Folder/Name") follow the notes
      const before = asVault(all)
      const relinked = await relink(user, acts, all, new Set(), (md, at) => {
        let out = md
        for (const r of moved) {
          out = renameLinksIn(out, r, { title: r.title, folder: rebase(r.folder, from, to) }, { refersTo: (t) => t.includes('/') && resolveLink(t, before, at.folder)?.id === r.id })
        }
        return out
      })
      return { path: to, moved: moved.length, relinked }
    })
  }, { auth: 'user' })

  router.add('POST', '/notes/folders/delete', async (ctx) => {
    const user = ctx.user!
    const path = folderArg(body(ctx).path, 'path', false)
    const acts = await notes.table(SYS.activities)
    const all = await rows(user, acts, false)
    if (all.some((r) => r.folder && isInside(r.folder, path))) throw new HttpError(409, 'conflict', 'This folder holds notes. Move or delete them first.', 'path')
    await notes.removeFolders(user.user.id, path)
    return { deleted: path }
  }, { auth: 'user' })

  router.add('POST', '/notes/:id/rename', async (ctx) => {
    const user = ctx.user!
    const b = body(ctx)
    const row = await notes.readNote(user, ctx.params.id)
    if (!row) throw new HttpError(404, 'not-found', 'Note not found.')
    const id = str(row.id)
    const from = { title: str(row.Subject), folder: cleanFolder(str(row.Category)) ?? '' }
    const title = b.title === undefined ? from.title : str(b.title).trim()
    if (b.title !== undefined) {
      const problem = nameProblem(title)
      if (problem) throw new HttpError(422, 'invalid', problem, 'title')
    }
    const folder = b.folder === undefined ? from.folder : folderArg(b.folder, 'folder', true)
    if (title === from.title && folder === from.folder) return { id, title, folder, version: str(row.modifiedOn) ? iso(row.modifiedOn) : null, relinked: 0 }
    return s.transaction(async () => {
      const acts = await notes.table(SYS.activities)
      const all = await rows(user, acts, true)
      if (all.some((r) => r.id !== id && r.folder === folder && lower(r.title) === lower(title))) {
        throw new HttpError(409, 'conflict', `A note named "${title}" is already in ${folder ? `the folder ${folder}` : 'the top folder'}.`, 'title')
      }
      const saved = await update(user, acts, id, { Subject: title, Category: folder || null })
      const before = asVault(all)
      const after = before.map((n) => (n.id === id ? { ...n, title, folder } : n))
      const relinked = await relink(user, acts, all, new Set([id]), (md, at) => renameLinksIn(md, from, { title, folder }, {
        refersTo: (t) => resolveLink(t, before, at.folder)?.id === id,
        // the new bare name would mean another note from there: write the path
        usePath: resolveLink(title, after, at.folder)?.id !== id,
      }))
      return { id, title, folder, version: iso(saved.modifiedOn), relinked }
    })
  }, { auth: 'user' })
}
