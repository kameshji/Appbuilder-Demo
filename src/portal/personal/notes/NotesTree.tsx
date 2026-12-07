/**
 * The folders and notes of PA Studio's Notes page as a tree (src/notes/vault.ts buildTree). Open a note with a click;
 * rename in place; move by dragging onto a folder (or the top) or with "Move to..."; each row has a menu. The page owns
 * the data and does the writes; this draws and asks.
 */
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { ChevronRight, FilePlus2, FileText, Folder, FolderOpen, FolderPlus, ListCollapse, MoreHorizontal, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { isInside, type TreeFolder, type VaultNote } from '@/notes/vault'
import { LiquidMark } from '../../liquid'
import { appTint } from '../appColors'

export type TreeItem = { kind: 'note'; id: string } | { kind: 'folder'; path: string }

export interface NotesTreeProps {
  tree: TreeFolder
  openId: string | null
  expanded: ReadonlySet<string>
  onToggle(path: string): void
  onCollapseAll(): void
  onOpen(id: string): void
  onNewNote(folder: string): void
  onNewFolder(parent: string): void
  /** the item whose name is being edited in place */
  editing: TreeItem | null
  onEditing(item: TreeItem | null): void
  onRename(item: TreeItem, name: string): void
  /** move a note or folder into a folder ("" = the top) */
  onMove(item: TreeItem, folder: string): void
  onAskMove(item: TreeItem): void
  onDelete(item: TreeItem): void
}

const DRAG = 'application/x-pa-note'
const pad = (depth: number) => ({ paddingLeft: 8 + depth * 14 })

export function NotesTree(p: NotesTreeProps) {
  const [filter, setFilter] = useState('')
  const [dropAt, setDropAt] = useState<string | null>(null)
  const q = filter.trim().toLowerCase()

  const dragProps = (item: TreeItem) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(DRAG, JSON.stringify(item))
      e.dataTransfer.effectAllowed = 'move'
    },
  })
  const dropProps = (folder: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      if (dropAt !== folder) setDropAt(folder)
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setDropAt((x) => (x === folder ? null : x))
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setDropAt(null)
      try {
        const item = JSON.parse(e.dataTransfer.getData(DRAG)) as TreeItem
        if (item.kind === 'folder' && isInside(folder, item.path)) return
        p.onMove(item, folder)
      } catch { /* not ours */ }
    },
  })

  const matches: { note: VaultNote; path: string }[] = []
  if (q) {
    const walk = (f: TreeFolder) => {
      for (const n of f.notes) if (n.title.toLowerCase().includes(q)) matches.push({ note: n, path: f.path })
      f.folders.forEach(walk)
    }
    walk(p.tree)
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="notes-tree">
      <div className="flex items-center gap-1 px-3 pt-3 pb-2">
        <span className="mr-auto text-[13px] font-medium text-muted-foreground">Notes</span>
        <Button variant="ghost" size="icon-sm" onClick={() => p.onNewNote('')} title="New note" aria-label="New note" data-testid="tree-new-note"><FilePlus2 /></Button>
        <Button variant="ghost" size="icon-sm" onClick={() => p.onNewFolder('')} title="New folder" aria-label="New folder" data-testid="tree-new-folder"><FolderPlus /></Button>
        <Button variant="ghost" size="icon-sm" onClick={p.onCollapseAll} title="Close all folders" aria-label="Close all folders"><ListCollapse /></Button>
      </div>
      <div className="relative px-3 pb-2">
        <Search className="pointer-events-none absolute top-1/2 left-5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a note" aria-label="Find a note by name" className="h-8 pr-7 pl-7 text-sm" data-testid="tree-filter" />
        {filter && <button type="button" className="absolute top-1/2 right-5 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => setFilter('')} aria-label="Clear"><X className="size-3.5" /></button>}
      </div>
      <div
        role="tree" aria-label="Folders and notes"
        className={cn('relative min-h-0 flex-1 overflow-y-auto px-1.5 pb-6', dropAt === '' && 'bg-accent/40')}
        {...dropProps('')}
      >
        {/* the open note's mark: it stretches to the next note opened and settles there */}
        <LiquidMark selector='[data-testid="tree-note"][aria-selected="true"]' selected={p.openId ?? ''} color={appTint('notes', 14)} testId="tree-liquid" />
        {q ? (
          matches.length ? matches.map(({ note, path }) => (
            <NoteRow key={note.id} p={p} note={note} depth={0} hint={path} drag={dragProps({ kind: 'note', id: note.id })} />
          )) : <p className="px-3 py-2 text-sm text-muted-foreground">No note has this in its name.</p>
        ) : (
          <>
            <FolderKids p={p} folder={p.tree} depth={0} dragProps={dragProps} dropProps={dropProps} dropAt={dropAt} />
            {!p.tree.folders.length && !p.tree.notes.length && <p className="px-3 py-2 text-sm text-muted-foreground">No notes yet.</p>}
          </>
        )}
      </div>
    </div>
  )
}

type DragFns = (item: TreeItem) => Record<string, unknown>
type DropFns = (folder: string) => Record<string, unknown>

function FolderKids({ p, folder, depth, dragProps, dropProps, dropAt }: { p: NotesTreeProps; folder: TreeFolder; depth: number; dragProps: DragFns; dropProps: DropFns; dropAt: string | null }) {
  return (
    <div role="group">
      {folder.folders.map((f) => {
        const open = p.expanded.has(f.path)
        const item: TreeItem = { kind: 'folder', path: f.path }
        const editing = p.editing?.kind === 'folder' && p.editing.path === f.path
        return (
          <div key={f.path} {...dropProps(f.path)} className={cn('rounded-md', dropAt === f.path && 'bg-accent/60')}>
            <Row
              depth={depth} testid="tree-folder" dataKey={f.path} drag={editing ? {} : dragProps(item)} ariaExpanded={open}
              onClick={() => p.onToggle(f.path)}
              icon={<><ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />{open ? <FolderOpen className="size-4 shrink-0 text-muted-foreground" /> : <Folder className="size-4 shrink-0 text-muted-foreground" />}</>}
              label={editing ? <RenameBox value={f.name} onDone={(v) => { p.onEditing(null); if (v !== null && v !== f.name) p.onRename(item, v) }} /> : f.name}
              menu={!editing && (
                <RowMenu label={`Folder ${f.name}`}>
                  <DropdownMenuItem onSelect={() => p.onNewNote(f.path)}>New note here</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => p.onNewFolder(f.path)}>New folder here</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => p.onEditing(item)}>Rename</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => p.onAskMove(item)}>Move to...</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => p.onDelete(item)} className="text-destructive focus:text-destructive">Delete</DropdownMenuItem>
                </RowMenu>
              )}
            />
            {open && <FolderKids p={p} folder={f} depth={depth + 1} dragProps={dragProps} dropProps={dropProps} dropAt={dropAt} />}
          </div>
        )
      })}
      {folder.notes.map((n) => <NoteRow key={n.id} p={p} note={n} depth={depth} drag={dragProps({ kind: 'note', id: n.id })} />)}
    </div>
  )
}

function NoteRow({ p, note, depth, hint, drag }: { p: NotesTreeProps; note: VaultNote; depth: number; hint?: string; drag: Record<string, unknown> }) {
  const item: TreeItem = { kind: 'note', id: note.id }
  const editing = p.editing?.kind === 'note' && p.editing.id === note.id
  return (
    <Row
      depth={depth} testid="tree-note" dataKey={note.id} active={p.openId === note.id} drag={editing ? {} : drag}
      onClick={() => p.onOpen(note.id)}
      icon={<FileText className={cn('ml-[18px] size-4 shrink-0', p.openId === note.id ? 'text-primary' : 'text-muted-foreground')} />}
      label={editing
        ? <RenameBox value={note.title} onDone={(v) => { p.onEditing(null); if (v !== null && v !== note.title) p.onRename(item, v) }} />
        : <span className="flex min-w-0 items-baseline gap-2"><span className="truncate">{note.title || 'Untitled'}</span>{hint && <span className="truncate text-xs text-muted-foreground">{hint}</span>}</span>}
      menu={!editing && (
        <RowMenu label={`Note ${note.title}`}>
          <DropdownMenuItem onSelect={() => p.onEditing(item)}>Rename</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => p.onAskMove(item)}>Move to...</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => p.onDelete(item)} className="text-destructive focus:text-destructive">Delete</DropdownMenuItem>
        </RowMenu>
      )}
    />
  )
}

function Row({ depth, icon, label, menu, active, onClick, drag, testid, dataKey, ariaExpanded }: {
  depth: number; icon: ReactNode; label: ReactNode; menu: ReactNode; active?: boolean; onClick(): void; drag: Record<string, unknown>; testid: string; dataKey: string; ariaExpanded?: boolean
}) {
  return (
    <div
      role="treeitem" aria-selected={active || undefined} aria-expanded={ariaExpanded} tabIndex={0} data-testid={testid} data-key={dataKey}
      className={cn(
        'group relative flex h-8 cursor-pointer items-center gap-1.5 rounded-md pr-1 text-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/40',
        active ? (testid === 'tree-note' ? 'font-medium text-foreground' : 'bg-accent text-accent-foreground') : 'text-foreground hover:bg-muted',
      )}
      style={pad(depth)}
      onClick={onClick}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onClick() } }}
      {...drag}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {menu}
    </div>
  )
}

function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button" aria-label={`More for ${label}`} onClick={(e) => e.stopPropagation()}
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
          data-testid="tree-row-menu"
        ><MoreHorizontal className="size-4" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

/** the name, edited in place: Enter or leaving keeps it, Escape gives up (null) */
function RenameBox({ value, onDone }: { value: string; onDone(v: string | null): void }) {
  const [v, setV] = useState(value)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    // after the menu that asked for it has closed and given the focus back
    const t = setTimeout(() => { ref.current?.focus(); ref.current?.select() }, 30)
    return () => clearTimeout(t)
  }, [])
  const finish = (x: string | null) => {
    if (done.current) return
    done.current = true
    onDone(x === null ? null : x.trim() || null)
  }
  return (
    <input
      ref={ref} value={v} onChange={(e) => setV(e.target.value)} aria-label="New name" data-testid="tree-rename"
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') finish(v); if (e.key === 'Escape') finish(null) }}
      onBlur={() => finish(v)}
      className="h-6 w-full rounded border border-ring bg-background px-1 text-sm outline-none"
    />
  )
}

