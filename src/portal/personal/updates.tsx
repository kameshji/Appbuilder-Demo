/**
 * Updates of Appbuilder Personal on the desktop (server/core/personal/updates.ts, D91): the strip under the top bar
 * when a newer version is offered or ready, and Settings > Updates with what is new, the download and the restart.
 * The server decides what is offered (by edition) and checks what it downloads; the shell swaps the program folders
 * when the person restarts (desktop/install.mjs).
 */
import { useCallback, useEffect, useState } from 'react'
import { ArrowUpCircle, Download, RefreshCw, RotateCw } from 'lucide-react'
import { usePlatform } from '@/platform'
import { Button } from '@/components/ui/button'
import { idCall } from '../identityApi'
import { useCaps } from '../security'
import { go } from '@/router'
import { errMsg } from '../kit'

export type DownloadState = 'idle' | 'downloading' | 'checking' | 'ready' | 'failed'
export interface UpdatesView {
  available: boolean
  unavailable: string | null
  current: string | null
  latest: { version: string; releasedAt: string; notes: string; size: number; security: boolean } | null
  offered: boolean
  reason: string | null
  checkedAt: string | null
  error: string | null
  download: { state: DownloadState; version: string | null; received: number; total: number; error: string | null }
}

export const fetchUpdates = () => idCall<UpdatesView>('GET', '/personal/updates')
export const checkUpdates = () => idCall<UpdatesView>('POST', '/personal/updates/check', {})
export const downloadUpdate = () => idCall<UpdatesView>('POST', '/personal/updates/download', {})

interface DesktopUpdate { restart(): Promise<{ ok: boolean; problem?: string }> }
const desktopUpdate = (): DesktopUpdate | null => (window as unknown as { appbuilderDesktop?: { update?: DesktopUpdate } }).appbuilderDesktop?.update ?? null

/** the notes as lines: "- " lines become a list, the others paragraphs */
export function notesBlocks(notes: string): { kind: 'p' | 'li'; text: string }[] {
  return notes.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => (/^[-*] /.test(l) ? { kind: 'li', text: l.slice(2).trim() } : { kind: 'p', text: l }))
}
export const megabytes = (n: number): string => `${Math.max(1, Math.round(n / 1048576))} MB`

/** a newer version that this licence includes is there (or downloaded and checked) */
export const updateWaiting = (v: UpdatesView | null): boolean => !!v && v.available && (v.offered || v.download.state === 'ready')

function useUpdates(poll: number) {
  const server = usePlatform((s) => s.mode) === 'server'
  const personal = usePlatform((s) => s.product?.kind === 'personal')
  const caps = useCaps()
  const [view, setView] = useState<UpdatesView | null>(null)
  const on = server && personal && caps.isAdmin
  const load = useCallback(() => { fetchUpdates().then(setView, () => { /* an older server, or not allowed */ }) }, [])
  useEffect(() => {
    if (!on) return
    load()
    const t = setInterval(load, poll)
    return () => clearInterval(t)
  }, [on, load, poll])
  return { on, view, setView, load }
}

export function UpdateBanner() {
  const { on, view } = useUpdates(30 * 60_000)
  if (!on || !updateWaiting(view)) return null
  const v = view!
  const version = v.download.state === 'ready' ? v.download.version : v.latest?.version
  return (
    <div className="flex items-center gap-3 border-b border-border bg-primary/5 px-4 py-2 text-sm" data-testid="update-banner" role="status">
      <ArrowUpCircle className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        {v.download.state === 'ready' ? `Version ${version} is downloaded and checked. Restart to use it.` : `Appbuilder Personal ${version} is available${v.latest?.security ? ' (a security fix)' : ''}.`}
      </span>
      <Button size="sm" variant="outline" onClick={() => go({ page: 'settings', id: 'updates' })} data-testid="update-banner-open">What is new</Button>
    </div>
  )
}

export function UpdatesSection() {
  const { view, setView, load } = useUpdates(3000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const act = async (fn: () => Promise<UpdatesView>) => {
    setBusy(true)
    setError('')
    try { setView(await fn()) } catch (e) { setError(errMsg(e)) } finally { setBusy(false) }
  }
  const restart = async () => {
    const d = desktopUpdate()
    if (!d) { setError('Only the installed program can restart into an update.'); return }
    setBusy(true)
    const r = await d.restart().catch((e: unknown) => ({ ok: false, problem: errMsg(e) }))
    if (!r.ok) { setError(r.problem ?? 'The update could not be started.'); setBusy(false) }
    // ok: the program closes now and opens again in the new version
  }
  useEffect(() => { load() }, [load])
  if (!view) return <p className="text-sm text-muted-foreground">Loading...</p>
  const d = view.download
  const l = view.latest
  const newer = !!(l && view.current && l.version !== view.current && (view.offered || view.reason))
  return (
    <div data-testid="updates-section" data-state={d.state}>
      <div className="rounded-xl border border-border bg-card">
        <div className="flex items-center gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">Installed version</div>
            <div className="mt-0.5 text-xs text-muted-foreground" data-testid="updates-current">{view.current ?? 'not an installed release'}</div>
          </div>
          <Button variant="outline" size="sm" disabled={busy || !view.available} onClick={() => void act(checkUpdates)} data-testid="updates-check"><RefreshCw /> Check now</Button>
        </div>
        {!view.available && <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground" data-testid="updates-unavailable">{view.unavailable}</p>}
        {view.available && !newer && <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground" data-testid="updates-none">{view.error ?? `This is the newest version${view.checkedAt ? ` (checked ${new Date(view.checkedAt).toLocaleString()})` : ''}.`}</p>}
        {view.available && newer && l && (
          <div className="border-t border-border px-4 py-3.5" data-testid="updates-latest" data-version={l.version}>
            <div className="text-sm font-medium">Version {l.version}{l.security ? ' (security fix)' : ''}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">Published {l.releasedAt.slice(0, 10)}, {megabytes(l.size)}</div>
            <div className="mt-3 text-sm" data-testid="updates-notes">
              {(() => {
                const blocks = notesBlocks(l.notes)
                const out: React.ReactNode[] = []
                let list: string[] = []
                const flush = () => { if (list.length) { out.push(<ul key={`u${out.length}`} className="mb-2 list-disc pl-5">{list.map((t, i) => <li key={i}>{t}</li>)}</ul>); list = [] } }
                for (const b of blocks) { if (b.kind === 'li') list.push(b.text); else { flush(); out.push(<p key={`p${out.length}`} className="mb-2">{b.text}</p>) } }
                flush()
                return out.length ? out : <p className="text-muted-foreground">No notes.</p>
              })()}
            </div>
            {!view.offered && view.reason && <p className="mt-2 text-xs text-muted-foreground" data-testid="updates-reason">{view.reason}</p>}
            {view.offered && d.state !== 'ready' && (
              <Button className="mt-3" disabled={busy || d.state === 'downloading' || d.state === 'checking'} onClick={() => void act(downloadUpdate)} data-testid="updates-download">
                <Download /> {d.state === 'downloading' ? `Downloading ${d.total ? Math.floor((d.received / d.total) * 100) : 0}%` : d.state === 'checking' ? 'Checking the download...' : 'Download the update'}
              </Button>
            )}
            {d.state === 'ready' && (
              <Button className="mt-3" disabled={busy} onClick={() => void restart()} data-testid="updates-restart"><RotateCw /> Restart and update</Button>
            )}
            {d.state === 'failed' && d.error && <p className="mt-2 text-xs text-destructive" data-testid="updates-failed">{d.error}</p>}
          </div>
        )}
      </div>
      {error && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="updates-error">{error}</p>}
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        Updates are checked twice a day. Only the program is replaced; your tables, files and settings stay as they are. The version before stays on this computer until the next update.
      </p>
    </div>
  )
}
