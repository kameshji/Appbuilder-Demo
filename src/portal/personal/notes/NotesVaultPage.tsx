/**
 * PA Studio's Notes page (`#u-notes`): markdown notes in folders, linked by `[[Note name]]` (docs/help/notes.md,
 * docs/dev/notes.md "Folders, links and the graph"). The folders and notes in a tree on the left, the open note in the
 * middle (read or edit, autosaved, with the notes that link to it), the graph of notes and links on the right.
 *
 * On a full desktop width (1280 px or more) all three show; narrower (a tablet, a phone, a small window) only the note
 * shows and the tree and the graph open from their buttons. `#u-notes?n=<id>` opens a note (notification links);
 * `#u-notes?new=1&table=<table>&row=<row>` starts a note about a record. The business edition keeps its own page
 * (src/notes/NotesPage.tsx).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, BookOpen, FilePlus2, Folder, Link2, Loader2, MoreHorizontal, Network, PanelLeft, Pencil, StickyNote, WifiOff } from 'lucide-react'
import { platform, usePlatform } from '@/platform'
import { useConnectivity, onBackOnline } from '@/phone/connectivity'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { useBackClose } from '@/phone/back'
import { ConfirmDialog, Empty, PageHeader, PhoneBar, errMsg, fmtRelative, usePageBar, usePhoneWidth, useToast } from '@/portal/kit'
import { notesApi, type NoteDetail, type VaultList } from '@/notes/api'
import { NoteConflict, createAutosave, type Autosave, type AutosaveSnapshot } from '@/notes/autosave'
import { mergeNotes } from '@/notes/merge'
import { attachmentIds } from '@/runtime/attachments'
import { toggleTask } from '@/notes/markdown'
import {
  ancestorsOf, backlinksOf, baseName, bodyToMarkdown, buildGraph, buildTree, folderList, isInside, isMarkdownBody, joinPath, markdownToBody,
  nameProblem, parentOf, resolveLink, uniqueName, type VaultNote,
} from '@/notes/vault'
import { MarkdownView } from './MarkdownView'
import { NotesTree, type TreeItem } from './NotesTree'
import { NotesGraph } from './NotesGraph'
import { FoldPane } from '../../fold'
import '@/notes/notes.css'

function useMedia(q: string): boolean {
  const [m, setM] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(q)
    const on = () => setM(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [q])
  return m
}

function hashQuery(): URLSearchParams {
  const h = location.hash
  const i = h.indexOf('?')
  return new URLSearchParams(i >= 0 ? h.slice(i + 1) : '')
}
const setHash = (q: string) => {
  try { history.replaceState(null, '', `${location.pathname}${location.search}#u-notes${q ? `?${q}` : ''}`) } catch { /* sandboxed */ }
}

const EXPANDED_KEY = 'pa.notes.expanded'
function loadExpanded(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '[]') as string[]) } catch { return new Set() }
}

export function NotesVaultPage() {
  const server = usePlatform((s) => s.mode) === 'server'
  if (!server) {
    return (
      <div className="mx-auto max-w-3xl p-6" data-testid="notes-page">
        <PageHeader icon={StickyNote} title="Notes" subtitle="Markdown notes in folders, linked to each other." />
        <Empty icon={StickyNote} title="Notes need the server" description="Notes are kept in the database. Run the local server (PostgreSQL) to use them; demo mode has no notes." />
      </div>
    )
  }
  return <Vault />
}

function Vault() {
  const { toast } = useToast()
  const online = useConnectivity((s) => s.status) === 'online'
  const wide = useMedia('(min-width: 1280px)')
  // below 640 px: the tree is a left sheet with a strip of the page beside it; the graph takes the whole screen
  const phone = usePhoneWidth()
  const [data, setData] = useState<VaultList | null>(null)
  const [openId, setOpenId] = useState<string | null>(() => hashQuery().get('n'))
  const [heading, setHeading] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(loadExpanded)
  const [treeOpen, setTreeOpen] = useState(false)
  const [graphOpen, setGraphOpen] = useState(false)
  // Android Back closes the graph and the tree, as their Back arrow and the page beside the tree do
  useBackClose(phone && graphOpen, () => setGraphOpen(false))
  useBackClose(phone && treeOpen, () => setTreeOpen(false))
  const [editing, setEditing] = useState<TreeItem | null>(null)
  const [moving, setMoving] = useState<TreeItem | null>(null)
  const [deleting, setDeleting] = useState<TreeItem | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  /** the open note's own flush, so leaving it saves first */
  const flushOpen = useRef<() => Promise<void>>(async () => undefined)

  const load = useCallback(() => notesApi.vault().then(setData).catch((e) => { setData((d) => d ?? { notes: [], folders: [], truncated: false }); if (online) toast(errMsg(e), 'error') }), [online, toast])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    const off = platform.live.subscribe('table:sys_activities', () => {
      if (t) clearTimeout(t)
      t = setTimeout(() => void load(), 300)
    })
    return () => { off(); if (t) clearTimeout(t) }
  }, [load])
  useEffect(() => { try { localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded])) } catch { /* private window */ } }, [expanded])

  const notes = useMemo(() => data?.notes ?? [], [data])
  const tree = useMemo(() => buildTree(notes, data?.folders ?? []), [notes, data?.folders])
  const graph = useMemo(() => buildGraph(notes), [notes])
  const current = notes.find((n) => n.id === openId) ?? null

  const expand = useCallback((paths: string[]) => setExpanded((s) => (paths.every((p) => s.has(p)) ? s : new Set([...s, ...paths]))), [])
  useEffect(() => { if (current) expand(ancestorsOf(current.folder)) }, [current?.folder]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = useCallback(async (id: string | null, at: string | null = null) => {
    await flushOpen.current().catch(() => undefined)
    setOpenId(id)
    setHeading(at)
    setHash(id ? `n=${encodeURIComponent(id)}` : '')
    setTreeOpen(false)
    setGraphOpen(false)
  }, [])

  const create = useCallback(async (folder: string, title?: string, about?: { table: string; row: string }) => {
    try {
      const name = title ?? uniqueName('Untitled', notes.filter((n) => n.folder === folder).map((n) => n.title))
      const id = about ? await notesApi.create({ subject: name, regardingTable: about.table || null, regardingId: about.row }) : await notesApi.createIn(folder, name)
      expand(ancestorsOf(folder))
      await load()
      setFresh(title ? null : id)
      await open(id)
      return id
    } catch (e) {
      toast(errMsg(e), 'error')
      return null
    }
  }, [notes, expand, load, open, toast])

  // notification links and the record timeline's "New note" arrive as the hash
  useEffect(() => {
    const read = () => {
      const p = hashQuery()
      if (p.get('new') === '1' && p.get('row')) {
        setHash('')
        void create('', 'Note about a record', { table: p.get('table') ?? '', row: p.get('row') ?? '' })
      } else if (p.get('n') && p.get('n') !== openId) setOpenId(p.get('n'))
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** a [[link]] clicked: the note it names, made first when it does not exist (in the linking note's folder, or the path given) */
  const followLink = useCallback(async (target: string, at: string | null) => {
    const from = current?.folder ?? ''
    const hit = resolveLink(target, notes, from)
    if (hit) return open(hit.id, at)
    const folder = target.includes('/') ? parentOf(target) : from
    const title = baseName(target)
    if (nameProblem(title)) return toast(nameProblem(title)!, 'error')
    if (folder !== from) {
      try { await notesApi.addFolder(folder) } catch (e) { return toast(errMsg(e), 'error') }
    }
    await create(folder, title)
  }, [current?.folder, notes, open, create, toast])

  const newFolder = async (parent: string) => {
    const taken = tree && folderList(tree).filter((f) => parentOf(f) === parent && f).map(baseName)
    const path = joinPath(parent, uniqueName('New folder', taken ?? []))
    try {
      await notesApi.addFolder(path)
      expand([...ancestorsOf(parent), path])
      await load()
      setEditing({ kind: 'folder', path })
      if (!wide) setTreeOpen(true)
    } catch (e) { toast(errMsg(e), 'error') }
  }

  const rename = async (item: TreeItem, name: string) => {
    const problem = nameProblem(name)
    if (problem) return toast(problem, 'error')
    try {
      if (item.kind === 'note') {
        if (item.id === openId) await flushOpen.current()
        const r = await notesApi.rename(item.id, { title: name })
        if (r.relinked) toast(`Renamed. Links in ${r.relinked} ${r.relinked === 1 ? 'note were' : 'notes were'} changed too.`, 'success')
      } else {
        const to = joinPath(parentOf(item.path), name)
        await flushOpen.current()
        await notesApi.moveFolder(item.path, to)
        setExpanded((s) => new Set([...s].map((p) => (isInside(p, item.path) ? to + p.slice(item.path.length) : p))))
      }
      await load()
    } catch (e) { toast(errMsg(e), 'error') }
  }

  const move = async (item: TreeItem, folder: string) => {
    try {
      if (item.kind === 'note') {
        const n = notes.find((x) => x.id === item.id)
        if (!n || n.folder === folder) return
        if (item.id === openId) await flushOpen.current()
        await notesApi.rename(item.id, { folder })
      } else {
        const to = joinPath(folder, baseName(item.path))
        if (to === item.path) return
        if (isInside(folder, item.path)) return toast('A folder cannot go inside itself.', 'error')
        await flushOpen.current()
        await notesApi.moveFolder(item.path, to)
        setExpanded((s) => new Set([...[...s].map((p) => (isInside(p, item.path) ? to + p.slice(item.path.length) : p)), ...ancestorsOf(folder)]))
      }
      expand(ancestorsOf(folder))
      await load()
    } catch (e) { toast(errMsg(e), 'error') }
  }

  const remove = async (item: TreeItem) => {
    if (item.kind === 'note') {
      await notesApi.remove(item.id)
      if (item.id === openId) await open(null)
    } else await notesApi.deleteFolder(item.path)
    await load()
  }

  const treeEl = (
    <NotesTree
      tree={tree} openId={openId} expanded={expanded}
      onToggle={(p) => setExpanded((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n })}
      onCollapseAll={() => setExpanded(new Set())}
      onOpen={(id) => void open(id)}
      onNewNote={(f) => void create(f)}
      onNewFolder={(p) => void newFolder(p)}
      editing={editing} onEditing={setEditing}
      onRename={(i, n) => void rename(i, n)}
      onMove={(i, f) => void move(i, f)}
      onAskMove={setMoving}
      onDelete={setDeleting}
    />
  )
  const graphEl = <NotesGraph graph={graph} openId={openId} onOpen={(id) => void open(id)} />
  const deletingNote = deleting?.kind === 'note' ? notes.find((n) => n.id === deleting.id) : null

  return (
    <div className="flex h-full min-h-0 bg-background" data-testid="notes-page" data-layout={wide ? 'wide' : 'narrow'}>
      {wide && <FoldPane name="notes-tree" label="Folders and notes" width="w-64" testId="notes-tree-pane">{treeEl}</FoldPane>}
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Note">
        {!online && (
          <div className="flex items-center gap-2 border-b border-border bg-background px-4 py-2 text-sm text-muted-foreground" data-testid="notes-offline">
            <WifiOff className="size-4" /> No connection: notes cannot be changed until it is back.
          </div>
        )}
        {!data ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Loading notes...</div>
        ) : openId ? (
          <NoteDoc
            key={openId} id={openId} vaultNote={current} notes={notes} wide={wide} online={online} heading={heading} focusTitle={fresh === openId}
            onShowTree={() => setTreeOpen(true)} onShowGraph={() => setGraphOpen(true)}
            onRename={(name) => rename({ kind: 'note', id: openId }, name)}
            onAskMove={() => setMoving({ kind: 'note', id: openId })}
            onAskDelete={() => setDeleting({ kind: 'note', id: openId })}
            onFolder={(f) => { expand(ancestorsOf(f)); if (!wide) setTreeOpen(true) }}
            onLink={followLink} onOpen={(id) => void open(id)} onSaved={() => void load()}
            registerFlush={(fn) => { flushOpen.current = fn }}
            onMissing={() => { void open(null); void load() }}
          />
        ) : (
          <div className="flex flex-1 flex-col">
            {!wide && <NarrowBar title="Notes" onShowTree={() => setTreeOpen(true)} onShowGraph={() => setGraphOpen(true)} />}
            <div className="flex flex-1 items-center justify-center p-6">
              <Empty
                icon={StickyNote} title={notes.length ? 'Open a note' : 'No notes yet'}
                description={notes.length ? (wide ? 'Choose a note on the left, or a dot in the graph.' : 'Open the list of notes, or make a new one.') : 'Write in markdown. Link notes with [[Note name]].'}
                action={<div className="flex flex-wrap justify-center gap-2">
                  {!wide && notes.length > 0 && <Button variant="outline" onClick={() => setTreeOpen(true)}><PanelLeft />Show notes</Button>}
                  <Button onClick={() => void create('')} disabled={!online} data-testid="notes-new"><FilePlus2 />New note</Button>
                </div>}
              />
            </div>
          </div>
        )}
        {data?.truncated && <p className="border-t border-border px-4 py-1.5 text-xs text-muted-foreground">Only the 5,000 most recent notes are in the tree and the graph.</p>}
      </section>
      {wide && <FoldPane name="notes-graph" label="Graph of notes" side="right" width="w-80" testId="notes-graph-pane">{graphEl}</FoldPane>}

      {!wide && (
        <>
          <Sheet open={treeOpen} onOpenChange={setTreeOpen}>
            <SheetContent side="left" className="w-[85vw] max-w-xs gap-0 p-0 max-sm:w-[86vw] max-sm:max-w-[340px] max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)] max-sm:pl-[env(safe-area-inset-left)]" data-testid="notes-tree-sheet">
              <SheetTitle className="sr-only">Folders and notes</SheetTitle>
              <SheetDescription className="sr-only">Open, make, rename and move notes and folders.</SheetDescription>
              <div className="min-h-0 flex-1 pt-6">{treeEl}</div>
            </SheetContent>
          </Sheet>
          <Sheet open={graphOpen} onOpenChange={setGraphOpen}>
            <SheetContent side="right" showCloseButton={!phone} className="w-[92vw] max-w-md gap-0 p-0 max-sm:w-full max-sm:max-w-none max-sm:border-l-0 max-sm:pt-[env(safe-area-inset-top)] max-sm:pb-[env(safe-area-inset-bottom)] max-sm:pr-[env(safe-area-inset-right)]" data-testid="notes-graph-sheet">
              {/* a phone: the graph needs the whole screen; Back sits top-left, as in the bar */}
              {phone ? (
                <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
                  <Button variant="ghost" size="icon" className="size-11" aria-label="Back" title="Back" onClick={() => setGraphOpen(false)} data-testid="notes-graph-back"><ArrowLeft className="size-5" /></Button>
                  <SheetTitle className="text-[15px]">Graph</SheetTitle>
                </div>
              ) : <SheetTitle className="sr-only">Graph of notes</SheetTitle>}
              <SheetDescription className="sr-only">Notes as dots, links as lines. Open a note with its dot.</SheetDescription>
              <div className={cn('min-h-0 flex-1', !phone && 'pt-6')}>{graphEl}</div>
            </SheetContent>
          </Sheet>
        </>
      )}

      <MoveDialog item={moving} tree={folderList(tree)} notes={notes} onClose={() => setMoving(null)} onMove={(i, f) => { setMoving(null); void move(i, f) }} />
      <ConfirmDialog
        open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting?.kind === 'folder' ? `Delete the folder ${baseName(deleting.path)}?` : `Delete ${deletingNote?.title || 'this note'}?`}
        description={deleting?.kind === 'folder' ? 'Only an empty folder can be deleted.' : 'Links to it stay in other notes and show it as missing.'}
        onConfirm={async () => {
          const d = deleting
          setDeleting(null)
          if (d) await remove(d).catch((e) => toast(errMsg(e), 'error'))
        }}
      />
    </div>
  )
}

function NarrowBar({ onShowTree, onShowGraph, children, title, actions }: { onShowTree(): void; onShowGraph(): void; children?: React.ReactNode; /** phone width: the name in the bar */ title?: string; /** phone width: beside the name */ actions?: React.ReactNode }) {
  // below 640 px this row is the Shell's bar: the tree, the note's name, its actions, the graph
  const bar = usePageBar()
  if (bar) {
    return (
      <PhoneBar>
        <Button variant="ghost" size="icon" className="size-10 shrink-0" onClick={onShowTree} aria-label="Show folders and notes" title="Folders and notes" data-testid="notes-show-tree"><PanelLeft /></Button>
        <h1 className="min-w-0 flex-1 truncate px-1 text-[15px] font-semibold leading-tight tracking-tight" data-testid="notes-bar-title">{title || 'Untitled'}</h1>
        {actions}
        <Button variant="ghost" size="icon" className="size-10 shrink-0" onClick={onShowGraph} aria-label="Show the graph" title="Graph" data-testid="notes-show-graph"><Network /></Button>
      </PhoneBar>
    )
  }
  return (
    <div className="flex items-center gap-1 border-b border-border bg-background px-2 py-1.5">
      <Button variant="ghost" size="icon" onClick={onShowTree} aria-label="Show folders and notes" title="Folders and notes" data-testid="notes-show-tree"><PanelLeft /></Button>
      <div className="min-w-0 flex-1">{children}</div>
      <Button variant="ghost" size="icon" onClick={onShowGraph} aria-label="Show the graph" title="Graph" data-testid="notes-show-graph"><Network /></Button>
    </div>
  )
}

/* ------------------------------------------------------------------ the open note */

interface NoteDocProps {
  id: string
  vaultNote: VaultNote | null
  notes: VaultNote[]
  wide: boolean
  online: boolean
  heading: string | null
  focusTitle: boolean
  onShowTree(): void
  onShowGraph(): void
  onRename(name: string): Promise<void>
  onAskMove(): void
  onAskDelete(): void
  onFolder(path: string): void
  onLink(target: string, heading: string | null): void
  onOpen(id: string): void
  onSaved(): void
  registerFlush(fn: () => Promise<void>): void
  onMissing(): void
}

function NoteDoc(p: NoteDocProps) {
  const [d, setD] = useState<NoteDetail | null>(null)
  const [md, setMd] = useState('')
  const [title, setTitle] = useState('')
  const [rich, setRich] = useState(false)
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  const [snap, setSnap] = useState<AutosaveSnapshot | null>(null)
  const auto = useRef<Autosave | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const readOnly = !p.online || (d ? !d.canEdit : true)

  useEffect(() => {
    let live = true
    notesApi.get(p.id).then((x) => {
      if (!live) return
      const text = bodyToMarkdown(x.note.Body)
      setD(x)
      setMd(text)
      setTitle(x.note.Subject)
      setRich(!isMarkdownBody(x.note.Body))
      setMode(text.trim() || !x.canEdit ? 'read' : 'edit')
      const a = createAutosave({ subject: x.note.Subject, body: x.note.Body }, x.version, {
        delayMs: 800, maxWaitMs: 5000,
        save: async (draft, v) => {
          try {
            return await notesApi.saveBody(p.id, draft.body, v)
          } catch (e) {
            if (!(e instanceof NoteConflict)) throw e
            const base = auto.current?.snapshot().saved.body ?? ''
            // only the version moved (renamed, or a link in it changed by a rename elsewhere): save on the new version
            if (e.current.body === base) return notesApi.saveBody(p.id, draft.body, e.current.version)
            // changed in another window: merge line by line when the edits do not overlap
            const m = mergeNotes(base, draft.body, e.current.body)
            if (!m.ok) throw e
            const v2 = await notesApi.saveBody(p.id, m.html, e.current.version)
            setTimeout(() => { setMd(bodyToMarkdown(m.html)); auto.current?.change({ body: m.html }) }, 0)
            return v2
          }
        },
        setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => Date.now(),
        onChange: (s) => {
          setSnap(s)
          if (s.state === 'saved') p.onSaved()
        },
      })
      auto.current = a
      setSnap(a.snapshot())
      p.registerFlush(() => a.flush())
    }).catch(() => { if (live) p.onMissing() })
    return () => {
      live = false
      p.registerFlush(async () => undefined)
      void auto.current?.flush().finally(() => auto.current?.stop())
    }
  }, [p.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // leaving the page with unsaved edits: save now and let the browser ask
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (!auto.current?.dirty()) return
      void auto.current.flush()
      e.preventDefault()
    }
    window.addEventListener('beforeunload', before)
    return () => window.removeEventListener('beforeunload', before)
  }, [])
  useEffect(() => onBackOnline(() => auto.current?.retry()), [])

  // saved elsewhere (another window, the assistant, a rename): a clean note takes it
  useEffect(() => platform.live.subscribe('table:sys_activities', () => {
    const a = auto.current
    if (!a) return
    notesApi.get(p.id).then((x) => {
      setD(x)
      if (x.version !== a.snapshot().version && a.adopt({ subject: x.note.Subject, body: x.note.Body, version: x.version })) {
        setMd(bodyToMarkdown(x.note.Body))
        setRich(!isMarkdownBody(x.note.Body))
      }
      if (document.activeElement !== titleRef.current) setTitle(x.note.Subject)
    }).catch(() => undefined)
  }), [p.id])

  // once, when the note has loaded: not again each time it is read back after an autosave (that pulled the cursor
  // out of the text into the title, and sent an open heading back to reading)
  const loaded = d !== null
  useEffect(() => { if (p.focusTitle && loaded) setTimeout(() => { titleRef.current?.focus(); titleRef.current?.select() }, 30) }, [p.focusTitle, loaded])
  useEffect(() => {
    if (!p.heading || !loaded) return
    setMode('read')
    setTimeout(() => {
      const want = p.heading!.trim().toLowerCase()
      const el = [...(scroller.current?.querySelectorAll<HTMLElement>('[data-heading]') ?? [])].find((h) => (h.dataset.heading ?? '').trim().toLowerCase() === want)
      el?.scrollIntoView({ block: 'start' })
    }, 50)
  }, [p.heading, loaded])

  const edit = (next: string) => {
    setMd(next)
    auto.current?.change({ body: markdownToBody(next) })
  }
  const commitTitle = async () => {
    const name = title.trim()
    if (!d || name === d.note.Subject) return setTitle(d?.note.Subject ?? title)
    await p.onRename(name)
    const x = await notesApi.get(p.id).catch(() => null)
    if (!x) return
    setD(x)
    setTitle(x.note.Subject)
    auto.current?.adopt({ subject: x.note.Subject, body: auto.current.snapshot().saved.body, version: x.version })
  }

  const backlinks = useMemo(() => backlinksOf(p.id, p.notes), [p.id, p.notes])
  const exists = useCallback((t: string) => !!resolveLink(t, p.notes, p.vaultNote?.folder ?? ''), [p.notes, p.vaultNote?.folder])
  const fileIds = useMemo(() => attachmentIds(d?.note.Files ?? null), [d?.note.Files])
  const imageUrl = useCallback((att: string) => (fileIds.includes(att) ? notesApi.fileUrl(att) : ''), [fileIds])
  const folder = p.vaultNote?.folder ?? ''
  const state = snap?.state

  const toolbar = (
    <div className="flex items-center gap-1">
      <span className="mr-1 hidden text-xs text-muted-foreground sm:inline" data-testid="note-save-state" data-state={state}>
        {state === 'saving' ? 'Saving...' : state === 'dirty' ? 'Not saved yet' : state === 'error' ? 'Not saved' : state === 'conflict' ? 'Changed elsewhere' : d?.note.modifiedOn ? `Saved ${fmtRelative(d.note.modifiedOn)}` : ''}
      </span>
      {!readOnly && (
        <Button
          variant="ghost" size="sm" onClick={() => setMode((m) => (m === 'read' ? 'edit' : 'read'))} data-testid="note-mode" data-mode={mode}
          title={mode === 'read' ? 'Edit (Ctrl+E)' : 'Read (Ctrl+E)'}
        >{mode === 'read' ? <><Pencil /><span className="max-sm:sr-only">Edit</span></> : <><BookOpen /><span className="max-sm:sr-only">Read</span></>}</Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More for this note" data-testid="note-menu"><MoreHorizontal /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={readOnly} onSelect={() => setTimeout(() => titleRef.current?.focus(), 30)}>Rename</DropdownMenuItem>
          <DropdownMenuItem disabled={readOnly} onSelect={p.onAskMove}>Move to...</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={readOnly} onSelect={p.onAskDelete} className="text-destructive focus:text-destructive">Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )

  const onKey = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e' && !readOnly) {
      e.preventDefault()
      setMode((m) => (m === 'read' ? 'edit' : 'read'))
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKey} data-testid="note-open" data-id={p.id}>
      {p.wide ? (
        <div className="flex h-11 items-center gap-2 border-b border-border bg-background px-4">
          <Crumbs folder={folder} onFolder={p.onFolder} />
          <div className="ml-auto">{toolbar}</div>
        </div>
      ) : (
        <NarrowBar onShowTree={p.onShowTree} onShowGraph={p.onShowGraph} title={title} actions={toolbar}>
          <div className="flex items-center gap-1"><div className="min-w-0 flex-1"><Crumbs folder={folder} onFolder={p.onFolder} /></div>{toolbar}</div>
        </NarrowBar>
      )}
      {state === 'conflict' && snap?.conflict && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-4 py-2 text-sm" data-testid="note-conflict">
          <span className="mr-auto text-muted-foreground">This note was changed in another window while you wrote.</span>
          <Button size="sm" variant="outline" onClick={() => { const c = snap.conflict!; auto.current?.resolve({ subject: c.subject, body: c.body }); setMd(bodyToMarkdown(c.body)) }}>Use the saved one</Button>
          <Button size="sm" onClick={() => auto.current?.resolve({ subject: snap.conflict!.subject, body: markdownToBody(md) })}>Keep mine</Button>
        </div>
      )}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        {!d ? (
          <div className="flex items-center justify-center py-16 text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Opening...</div>
        ) : (
          <div className="mx-auto w-full max-w-3xl px-5 py-6 max-sm:px-4 max-sm:py-5 md:px-10 md:py-8">
            <input
              ref={titleRef} value={title} onChange={(e) => setTitle(e.target.value)} readOnly={readOnly} aria-label="Note name" data-testid="note-title"
              onBlur={() => void commitTitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); setMode('edit'); setTimeout(() => area.current?.focus(), 0) }
                if (e.key === 'Escape') { setTitle(d.note.Subject); (e.target as HTMLInputElement).blur() }
              }}
              placeholder="Untitled"
              className="mb-4 w-full bg-transparent text-2xl font-semibold tracking-tight outline-none placeholder:text-muted-foreground/60 md:text-[28px]"
            />
            {rich && mode === 'edit' && <p className="mb-3 text-xs text-muted-foreground" data-testid="note-rich">Made with the rich-text editor. Changes here are saved as markdown.</p>}
            {mode === 'edit' && !readOnly ? (
              <MarkdownEditor ref={area} value={md} onChange={edit} notes={p.notes} />
            ) : md.trim() ? (
              <MarkdownView
                md={md} exists={exists} imageUrl={imageUrl} onLink={p.onLink}
                onToggleTask={readOnly ? undefined : (line) => edit(toggleTask(md, line))}
              />
            ) : (
              <button type="button" className="text-left text-[15px] text-muted-foreground" disabled={readOnly} onClick={() => setMode('edit')}>
                {readOnly ? 'This note is empty.' : 'Empty note. Click to write. Link to another note with [[Note name]].'}
              </button>
            )}
            <Backlinks list={backlinks} onOpen={p.onOpen} />
          </div>
        )}
      </div>
    </div>
  )
}

function Crumbs({ folder, onFolder }: { folder: string; onFolder(path: string): void }) {
  const parts = ancestorsOf(folder)
  return (
    <nav aria-label="Folder" className="flex min-w-0 items-center gap-1 truncate text-sm text-muted-foreground" data-testid="note-crumbs">
      <Folder className="size-3.5 shrink-0" />
      {parts.length ? parts.map((p, i) => (
        <span key={p} className="flex min-w-0 items-center gap-1">
          {i > 0 && <span aria-hidden>/</span>}
          <button type="button" className="truncate hover:text-foreground" onClick={() => onFolder(p)}>{baseName(p)}</button>
        </span>
      )) : <span>Notes</span>}
    </nav>
  )
}

function Backlinks({ list, onOpen }: { list: VaultNote[]; onOpen(id: string): void }) {
  return (
    <section className="mt-12 border-t border-border pt-4" data-testid="note-backlinks" aria-label="Linked from">
      <h2 className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground"><Link2 className="size-3.5" />Linked from {list.length ? `(${list.length})` : ''}</h2>
      {list.length ? (
        <ul className="space-y-0.5">
          {list.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => onOpen(n.id)} className="flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted" data-testid="note-backlink">
                <span className="truncate text-primary">{n.title || 'Untitled'}</span>
                {n.folder && <span className="truncate text-xs text-muted-foreground">{n.folder}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="px-2 text-sm text-muted-foreground">No note links here yet.</p>}
    </section>
  )
}

/* ------------------------------------------------------------------ the markdown editor, with [[ suggestions */

/** where the caret of a text area is, in pixels from its top left (a mirror of its text up to the caret) */
function caretAt(ta: HTMLTextAreaElement, pos: number): { top: number; left: number; height: number } {
  const cs = getComputedStyle(ta)
  const m = document.createElement('div')
  for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'boxSizing', 'tabSize'] as const) m.style[k] = cs[k]
  Object.assign(m.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', width: `${ta.clientWidth}px`, top: '0', left: '-9999px' })
  m.textContent = ta.value.slice(0, pos)
  const mark = document.createElement('span')
  mark.textContent = '​'
  m.appendChild(mark)
  document.body.appendChild(m)
  const r = { top: mark.offsetTop, left: mark.offsetLeft, height: parseFloat(cs.lineHeight) || 24 }
  m.remove()
  return r
}

const LINK_AT_CARET = /\[\[([^[\]\n|#]{0,80})$/

const MarkdownEditor = ({ ref, value, onChange, notes }: { ref: React.RefObject<HTMLTextAreaElement | null>; value: string; onChange(v: string): void; notes: VaultNote[] }) => {
  const [suggest, setSuggest] = useState<{ q: string; from: number; at: { top: number; left: number }; pick: number } | null>(null)
  const grow = () => {
    const t = ref.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = `${Math.max(t.scrollHeight, 240)}px`
  }
  useEffect(grow, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => ref.current?.focus(), 0); return () => clearTimeout(t) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** where the caret goes after a suggestion is taken: set as soon as the new text is in, before another key lands */
  const caretNext = useRef<number | null>(null)
  useLayoutEffect(() => {
    const t = ref.current
    if (t && caretNext.current !== null) {
      t.setSelectionRange(caretNext.current, caretNext.current)
      caretNext.current = null
    }
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps

  /** suggestions follow the caret: open inside `[[...`, closed anywhere else */
  const look = (t: HTMLTextAreaElement) => {
    const at = linkAt(t)
    if (!at) return setSuggest(null)
    const c = caretAt(t, t.selectionStart)
    setSuggest((s) => ({ q: at.q, from: at.from, at: { top: c.top + c.height, left: Math.min(c.left, t.clientWidth - 240) }, pick: s && s.q === at.q ? s.pick : 0 }))
  }
  const matches = useMemo(() => {
    if (!suggest) return []
    const q = suggest.q.trim().toLowerCase()
    return notes.filter((n) => n.title && n.title.toLowerCase().includes(q)).sort((a, b) => Number(!a.title.toLowerCase().startsWith(q)) - Number(!b.title.toLowerCase().startsWith(q)) || a.title.localeCompare(b.title)).slice(0, 8)
  }, [suggest, notes])
  /** the link being typed at the caret: where its name starts, or null (the caret is not inside `[[...`) */
  const linkAt = (t: HTMLTextAreaElement): { from: number; q: string } | null => {
    const m = LINK_AT_CARET.exec(t.value.slice(0, t.selectionStart))
    return m ? { from: t.selectionStart - m[1].length, q: m[1] } : null
  }
  const insert = (n: VaultNote) => {
    const t = ref.current
    const at = t && linkAt(t)
    setSuggest(null)
    if (!t || !at) return
    let after = t.value.slice(t.selectionStart)
    // the rest of a name already there ("[[Gar|den]]") goes; the link's end is kept or added
    const rest = /^[^[\]\n|#]*(?=\]\]|\||#)/.exec(after)
    if (rest) after = after.slice(rest[0].length)
    const close = /^(\]\]|\||#)/.test(after) ? '' : ']]'
    const name = notes.filter((x) => x.title.toLowerCase() === n.title.toLowerCase()).length > 1 ? joinPath(n.folder, n.title) : n.title
    caretNext.current = at.from + name.length + (after.startsWith(']]') ? 2 : close.length)
    onChange(t.value.slice(0, at.from) + name + close + after)
  }

  return (
    <div className="relative">
      <textarea
        ref={ref} value={value} spellCheck data-testid="note-editor" aria-label="Note text (markdown)"
        placeholder="Write in markdown. # Heading, - list, - [ ] task, **bold**, [[Note name]] to link."
        onChange={(e) => { onChange(e.target.value); look(e.target) }}
        onClick={(e) => look(e.currentTarget)}
        onKeyUp={(e) => { if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key) || !suggest) look(e.currentTarget) }}
        onBlur={() => setTimeout(() => setSuggest(null), 150)}
        onKeyDown={(e) => {
          // the caret moved out of the link (a click, Home, End): the list is stale
          if (suggest && !linkAt(e.currentTarget)) setSuggest(null)
          else if (suggest && matches.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const d = e.key === 'ArrowDown' ? 1 : -1
              setSuggest({ ...suggest, pick: (suggest.pick + d + matches.length) % matches.length })
              return
            }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insert(matches[suggest.pick]); return }
          }
          if (suggest && e.key === 'Escape') { e.preventDefault(); setSuggest(null) }
        }}
        className="block min-h-60 w-full resize-none overflow-hidden bg-transparent text-[15px] leading-7 text-foreground outline-none placeholder:text-muted-foreground/60"
      />
      {suggest && matches.length > 0 && (
        <ul role="listbox" aria-label="Notes to link" data-testid="note-suggest" className="absolute z-20 w-60 overflow-hidden rounded-md border border-border bg-popover py-1 text-sm shadow-md" style={{ top: suggest.at.top + 2, left: Math.max(0, suggest.at.left) }}>
          {matches.map((n, i) => (
            <li key={n.id} role="option" aria-selected={i === suggest.pick}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); insert(n) }} className={cn('flex w-full items-baseline gap-2 px-2.5 py-1 text-left', i === suggest.pick ? 'bg-accent text-accent-foreground' : 'hover:bg-muted')}>
                <span className="truncate">{n.title}</span>{n.folder && <span className="truncate text-xs text-muted-foreground">{n.folder}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ move to... */

function MoveDialog({ item, tree, notes, onClose, onMove }: { item: TreeItem | null; tree: string[]; notes: VaultNote[]; onClose(): void; onMove(item: TreeItem, folder: string): void }) {
  const note = item?.kind === 'note' ? notes.find((n) => n.id === item.id) : null
  const here = item?.kind === 'note' ? note?.folder ?? '' : item ? parentOf(item.path) : ''
  const choices = tree.filter((f) => !(item?.kind === 'folder' && isInside(f, item.path)))
  const name = item?.kind === 'note' ? note?.title || 'this note' : item ? baseName(item.path) : ''
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm" data-testid="notes-move">
        <DialogHeader>
          <DialogTitle>Move {name}</DialogTitle>
          <DialogDescription>Choose a folder. Links to the notes moved keep working.</DialogDescription>
        </DialogHeader>
        <div className="max-h-72 overflow-y-auto rounded-md border border-border py-1">
          {choices.map((f) => (
            <button
              key={f || '(top)'} type="button" disabled={f === here} onClick={() => item && onMove(item, f)} data-testid="move-target" data-path={f}
              className="flex w-full items-center gap-2 py-1.5 pr-2 text-left text-sm hover:bg-muted disabled:text-muted-foreground disabled:hover:bg-transparent"
              style={{ paddingLeft: 10 + (f ? f.split('/').length : 0) * 14 }}
            >
              <Folder className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{f ? baseName(f) : 'Notes (top)'}</span>{f === here && <span className="ml-auto text-xs">here now</span>}
            </button>
          ))}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
