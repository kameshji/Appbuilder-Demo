/**
 * Clipboard (PA Studio; #u-clipboard): the history of what the person copied or kept, text, images and files.
 * Clipboard v2 (docs/plan/pa-clipboard-v2.md): what is copied on this device is kept while "Keep what I copy" is on
 * (ClipboardSync.tsx), the newest 50 that are neither pinned nor favourite stay, and copies wait at the top ("To sort")
 * until the person decides where each goes: a note, a task, a saved link, the assistant, or as it is. Paste, drop,
 * "Add files", typing and "Capture clipboard" still add on purpose. The server on the computer keeps the clips and
 * applies the limits (server/core/clipboard); the phone shows the same list.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type FormEvent } from 'react'
import {
  ClipboardList, ClipboardPaste, Copy, Download, Eye, EyeOff, FileIcon, Lock, LockOpen, Monitor, Pin, PinOff, Smartphone, Star, StarOff, Trash2, Upload,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { usePlatform } from '@/platform'
import { ConfirmDialog, Empty, PageHeader, Screen, Segmented, errMsg, usePageBar, useToast } from '../kit'
import { cn } from '@/lib/utils'
import {
  FILED_LABEL, FILE_TO_LABEL, addFile, addText, clearClips, clipBytes, clipDataAddress, deleteClip, deviceName, fileClip, filingChoices, getClip,
  listClips, patchClip, sendClip, sizeText, sortAll, type Clip, type ClipList, type FileTo, type KindFilter,
} from './clipboardApi'
import { useClipHost } from './ClipboardSync'
import { WATCH_CHANGED, leavesToPhoneLink, setLeaveToPhoneLink, setWatching, watching } from './clipSync'
import { linkParts, sanitizeHtml } from './richText'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { CLIP_LINK_EVENT, KNOB_EVENT, phoneClipLink, phoneKnob } from '@/phone/app-bridge'

export { clipCountText, clipDataAddress, sizeText } from './clipboardApi'
export type { Clip, ClipKind } from './clipboardApi'

/** what the desktop shell offers a page for "Capture" (desktop/preload.cjs); absent in a plain browser */
interface ShellClipboard {
  read(): Promise<{ items: ({ kind: 'text'; text: string } | { kind: 'image' | 'file'; name: string; data: Uint8Array })[]; problem: string | null }>
}
const shellClipboard = (): ShellClipboard | null => (window as unknown as { appbuilderDesktop?: { clipboard?: ShellClipboard } }).appbuilderDesktop?.clipboard ?? null

/** can this clip go back to the system clipboard here? Text always; images only through the shell or the phone app, PNG and JPEG only; files never (they are downloaded) */
/** the switch that keeps copies, as it says what happens when PA Studio is not in front */
export function watchText(onPhone: boolean): string {
  return onPhone
    ? 'Keep what I copy on this phone. Android lets PA Studio read the clipboard only while it is open, so a copy is taken when you open PA Studio, or when you send it (below). Text and images then reach your computer\'s clipboard. Passwords marked by their app are never kept.'
    : 'Keep what I copy on this computer while PA Studio is open, also when it is minimised (closing the window stops it). Text and images reach your phone\'s clipboard: at once when the phone keeps in step with PA Studio closed (switched on the phone\'s Clipboard page), otherwise when PA Studio opens there. Passwords marked by their app are never kept.'
}
/** the phone's switch for the link while PA Studio is closed */
export const KNOB_TEXT = 'Striker knob over other apps. A small knob stays at the edge of the screen: tap it for the quick actions, what you copied last, and this phone\'s last 50 copies. If your computer is connected, it asks whether to send a new copy. Android asks once to let PA Studio display over other apps.'
export const LINK_TEXT = 'Keep in step when PA Studio is closed. What you copy on your computer reaches this phone\'s clipboard at once, through a quiet notification that stays while it runs. To send a copy from this phone: tap Send clipboard on that notification, or the "Send clipboard to PC" tile in Quick Settings, or Share, then PA Studio (on Android 13 and later, the preview that pops up after you copy has Share).'

/** plain text, with its web addresses as links */
function PlainText({ text, cut }: { text: string; cut: boolean }) {
  return (
    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-sans text-sm" data-testid="clip-text">
      {linkParts(text).map((p, i) => p.href
        ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2" data-testid="clip-link">{p.text}</a>
        : p.text)}
      {cut ? ' ...' : ''}
    </pre>
  )
}

/** rich text as copied, through the allow-list only (richText.ts): formatting, lists, tables, safe links */
function RichText({ html }: { html: string }) {
  const clean = useMemo(() => sanitizeHtml(html), [html])
  return (
    <div
      className="max-h-48 overflow-auto break-words text-sm [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-1 [&_pre]:whitespace-pre-wrap [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_ul]:list-disc"
      data-testid="clip-rich"
      // sanitized by the allow-list in richText.ts: no scripts, events, frames or outside pictures
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  )
}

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

/** the line under a clip: where it came from and what became of it */
export function clipMeta(c: Clip): string {
  const parts = [sizeText(c.bytes), new Date(c.usedOn).toLocaleString()]
  if (c.via === 'copy') parts.push(`copied on the ${deviceName(c.source)}`)
  else if (c.via === 'share' || c.via === 'menu') parts.push(`from the ${deviceName(c.source)}`)
  if (c.sentTo) parts.push(c.receivedOn ? `taken on the ${deviceName(c.sentTo)}` : `sent to the ${deviceName(c.sentTo)}`)
  if (c.filedTo && c.filedTo !== 'keep') parts.push(FILED_LABEL[c.filedTo].toLowerCase())
  if (c.pinned) parts.push('pinned')
  if (c.favourite) parts.push('favourite')
  return parts.join(', ')
}

export function ClipboardPage() {
  const { toast } = useToast()
  const [list, setList] = useState<ClipList | null>(null)
  const [toSort, setToSort] = useState<Clip[]>([])
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [text, setText] = useState('')
  const [priv, setPriv] = useState(false)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [watch, setWatch] = useState(() => watching())
  // an image clip shown large
  const [large, setLarge] = useState<Clip | null>(null)
  // the phone app's clipboard link while PA Studio is closed (null outside the app or in an older one)
  const link = useMemo(() => phoneClipLink(), [])
  const [linkOn, setLinkOn] = useState(() => link?.on() ?? false)
  const [linkFree, setLinkFree] = useState(() => link?.free() ?? false)
  useEffect(() => {
    if (!link) return
    const again = () => { setLinkOn(link.on()); setLinkFree(link.free()) }
    window.addEventListener(CLIP_LINK_EVENT, again)
    // back from Android's battery list
    window.addEventListener('focus', again)
    return () => { window.removeEventListener(CLIP_LINK_EVENT, again); window.removeEventListener('focus', again) }
  }, [link])
  // the Striker knob over other apps (null outside the app or in an older one)
  const knob = useMemo(() => phoneKnob(), [])
  const [knobState, setKnobState] = useState(() => knob?.state() ?? 'off')
  useEffect(() => {
    if (!knob) return
    const again = () => setKnobState(knob.state())
    window.addEventListener(KNOB_EVENT, again)
    window.addEventListener('focus', again)
    return () => { window.removeEventListener(KNOB_EVENT, again); window.removeEventListener('focus', again) }
  }, [knob])
  /** private or long clips the person opened: their whole text */
  const [shown, setShown] = useState<Record<string, string | true>>({})
  const fileInput = useRef<HTMLInputElement>(null)
  const shell = shellClipboard()
  const host = useClipHost()
  // Windows' Phone Link on this computer: it moves copies between phone and computer itself
  const [phoneLinkRuns, setPhoneLinkRuns] = useState(false)
  const [leaveToLink, setLeaveToLink] = useState(() => leavesToPhoneLink())
  useEffect(() => {
    let live = true
    void host?.phoneLink?.().then((r) => { if (live) setPhoneLinkRuns(r) }, () => {})
    return () => { live = false }
  }, [host])
  const onPhone = usePlatform((s) => s.session?.device === true)
  const other = onPhone ? 'computer' : 'phone'
  const bar = usePageBar()
  // the newest request wins: an older answer never replaces it
  const asked = useRef(0)

  const load = useCallback(() => {
    const n = ++asked.current
    return Promise.all([listClips(q, kind), listClips('', 'all', 'unsorted')]).then(
      ([l, u]) => { if (n === asked.current) { setList(l); setToSort(u.clips); setError('') } },
      (e) => { if (n === asked.current) setError(errMsg(e)) },
    )
  }, [q, kind])
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q, load])
  // a copy kept by ClipboardSync while this page is open
  useEffect(() => {
    const again = () => void load()
    window.addEventListener('pa-clipboard-changed', again)
    return () => window.removeEventListener('pa-clipboard-changed', again)
  }, [load])
  useEffect(() => {
    const on = () => { setWatch(watching()); setLeaveToLink(leavesToPhoneLink()) }
    window.addEventListener(WATCH_CHANGED, on)
    return () => window.removeEventListener(WATCH_CHANGED, on)
  }, [])

  /** adds everything given, says what happened, then reads the list again */
  const keep = useCallback(async (items: { text?: string; file?: { name: string; data: Blob } }[]) => {
    if (!items.length) return
    setBusy(true)
    let kept = 0
    let again = 0
    const problems: string[] = []
    for (const it of items) {
      try {
        const c = it.file ? await addFile(it.file.name, it.file.data, { private: priv }) : await addText(it.text ?? '', { private: priv })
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
  const file = (c: Clip, to: FileTo) => act(async () => {
    const r = await fileClip(c.id, to)
    toast(to === 'keep' ? 'Kept as it is.' : `${FILED_LABEL[to]}${r.filed.title ? `: ${r.filed.title}` : ''}.`)
  })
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
        const full = await getClip(c.id)
        if (host) {
          if (!(await host.write(full))) throw new Error('The text could not be copied.')
        } else if (full.html && typeof ClipboardItem !== 'undefined') {
          // a browser: both the formatting (through the allow-list) and the plain text
          await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([sanitizeHtml(full.html)], { type: 'text/html' }), 'text/plain': new Blob([full.text ?? ''], { type: 'text/plain' }) })])
        } else await navigator.clipboard.writeText(full.text ?? '')
      } else {
        if (!host) return
        if (!(await host.write(c, await clipBytes(c.id)))) throw new Error('The image could not be copied.')
      }
      toast('Copied.')
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  if (error && !list) return <Empty icon={ClipboardList} title="Clipboard" description={error} />
  if (!list) return <p className="text-sm text-muted-foreground max-sm:p-4">Loading...</p>
  const filtered = !!q.trim() || kind !== 'all'
  const countLine = <><span data-testid="clipboard-count">{list.count === 0 ? 'No clips yet' : `${list.count} clip${list.count === 1 ? '' : 's'}, ${sizeText(list.totalBytes)}`}</span>. Kept on your computer. The newest {list.limits.history} stay; pinned and favourite clips always stay.</>
  const captureButton = shell && <Button variant="outline" size={bar ? 'icon' : 'default'} aria-label={bar ? 'Capture clipboard' : undefined} title={bar ? 'Capture clipboard' : undefined} onClick={() => void capture()} disabled={busy} data-testid="clipboard-capture"><ClipboardPaste />{!bar && ' Capture clipboard'}</Button>
  const addButton = <Button variant="outline" size={bar ? 'icon' : 'default'} aria-label={bar ? 'Add files' : undefined} title={bar ? 'Add files' : undefined} onClick={() => fileInput.current?.click()} disabled={busy} data-testid="clipboard-add-files"><Upload />{!bar && ' Add files'}</Button>
  const watchLine = (host || shell) && (
    <div className="flex flex-col gap-2">
      <label className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="clipboard-watch">
        <Switch checked={watch} onCheckedChange={(v) => setWatching(v === true)} aria-label={`Keep what I copy on this ${onPhone ? 'phone' : 'computer'}`} data-testid="clipboard-watch-switch" />
        <span>{watchText(onPhone)}</span>
      </label>
      {!onPhone && phoneLinkRuns && (
        <label className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="clipboard-phone-link">
          <Switch checked={leaveToLink} onCheckedChange={(v) => setLeaveToPhoneLink(v === true)} aria-label="Let Phone Link move copies" data-testid="clipboard-phone-link-switch" />
          <span>Phone Link is running on this computer. Let it move copies between your phone and this computer; PA Studio still keeps every copy here, so nothing arrives twice. Turn this off if Phone Link's copy and paste is off.</span>
        </label>
      )}
      {onPhone && link && (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground" data-testid="clipboard-link">
          <label className="flex items-start gap-2">
            <Switch checked={linkOn} onCheckedChange={(v) => link.set(v === true)} aria-label="Keep in step with the computer when PA Studio is closed" data-testid="clipboard-link-switch" />
            <span>{LINK_TEXT}</span>
          </label>
          {knob && (
            <label className="mt-1 flex items-start gap-2" data-testid="clipboard-knob">
              <Switch checked={knobState !== 'off'} onCheckedChange={(v) => { knob.set(v === true); setKnobState(knob.state()) }} aria-label="Striker knob over other apps" data-testid="clipboard-knob-switch" />
              <span>
                {KNOB_TEXT}
                {knob.settings && (
                  <>{' '}<button type="button" className="underline underline-offset-2" onClick={() => knob.settings?.()} data-testid="clipboard-knob-settings">Knob settings and look</button></>
                )}
                {knobState === 'needs-permission' && (
                  <>
                    {' '}<button type="button" className="underline underline-offset-2" onClick={() => knob.set(true)} data-testid="clipboard-knob-allow">Allow "Display over other apps"</button>.
                    {' '}If Android says access was denied, open{' '}
                    <button type="button" className="underline underline-offset-2" onClick={() => knob.appInfo()} data-testid="clipboard-knob-app-info">App info</button>, tap the menu, then Allow restricted settings, and try again.
                  </>
                )}
              </span>
            </label>
          )}
          {linkOn && !linkFree && (
            <p className="pl-11">
              Android may pause this to save battery.{' '}
              <button type="button" className="underline underline-offset-2" onClick={() => link.openBattery()} data-testid="clipboard-link-battery">Let PA Studio run in the background</button>
            </p>
          )}
        </div>
      )}
    </div>
  )

  const actions = (c: Clip, hidden: boolean, open: string | true | undefined) => (
    <div className="flex shrink-0 items-center gap-0.5">
      {(c.private || (c.kind === 'text' && c.more)) && (
        <Button variant="ghost" size="icon-sm" aria-label={open ? 'Hide' : 'Show all'} title={open ? 'Hide' : 'Show all'} onClick={() => void show(c)} data-testid="clip-show">{open ? <EyeOff /> : <Eye />}</Button>
      )}
      {canCopy(c, !!host) && !hidden && <Button variant="ghost" size="icon-sm" aria-label="Copy" title="Copy to the clipboard" onClick={() => void copy(c)} data-testid="clip-copy"><Copy /></Button>}
      {c.kind !== 'text' && (
        <Button asChild variant="ghost" size="icon-sm"><a href={clipDataAddress(c.id, true)} download={c.fileName} aria-label="Download" title="Download" data-testid="clip-download"><Download /></a></Button>
      )}
      <Button variant="ghost" size="icon-sm" aria-label={`Send to ${other}`} title={`Send to your ${other}`} onClick={() => void act(() => sendClip(c.id), `Sent to your ${other}.`)} data-testid="clip-send">{onPhone ? <Monitor /> : <Smartphone />}</Button>
      <Button variant="ghost" size="icon-sm" aria-label={c.favourite ? 'Not a favourite' : 'Favourite'} title={c.favourite ? 'Not a favourite any more' : 'Favourite: keep it, find it under Favourites'} onClick={() => void act(() => patchClip(c.id, { favourite: !c.favourite }))} data-testid="clip-favourite">{c.favourite ? <StarOff /> : <Star />}</Button>
      <Button variant="ghost" size="icon-sm" aria-label={c.pinned ? 'Unpin' : 'Pin'} title={c.pinned ? 'Unpin' : 'Pin: keep it at the top'} onClick={() => void act(() => patchClip(c.id, { pinned: !c.pinned }))} data-testid="clip-pin">{c.pinned ? <PinOff /> : <Pin />}</Button>
      <Button variant="ghost" size="icon-sm" aria-label={c.private ? 'Not private' : 'Private'} title={c.private ? 'Not private any more' : 'Private: hide in the list, never synced'} onClick={() => void act(() => patchClip(c.id, { private: !c.private }))} data-testid="clip-private">{c.private ? <LockOpen /> : <Lock />}</Button>
      <Button variant="ghost" size="icon-sm" aria-label="Remove" title="Remove" onClick={() => void act(() => deleteClip(c.id), 'Removed.')} data-testid="clip-delete"><Trash2 /></Button>
    </div>
  )
  const content = (c: Clip, hidden: boolean, open: string | true | undefined) => {
    const body = typeof open === 'string' ? open : c.text ?? ''
    const cut = c.more && typeof open !== 'string'
    return hidden ? (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="clip-hidden"><Lock className="size-4" /> Private {c.kind === 'text' ? 'text' : c.kind}. Hidden until you open it.</p>
    ) : c.kind === 'text' ? (
      c.html && !cut ? <RichText html={c.html} /> : <PlainText text={body} cut={!!cut} />
    ) : c.kind === 'image' ? (
      <button type="button" className="block cursor-zoom-in rounded-md" onClick={() => setLarge(c)} aria-label={`Open ${c.fileName ?? 'the image'} large`} data-testid="clip-image-open">
        <img src={clipDataAddress(c.id)} alt={c.fileName ?? 'Image'} className="max-h-40 max-w-full rounded-md border border-border object-contain" data-testid="clip-image" />
      </button>
    ) : (
      <p className="flex items-center gap-2 text-sm"><FileIcon className="size-4 shrink-0 text-muted-foreground" /> <span className="truncate" data-testid="clip-file-name">{c.fileName}</span></p>
    )
  }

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
      {watchLine && <div className="mb-4">{watchLine}</div>}

      {toSort.length > 0 && (
        <section className="mb-5 rounded-xl border border-primary/25 bg-primary/[0.04] p-3 max-sm:-mx-4 max-sm:rounded-none max-sm:border-x-0" data-testid="clipboard-to-sort" aria-label="To sort">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-medium">To sort <span className="text-muted-foreground">({toSort.length})</span></h2>
            <p className="text-xs text-muted-foreground">You copied these. Choose where each one goes; nothing is filed on its own.</p>
            <span className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => void act(async () => { const r = await sortAll(); toast(r.sorted === 1 ? 'Kept as it is.' : `${r.sorted} kept as they are.`) })} data-testid="clipboard-sort-all">Keep all as they are</Button>
          </div>
          <ul className="grid gap-2">
            {toSort.map((c) => {
              const open = shown[c.id]
              const hidden = c.private && !open
              return (
                <li key={c.id} className="rounded-lg border border-border bg-card p-3" data-testid="clip-to-sort" data-clip-id={c.id} data-kind={c.kind}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      {content(c, hidden, open)}
                      <p className="mt-1 text-xs text-muted-foreground">{clipMeta(c)}</p>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {filingChoices(c).map((to) => (
                      <Button key={to} size="sm" variant={to === 'keep' ? 'ghost' : 'outline'} className="h-7 rounded-full px-3 text-xs" onClick={() => void file(c, to)} data-testid={`clip-file-${to}`}>{FILE_TO_LABEL[to]}</Button>
                    ))}
                    {c.kind !== 'text' && (
                      <Button size="sm" variant="outline" className="h-7 rounded-full px-3 text-xs" onClick={() => void act(() => patchClip(c.id, { favourite: true }), 'Added to favourites.')} data-testid="clip-file-favourite">Favourite</Button>
                    )}
                    <Button size="sm" variant="ghost" className="h-7 rounded-full px-3 text-xs text-muted-foreground" onClick={() => void act(() => deleteClip(c.id), 'Removed.')} data-testid="clip-file-remove">Remove</Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search text and file names" aria-label="Search clips" className="w-72 max-sm:w-full" data-testid="clipboard-search" />
        <Segmented<KindFilter> label="Kind of clip" size="sm" value={kind} onChange={setKind} options={[{ value: 'all', label: 'All' }, { value: 'text', label: 'Text' }, { value: 'image', label: 'Images' }, { value: 'file', label: 'Files' }, { value: 'favourite', label: 'Favourites' }]} />
        <span className="flex-1" />
        <Button variant="ghost" size="sm" onClick={() => setClearing(true)} disabled={busy || list.count === 0} data-testid="clipboard-clear"><Trash2 /> Remove all that are not pinned or favourite</Button>
      </div>
      {error && <p className="mb-3 text-xs text-destructive">{error}</p>}

      {list.clips.length === 0 ? (
        <Empty icon={ClipboardList} title={filtered ? 'Nothing found' : 'Nothing kept yet'} description={filtered ? (kind === 'favourite' ? 'No favourites yet. Use the star on a clip.' : 'No clip matches the search.') : watch && (host || shell) ? 'Copy something anywhere: it shows up here. Or paste, drop or type here.' : 'Paste, drop or type here to keep something.'} />
      ) : (
        <ul className="grid gap-2 max-sm:-mx-4 max-sm:gap-0" data-testid="clipboard-list">
          {list.clips.map((c) => {
            const open = shown[c.id]
            const hidden = c.private && !open
            return (
              <li key={c.id} className="flex items-start gap-3 rounded-xl border border-border bg-card p-3 max-sm:-mt-px max-sm:rounded-none max-sm:border-x-0 max-sm:px-4 max-sm:first:mt-0" data-testid="clip" data-clip-id={c.id} data-kind={c.kind} data-pinned={c.pinned ? '1' : '0'} data-favourite={c.favourite ? '1' : '0'} data-private={c.private ? '1' : '0'} data-sorted={c.sorted === false ? '0' : '1'}>
                <div className="min-w-0 flex-1">
                  {content(c, hidden, open)}
                  <p className="mt-1 text-xs text-muted-foreground">{c.kind === 'image' && !hidden ? `${c.fileName}, ` : ''}{clipMeta(c)}</p>
                </div>
                {actions(c, hidden, open)}
              </li>
            )
          })}
        </ul>
      )}
      </Screen>
      <Dialog open={!!large} onOpenChange={(o) => { if (!o) setLarge(null) }}>
        <DialogContent className="max-w-[min(96vw,1100px)] p-3 sm:max-w-[min(96vw,1100px)]" data-testid="clip-image-large">
          <DialogTitle className="sr-only">{large?.fileName ?? 'Image'}</DialogTitle>
          {large && <img src={clipDataAddress(large.id)} alt={large.fileName ?? 'Image'} className="max-h-[85vh] w-full rounded-md object-contain" />}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={clearing}
        onOpenChange={(o) => { if (!o) setClearing(false) }}
        title="Remove all clips that are not pinned or favourite?"
        description="They are removed from your computer. Pinned and favourite clips stay. This cannot be undone."
        confirmLabel="Remove"
        destructive
        onConfirm={() => { setClearing(false); void act(async () => { const r = await clearClips(); toast(r.deleted === 1 ? '1 clip removed.' : `${r.deleted} clips removed.`) }) }}
      />
    </div>
  )
}
