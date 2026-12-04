/**
 * Clipboard (Appbuilder Personal P4; #u-clipboard): a history of text, images and files the person chose to keep.
 * Adding is always the person's own act: "Capture" (the desktop shell reads the system clipboard once), pasting or
 * dropping on this page, choosing files, or typing text. Nothing watches the clipboard. The server on this device
 * stores the clips and applies the limits (server/core/clipboard).
 */
import { useCallback, useEffect, useRef, useState, type DragEvent as ReactDragEvent, type FormEvent } from 'react'
import { ClipboardList, ClipboardPaste, Copy, Download, Eye, EyeOff, FileIcon, Lock, LockOpen, Pin, PinOff, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { API_BASE, CSRF_HEADER } from '@/platform/http'
import { PlatformError } from '@/platform'
import { environmentHeaders, withEnvironment } from '@/platform/environments'
import { idCall } from '../identityApi'
import { toError } from '../serverApi'
import { ConfirmDialog, Empty, PageHeader, Screen, Segmented, errMsg, usePageBar, useToast } from '../kit'
import { cn } from '@/lib/utils'

export type ClipKind = 'text' | 'image' | 'file'
export interface Clip {
  id: string; kind: ClipKind; bytes: number; pinned: boolean; private: boolean; createdOn: string; usedOn: string
  /** text clips: the beginning in a list (absent when private), all of it for one clip */
  text?: string
  more?: boolean
  fileName?: string
  mime?: string
  again?: boolean
}
interface ClipList { clips: Clip[]; count: number; totalBytes: number; limits: { clipBytes: number; textBytes: number; clips: number; unpinnedDays: number; totalBytes: number } }
type KindFilter = 'all' | ClipKind

/** what the desktop shell offers a page (desktop/preload.cjs); absent in a plain browser */
interface ShellClipboard {
  read(): Promise<{ items: ({ kind: 'text'; text: string } | { kind: 'image' | 'file'; name: string; data: Uint8Array })[]; problem: string | null }>
  write(item: { kind: 'text'; text: string } | { kind: 'image'; data: Uint8Array }): Promise<{ ok: boolean; problem?: string }>
}
const shellClipboard = (): ShellClipboard | null => (window as unknown as { appbuilderDesktop?: { clipboard?: ShellClipboard } }).appbuilderDesktop?.clipboard ?? null

const path = (id: string) => `/clipboard/${encodeURIComponent(id)}`
/** the address of a clip's bytes (an image shown in the page, or a download) */
export const clipDataAddress = (id: string, download = false): string => withEnvironment(`${API_BASE}${path(id)}/data${download ? '?download=1' : ''}`)

const listClips = (q: string, kind: KindFilter) => {
  const p = new URLSearchParams()
  if (q.trim()) p.set('q', q.trim())
  if (kind !== 'all') p.set('kind', kind)
  const qs = p.toString()
  return idCall<ClipList>('GET', `/clipboard${qs ? `?${qs}` : ''}`)
}
const addText = (text: string, priv: boolean) => idCall<Clip>('POST', '/clipboard/text', { text, private: priv })
const getClip = (id: string) => idCall<Clip>('GET', path(id))
const patchClip = (id: string, change: { pinned?: boolean; private?: boolean }) => idCall<Clip>('PATCH', path(id), change)
const deleteClip = (id: string) => idCall<{ ok: true }>('DELETE', path(id))
const clearClips = () => idCall<{ deleted: number }>('POST', '/clipboard/clear', {})

/** an image or file as a clip: the bytes as the request body */
async function addFile(name: string, data: Blob, priv: boolean): Promise<Clip> {
  const p = new URLSearchParams({ name })
  if (priv) p.set('private', '1')
  let res: Response
  try {
    res = await fetch(`${API_BASE}/clipboard/file?${p}`, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { [CSRF_HEADER]: '1', ...environmentHeaders(), 'Content-Type': 'application/octet-stream' },
      body: data,
    })
  } catch {
    throw new PlatformError('unavailable', 'The server cannot be reached, or the file is too large.')
  }
  if (!res.ok) throw await toError(res)
  return (await res.json()) as Clip
}

/** "1.5 MB", "12 KB", "740 bytes" */
export function sizeText(n: number): string {
  if (n < 1024) return `${n} byte${n === 1 ? '' : 's'}`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} GB`
}
/** "No clips yet", "1 clip, 12 KB", "14 clips, 3.2 MB" */
export function clipCountText(count: number, bytes: number): string {
  return count === 0 ? 'No clips yet' : `${count} clip${count === 1 ? '' : 's'}, ${sizeText(bytes)}`
}
/** can this clip go back to the system clipboard here? Text always; images only through the shell, PNG and JPEG only; files never (they are downloaded) */
export function canCopy(c: Pick<Clip, 'kind' | 'mime'>, shell: boolean): boolean {
  if (c.kind === 'text') return true
  return c.kind === 'image' && shell && (c.mime === 'image/png' || c.mime === 'image/jpeg')
}
/** what a paste or a drop brought: its files when there are any, otherwise its plain text */
export function broughtItems(dt: { files?: ArrayLike<File> | null; getData(type: string): string } | null): { files: File[]; text: string } {
  const files = dt?.files ? Array.from(dt.files) : []
  if (files.length) return { files, text: '' }
  let text = ''
  try {
    text = dt?.getData('text/plain') ?? ''
  } catch {
    // no text in this paste
  }
  return { files: [], text: text.trim() ? text : '' }
}
const typing = (el: EventTarget | null): boolean => el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)

export function ClipboardPage() {
  const { toast } = useToast()
  const [list, setList] = useState<ClipList | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [text, setText] = useState('')
  const [priv, setPriv] = useState(false)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [clearing, setClearing] = useState(false)
  /** private or long clips the person opened: their whole text */
  const [shown, setShown] = useState<Record<string, string | true>>({})
  const fileInput = useRef<HTMLInputElement>(null)
  const shell = shellClipboard()
  const bar = usePageBar()
  // the newest request wins: an older answer never replaces it
  const asked = useRef(0)

  const load = useCallback(() => {
    const n = ++asked.current
    return listClips(q, kind).then(
      (l) => { if (n === asked.current) { setList(l); setError('') } },
      (e) => { if (n === asked.current) setError(errMsg(e)) },
    )
  }, [q, kind])
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q, load])

  /** adds everything given, says what happened, then reads the list again */
  const keep = useCallback(async (items: { text?: string; file?: { name: string; data: Blob } }[]) => {
    if (!items.length) return
    setBusy(true)
    let kept = 0
    let again = 0
    const problems: string[] = []
    for (const it of items) {
      try {
        const c = it.file ? await addFile(it.file.name, it.file.data, priv) : await addText(it.text ?? '', priv)
        if (c.again) again++
        else kept++
      } catch (e) {
        problems.push(it.file ? `${it.file.name}: ${errMsg(e)}` : errMsg(e))
      }
    }
    setBusy(false)
    if (problems.length) toast(problems.slice(0, 3).join(' '), 'error')
    else if (kept) toast(kept === 1 ? 'Kept.' : `${kept} clips kept.`)
    else if (again) toast('Already kept: moved to the top.')
    await load()
  }, [load, toast, priv])

  const capture = async () => {
    if (!shell) return
    try {
      const r = await shell.read()
      if (r.problem) return toast(r.problem, 'error')
      if (!r.items.length) return toast('There is nothing on the clipboard that can be kept.', 'error')
      await keep(r.items.map((i) => (i.kind === 'text' ? { text: i.text } : { file: { name: i.name, data: new Blob([i.data as BlobPart]) } })))
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }
  const keepText = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    const t = text
    setText('')
    await keep([{ text: t }])
  }
  const keepBrought = useCallback((dt: DataTransfer | null) => {
    const b = broughtItems(dt)
    void keep(b.files.length ? b.files.map((f) => ({ file: { name: f.name, data: f } })) : b.text ? [{ text: b.text }] : [])
  }, [keep])

  // a paste anywhere on the page (not while typing in a field) is kept
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target)) return
      e.preventDefault()
      keepBrought(e.clipboardData)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [keepBrought])

  const onDrop = (e: ReactDragEvent) => {
    e.preventDefault()
    setOver(false)
    keepBrought(e.dataTransfer)
  }

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn()
      if (done) toast(done)
      await load()
    } catch (e) {
      toast(errMsg(e), 'error')
      await load()
    }
  }
  const show = async (c: Clip) => {
    if (shown[c.id]) return setShown(({ [c.id]: _gone, ...rest }) => rest)
    if (c.kind !== 'text') return setShown((s) => ({ ...s, [c.id]: true }))
    try {
      const full = await getClip(c.id)
      setShown((s) => ({ ...s, [c.id]: full.text ?? '' }))
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }
  const copy = async (c: Clip) => {
    try {
      if (c.kind === 'text') {
        const t = (await getClip(c.id)).text ?? ''
        if (shell) {
          const r = await shell.write({ kind: 'text', text: t })
          if (!r.ok) throw new Error(r.problem ?? 'The text could not be copied.')
        } else await navigator.clipboard.writeText(t)
      } else {
        if (!shell) return
        const res = await fetch(clipDataAddress(c.id), { credentials: 'same-origin', cache: 'no-store' })
        if (!res.ok) throw await toError(res)
        const r = await shell.write({ kind: 'image', data: new Uint8Array(await res.arrayBuffer()) })
        if (!r.ok) throw new Error(r.problem ?? 'The image could not be copied.')
      }
      toast('Copied.')
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  if (error && !list) return <Empty icon={ClipboardList} title="Clipboard" description={error} />
  if (!list) return <p className="text-sm text-muted-foreground max-sm:p-4">Loading...</p>
  const filtered = !!q.trim() || kind !== 'all'
  const countLine = <><span data-testid="clipboard-count">{clipCountText(list.count, list.totalBytes)}</span>. Kept on this device. A clip that is not pinned is removed after {list.limits.unpinnedDays} days.</>
  const captureButton = shell && <Button size={bar ? 'icon' : 'default'} aria-label={bar ? 'Capture clipboard' : undefined} title={bar ? 'Capture clipboard' : undefined} onClick={() => void capture()} disabled={busy} data-testid="clipboard-capture"><ClipboardPaste />{!bar && ' Capture clipboard'}</Button>
  const addButton = <Button variant="outline" size={bar ? 'icon' : 'default'} aria-label={bar ? 'Add files' : undefined} title={bar ? 'Add files' : undefined} onClick={() => fileInput.current?.click()} disabled={busy} data-testid="clipboard-add-files"><Upload />{!bar && ' Add files'}</Button>

  return (
    <div
      data-testid="clipboard-page"
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false) }}
      onDrop={onDrop}
      className={cn(over && 'rounded-xl outline-2 outline-dashed outline-primary/50', 'max-sm:h-full')}
    >
      {bar ? (
        // below 640 px: the title and the main actions in the Shell's bar; the form to keep text is the strip on top
        <PageHeader title="Clipboard" actions={<>{captureButton}{addButton}</>} />
      ) : (
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold tracking-tight">Clipboard</h1>
            <p className="text-sm text-muted-foreground">{countLine}</p>
          </div>
          {captureButton}
          {addButton}
        </div>
      )}
      <input
        ref={fileInput} type="file" multiple className="hidden" aria-label="Files to keep" data-testid="clipboard-file-input"
        onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void keep(files.map((f) => ({ file: { name: f.name, data: f } }))) }}
      />

      <Screen pad strip={
      <form onSubmit={(e) => void keepText(e)} className="mb-4 rounded-xl border border-border bg-card p-3 max-sm:mb-0 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:px-4">
        <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Type or paste text to keep. Files and images can be pasted or dropped anywhere on this page." aria-label="Text to keep" rows={2} data-testid="clipboard-text" />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Checkbox checked={priv} onCheckedChange={(v) => setPriv(v === true)} data-testid="clipboard-private-next" />
            Mark what I add as private (hidden in the list until I open it)
          </label>
          <span className="flex-1" />
          <Button type="submit" size="sm" disabled={busy || !text.trim()} data-testid="clipboard-text-keep">Keep text</Button>
        </div>
      </form>}>
      {bar && <p className="mb-3 text-xs text-muted-foreground">{countLine}</p>}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search text and file names" aria-label="Search clips" className="w-72 max-sm:w-full" data-testid="clipboard-search" />
        <Segmented<KindFilter> label="Kind of clip" size="sm" value={kind} onChange={setKind} options={[{ value: 'all', label: 'All' }, { value: 'text', label: 'Text' }, { value: 'image', label: 'Images' }, { value: 'file', label: 'Files' }]} />
        <span className="flex-1" />
        <Button variant="ghost" size="sm" onClick={() => setClearing(true)} disabled={busy || list.count === 0} data-testid="clipboard-clear"><Trash2 /> Remove all that are not pinned</Button>
      </div>
      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}

      {list.clips.length === 0 ? (
        <Empty icon={ClipboardList} title={filtered ? 'Nothing found' : 'Nothing kept yet'} description={filtered ? 'No clip matches the search.' : shell ? 'Copy something anywhere, then choose "Capture clipboard". Or paste, drop or type here.' : 'Paste, drop or type here to keep something.'} />
      ) : (
        <ul className="grid gap-2 max-sm:-mx-4 max-sm:gap-0" data-testid="clipboard-list">
          {list.clips.map((c) => {
            const open = shown[c.id]
            const hidden = c.private && !open
            const body = typeof open === 'string' ? open : c.text ?? ''
            return (
              <li key={c.id} className="flex items-start gap-3 rounded-xl border border-border bg-card p-3 max-sm:-mt-px max-sm:rounded-none max-sm:border-x-0 max-sm:px-4 max-sm:first:mt-0" data-testid="clip" data-clip-id={c.id} data-kind={c.kind} data-pinned={c.pinned ? '1' : '0'} data-private={c.private ? '1' : '0'}>
                <div className="min-w-0 flex-1">
                  {hidden ? (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="clip-hidden"><Lock className="size-4" /> Private {c.kind === 'text' ? 'text' : c.kind}. Hidden until you open it.</p>
                  ) : c.kind === 'text' ? (
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-sans text-sm" data-testid="clip-text">{body}{c.more && typeof open !== 'string' ? ' ...' : ''}</pre>
                  ) : c.kind === 'image' ? (
                    <img src={clipDataAddress(c.id)} alt={c.fileName ?? 'Image'} className="max-h-40 max-w-full rounded-md border border-border object-contain" data-testid="clip-image" />
                  ) : (
                    <p className="flex items-center gap-2 text-sm"><FileIcon className="size-4 shrink-0 text-muted-foreground" /> <span className="truncate" data-testid="clip-file-name">{c.fileName}</span></p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {c.kind === 'image' && !hidden ? `${c.fileName}, ` : ''}{sizeText(c.bytes)}, {new Date(c.usedOn).toLocaleString()}{c.pinned ? ', pinned' : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {(c.private || (c.kind === 'text' && c.more)) && (
                    <Button variant="ghost" size="icon-sm" aria-label={open ? 'Hide' : 'Show all'} title={open ? 'Hide' : 'Show all'} onClick={() => void show(c)} data-testid="clip-show">{open ? <EyeOff /> : <Eye />}</Button>
                  )}
                  {canCopy(c, !!shell) && <Button variant="ghost" size="icon-sm" aria-label="Copy" title="Copy to the clipboard" onClick={() => void copy(c)} data-testid="clip-copy"><Copy /></Button>}
                  {c.kind !== 'text' && (
                    <Button asChild variant="ghost" size="icon-sm"><a href={clipDataAddress(c.id, true)} download={c.fileName} aria-label="Download" title="Download" data-testid="clip-download"><Download /></a></Button>
                  )}
                  <Button variant="ghost" size="icon-sm" aria-label={c.pinned ? 'Unpin' : 'Pin'} title={c.pinned ? 'Unpin' : 'Pin: keep until I remove it'} onClick={() => void act(() => patchClip(c.id, { pinned: !c.pinned }))} data-testid="clip-pin">{c.pinned ? <PinOff /> : <Pin />}</Button>
                  <Button variant="ghost" size="icon-sm" aria-label={c.private ? 'Not private' : 'Private'} title={c.private ? 'Not private any more' : 'Private: hide in the list'} onClick={() => void act(() => patchClip(c.id, { private: !c.private }))} data-testid="clip-private">{c.private ? <LockOpen /> : <Lock />}</Button>
                  <Button variant="ghost" size="icon-sm" aria-label="Remove" title="Remove" onClick={() => void act(() => deleteClip(c.id), 'Removed.')} data-testid="clip-delete"><Trash2 /></Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      </Screen>
      <ConfirmDialog
        open={clearing}
        onOpenChange={(o) => { if (!o) setClearing(false) }}
        title="Remove all clips that are not pinned?"
        description="They are removed from this device. Pinned clips stay. This cannot be undone."
        confirmLabel="Remove"
        destructive
        onConfirm={() => { setClearing(false); void act(async () => { const r = await clearClips(); toast(r.deleted === 1 ? '1 clip removed.' : `${r.deleted} clips removed.`) }) }}
      />
    </div>
  )
}
