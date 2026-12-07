/**
 * PA Studio Home as "Today" (docs/plan/ai-first-restructure.md, phase 1): ask first, then the jobs for this business,
 * then the person's own apps. The builder's start cards stay for the Build level.
 *
 * Jobs (business.ts jobsFor): an "ask" job hands the question to the assistant; a "kit" job shows its plan (a list and
 * an app) and makes it only after "Make it"; a "sample" job adds one of the ready-made apps that come with PA Studio.
 * Nothing changes without the person pressing a button that says what will happen.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowUp, CalendarClock, Database, FileUp, LayoutGrid, LayoutTemplate, ListChecks, MessageSquare, Package, Pencil, Sparkles } from 'lucide-react'
import { platform, usePlatform, type AppMeta } from '@/platform'
import type { TaskItem } from '@/platform/collab-api'
import { go } from '@/router'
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

function greeting(): string {
  const h = new Date().getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

/** a column name that is safe in formulas and CSV ("Buy more at" -> Buy_more_at) */
export const columnName = (label: string): string => label.trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Column'

/** the ask box: what the person types goes to the assistant as a new chat */
function AskBox({ examples }: { examples: string[] }) {
  const [text, setText] = useState('')
  const send = (e?: FormEvent) => { e?.preventDefault(); askAssistant(text) }
  return (
    <div>
      <form onSubmit={send} className="flex items-end gap-2 rounded-2xl border border-border bg-card p-2 pl-4 shadow-sm focus-within:ring-2 focus-within:ring-ring/40">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          rows={2}
          placeholder="Ask, or tell PA Studio what to note, remind or find"
          aria-label="Ask PA Studio"
          data-testid="today-ask"
          className="min-h-[44px] flex-1 resize-none bg-transparent py-2 text-[15px] outline-none placeholder:text-muted-foreground"
        />
        <Button size="icon" type="submit" disabled={!text.trim()} aria-label="Ask" data-testid="today-ask-send"><ArrowUp /></Button>
      </form>
      <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Examples">
        {examples.map((x) => (
          <button key={x} type="button" onClick={() => askAssistant(x)} className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="today-example">
            {x}
          </button>
        ))}
      </div>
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
          <h1 className="text-2xl font-semibold leading-tight tracking-tight" data-testid="today-greeting">{greeting()}{me ? `, ${me.name.split(' ')[0]}` : ''}</h1>
          <p className="mb-5 mt-1 text-sm text-muted-foreground">What do you need today?</p>
          <AskBox examples={examplesFor(profile)} />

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
