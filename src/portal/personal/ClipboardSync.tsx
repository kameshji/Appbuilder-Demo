/**
 * Clipboard v2 on every page of PA Studio (clipSync.ts has the rules; docs/plan/pa-clipboard-v2.md):
 * keeps what is copied on this device, brings the other device's newest copy to this one's clipboard, takes the files
 * of Explorer's "Send to" entries, and shows two quiet cards: "sort what you copied?" when the person comes back, and
 * files the other device sent here.
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { ClipboardList, Download, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { phoneClipboard, phoneSaveFile } from '@/phone/app-bridge'
import { useToast } from '../kit'
import {
  addFile, addText, clipBytes, clipDataAddress, deviceName, latestClips, receivedClip, sizeText, type Clip, type Latest,
} from './clipboardApi'
import { AWAY_MS, WATCH_CHANGED, browserStore, createClipSync, desktopHost, offerToSort, phoneHost, sentKey, watching, type ClipHost } from './clipSync'

const POLL_MS = 2000
const onClipboardPage = () => typeof location !== 'undefined' && location.hash.startsWith('#u-clipboard')

/** the clipboard of this device (desktop shell or phone app), or null in a plain browser */
export function useClipHost(): ClipHost | null {
  return useMemo(() => desktopHost() ?? phoneHost(phoneClipboard(), browserStore() ?? { get: () => null, set: () => {} }), [])
}

export function ClipboardSync() {
  const { toast } = useToast()
  const host = useClipHost()
  const [watch, setWatch] = useState(() => watching())
  const [latest, setLatest] = useState<Latest | null>(null)
  const [offer, setOffer] = useState(0)
  const [gone, setGone] = useState<Set<string>>(new Set())
  const offered = useRef(0)
  const awaySince = useRef<number | null>(null)
  const store = useMemo(() => browserStore() ?? { get: () => null, set: () => {} }, [])
  const sync = useMemo(() => createClipSync({
    host, store,
    api: { addText, addFile, latest: latestClips, bytes: clipBytes },
    onEvent: (e) => {
      if (e.type === 'applied') toast(`Copied from your ${deviceName(e.clip.source)}.`, 'info')
      if (e.type === 'kept') window.dispatchEvent(new Event('pa-clipboard-changed'))
    },
  }), [host, store, toast])

  const poll = useMemo(() => async () => {
    const l = await sync.poll()
    if (l) setLatest(l)
    return l
  }, [sync])

  useEffect(() => {
    const on = () => setWatch(watching())
    window.addEventListener(WATCH_CHANGED, on)
    return () => window.removeEventListener(WATCH_CHANGED, on)
  }, [])

  // desktop: the shell's watcher, and the files of the "Send to" entries
  useEffect(() => {
    if (!host?.onCopied) return
    return host.onCopied((i) => { if (watching()) void sync.keepCopied(i) })
  }, [host, sync])
  useEffect(() => {
    if (!host?.watch) return
    host.watch(watch)
    return () => host.watch?.(false)
  }, [host, watch])
  useEffect(() => {
    if (!host?.onFiles) return
    return host.onFiles((batch) => {
      void (async () => {
        const done: string[] = []
        const problems = [...batch.problems]
        for (const f of batch.items) {
          try {
            await addFile(f.name, new Blob([f.data as BlobPart]), { via: 'menu', send: f.send })
            done.push(f.name)
          } catch (e) {
            problems.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`)
          }
        }
        if (done.length) toast(batch.action === 'send' ? `Sent to your phone: ${done.join(', ')}.` : `Kept in your clipboard: ${done.join(', ')}.`)
        if (problems.length) toast(problems.slice(0, 3).join(' '), 'error')
        window.dispatchEvent(new Event('pa-clipboard-changed'))
        void poll()
      })()
    })
  }, [host, toast, poll])

  // the phone: what was copied while PA Studio was in the background, read as it comes to the front
  const readPhone = useMemo(() => async () => {
    if (!host?.readNew || !watching()) return
    const item = host.readNew()
    if (item) await sync.keepCopied(item)
  }, [host, sync])

  // asking the server: every 2 seconds on the computer; on the phone only while the page is in front
  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const phone = host?.device === 'phone'
    const loop = async () => {
      if (stop) return
      if (!(phone && document.hidden)) await poll()
      timer = setTimeout(() => void loop(), POLL_MS)
    }
    void (async () => { await readPhone(); await loop() })()
    return () => { stop = true; if (timer) clearTimeout(timer) }
  }, [host, poll, readPhone])

  // coming back: the phone reads its clipboard; with copies to sort after a while away, offer to sort them
  useEffect(() => {
    const leave = () => { if (awaySince.current === null) awaySince.current = Date.now() }
    const back = async () => {
      const since = awaySince.current
      awaySince.current = null
      await readPhone()
      const l = await poll()
      const away = Number(store.get('pa.clipboard.awayMs')) || AWAY_MS
      if (l && since !== null && offerToSort({ awayMs: Date.now() - since, waiting: l.unsorted, offered: offered.current, onClipboardPage: onClipboardPage(), away })) setOffer(l.unsorted)
    }
    const vis = () => (document.hidden ? leave() : void back())
    const focus = () => void back()
    // the phone app: it has the focus now, the moment Android lets it read the clipboard
    const phoneFocus = () => void readPhone()
    window.addEventListener('appbuilder-clipboard', phoneFocus)
    window.addEventListener('blur', leave)
    window.addEventListener('focus', focus)
    document.addEventListener('visibilitychange', vis)
    return () => {
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', focus)
      window.removeEventListener('appbuilder-clipboard', phoneFocus)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [poll, readPhone, store])

  const later = () => { offered.current = offer; setOffer(0) }
  const sortNow = () => { later(); location.hash = '#u-clipboard' }
  const sent = (latest?.sent ?? []).filter((c) => !gone.has(sentKey(c)))
  const took = (c: Clip) => {
    setGone((g) => new Set(g).add(sentKey(c)))
    void receivedClip(c.id).catch(() => {})
  }

  // in the phone app the app saves it (pinned connection); a browser downloads it through the link
  const save = (e: MouseEvent<HTMLAnchorElement>, c: Clip) => {
    const saveFile = phoneSaveFile()
    if (saveFile) {
      e.preventDefault()
      saveFile(new URL(clipDataAddress(c.id, true), location.href).href, c.fileName ?? 'file')
    }
    took(c)
  }

  if (!offer && !sent.length) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex flex-col items-end gap-2 px-4 max-sm:bottom-24 max-sm:items-center" data-testid="clipboard-cards">
      {sent.slice(0, 3).map((c) => (
        <div key={c.id} className="pointer-events-auto flex w-[22rem] max-w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm shadow-lg" data-testid="clipboard-sent-card" data-clip-id={c.id}>
          <Download className="size-4 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">From your {deviceName(c.source)}</p>
            <p className="truncate font-medium">{c.kind === 'text' ? (c.text ?? 'Text') : c.fileName}</p>
            {c.kind !== 'text' && <p className="text-xs text-muted-foreground">{sizeText(c.bytes)}</p>}
          </div>
          {c.kind !== 'text' && (
            <Button asChild size="sm" variant="outline"><a href={clipDataAddress(c.id, true)} download={c.fileName} onClick={(e) => save(e, c)} data-testid="clipboard-sent-save">Save</a></Button>
          )}
          <Button size="icon-sm" variant="ghost" aria-label="Dismiss" title="Dismiss" onClick={() => took(c)} data-testid="clipboard-sent-dismiss"><X /></Button>
        </div>
      ))}
      {offer > 0 && (
        <div className="pointer-events-auto flex w-[22rem] max-w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm shadow-lg" role="status" data-testid="clipboard-sort-card">
          <ClipboardList className="size-4 shrink-0 text-primary" />
          <p className="min-w-0 flex-1">{offer === 1 ? 'You copied something new.' : `You copied ${offer} new things.`} <span className="text-muted-foreground">Put {offer === 1 ? 'it' : 'them'} somewhere useful?</span></p>
          <Button size="sm" onClick={sortNow} data-testid="clipboard-sort-now">Sort</Button>
          <Button size="sm" variant="ghost" onClick={later} data-testid="clipboard-sort-later">Later</Button>
        </div>
      )}
    </div>
  )
}
