/** The Today page's cards: where you left off, a suggestion, and your open tasks (TodayHome.tsx lays them out). */
import { useEffect, useMemo, useState } from 'react'
import { Clock, FileText, LayoutGrid, ListTodo, MessageSquare, Package, ListChecks, Search, Sparkles } from 'lucide-react'
import { platform, usePlatform } from '@/platform'
import type { TaskItem } from '@/platform/collab-api'
import { notesApi } from '@/notes/api'
import { cn } from '@/lib/utils'
import { fmtRelative } from '../kit'
import { openAppTab } from '../workspace'
import { appColor } from './appColors'
import type { Job } from './business'

/* ------------------------------------------------------------ where you left off */

interface Recent { key: string; kind: 'note' | 'app'; name: string; when: string; open(): void }

/** the notes and apps changed last, newest first */
export function RecentCard() {
  const apps = usePlatform((s) => s.apps)
  const [notes, setNotes] = useState<Recent[] | null>(null)
  useEffect(() => {
    let live = true
    notesApi.vault().then(
      (v) => { if (live) setNotes(v.notes.filter((n) => n.modifiedOn).map((n): Recent => ({ key: `n-${n.id}`, kind: 'note', name: n.title || 'Untitled', when: n.modifiedOn!, open: () => { location.hash = `#u-notes?n=${encodeURIComponent(n.id)}` } }))) },
      () => { if (live) setNotes([]) },
    )
    return () => { live = false }
  }, [])
  const items = useMemo(() => [
    ...(notes ?? []),
    ...apps.map((a): Recent => ({ key: `a-${a.id}`, kind: 'app', name: a.name, when: a.modifiedOn, open: () => openAppTab(a.id) })),
  ].sort((a, b) => b.when.localeCompare(a.when)).slice(0, 3), [notes, apps])
  return (
    <section aria-label="Where you left off" data-testid="today-recent" className="flex min-h-[140px] flex-col rounded-2xl border border-[color-mix(in_oklab,var(--app-notes)_28%,var(--border))] bg-[color-mix(in_oklab,var(--app-notes)_7%,var(--card))] p-4">
      <div className="mb-3 flex items-center gap-2 text-sm text-muted-foreground"><Clock className="size-4" style={{ color: appColor('notes') }} aria-hidden /> Where you left off</div>
      {notes !== null && !items.length && <p className="text-sm text-muted-foreground">Notes and apps you change show up here.</p>}
      <ul className="space-y-0.5">
        {items.map((r) => {
          const Icon = r.kind === 'note' ? FileText : LayoutGrid
          return (
            <li key={r.key}>
              <button type="button" onClick={r.open} data-testid="today-recent-item" className="flex w-full min-w-0 items-center gap-2.5 rounded-md px-1 py-1 text-left text-sm outline-none hover:bg-[color-mix(in_oklab,var(--app-notes)_12%,transparent)] focus-visible:ring-2 focus-visible:ring-ring/40">
                <Icon className="size-4 shrink-0" style={{ color: appColor(r.kind === 'note' ? 'notes' : 'apps') }} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{fmtRelative(r.when)}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* ------------------------------------------------------------ a suggestion */

const JOB_ICON = { ask: MessageSquare, kit: ListChecks, sample: Package } as const
const JOB_COLOR = { ask: 'assistant', kit: 'tables', sample: 'apps' } as const

export function SuggestCard({ job, onOpen }: { job: Job; onOpen(j: Job): void }) {
  const Icon = JOB_ICON[job.kind]
  return (
    <button type="button" onClick={() => onOpen(job)} data-testid={`today-job-${job.id}`}
      className="flex min-w-0 flex-col items-start rounded-2xl border border-border bg-card p-4 text-left outline-none transition-colors hover:border-[color-mix(in_oklab,var(--primary)_35%,var(--border))] hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/40">
      <span className="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><Sparkles className="size-3.5" aria-hidden /> Suggested</span>
      <span className="flex min-w-0 items-center gap-2">
        <Icon className="size-4 shrink-0" style={{ color: appColor(JOB_COLOR[job.kind]) }} aria-hidden />
        <span className="truncate text-base font-medium">{job.title}</span>
      </span>
      <span className="mt-1 line-clamp-2 text-sm text-muted-foreground">{job.text}</span>
    </button>
  )
}

/* ------------------------------------------------------------ your tasks */

const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** a due date without a time is stored as midnight UTC: its day is the date as written, in every zone */
const dayOf = (iso: string) => (iso.includes('T00:00:00') ? iso.slice(0, 10) : local(new Date(iso)))

export interface TaskLine { task: TaskItem; due: { text: string; tone: 'late' | 'today' | 'soon' | 'later' } | null; rank: number }

/** the open tasks in the order to do them: late, today, then by due day, then the ones without a day; urgent first within a day */
export function openTasks(items: TaskItem[], now: Date): TaskLine[] {
  const today = local(now), tomorrow = local(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const prio = (p: string | null) => (p === 'Urgent' ? 0 : p === 'High' ? 1 : p === 'Low' ? 3 : 2)
  return items
    .filter((t) => (t.Status === 'Open' || t.Status === 'In progress') && t.Type !== 'Note')
    .map((t): TaskLine & { day: string } => {
      const day = t.DueOn && !Number.isNaN(Date.parse(t.DueOn)) ? dayOf(t.DueOn) : ''
      const short = day ? new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : ''
      const due = !day ? null
        : day < today ? { text: `Late, ${short}`, tone: 'late' as const }
        : day === today ? { text: 'Today', tone: 'today' as const }
        : day === tomorrow ? { text: 'Tomorrow', tone: 'soon' as const }
        : { text: `By ${short}`, tone: 'later' as const }
      return { task: t, due, day, rank: prio(t.Priority) }
    })
    .sort((a, b) => (a.day || '9999').localeCompare(b.day || '9999') || a.rank - b.rank || a.task.createdOn.localeCompare(b.task.createdOn))
    .map(({ task, due, rank }) => ({ task, due, rank }))
}

const DOT = ['oklch(0.62 0.2 25)', 'oklch(0.7 0.16 55)', 'oklch(0.62 0.14 250)', 'oklch(0.7 0.02 260)']
const TONE = {
  late: 'border-[oklch(0.62_0.2_25/0.35)] text-[oklch(0.5_0.18_25)] dark:text-[oklch(0.75_0.14_25)]',
  today: 'border-[oklch(0.7_0.15_70/0.45)] text-[oklch(0.5_0.12_70)] dark:text-[oklch(0.8_0.12_80)]',
  soon: 'border-[oklch(0.62_0.12_170/0.4)] text-[oklch(0.45_0.1_170)] dark:text-[oklch(0.78_0.1_170)]',
  later: 'border-border text-muted-foreground',
} as const
const chip = 'inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium'

export function TasksCard({ onPlan }: { onPlan(): void }) {
  const [items, setItems] = useState<TaskItem[] | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    let live = true
    const load = platform.collab?.myTasks
    if (!load) { setItems([]); return }
    load().then((l) => { if (live) setItems(l) }, () => { if (live) setItems([]) })
    return () => { live = false }
  }, [])
  const all = useMemo(() => openTasks(items ?? [], new Date()), [items])
  const shown = q.trim() ? all.filter((l) => l.task.Subject.toLowerCase().includes(q.trim().toLowerCase())) : all
  const open = () => { location.hash = '#u-tasks' }
  return (
    <section aria-label="My tasks" data-testid="today-due" className="rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-2 pt-3.5">
        <button type="button" onClick={open} className="flex items-center gap-2 rounded text-sm font-semibold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/40">
          <ListTodo className="size-4" style={{ color: appColor('tasks') }} aria-hidden /> My tasks <span className="font-normal text-muted-foreground">{all.length}</span>
        </button>
        {all.length > 4 && (
          <label className="flex h-8 min-w-0 max-w-56 flex-1 items-center gap-2 max-sm:order-last max-sm:max-w-none max-sm:basis-full rounded-full border border-border px-3 text-sm focus-within:ring-2 focus-within:ring-ring/40">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a task" aria-label="Find a task" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground" data-testid="today-task-search" />
          </label>
        )}
        {all.length > 0 && (
          <button type="button" onClick={onPlan} data-testid="today-plan" className="pa-plan ml-auto inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            <Sparkles className="size-3.5" aria-hidden /> Plan my day
          </button>
        )}
      </div>
      {items !== null && !all.length && <p className="px-4 pb-4 text-sm text-muted-foreground">Nothing open. Tell the box below what to remember and it becomes a task.</p>}
      {shown.length > 0 && (
        <ul className="max-h-[248px] overflow-y-auto px-2 pb-2">
          {shown.map(({ task, due, rank }) => (
            <li key={task.id} data-testid="today-due-item" data-overdue={due?.tone === 'late' ? 'true' : 'false'}>
              <button type="button" onClick={open} className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/40">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: DOT[rank] }} />
                <span className="min-w-0 flex-1 truncate">{task.Subject}</span>
                {task.Priority === 'Urgent' && <span className={cn(chip, TONE.late)}>Urgent</span>}
                {task.Status === 'In progress' && <span className={cn(chip, 'border-[oklch(0.62_0.14_250/0.35)] text-[oklch(0.5_0.14_250)] dark:text-[oklch(0.78_0.1_250)]')}>In progress</span>}
                {due && <span className={cn(chip, TONE[due.tone])}><Clock className="size-3" aria-hidden />{due.text}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
