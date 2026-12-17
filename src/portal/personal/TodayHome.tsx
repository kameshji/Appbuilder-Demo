/**
 * PA Studio Home as "Today" (docs/plan/ai-first-restructure.md, phase 1): ask first, then the jobs for this business,
 * then the person's own apps. The builder's start cards stay for the Build level.
 *
 * Jobs (business.ts jobsFor): an "ask" job hands the question to the assistant; a "kit" job shows its plan (a list and
 * an app) and makes it only after "Make it"; a "sample" job adds one of the ready-made apps that come with PA Studio.
 * Nothing changes without the person pressing a button that says what will happen.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUp, ArrowUpRight, CalendarClock, Plus, Database, FileUp, LayoutGrid, LayoutTemplate, ListChecks, MessageSquare, Package, Pencil, Sparkles } from 'lucide-react'
import { platform, usePlatform, type AppMeta } from '@/platform'
import type { TaskItem } from '@/platform/collab-api'
import { go } from '@/router'
import { TodayEvents } from '../calendar/TodayEvents'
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
import { askAssistant, examplesFor, jobsFor, useBusiness, EMPTY_PROFILE, type Job, type Kit } from './business'
import { appColor } from './appColors'
import { personalNav, type Edition } from './nav'
import { useReducedMotion } from '@/platform/preferences'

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
function AskBox({ examples, onNewApp }: { examples: string[]; onNewApp?: () => void }) {
  const [text, setText] = useState('')
  const [lit, setLit] = useState(0)
  const [shut, setShut] = useState(false)
  const card = useRef<HTMLFormElement>(null)
  const reduced = useReducedMotion()
  const assets = useAssets()
  const found = shut ? [] : findAssets(text, assets)
  // the last row of the list sends the text to the assistant instead
  const rows = found.length ? found.length + 1 : 0
  const at = Math.min(lit, Math.max(0, rows - 1))
  const send = () => sendToChat(text, card.current, reduced)
  const pick = (i: number) => { if (i < found.length) found[i]!.open(); else send() }
  const submit = (e?: FormEvent) => { e?.preventDefault(); if (rows) pick(at); else send() }
  return (
    <div>
      <div className="relative">
        <form ref={card} onSubmit={submit} className="rounded-[28px] border border-border bg-card px-5 pb-3 pt-4 shadow-[0_10px_40px_-18px_oklch(0.4_0.15_277/0.45)] transition-shadow focus-within:ring-2 focus-within:ring-ring/40 dark:bg-[oklch(0.22_0.02_270)] dark:shadow-none">
          <textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setLit(0); setShut(false) }}
            onKeyDown={(e) => {
              if (rows && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setLit((at + (e.key === 'ArrowDown' ? 1 : rows - 1)) % rows); return }
              if (rows && e.key === 'Escape') { e.preventDefault(); setShut(true); return }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
            }}
            rows={2}
            placeholder="Ask, find, or tell PA Studio what to note or remind"
            aria-label="Ask or find"
            aria-autocomplete="list"
            aria-controls={rows ? 'today-ask-results' : undefined}
            aria-activedescendant={rows ? `today-ask-result-${at}` : undefined}
            data-testid="today-ask"
            className="block min-h-[52px] w-full resize-none bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
          <div className="mt-1 flex items-center gap-1">
            {onNewApp && (
              <button type="button" onClick={onNewApp} className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="today-ask-new-app">
                <Plus className="size-4" aria-hidden /> New app
              </button>
            )}
            <Button size="icon" type="button" onClick={send} disabled={!text.trim()} aria-label="Ask" data-testid="today-ask-send" className="ml-auto size-9 rounded-full"><ArrowUp /></Button>
          </div>
        </form>
        {rows > 0 && (
          <ul id="today-ask-results" role="listbox" aria-label="Found" data-testid="today-ask-results" className="absolute inset-x-3 top-[calc(100%-6px)] z-20 overflow-hidden rounded-b-2xl border border-t-0 border-border bg-popover py-1.5 shadow-lg">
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
      <ul className="mx-auto mt-6 flex w-fit flex-col gap-1" aria-label="Examples">
        {examples.map((x) => (
          <li key={x}>
            <button type="button" onClick={() => sendToChat(x, card.current, reduced)} className="flex items-center gap-3 rounded-full px-3 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="today-example">
              <MessageSquare className="size-4 shrink-0" aria-hidden />
              {x}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

const JOB_ICON = { ask: MessageSquare, kit: ListChecks, sample: Package } as const
const JOB_BUTTON = { ask: 'Ask', kit: 'See the plan', sample: 'See what it adds' } as const
/** the colour of where a card leads (appColors.ts): the chat, a new list, a ready-made app */
const JOB_COLOR = { ask: 'assistant', kit: 'tables', sample: 'apps' } as const

function JobCard({ job, onOpen }: { job: Job; onOpen(j: Job): void }) {
  const Icon = JOB_ICON[job.kind]
  return (
    <div className="flex flex-col rounded-xl border border-border bg-card p-4" data-testid={`today-job-${job.id}`}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0" style={{ color: appColor(JOB_COLOR[job.kind]) }} aria-hidden />
        <div className="min-w-0">
          <div className="text-sm font-semibold">{job.title}</div>
          <p className="mt-1 text-sm leading-snug text-muted-foreground">{job.text}</p>
        </div>
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="sm" variant="outline" onClick={() => onOpen(job)} data-testid={`today-job-open-${job.id}`}>{JOB_BUTTON[job.kind]}</Button>
      </div>
    </div>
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

/** Today's own card from real data: what is due today or late, straight from Tasks */
function DueCard() {
  const [due, setDue] = useState<{ item: TaskItem; overdue: boolean }[] | null>(null)
  useEffect(() => {
    let live = true
    const load = platform.collab?.myTasks
    if (!load) return
    load().then((l) => { if (live) setDue(dueToday(l, new Date())) }, () => { if (live) setDue([]) })
    return () => { live = false }
  }, [])
  if (!due?.length) return null
  const late = due.filter((d) => d.overdue).length
  return (
    <section aria-label="Due today" className="mt-9" data-testid="today-due">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><CalendarClock className="size-4" style={{ color: appColor('tasks') }} aria-hidden /> Due today</h2>
        {late > 0 && <span className="text-xs text-muted-foreground">{late} late</span>}
        <Button variant="ghost" size="xs" className="ml-auto" onClick={() => { location.hash = '#u-tasks' }}>All tasks</Button>
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {due.map(({ item, overdue }) => (
          <li key={item.id} className="flex items-center gap-3 px-3 py-2 text-sm" data-testid="today-due-item" data-overdue={overdue ? 'true' : 'false'}>
            <span className="min-w-0 flex-1 truncate">{item.Subject}</span>
            <span className={cn('shrink-0 text-xs', overdue ? 'text-destructive' : 'text-muted-foreground')}>
              {overdue ? `Late, ${new Date(item.DueOn!).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
                // a due date without a time is stored as midnight UTC: just "Today"
                : item.DueOn!.includes('T00:00:00') ? 'Today' : new Date(item.DueOn!).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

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

  return (
    <div data-testid="page-home" className="max-sm:h-full">
      <Screen pad>
        <div className="mx-auto w-full max-w-3xl">
          {/* the opening: a big greeting and the ask box in the middle, on a soft glow of the product's colours */}
          <section aria-label="Ask" className="relative flex min-h-[min(60vh,560px)] flex-col justify-center pb-6 pt-10">
            <div aria-hidden className="pa-glow pointer-events-none absolute left-1/2 top-1/2 h-[560px] w-[min(1100px,140%)] -translate-x-1/2 -translate-y-1/2" data-testid="today-glow"><i className="pa-orb pa-orb-1" /><i className="pa-orb pa-orb-2" /><i className="pa-orb pa-orb-3" /></div>
            <div className="relative">
              <h1 className="text-center text-[34px] font-normal leading-tight tracking-[-0.015em]" data-testid="today-greeting">
                {greeting()}{me ? <>, <span className="pa-name">{me.name.split(' ')[0]}</span></> : ''}
              </h1>
              <p className="mb-7 mt-1.5 text-center text-lg text-muted-foreground">Where should we start?</p>
              <AskBox examples={examplesFor(profile)} onNewApp={!device && profile.level === 'build' ? () => setDlg('data') : undefined} />
            </div>
          </section>

          <TodayEvents />
          <DueCard />

          {jobs.length > 0 && (
            <section aria-label="For your business" className="mt-9">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-primary" aria-hidden /> For your business</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="today-jobs">
                {jobs.map((j) => <JobCard key={j.id} job={j} onOpen={open} />)}
              </div>
            </section>
          )}

          {recent.length > 0 && (
            <section aria-label="Your apps" className="mt-9">
              <div className="mb-3 flex items-center">
                <h2 className="text-sm font-semibold">Your apps</h2>
                {!device && <Button variant="ghost" size="xs" className="ml-auto" onClick={() => go({ page: 'apps' })}>All apps</Button>}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="today-apps">{recent.map((a) => <AppRow key={a.id} app={a} />)}</div>
            </section>
          )}

          <div className="mt-9"><PinnedTiles /></div>

          {!device && profile.level === 'build' && (
            <section aria-label="Start building" className="mt-9">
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
