/**
 * Build with AI: the one layout of PA Studio for every page where something is being built or changed (an app open or
 * in the Studio, a list in the table designer, a dashboard, an automation). The assistant's chat is on the left and
 * the thing being worked on fills the right, as in a coding assistant: ask on the left, see it change on the right.
 *
 * - The chat is the Assistant page's own (ChatTab), told what is open on the right with each message (`focus`, read
 *   by server/core/assistant/focus.ts).
 * - After a change the assistant made, the page on the right is told (`onChange`) so it shows it at once.
 * - Open or closed and the chat's width are remembered; the same for every page, so it stays open while moving between
 *   them. Closed, a thin strip on the left opens it again. Below 768 px the chat covers the page (one thing at a time).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { PanelLeftClose, WandSparkles } from 'lucide-react'
import { usePlatform } from '@/platform'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { go } from '@/router'
import { errMsg } from '../kit'
import { useOnePerson } from './onePerson'
import { ChatTab, loadAssistantOverview, type Overview } from './AssistantPage'

export type FocusKind = 'app' | 'table' | 'dashboard' | 'flow'
/** what is open on the right; name and summary only for a dashboard or an automation (the server reads apps and lists) */
export interface AiFocus { kind: FocusKind; id: string; name?: string; summary?: string }

const KEY = 'pa-ai-split'
export const MIN_W = 320
export const MAX_W = 640
export const DEFAULT_W = 400
export const clampW = (w: number): number => Math.round(Math.min(MAX_W, Math.max(MIN_W, w)))

function readPrefs(): { open: boolean; width: number } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { open?: unknown; width?: unknown } | null
    return { open: v?.open === true, width: typeof v?.width === 'number' ? clampW(v.width) : DEFAULT_W }
  } catch {
    return { open: false, width: DEFAULT_W }
  }
}

interface AiSplitState {
  open: boolean
  width: number
  /** pages showing the layout now (the floating assistant button opens this chat there, not its own) */
  hosts: number
  /** a dashboard or an automation says its name and what it shows (the page knows it, the address does not) */
  info: { id: string; name: string; summary: string } | null
}
export const useAiSplit = create<AiSplitState>(() => ({ ...readPrefs(), hosts: 0, info: null }))
const save = () => {
  const { open, width } = useAiSplit.getState()
  try { localStorage.setItem(KEY, JSON.stringify({ open, width })) } catch { /* ignore */ }
}
export function setAiOpen(open: boolean): void {
  useAiSplit.setState({ open })
  save()
}
export function setAiWidth(w: number): void {
  useAiSplit.setState({ width: clampW(w) })
  save()
}

/** a dashboard or an automation on the right: its name and a short summary, sent with each message */
export function useAiFocusInfo(id: string | undefined, name: string | undefined, summary: string): void {
  useEffect(() => {
    if (!id) return
    useAiSplit.setState({ info: { id, name: name ?? '', summary } })
    return () => { if (useAiSplit.getState().info?.id === id) useAiSplit.setState({ info: null }) }
  }, [id, name, summary])
}

const WORDS: Record<FocusKind, { title: string; sub: (n: string) => string; placeholder: string }> = {
  app: { title: 'Change with AI', sub: (n) => `Changes go live in ${n || 'this app'}`, placeholder: 'Ask for a change: a colour, a text, a new field or button, a new screen' },
  table: { title: 'Build with AI', sub: (n) => `Changes show in ${n || 'this list'}`, placeholder: 'Ask for a change: a new column, or entries to add or find' },
  dashboard: { title: 'Build with AI', sub: (n) => `Changes show in ${n || 'this dashboard'}`, placeholder: 'Ask for a tile, a new title or another date range, or about the numbers' },
  flow: { title: 'Build with AI', sub: (n) => `Changes show in ${n || 'this automation'}`, placeholder: 'Ask to rename it, turn it on or off, change its time, or what it does' },
}

/** the button that opens or closes the chat (a page's own toolbar; the running app's tab strip) */
export function AiSplitButton({ label = 'Build with AI', className, compact }: { label?: string; className?: string; compact?: boolean }) {
  const open = useAiSplit((s) => s.open)
  return (
    <Button
      type="button" variant={open ? 'secondary' : 'ghost'} size="sm" aria-pressed={open}
      className={cn('h-7 shrink-0 gap-1.5 px-2.5 text-xs', className)}
      onClick={() => setAiOpen(!open)} data-testid="ai-split-toggle"
      aria-label={compact ? label : undefined}
    >
      <WandSparkles className="size-3.5" />{!compact && ` ${label}`}
    </Button>
  )
}

/** the chat of the layout: header, the model note when none is set, and the Assistant page's chat told about the focus */
export function AiChatPane({ focus, onChange }: { focus: AiFocus; onChange?(): void }) {
  const appName = usePlatform((s) => (focus.kind === 'app' ? s.apps.find((a) => a.id === focus.id)?.name : undefined))
  const tableName = usePlatform((s) => (focus.kind === 'table' ? s.tables.find((t) => t.id === focus.id || t.name === focus.id)?.displayName : undefined))
  const [ov, setOv] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const refresh = useCallback(() => loadAssistantOverview().then((o) => { setOv(o); setError('') }, (e) => setError(errMsg(e))), [])
  useEffect(() => { void refresh() }, [refresh])
  const w = WORDS[focus.kind]
  const name = appName ?? tableName ?? focus.name ?? ''
  return (
    <aside className="flex h-full min-h-0 flex-col border-r border-border bg-background" aria-label={w.title} data-testid="ai-chat-pane" data-focus={focus.kind} data-fab-left="">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <WandSparkles className="size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-sm font-medium">{w.title}</div>
          <div className="truncate text-[11px] text-muted-foreground">{w.sub(name)}</div>
        </div>
        <Button variant="ghost" size="icon" className="size-7" onClick={() => setAiOpen(false)} aria-label="Close the chat" title="Close the chat" data-testid="ai-chat-close"><PanelLeftClose className="size-4" /></Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col p-3">
        {error && !ov && <p className="text-sm text-destructive">{error}</p>}
        {!ov && !error && <p className="text-sm text-muted-foreground">Loading...</p>}
        {ov && !ov.settings.models.small.id && (
          <p className="mb-3 rounded-md border border-border bg-muted px-3 py-2 text-sm" data-testid="ai-chat-setup">
            No model is set yet. <button type="button" className="font-medium underline" onClick={() => go({ page: 'u', id: 'assistant' })}>Choose one on the Assistant page</button>, under "Model and limits".
          </p>
        )}
        {ov && <ChatTab ov={ov} onUsed={() => void refresh()} compact focus={focus} onChange={onChange} placeholder={w.placeholder} />}
      </div>
    </aside>
  )
}

/** the edge between the chat and the page: drag (or arrow keys) to change the chat's width */
function Handle() {
  const width = useAiSplit((s) => s.width)
  const start = useRef<{ x: number; w: number } | null>(null)
  return (
    <div
      role="separator" aria-orientation="vertical" aria-label="Chat width" aria-valuemin={MIN_W} aria-valuemax={MAX_W} aria-valuenow={width} tabIndex={0}
      data-testid="ai-split-handle"
      className="group relative z-10 -mx-1 hidden w-2 shrink-0 cursor-col-resize touch-none md:block"
      onPointerDown={(e) => { start.current = { x: e.clientX, w: width }; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={(e) => { if (start.current) useAiSplit.setState({ width: clampW(start.current.w + e.clientX - start.current.x) }) }}
      onPointerUp={() => { if (start.current) { start.current = null; save() } }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); setAiWidth(width - 24) }
        else if (e.key === 'ArrowRight') { e.preventDefault(); setAiWidth(width + 24) }
      }}
    >
      <div className="mx-auto h-full w-px bg-transparent transition-colors group-hover:bg-primary/40 group-focus-visible:bg-primary" />
    </div>
  )
}

/** closed: the thin strip on the left that opens the chat again */
function Strip({ label }: { label: string }) {
  return (
    <div className="flex w-10 shrink-0 flex-col items-center border-r border-border bg-background/60 py-2 max-md:hidden" data-testid="ai-split-strip">
      <Button type="button" variant="ghost" size="icon" className="size-8 text-primary" onClick={() => setAiOpen(true)} aria-label={label} title={label} data-testid="ai-split-open">
        <WandSparkles className="size-4" />
      </Button>
    </div>
  )
}

/**
 * The layout: the chat on the left (when open), the page on the right. Not in the team edition (its pages stay as they
 * are). strip: show the thin strip when closed (off where the page has its own button, as the running app's tab strip).
 */
export function AiSplit({ focus, onChange, children, strip = true, className }: { focus: AiFocus; onChange?(): void; children: ReactNode; strip?: boolean; className?: string }) {
  const onePerson = useOnePerson()
  const open = useAiSplit((s) => s.open)
  const width = useAiSplit((s) => s.width)
  const info = useAiSplit((s) => s.info)
  useEffect(() => {
    if (!onePerson) return
    useAiSplit.setState((s) => ({ hosts: s.hosts + 1 }))
    return () => useAiSplit.setState((s) => ({ hosts: Math.max(0, s.hosts - 1) }))
  }, [onePerson])
  if (!onePerson) return <>{children}</>
  const told = info && info.id === focus.id ? { ...focus, name: focus.name ?? info.name, summary: focus.summary ?? info.summary } : focus
  const w = WORDS[focus.kind]
  return (
    <div className={cn('flex h-full min-h-0 w-full min-w-0', className)} data-testid="ai-split" data-open={open ? 'true' : 'false'}>
      {open
        ? <>
          <div className="h-full shrink-0 max-md:absolute max-md:inset-0 max-md:z-30 max-md:!w-full" style={{ width }}>
            <AiChatPane key={`${focus.kind}:${focus.id}`} focus={told} onChange={onChange} />
          </div>
          <Handle />
        </>
        : strip && <Strip label={w.title} />}
      <div className="relative h-full min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden" data-testid="ai-split-work">{children}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ the pages that get the layout (the Shell asks) */

const CHANGED = 'pa:ai-changed'
/** the assistant changed something on the page beside the chat: pages that show it again listen (a dashboard) */
export function announceAiChange(focus: AiFocus): void {
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: focus }))
}
export function onAiChange(fn: (focus: AiFocus) => void): () => void {
  const h = (e: Event) => { const f = (e as CustomEvent<AiFocus>).detail; if (f) fn(f) }
  window.addEventListener(CHANGED, h)
  return () => window.removeEventListener(CHANGED, h)
}

/**
 * What a page of the Shell is building, from its address: a list in the table designer (#table-<id>), an automation
 * (#flow-<id>), an open dashboard (#u-dashboards?d=<id>). null: the page keeps its own layout. (The Studio and a running
 * app are not Shell pages; they use the layout themselves.)
 */
export function focusOfRoute(route: { page: string; id?: string }, hash: string): AiFocus | null {
  if (route.page === 'table' && route.id) return { kind: 'table', id: route.id }
  if (route.page === 'flow' && route.id && route.id !== 'new') return { kind: 'flow', id: route.id }
  if (route.id === 'dashboards') {
    const d = /[?&]d=([A-Za-z0-9_-]+)/.exec(hash)?.[1]
    if (d) return { kind: 'dashboard', id: d }
  }
  return null
}

/** the address's hash, kept current (a dashboard opens by changing its query only) */
export function useHash(): string {
  const [hash, setHash] = useState(() => (typeof location === 'undefined' ? '' : location.hash))
  useEffect(() => {
    const f = () => setHash(location.hash)
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return hash
}
