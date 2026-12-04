/**
 * Whiteboards (Appbuilder Personal P3; #u-whiteboards): the list of boards. A board opens as a page of its own in
 * this window (/whiteboard/?id=..., its own bundle with Excalidraw), which leads back here. The server stores the
 * boards and decides how many the licence allows.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { LayoutTemplate, PenLine, Pencil, Plus, Trash2 } from 'lucide-react'
import { useSaveAsTemplate } from '@/templates/OwnTemplateDialogs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { idCall } from '../identityApi'
import { ConfirmDialog, Empty, PageHeader, Screen, errMsg, usePageBar, useToast } from '../kit'

export interface BoardSummary { id: string; name: string; version: number; createdOn: string; modifiedOn: string; bytes?: number }
interface BoardList { whiteboards: BoardSummary[]; limit: number | null }

const listBoards = () => idCall<BoardList>('GET', '/whiteboards')
const createBoard = (name: string) => idCall<BoardSummary>('POST', '/whiteboards', { name })
const renameBoard = (b: { id: string; version: number }, name: string) => idCall<BoardSummary>('PUT', `/whiteboards/${encodeURIComponent(b.id)}`, { version: b.version, name })
const deleteBoard = (id: string) => idCall<{ ok: true }>('DELETE', `/whiteboards/${encodeURIComponent(id)}`)
const getBoard = (id: string) => idCall<BoardSummary>('GET', `/whiteboards/${encodeURIComponent(id)}`)

/** "3 of 3 whiteboards" for a limited licence, "4 whiteboards" otherwise */
export function countText(n: number, limit: number | null): string {
  return limit === null ? `${n} whiteboard${n === 1 ? '' : 's'}` : `${n} of ${limit} whiteboards`
}
export const atLimit = (n: number, limit: number | null): boolean => limit !== null && n >= limit
/** the address of the drawing page of one board */
export const boardAddress = (id: string): string => `/whiteboard/?id=${encodeURIComponent(id)}`
const openBoard = (id: string) => window.location.assign(boardAddress(id))

export function WhiteboardsPage() {
  const { toast } = useToast()
  const bar = usePageBar()
  const [list, setList] = useState<BoardList | null>(null)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<{ board: BoardSummary; name: string } | null>(null)
  const saveTpl = useSaveAsTemplate()
  const [removing, setRemoving] = useState<BoardSummary | null>(null)

  const load = useCallback(() => listBoards().then((l) => { setList(l); setError('') }, (e) => setError(errMsg(e))), [])
  useEffect(() => { void load() }, [load])

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    try {
      const b = await createBoard(name)
      setName('')
      openBoard(b.id)
    } catch (err) {
      toast(errMsg(err), 'error')
    } finally {
      setBusy(false)
    }
  }
  const rename = async (e: FormEvent) => {
    e.preventDefault()
    if (!renaming) return
    setBusy(true)
    try {
      // the drawing may have been saved since the list was read: rename on the version the server has now
      const cur = await getBoard(renaming.board.id)
      await renameBoard(cur, renaming.name)
      setRenaming(null)
      await load()
    } catch (err) {
      toast(errMsg(err), 'error')
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!removing) return
    try {
      await deleteBoard(removing.id)
      setRemoving(null)
      await load()
    } catch (err) {
      toast(errMsg(err), 'error')
    }
  }

  if (error) return <Empty icon={PenLine} title="Whiteboards" description={error} />
  if (!list) return <p className="text-sm text-muted-foreground">Loading...</p>
  const full = atLimit(list.whiteboards.length, list.limit)

  return (
    <div data-testid="whiteboards-page" className="max-sm:h-full">
      {bar && <PageHeader title="Whiteboards" />}
      <Screen pad>
      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          {!bar && <h1 className="text-xl font-semibold tracking-tight">Whiteboards</h1>}
          <p className="text-sm text-muted-foreground" data-testid="whiteboards-count">{countText(list.whiteboards.length, list.limit)}. Drawings are stored on this device.</p>
        </div>
        <form onSubmit={(e) => void create(e)} className="flex items-center gap-2 max-sm:w-full">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name of a new whiteboard" aria-label="Name of a new whiteboard" maxLength={120} disabled={full || busy} className="w-64 max-sm:min-w-0 max-sm:flex-1" data-testid="whiteboard-new-name" />
          <Button type="submit" disabled={full || busy || !name.trim()} data-testid="whiteboard-new"><Plus /> New whiteboard</Button>
        </form>
      </div>
      {full && <p className="mb-4 rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="whiteboards-limit">This licence allows {list.limit} whiteboards. Delete one you no longer need, or upgrade the licence, to add another.</p>}
      {list.whiteboards.length === 0 ? (
        <Empty icon={PenLine} title="No whiteboards yet" description="Give a new whiteboard a name above to start drawing." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 max-sm:-mx-4 max-sm:gap-0">
          {list.whiteboards.map((b) => (
            <li key={b.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 max-sm:-mt-px max-sm:rounded-none max-sm:border-x-0 max-sm:px-4 max-sm:first:mt-0" data-testid={`whiteboard-${b.id}`}>
              <button type="button" className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40" onClick={() => openBoard(b.id)} data-testid="whiteboard-open-button">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><PenLine className="size-5" /></span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{b.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">Changed {new Date(b.modifiedOn).toLocaleString()}</span>
                </span>
              </button>
              <Button variant="ghost" size="icon-sm" aria-label={`Rename ${b.name}`} title="Rename" onClick={() => setRenaming({ board: b, name: b.name })} data-testid="whiteboard-rename"><Pencil /></Button>
              {saveTpl.available && <Button variant="ghost" size="icon-sm" aria-label={`Save ${b.name} as template`} title="Save as template" onClick={() => saveTpl.open('whiteboard', b.id, b.name)} data-testid="whiteboard-save-template"><LayoutTemplate /></Button>}
              <Button variant="ghost" size="icon-sm" aria-label={`Delete ${b.name}`} title="Delete" onClick={() => setRemoving(b)} data-testid="whiteboard-delete"><Trash2 /></Button>
            </li>
          ))}
        </ul>
      )}
      {saveTpl.dialog}
      {renaming && (
        <form onSubmit={(e) => void rename(e)} data-slot="panel" className="mt-5 flex items-center gap-2 rounded-xl border border-border bg-card p-3 max-sm:flex-wrap max-sm:px-4" data-testid="whiteboard-rename-form">
          <span className="text-sm text-muted-foreground">New name</span>
          <Input autoFocus value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} maxLength={120} aria-label="New name" className="flex-1" data-testid="whiteboard-rename-name" />
          <Button type="submit" disabled={busy || !renaming.name.trim()} data-testid="whiteboard-rename-save">Rename</Button>
          <Button type="button" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
        </form>
      )}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => { if (!o) setRemoving(null) }}
        title={`Delete "${removing?.name ?? ''}"?`}
        description="The drawing and its images are removed from this device. This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={() => void remove()}
      />
      </Screen>
    </div>
  )
}
