/**
 * PA Studio Home as "Today" (docs/plan/ai-first-restructure.md, phase 1): ask first, then the jobs for this business,
 * then the person's own apps. The builder's start cards stay for the Build level.
 *
 * Jobs (business.ts jobsFor): an "ask" job hands the question to the assistant; a "kit" job shows its plan (a list and
 * an app) and makes it only after "Make it"; a "sample" job adds one of the ready-made apps that come with PA Studio.
 * Nothing changes without the person pressing a button that says what will happen.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUp, ArrowUpRight, ChevronRight, Plus, Database, FileUp, LayoutGrid, LayoutTemplate, ListChecks, MessageSquare, MessagesSquare, Pencil, ShieldCheck, Sparkles } from 'lucide-react'
import { platform, usePlatform, type AppMeta } from '@/platform'
import type { TaskItem } from '@/platform/collab-api'
import { go } from '@/router'
import { CalendarCard } from '../calendar/TodayEvents'
import { RecentCard, SuggestCard, TasksCard } from './TodayCards'
import { GettingStarted } from './GettingStarted'
import { BusinessNote } from './BusinessNote'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { Screen, errMsg, fmtRelative, useToast } from '../kit'
import { ImportDialog, NewAppDialog, StartWithDataDialog } from '../dialogs'
import { StartCard } from '../Home'
import { PinnedTiles } from '../dashboards/PinnedTiles'
import { createAppWithData } from '../actions'
import { openAppTab } from '../workspace'
import { idCall } from '../identityApi'
import { askAssistant, openAssistantChat, examplesFor, jobsFor, useBusiness, EMPTY_PROFILE, type Job, type Kit } from './business'
import { appColor } from './appColors'
import { personalNav, type Edition } from './nav'
import { useReducedMotion } from '@/platform/preferences'
import { PhoneAppTile } from './PhoneAppTile'
import { useCommunityUnread, usePhoneWidth } from './PhoneNav'

function greeting(): string {
  const h = new Date().getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

/** a column name that is safe in formulas and CSV ("Buy more at" -> Buy_more_at) */
export const columnName = (label: string): string => label.trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Column'

/** the ask box: what the person types goes to the assistant as a new chat */
/** what the ask box finds as you type: the apps, the tables and the pages of the menu */
interface Found { key: string; kind: 'App' | 'Table' | 'Page'; name: string; open(): void }
const KIND_ORDER = { App: 0, Table: 1, Page: 2 } as const
function findAssets(q: string, all: Found[]): Found[] {
  const t = q.trim().toLowerCase()
  // a sentence is a message for the assistant, not a search
  if (t.length < 2 || t.split(/\s+/).length > 4) return []
  const score = (n: string) => { const x = n.toLowerCase(); return x.startsWith(t) ? 0 : x.split(/[\s\-_]+/).some((w) => w.startsWith(t)) ? 1 : x.includes(t) ? 2 : -1 }
  return all.map((f) => ({ f, s: score(f.name) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s || KIND_ORDER[a.f.kind] - KIND_ORDER[b.f.kind] || a.f.name.localeCompare(b.f.name)).slice(0, 6).map((x) => x.f)
}
function useAssets(): Found[] {
  const apps = usePlatform((s) => s.apps)
  const tables = usePlatform((s) => s.tables)
  const edition = usePlatform((s) => s.product?.edition) as Edition | undefined
  const device = usePlatform((s) => s.session?.device === true)
  const level = useBusiness()?.level ?? 'build'
  const pages = edition ? personalNav(edition, device, level).flatMap((g) => g.items).filter((n) => !n.soon) : []
  return [
    ...apps.map((a): Found => ({ key: `app-${a.id}`, kind: 'App', name: a.name, open: () => openAppTab(a.id) })),
    ...tables.filter((t) => !t.system).map((t): Found => ({ key: `table-${t.id}`, kind: 'Table', name: t.displayName, open: () => go({ page: 'table', id: t.id }) })),
    ...pages.map((n): Found => ({ key: `page-${n.key}`, kind: 'Page', name: n.label, open: () => go(n.route) })),
  ]
}
const FOUND_ICON = { App: LayoutGrid, Table: Database, Page: ArrowUpRight } as const

/** the message goes to the chat: the box's card flies up into the conversation and parks there as the first message
 * (a view transition: the box and the new message share a name for that moment) */
function sendToChat(text: string, card: HTMLElement | null, reduced: boolean) {
  const t = text.trim()
  if (!t) return
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void> } }
  if (!card || reduced || !doc.startViewTransition) { askAssistant(t); return }
  card.style.viewTransitionName = 'pa-ask'
  let bubble: HTMLElement | null = null
  const vt = doc.startViewTransition(async () => {
    card.style.viewTransitionName = ''
    askAssistant(t)
    const until = performance.now() + 1500
    while (performance.now() < until) {
      // not requestAnimationFrame: the page is not drawn while a view transition prepares, so frames do not come
      await new Promise((r) => setTimeout(r, 16))
      bubble = [...document.querySelectorAll<HTMLElement>('[data-testid="assistant-entry"][data-kind="user"]')].find((b) => b.textContent?.trim() === t) ?? null
      if (bubble) { bubble.style.viewTransitionName = 'pa-ask'; break }
    }
  })
  void vt.finished.finally(() => { if (bubble) bubble.style.viewTransitionName = '' })
}

/** the ask box: one wide rounded field in the middle of the page. It also finds: what you type is looked up among
 * the apps, tables and pages, and the matches drop down under it with the first one lit (Enter opens it, the arrows
 * move); with nothing found, Enter sends the text to the assistant */
function AskBox({ onNewApp }: { onNewApp?: () => void }) {
  const [text, setText] = useState('')
  const [lit, setLit] = useState(0)
  const [shut, setShut] = useState(false)
  const card = useRef<HTMLFormElement>(null)
  const reduced = useReducedMotion()
  const assets = useAssets()
  const phone = usePhoneWidth()
  const found = shut ? [] : findAssets(text, assets)
  // the last row of the list sends the text to the assistant instead
  const rows = found.length ? found.length + 1 : 0
  const at = Math.min(lit, Math.max(0, rows - 1))
  const send = () => sendToChat(text, card.current, reduced)
  const pick = (i: number) => { if (i < found.length) found[i]!.open(); else send() }
  const submit = (e?: FormEvent) => { e?.preventDefault(); if (rows) pick(at); else send() }
  return (
    <div className="relative">
      <form ref={card} onSubmit={submit} className="flex items-center gap-2 rounded-full border border-border bg-card py-2 pl-3 pr-2 shadow-[0_12px_40px_-16px_oklch(0.4_0.15_277/0.45)] transition-shadow focus-within:ring-2 focus-within:ring-ring/40 dark:bg-[oklch(0.22_0.02_270)] dark:shadow-none">
        {onNewApp ? (
          <button type="button" onClick={onNewApp} aria-label="New app" title="New app" className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="today-ask-new-app">
            <Plus className="size-5" aria-hidden />
          </button>
        ) : <Sparkles className="mx-2 size-5 shrink-0 text-primary" aria-hidden />}
        <textarea
          value={text}
          onChange={(e) => { setText(e.target.value); setLit(0); setShut(false) }}
          onKeyDown={(e) => {
            if (rows && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setLit((at + (e.key === 'ArrowDown' ? 1 : rows - 1)) % rows); return }
            if (rows && e.key === 'Escape') { e.preventDefault(); setShut(true); return }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
          }}
          rows={1}
          placeholder={phone ? 'Ask or tell PA Studio anything' : 'Ask, find, or tell PA Studio what to note or remind'}
          aria-label="Ask or find"
          aria-autocomplete="list"
          aria-controls={rows ? 'today-ask-results' : undefined}
          aria-activedescendant={rows ? `today-ask-result-${at}` : undefined}
          data-testid="today-ask"
          className="block max-h-32 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 outline-none [field-sizing:content] placeholder:text-muted-foreground"
        />
        <Button size="icon" type="button" onClick={send} disabled={!text.trim()} aria-label="Ask" data-testid="today-ask-send" className="size-9 shrink-0 rounded-full"><ArrowUp /></Button>
      </form>
      {rows > 0 && (
        <ul id="today-ask-results" role="listbox" aria-label="Found" data-testid="today-ask-results" className="absolute inset-x-4 bottom-[calc(100%+6px)] z-20 overflow-hidden rounded-2xl border border-border bg-popover py-1.5 shadow-lg">
          {found.map((f, i) => {
            const Icon = FOUND_ICON[f.kind]
            return (
              <li key={f.key} id={`today-ask-result-${i}`} role="option" aria-selected={i === at} data-testid="today-ask-result" onMouseEnter={() => setLit(i)} onMouseDown={(e) => { e.preventDefault(); pick(i) }}
                className={cn('flex cursor-pointer items-center gap-3 px-4 py-2 text-sm', i === at && 'bg-accent text-accent-foreground')}>
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="text-xs text-muted-foreground">{f.kind}</span>
                {i === at && <kbd className="rounded border border-border px-1 text-[10px] text-muted-foreground">Enter</kbd>}
              </li>
            )
          })}
          <li id={`today-ask-result-${found.length}`} role="option" aria-selected={at === found.length} data-testid="today-ask-result-chat" onMouseEnter={() => setLit(found.length)} onMouseDown={(e) => { e.preventDefault(); send() }}
            className={cn('flex cursor-pointer items-center gap-3 border-t border-border px-4 py-2 text-sm text-muted-foreground', at === found.length && 'bg-accent text-accent-foreground')}>
            <MessageSquare className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">Ask PA Studio: "{text.trim()}"</span>
          </li>
        </ul>
      )}
    </div>
  )
}

/** the example questions, as small chips under the greeting: one press asks it */
function Examples({ examples }: { examples: string[] }) {
  return (
    <ul className="mt-5 flex flex-wrap gap-2 max-sm:[&>li:nth-child(n+3)]:hidden" aria-label="Examples">
      {examples.map((x) => (
        <li key={x}>
          <button type="button" onClick={() => askAssistant(x)} className="flex items-center gap-2 rounded-full border border-border bg-card/70 px-3 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="today-example">
            <MessageSquare className="size-3.5 shrink-0" aria-hidden />
            {x}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** the plan of a kit, made only after "Make it": a list with these columns and an app to use it */
function KitDialog({ job, onClose }: { job: Extract<Job, { kind: 'kit' }> | null; onClose(): void }) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const make = async (kit: Kit) => {
    setBusy(true)
    try {
      const table = await platform.tables.create({
        displayName: kit.table,
        columns: kit.columns.map((c) => ({ displayName: c.name, name: columnName(c.name), type: c.type, ...(c.choices ? { choices: c.choices } : {}) })),
      })
      const meta = await createAppWithData(table, { w: 1280, h: 800 })
      toast(`Made the list "${kit.table}" and the app "${meta.name}".`, 'success')
      onClose()
      openAppTab(meta.id)
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={!!job} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      {job && (
        <DialogContent data-testid="today-kit-plan">
          <DialogHeader>
            <DialogTitle>{job.title}</DialogTitle>
            <DialogDescription>PA Studio will make these. Nothing is made until you press Make it, and you can change both later.</DialogDescription>
          </DialogHeader>
          <ol className="space-y-3 text-sm">
            <li>
              <span className="font-medium">1. A list called "{job.kit.table}"</span>, with:
              <div className="mt-1.5 flex flex-wrap gap-1.5">{job.kit.columns.map((c) => <span key={c.name} className="rounded-md bg-muted px-2 py-0.5 text-xs">{c.name}</span>)}</div>
            </li>
            <li><span className="font-medium">2. An app called "{job.kit.table}"</span> to see the list, add to it and change it, on this computer and on your phone.</li>
          </ol>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button disabled={busy} onClick={() => void make(job.kit)} data-testid="today-kit-make">{busy ? 'Making...' : 'Make it'}</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}

interface SampleInfo { id: string; name: string; text: string; tables: string[]; bytes: number }

/** a ready-made app: what it adds, added only after "Add it" (the normal app import) */
function SampleDialog({ job, onClose }: { job: Extract<Job, { kind: 'sample' }> | null; onClose(): void }) {
  const { toast } = useToast()
  const [info, setInfo] = useState<SampleInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const id = job?.sample ?? null
  useEffect(() => {
    if (!id) return
    let live = true
    idCall<SampleInfo[]>('GET', '/personal/samples').then((l) => { if (live) setInfo(l.find((s) => s.id === id) ?? null) }, () => {})
    return () => { live = false; setInfo(null) }
  }, [id])
  const add = async () => {
    if (!job) return
    setBusy(true)
    try {
      const p = await idCall<{ yaml: string }>('GET', `/personal/samples/${encodeURIComponent(job.sample)}`)
      const meta = await platform.apps.importPackage(p.yaml)
      toast(`Added the ready app "${meta.name}".`, 'success')
      onClose()
      openAppTab(meta.id)
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={!!job} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      {job && (
        <DialogContent data-testid="today-sample-plan">
          <DialogHeader>
            <DialogTitle>{job.title}</DialogTitle>
            <DialogDescription>{job.text}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p>It adds an app and these lists, filled with made-up sample data so you can try it first:</p>
            <div className="flex flex-wrap gap-1.5">{(info?.tables ?? []).map((t) => <span key={t} className="rounded-md bg-muted px-2 py-0.5 text-xs">{t}</span>)}</div>
            <p className="text-xs text-muted-foreground">If you already have a list with one of these names, the app uses yours. Adding it can take up to a minute.</p>
          </div>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button disabled={busy} onClick={() => void add()} data-testid="today-sample-add">{busy ? 'Adding...' : 'Add it'}</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}

/** one of the person's apps: open it to use it; change it in the builder */
function AppRow({ app }: { app: AppMeta }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3" data-testid={`today-app-${app.id}`}>
      <LayoutGrid className="size-5 shrink-0" style={{ color: appColor('apps') }} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{app.name}</div>
        <div className="truncate text-xs text-muted-foreground">Changed {fmtRelative(app.modifiedOn)}</div>
      </div>
      <Button size="sm" variant="ghost" onClick={() => go({ page: 'studio', id: app.id })} aria-label={`Change ${app.name}`} title="Change it in the builder"><Pencil /></Button>
      <Button size="sm" onClick={() => openAppTab(app.id)} data-testid={`today-app-open-${app.id}`}>Open</Button>
    </div>
  )
}

/** the open tasks due by the end of today, overdue first (at most `max`); pure, so the test can give it a clock */
export function dueToday(items: TaskItem[], now: Date, max = 5): { item: TaskItem; overdue: boolean }[] {
  const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  // a due date without a time is stored as midnight UTC: its day is the date as written, in every zone
  const dayOf = (iso: string) => (iso.includes('T00:00:00') ? iso.slice(0, 10) : local(new Date(iso)))
  const today = local(now)
  return items
    .filter((t) => t.Type === 'Task' && (t.Status === 'Open' || t.Status === 'In progress') && !!t.DueOn && !Number.isNaN(Date.parse(t.DueOn)) && dayOf(t.DueOn) <= today)
    .map((t) => ({ item: t, at: Date.parse(t.DueOn!), day: dayOf(t.DueOn!) }))
    .sort((a, b) => a.at - b.at)
    .slice(0, max)
    .map(({ item, day }) => ({ item, overdue: day < today }))
}

/** a phone's first look (below 640 px): two small square tiles, the tasks due today and the new messages; each opens its page */
function PhoneGlance() {
  const [items, setItems] = useState<TaskItem[] | null>(null)
  const unread = useCommunityUnread((s) => s.n)
  useEffect(() => {
    let live = true
    const load = platform.collab?.myTasks
    if (!load) { setItems([]); return }
    load().then((l) => { if (live) setItems(l) }, () => { if (live) setItems([]) })
    return () => { live = false }
  }, [])
  const due = items ? dueToday(items, new Date(), 99) : null
  const late = due?.filter((d) => d.overdue).length ?? 0
  const tile = 'relative flex aspect-[1.55] min-w-0 flex-col justify-between rounded-2xl border p-3.5 text-left outline-none transition-colors active:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40'
  return (
    <div className="mb-3 grid grid-cols-2 gap-2.5 sm:hidden" data-testid="today-glance">
      <button type="button" onClick={() => go({ page: 'u', id: 'tasks' })} className={tile} style={{ borderColor: 'color-mix(in oklab, var(--app-tasks) 26%, var(--border))', background: 'color-mix(in oklab, var(--app-tasks) 7%, var(--card))' }} data-testid="today-glance-tasks">
        <span className="flex items-center justify-between text-[12.5px] text-muted-foreground"><span className="flex items-center gap-1.5"><ListChecks className="size-4" style={{ color: appColor('tasks') }} aria-hidden /> Due today</span><ChevronRight className="size-4 opacity-60" aria-hidden /></span>
        <span>
          <span className="block text-[30px] font-normal leading-none tracking-tight tabular-nums">{due ? due.length : '–'}</span>
          <span className="mt-1 block truncate text-xs text-muted-foreground">{!due ? ' ' : late ? `${late} running late` : due.length ? 'On time so far' : 'Nothing due'}</span>
        </span>
      </button>
      <button type="button" onClick={() => go({ page: 'u', id: 'community' })} className={tile} style={{ borderColor: 'color-mix(in oklab, var(--app-community) 26%, var(--border))', background: 'color-mix(in oklab, var(--app-community) 7%, var(--card))' }} data-testid="today-glance-messages">
        <span className="flex items-center justify-between text-[12.5px] text-muted-foreground"><span className="flex items-center gap-1.5"><MessagesSquare className="size-4" style={{ color: appColor('community') }} aria-hidden /> Messages</span><ChevronRight className="size-4 opacity-60" aria-hidden /></span>
        <span>
          <span className="block text-[30px] font-normal leading-none tracking-tight tabular-nums">{unread}</span>
          <span className="mt-1 block truncate text-xs text-muted-foreground">{unread ? 'New in Community' : 'All read'}</span>
        </span>
      </button>
    </div>
  )
}

interface WaitingChat { id: string; title: string; waiting?: 'approve' | 'answer' | '' }
/** the chats that stop at a step for the person: a change for their OK, or a question (GET /assistant/chats: waiting) */
export function waitingChats(chats: WaitingChat[]): WaitingChat[] {
  return chats.filter((c) => c.waiting === 'approve' || c.waiting === 'answer')
}
/** the line under "Waiting for your OK" */
export function waitingLine(list: WaitingChat[]): string {
  if (!list.length) return 'Nothing waiting for you'
  const first = list[0]!
  const what = first.waiting === 'answer' ? `A question in "${first.title}"` : `"${first.title}"`
  return list.length > 1 ? `${what} and ${list.length - 1} more` : what
}

/**
 * Waiting for your OK: the assistant's chats that stop at a change for the person's OK or at a question for them. A tap
 * opens the newest of them. A phone always shows it; a computer only while something waits.
 */
function WaitingTile() {
  const [list, setList] = useState<WaitingChat[] | null>(null)
  useEffect(() => {
    let live = true
    idCall<{ chats: WaitingChat[] }>('GET', '/assistant/chats').then((r) => { if (live) setList(waitingChats(r.chats)) }, () => { if (live) setList(null) })
    return () => { live = false }
  }, [])
  if (!list) return null
  const n = list.length
  return (
    <button
      type="button"
      onClick={() => (n ? openAssistantChat(list[0]!.id) : go({ page: 'u', id: 'assistant' }))}
      className={cn('mb-3 flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left outline-none transition-colors active:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40', !n && 'sm:hidden')}
      style={n ? { borderColor: 'color-mix(in oklab, var(--primary) 30%, var(--border))', background: 'color-mix(in oklab, var(--primary) 6%, var(--card))' } : undefined}
      data-testid="today-waiting"
      data-count={n}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full" style={{ background: 'color-mix(in oklab, var(--primary) 12%, transparent)' }}>
        <ShieldCheck className="size-[18px] text-primary" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium">Waiting for your OK</span>
        <span className="block truncate text-xs text-muted-foreground" data-testid="today-waiting-line">{waitingLine(list)}</span>
      </span>
      {n > 0 && <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-2 text-xs font-medium tabular-nums text-primary-foreground">{n}</span>}
      <ChevronRight className="size-4 shrink-0 opacity-60" aria-hidden />
    </button>
  )
}

/** today's date as a phone shows it above the greeting ("Friday, 18 December") */
const todayLine = (): string => new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

export function TodayHome() {
  const apps = usePlatform((s) => s.apps)
  const tables = usePlatform((s) => s.tables).filter((t) => !t.system)
  const users = usePlatform((s) => s.users)
  const currentUserId = usePlatform((s) => s.currentUserId)
  const device = usePlatform((s) => s.session?.device === true)
  const profile = useBusiness() ?? EMPTY_PROFILE
  const me = users.find((u) => u.id === currentUserId)
  const [dlg, setDlg] = useState<'blank' | 'data' | 'import' | null>(null)
  const [kit, setKit] = useState<Extract<Job, { kind: 'kit' }> | null>(null)
  const [sample, setSample] = useState<Extract<Job, { kind: 'sample' }> | null>(null)
  const close = (o: boolean) => { if (!o) setDlg(null) }
  const have = [...tables.map((t) => t.displayName), ...apps.map((a) => a.name)]
  // a paired phone uses, it does not build: only the jobs the assistant does
  const jobs = jobsFor(profile, have).filter((j) => !device || j.kind === 'ask')
  const recent = [...apps].sort((a, b) => b.modifiedOn.localeCompare(a.modifiedOn)).slice(0, 6)
  const open = (j: Job) => (j.kind === 'ask' ? askAssistant(j.ask) : j.kind === 'kit' ? setKit(j) : setSample(j))

  const plan = () => askAssistant(jobs.find((j): j is Extract<Job, { kind: 'ask' }> => j.id === 'today' && j.kind === 'ask')?.ask ?? 'What do I have to do today?')
  const first = me?.name.split(' ')[0]
  const suggested = jobs.filter((j) => j.id !== 'today').slice(0, 2)
  const more = jobs.filter((j) => j.id !== 'today').slice(2)

  return (
    <div data-testid="page-home" className="relative isolate max-sm:h-full">
      {/* the soft glow of the product's colours behind the greeting, clipped to the page so it never scrolls sideways */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[460px] overflow-hidden">
        <div className="pa-glow absolute left-1/2 top-0 h-[420px] w-[min(1100px,140%)] -translate-x-1/2 -translate-y-1/4" data-testid="today-glow"><i className="pa-orb pa-orb-1" /><i className="pa-orb pa-orb-2" /><i className="pa-orb pa-orb-3" /></div>
      </div>
      <Screen pad bottom={
        <div className="pointer-events-none sticky bottom-0 z-10 px-3 pb-4 pt-6 max-sm:pb-3 max-sm:pt-3 [&>*]:pointer-events-auto">
          <div className="mx-auto w-full max-w-3xl"><AskBox onNewApp={!device && profile.level === 'build' ? () => setDlg('data') : undefined} /></div>
        </div>
      }>
        <div className="relative mx-auto w-full max-w-3xl pb-6">
          {/* the opening: a big greeting with the name marked, and the question under it */}
          <section aria-label="Greeting" className="pb-7 pt-10 max-sm:pb-5 max-sm:pt-5 sm:pt-16">
            <p className="mb-1.5 text-[13px] text-muted-foreground sm:hidden" data-testid="today-date">{todayLine()}</p>
            <h1 className="text-[34px] font-normal leading-[1.15] tracking-[-0.02em] max-sm:text-[28px] sm:text-[42px]" data-testid="today-greeting">
              {greeting()}{first ? <>, <span className="pa-name-mark"><span className="pa-name">{first}</span></span></> : ''}
            </h1>
            <p className="mt-1 text-[28px] leading-[1.2] tracking-[-0.015em] text-muted-foreground/70 max-sm:text-[22px] sm:text-[34px]">How can I help you today?</p>
            <Examples examples={examplesFor(profile)} />
          </section>

          <PhoneGlance />
          <WaitingTile />
          {!device && profile.setupDone && !profile.guideDone && <div className="mb-3"><GettingStarted /></div>}
          {!device && profile.setupDone && profile.guideDone && <div className="mb-3"><BusinessNote /></div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="today-jobs">
            <RecentCard />
            <CalendarCard />
            {suggested.map((j) => <SuggestCard key={j.id} job={j} onOpen={open} />)}
          </div>

          <div className="mt-3"><TasksCard onPlan={plan} /></div>

          {more.length > 0 && (
            <section aria-label="For your business" className="mt-9 max-sm:mt-7">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-primary" aria-hidden /> More for your business</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{more.map((j) => <SuggestCard key={j.id} job={j} onOpen={open} />)}</div>
            </section>
          )}

          {recent.length > 0 && (
            <section aria-label="Your apps" className="mt-9 max-sm:mt-7">
              <div className="mb-3 flex items-center">
                <h2 className="text-sm font-semibold">Your apps</h2>
                <Button variant="ghost" size="xs" className="ml-auto" onClick={() => go(device ? { page: 'u' } : { page: 'apps' })}>All apps</Button>
              </div>
              <div className="grid grid-cols-1 gap-2 max-sm:hidden sm:grid-cols-2" data-testid="today-apps">{recent.map((a) => <AppRow key={a.id} app={a} />)}</div>
              {/* a phone: a sideways row of small tiles, each with a play button */}
              <div className="-mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:hidden [&::-webkit-scrollbar]:hidden" data-testid="today-apps-phone">{recent.map((a) => <PhoneAppTile key={a.id} app={a} compact testId={`today-phone-app-${a.id}`} />)}</div>
            </section>
          )}

          <div className="mt-9 max-sm:mt-7"><PinnedTiles /></div>

          {!device && profile.level === 'build' && (
            <section aria-label="Start building" className="mt-9 max-sm:mt-7">
              <h2 className="mb-3 text-sm font-semibold">Build</h2>
              <div className={cn('grid grid-cols-1 gap-3 sm:grid-cols-3')}>
                <StartCard testId="new-app-button" icon={LayoutTemplate} accent="text-muted-foreground" color={appColor('apps')} title="Blank app" text="Design an app from scratch for desktop, phone or tablet." onClick={() => setDlg('blank')} />
                <StartCard testId="start-with-data-button" icon={Database} accent="text-muted-foreground" color={appColor('tables')} title="Start with data" text="Pick or create a table and get a ready-made list and edit form." onClick={() => setDlg('data')} />
                <StartCard testId="import-package-button" icon={FileUp} accent="text-muted-foreground" color={appColor('templates')} title="Import package" text="Bring in an app package from a file or pasted YAML." onClick={() => setDlg('import')} />
              </div>
            </section>
          )}
        </div>

        <KitDialog job={kit} onClose={() => setKit(null)} />
        <SampleDialog job={sample} onClose={() => setSample(null)} />
        <NewAppDialog open={dlg === 'blank'} onOpenChange={close} />
        <StartWithDataDialog open={dlg === 'data'} onOpenChange={close} />
        <ImportDialog open={dlg === 'import'} onOpenChange={close} kind="app" onDone={(r) => go({ page: 'studio', id: r.id })} />
      </Screen>
    </div>
  )
}
