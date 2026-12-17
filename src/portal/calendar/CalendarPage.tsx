/**
 * The calendar of PA Studio (#u-calendar): day, week, month and schedule views, as in the calendars people know.
 * Click or drag on empty time to add an event, drag an event to move it, drag its bottom edge to make it longer;
 * in a month, drag it to another day. Tasks with a due date show on their day (the Tasks page keeps them).
 * Keys: T today, D/W/M/A the views, J/N next, K/P back, C a new event.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Circle, MapPin, Plus, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import { go } from '@/router'
import { platform } from '@/platform'
import type { TaskItem } from '@/platform/collab-api'
import {
  addDays, addMonths, dayKey, inAllDayRow, lanes, layoutDay, monthGrid, occurrences, parseDay, sameDay, startOfDay, startOfWeek,
  type CalEvent, type Occurrence,
} from '@/platform/calendar'
import { Empty, PageHeader, Segmented, usePageBar, usePhoneWidth, useToast } from '../kit'
import { appColor } from '../personal/appColors'
import { createEvent, deleteEvent, eventColor, eventPaint, inviteNote, listEvents, skipOccurrence, unskipOccurrence, updateEvent, type EventChange } from './api'
import { EventDialog, type EditTarget } from './EventDialog'

export type CalView = 'day' | 'week' | 'month' | 'schedule'
const VIEWS: { value: CalView; label: string; key: string }[] = [
  { value: 'day', label: 'Day', key: 'd' }, { value: 'week', label: 'Week', key: 'w' }, { value: 'month', label: 'Month', key: 'm' }, { value: 'schedule', label: 'Schedule', key: 'a' },
]
const VIEW_KEY = 'pa.calendar.view.v1'
const TASKS_KEY = 'pa.calendar.tasks.v1'
/** pixels of one hour in the day and week views */
const HOUR = 48
const PX_MIN = HOUR / 60
const SNAP = 15
const DAY = 86_400_000
const SCHEDULE_DAYS = 60

const readView = (phone: boolean): CalView => {
  try { const v = localStorage.getItem(VIEW_KEY); if (v && VIEWS.some((x) => x.value === v)) return v as CalView } catch { /* private mode */ }
  return phone ? 'schedule' : 'week'
}

/** one thing drawn on the calendar: an occurrence of an event, or a task on its due day */
export type Item =
  | { kind: 'event'; key: string; start: Date; end: Date; occ: Occurrence }
  | { kind: 'task'; key: string; start: Date; end: Date; task: TaskItem; done: boolean }

/** 9 am, 9:30 am */
function fmtTime(d: Date): string {
  const h = d.getHours() % 12 || 12
  const m = d.getMinutes()
  return `${h}${m ? `:${String(m).padStart(2, '0')}` : ''} ${d.getHours() < 12 ? 'am' : 'pm'}`
}
/** 9 – 10:30 am, 11 am – 1 pm */
function fmtRange(s: Date, e: Date): string {
  const sameHalf = (s.getHours() < 12) === (e.getHours() < 12) && sameDay(s, e)
  const a = fmtTime(s)
  return `${sameHalf ? a.replace(/ (am|pm)$/, '') : a} – ${fmtTime(e)}`
}

/** the days a view shows and the range it reads */
function rangeOf(view: CalView, cursor: Date): { days: Date[]; from: Date; to: Date } {
  if (view === 'day') { const d = startOfDay(cursor); return { days: [d], from: d, to: addDays(d, 1) } }
  if (view === 'week') { const s = startOfWeek(cursor); const days = Array.from({ length: 7 }, (_, i) => addDays(s, i)); return { days, from: s, to: addDays(s, 7) } }
  if (view === 'month') { const days = monthGrid(cursor); return { days, from: days[0]!, to: addDays(days[41]!, 1) } }
  const d = startOfDay(cursor)
  return { days: [], from: d, to: addDays(d, SCHEDULE_DAYS) }
}
function titleOf(view: CalView, cursor: Date, days: Date[]): string {
  const month = (d: Date, o: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) => d.toLocaleDateString('en-IN', o)
  if (view === 'day') return cursor.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
  if (view === 'week') {
    const a = days[0]!, b = days[6]!
    if (a.getMonth() === b.getMonth()) return month(a)
    if (a.getFullYear() === b.getFullYear()) return `${month(a, { month: 'short' })} – ${month(b, { month: 'short', year: 'numeric' })}`
    return `${month(a, { month: 'short', year: 'numeric' })} – ${month(b, { month: 'short', year: 'numeric' })}`
  }
  return month(cursor)
}
function step(view: CalView, cursor: Date, dir: 1 | -1): Date {
  if (view === 'day') return addDays(cursor, dir)
  if (view === 'week') return addDays(cursor, 7 * dir)
  if (view === 'month') return addMonths(cursor, dir)
  return addDays(cursor, SCHEDULE_DAYS * dir)
}
const dueDay = (iso: string): Date | null => (iso.length <= 10 ? parseDay(iso) : (() => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : startOfDay(d) })())

export function CalendarPage() {
  const phone = usePhoneWidth()
  const bar = usePageBar()
  const { fail, toast } = useToast()
  /** says what went to the guests, when something did (or could not) */
  const told = useCallback((r: Parameters<typeof inviteNote>[0], kind?: 'sent' | 'cancel') => {
    const n = inviteNote(r, kind)
    if (n) toast(n.text, n.ok ? 'success' : 'error')
  }, [toast])
  const [view, setViewRaw] = useState<CalView>(() => readView(phone))
  const setView = useCallback((v: CalView) => { setViewRaw(v); try { localStorage.setItem(VIEW_KEY, v) } catch { /* private mode */ } }, [])
  const [cursor, setCursor] = useState(() => startOfDay(new Date()))
  const [events, setEvents] = useState<CalEvent[] | null>(null)
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [showTasks, setShowTasksRaw] = useState(() => { try { return localStorage.getItem(TASKS_KEY) !== '0' } catch { return true } })
  const setShowTasks = (v: boolean) => { setShowTasksRaw(v); try { localStorage.setItem(TASKS_KEY, v ? '1' : '0') } catch { /* private mode */ } }
  const [showEvents, setShowEvents] = useState(true)
  const [edit, setEdit] = useState<EditTarget | null>(null)
  const [undo, setUndo] = useState<{ text: string; run(): Promise<void> } | null>(null)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t) }, [])

  const { days, from, to } = useMemo(() => rangeOf(view, cursor), [view, cursor])
  const seq = useRef(0)
  const load = useCallback(async () => {
    const n = ++seq.current
    try {
      const list = await listEvents(from, to)
      if (n === seq.current) setEvents(list)
    } catch (e) {
      if (n === seq.current) { setEvents([]); fail(e) }
    }
  }, [from, to, fail])
  useEffect(() => { void load() }, [load])
  const loadTasks = useCallback(() => {
    void platform.collab?.myTasks({ all: true }).then(setTasks, () => setTasks([]))
  }, [])
  useEffect(() => { loadTasks() }, [loadTasks])
  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => setUndo(null), 10_000)
    return () => clearTimeout(t)
  }, [undo])

  const items = useMemo((): Item[] => {
    const out: Item[] = []
    if (showEvents) for (const o of occurrences(events ?? [], from, to)) out.push({ kind: 'event', key: o.key, start: o.start, end: o.end, occ: o })
    if (showTasks) {
      for (const t of tasks) {
        const d = t.DueOn ? dueDay(t.DueOn) : null
        if (!d || d < from || d >= to) continue
        out.push({ kind: 'task', key: `task:${t.id}`, start: d, end: addDays(d, 1), task: t, done: t.Status === 'Done' })
      }
    }
    return out
  }, [events, tasks, showEvents, showTasks, from, to])

  // a new event at a sensible time: the next whole hour today, else 9 am on the day in view
  const newEvent = useCallback((at?: { start: Date; end: Date; allDay?: boolean }) => {
    if (at) { setEdit({ kind: 'new', start: at.start, end: at.end, allDay: !!at.allDay }); return }
    const today = startOfDay(new Date())
    const base = sameDay(cursor, today) || view === 'schedule' ? new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000) : new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), 9)
    setEdit({ kind: 'new', start: base, end: new Date(base.getTime() + 3_600_000), allDay: false })
  }, [cursor, view])
  const open = useCallback((it: Item) => {
    if (it.kind === 'task') { go({ page: 'u', id: 'tasks' }); return }
    setEdit({ kind: 'edit', event: it.occ.event, start: it.occ.start, end: it.occ.end })
  }, [])

  /** an occurrence moved or made longer on the page: the event (every occurrence of a series) moves by as much */
  const moveTo = useCallback(async (o: Occurrence, start: Date, end: Date) => {
    const e = o.event
    const s0 = new Date(e.start)
    const ns = new Date(s0.getTime() + (start.getTime() - o.start.getTime()))
    const ne = new Date(ns.getTime() + (end.getTime() - start.getTime()))
    if (ns.getTime() === s0.getTime() && ne.getTime() === new Date(e.end).getTime()) return
    setEvents((l) => l?.map((x) => (x.id === e.id ? { ...x, start: ns.toISOString(), end: ne.toISOString() } : x)) ?? l)
    try {
      told(await updateEvent(e.id, { start: ns.toISOString(), end: ne.toISOString() }))
      const before = { start: e.start, end: e.end }
      setUndo({ text: 'Event moved', run: async () => { told(await updateEvent(e.id, before)); await load() } })
    } catch (err) {
      fail(err)
    }
    void load()
  }, [load, fail, told])

  const save = async (change: EventChange) => {
    if (!edit) return
    try {
      told(edit.kind === 'new' ? await createEvent(change) : await updateEvent(edit.event.id, change))
      setEdit(null)
      await load()
    } catch (e) {
      fail(e)
    }
  }
  const remove = async (which: 'one' | 'all') => {
    if (!edit || edit.kind !== 'edit') return
    const e = edit.event
    try {
      if (which === 'one') {
        told(await skipOccurrence(e.id, edit.start))
        const at = edit.start
        setUndo({ text: 'Event deleted', run: async () => { told(await unskipOccurrence(e.id, at)); await load() } })
      } else {
        const r = await deleteEvent(e.id)
        told(r, 'cancel')
        // guests already told it is off: Undo would invite them all over again, so it is not offered
        if (!r.invites?.sent) {
          const { title, start, end, allDay, color, location, description, repeat, repeatUntil } = e
          setUndo({ text: 'Event deleted', run: async () => { await createEvent({ title, start, end, allDay, color, location, description, repeat, repeatUntil, guests: e.guests.map((g) => g.email), sendInvites: false }); await load() } })
        }
      }
      setEdit(null)
      await load()
    } catch (err) {
      fail(err)
    }
  }

  // the keys calendars share: T, D/W/M/A, J/K (or N/P), C
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || edit) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest('[role="dialog"]'))) return
      const k = e.key.toLowerCase()
      const v = VIEWS.find((x) => x.key === k)
      if (v) setView(v.value)
      else if (k === 't') setCursor(startOfDay(new Date()))
      else if (k === 'j' || k === 'n') setCursor((c) => step(view, c, 1))
      else if (k === 'k' || k === 'p') setCursor((c) => step(view, c, -1))
      else if (k === 'c') newEvent()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, edit, newEvent, setView])

  const title = titleOf(view, cursor, days)
  const today = startOfDay(now)

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 px-1 pb-3 max-sm:border-b max-sm:border-border max-sm:px-3 max-sm:py-2" data-testid="calendar-toolbar">
      {!bar && <h1 className="mr-2 flex items-center gap-2 text-xl font-semibold tracking-tight"><CalendarDays className="size-5" style={{ color: appColor('calendar') }} aria-hidden /> Calendar</h1>}
      <Button variant="outline" size="sm" onClick={() => setCursor(startOfDay(new Date()))} title="Today (T)" data-testid="calendar-today">Today</Button>
      <div className="flex items-center">
        <Button variant="ghost" size="icon-sm" onClick={() => setCursor((c) => step(view, c, -1))} aria-label="Back" title="Back (K)" data-testid="calendar-prev"><ChevronLeft /></Button>
        <Button variant="ghost" size="icon-sm" onClick={() => setCursor((c) => step(view, c, 1))} aria-label="Next" title="Next (J)" data-testid="calendar-next"><ChevronRight /></Button>
      </div>
      <h2 className="min-w-0 truncate text-base font-medium" aria-live="polite" data-testid="calendar-title">{title}</h2>
      <div className="ml-auto flex items-center gap-2">
        {(phone || bar) && <Button size="sm" onClick={() => newEvent()} data-testid="calendar-new-phone"><Plus /> New</Button>}
        <Segmented<CalView> value={view} onChange={setView} label="View" size="sm" options={VIEWS.map((v) => ({ value: v.value, label: phone ? v.label[0] : v.label, title: `${v.label} (${v.key.toUpperCase()})` }))} />
      </div>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 flex-col sm:px-4 sm:pt-4 md:px-6 md:pt-5" data-testid="calendar-page">
      {bar && <PageHeader title="Calendar" />}
      {toolbar}
      <div className="flex min-h-0 flex-1 gap-4 sm:pb-4">
        {!phone && (
          <aside className="hidden w-56 shrink-0 flex-col gap-5 lg:flex" data-testid="calendar-side">
            <Button onClick={() => newEvent()} className="h-11 w-fit gap-2 rounded-2xl px-5 shadow-sm" data-testid="calendar-new" title="New event (C)"><Plus /> New event</Button>
            <MiniMonth selected={cursor} today={today} onPick={setCursor} items={items} />
            <div className="grid gap-1.5 text-sm">
              <div className="mb-1 text-xs font-medium text-muted-foreground">Show</div>
              <label className="flex items-center gap-2"><Checkbox checked={showEvents} onCheckedChange={(v) => setShowEvents(v === true)} style={{ ['--primary' as string]: appColor('calendar') }} /> Events</label>
              <label className="flex items-center gap-2"><Checkbox checked={showTasks} onCheckedChange={(v) => setShowTasks(v === true)} style={{ ['--primary' as string]: appColor('tasks') }} data-testid="calendar-show-tasks" /> Tasks with a due date</label>
            </div>
          </aside>
        )}
        <section className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card sm:rounded-xl sm:border sm:border-border" data-testid={`calendar-view-${view}`}>
          {events === null
            ? <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Loading…</div>
            : view === 'month'
              ? <MonthView days={days} month={cursor} today={today} items={items} onOpen={open} onNew={(d) => newEvent({ start: d, end: addDays(d, 1), allDay: true })} onDay={(d) => { setCursor(d); setView('day') }} onMove={moveTo} />
              : view === 'schedule'
                ? <ScheduleView from={from} items={items} today={today} onOpen={open} onNew={() => newEvent()} />
                : <TimeView days={days} today={today} now={now} items={items} onOpen={open} onDay={(d) => { setCursor(d); setView('day') }}
                  onNew={(s, e, allDay) => newEvent({ start: s, end: e, allDay })} onMove={moveTo} />}
          {undo && (
            <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-foreground px-4 py-2 text-sm text-background shadow-lg" role="status" data-testid="calendar-undo">
              {undo.text}
              <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => { const u = undo; setUndo(null); void u.run().catch((e) => fail(e)) }}>Undo</button>
            </div>
          )}
        </section>
      </div>
      <EventDialog target={edit} onClose={() => setEdit(null)} onSave={save} onDelete={remove} />
    </div>
  )
}

/* ------------------------------------------------------------------ the little month on the side */

function MiniMonth({ selected, today, onPick, items }: { selected: Date; today: Date; onPick(d: Date): void; items: Item[] }) {
  const [month, setMonth] = useState(() => new Date(selected.getFullYear(), selected.getMonth(), 1))
  useEffect(() => { setMonth(new Date(selected.getFullYear(), selected.getMonth(), 1)) }, [selected])
  const days = monthGrid(month)
  const busy = useMemo(() => new Set(items.map((i) => dayKey(i.start))), [items])
  return (
    <div className="select-none text-xs" data-testid="calendar-mini">
      <div className="mb-1 flex items-center justify-between">
        <span className="pl-1 text-sm font-medium">{month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</span>
        <span className="flex">
          <Button variant="ghost" size="icon-sm" className="size-6" onClick={() => setMonth((m) => addMonths(m, -1))} aria-label="Month before"><ChevronLeft className="size-3.5" /></Button>
          <Button variant="ghost" size="icon-sm" className="size-6" onClick={() => setMonth((m) => addMonths(m, 1))} aria-label="Month after"><ChevronRight className="size-3.5" /></Button>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center">
        {days.slice(0, 7).map((d) => <span key={d.getDay()} className="py-1 text-[10px] text-muted-foreground">{d.toLocaleDateString('en-IN', { weekday: 'narrow' })}</span>)}
        {days.map((d) => {
          const isToday = sameDay(d, today), isSel = sameDay(d, selected), other = d.getMonth() !== month.getMonth()
          return (
            <button
              key={dayKey(d)} type="button" onClick={() => onPick(d)} aria-label={d.toLocaleDateString('en-IN', { dateStyle: 'full' })} aria-current={isToday ? 'date' : undefined}
              className={cn('relative mx-auto flex size-7 items-center justify-center rounded-full tabular-nums transition-colors hover:bg-muted', other && 'text-muted-foreground/60',
                isSel && !isToday && 'bg-muted font-semibold', isToday && 'font-semibold text-white')}
              style={isToday ? { background: 'var(--app-calendar)' } : undefined}
            >
              {d.getDate()}
              {busy.has(dayKey(d)) && !isToday && <span aria-hidden className="absolute bottom-0.5 size-1 rounded-full" style={{ background: 'var(--app-calendar)' }} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ a chip: an event or a task in a row of days */

function Chip({ it, onOpen, compact, past, onPointerDown, className, style }: {
  it: Item; onOpen(it: Item): void; compact?: boolean; past?: boolean; className?: string; style?: React.CSSProperties
  /** a month: the event can be dragged to another day */
  onPointerDown?(e: ReactPointerEvent<HTMLElement>): void
}) {
  if (it.kind === 'task') {
    return (
      <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(it) }} title={`Task: ${it.task.Subject}`} data-testid="calendar-task"
        className={cn('flex h-5 w-full min-w-0 items-center gap-1 rounded px-1.5 text-left text-[11px] font-medium leading-5 hover:brightness-95', it.done && 'line-through opacity-60', className)}
        style={{ background: `color-mix(in oklab, ${appColor('tasks')} 18%, var(--background))`, ...style }}>
        {it.done ? <CheckCircle2 className="size-3 shrink-0" style={{ color: appColor('tasks') }} /> : <Circle className="size-3 shrink-0" style={{ color: appColor('tasks') }} />}
        <span className="truncate">{it.task.Subject}</span>
      </button>
    )
  }
  const e = it.occ.event
  const bar = inAllDayRow(it.occ)
  return (
    <button
      type="button" onClick={(ev) => { ev.stopPropagation(); onOpen(it) }} data-testid="calendar-chip" data-event={e.id} onPointerDown={onPointerDown}
      title={`${e.title}${bar ? '' : `, ${fmtRange(it.start, it.end)}`}${e.location ? `, ${e.location}` : ''}`}
      className={cn('flex h-5 w-full min-w-0 items-center gap-1 rounded px-1.5 text-left text-[11px] leading-5 hover:brightness-95', bar ? 'border-l-[3px] font-medium' : 'hover:bg-muted', past && 'opacity-60', className)}
      style={bar ? { ...eventPaint(e.color), ...style } : style}
    >
      {!bar && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: eventColor(e.color) }} />}
      {!bar && !compact && <span className="shrink-0 tabular-nums text-muted-foreground">{fmtTime(it.start)}</span>}
      <span className={cn('truncate', !bar && 'font-medium')}>{e.title}</span>
      {e.repeat && <Repeat className="size-2.5 shrink-0 opacity-50" aria-label="Repeats" />}
    </button>
  )
}

/* ------------------------------------------------------------------ month */

const LANE = 22
const DAY_HEAD = 26

function MonthView({ days, month, today, items, onOpen, onNew, onDay, onMove }: {
  days: Date[]; month: Date; today: Date; items: Item[]; onOpen(it: Item): void; onNew(d: Date): void; onDay(d: Date): void; onMove(o: Occurrence, s: Date, e: Date): void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [rowH, setRowH] = useState(110)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setRowH(el.clientHeight / 6))
    ro.observe(el)
    setRowH(el.clientHeight / 6)
    return () => ro.disconnect()
  }, [])
  const fit = Math.max(1, Math.floor((rowH - DAY_HEAD - 4) / LANE))
  // dragging an event to another day: the day under the pointer lights up
  const [over, setOver] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const justDragged = useRef(false)
  const dayAt = (x: number, y: number): string | null => {
    const cell = document.elementsFromPoint(x, y).find((el) => el instanceof HTMLElement && el.dataset.day) as HTMLElement | undefined
    return cell?.dataset.day ?? null
  }
  const onChipDown = (e: ReactPointerEvent<HTMLElement>, it: Item) => {
    if (e.button !== 0 || it.kind !== 'event') return
    const x0 = e.clientX, y0 = e.clientY
    let moved = false
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return
      moved = true
      setDragging(it.key)
      setOver(dayAt(ev.clientX, ev.clientY))
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDragging(null)
      setOver(null)
      if (!moved) return
      // the click that ends a drag does not open the event
      justDragged.current = true
      setTimeout(() => { justDragged.current = false }, 0)
      const day = dayAt(ev.clientX, ev.clientY)
      const d = day ? parseDay(day) : null
      if (!d) return
      const shift = Math.round((d.getTime() - startOfDay(it.start).getTime()) / DAY)
      if (shift) onMove(it.occ, addDays(it.start, shift), addDays(it.end, shift))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const openChip = (it: Item) => { if (!justDragged.current) onOpen(it) }
  const weeks = Array.from({ length: 6 }, (_, w) => days.slice(w * 7, w * 7 + 7))
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="calendar-month">
      <div className="grid grid-cols-7 border-b border-border text-center text-[11px] font-medium text-muted-foreground">
        {weeks[0]!.map((d) => <div key={d.getDay()} className="py-1.5">{d.toLocaleDateString('en-IN', { weekday: 'short' })}</div>)}
      </div>
      <div ref={box} className="grid min-h-0 flex-1 grid-rows-6">
        {weeks.map((week) => {
          const ws = week[0]!
          const inWeek = items.filter((i) => i.start < addDays(ws, 7) && i.end > ws)
          // bars first (all-day, several days, tasks), then timed events by their time
          const placed = lanes(inWeek.sort((a, b) => Number(b.kind === 'task' || (b.kind === 'event' && inAllDayRow(b.occ))) - Number(a.kind === 'task' || (a.kind === 'event' && inAllDayRow(a.occ))) || a.start.getTime() - b.start.getTime()), ws)
          // the last line shows "+n more" when a day has more than fits
          const shown = (lane: number, col: number) => lane < fit - 1 || placed.filter((p) => p.startCol <= col && p.startCol + p.span > col).length <= fit
          return (
            <div key={dayKey(ws)} className="relative grid grid-cols-7 border-b border-border last:border-b-0">
              {week.map((d, col) => {
                const k = dayKey(d)
                const hidden = placed.filter((p) => p.startCol <= col && p.startCol + p.span > col && !shown(p.lane, col)).length
                return (
                  <div
                    key={k} role="gridcell" aria-label={d.toLocaleDateString('en-IN', { dateStyle: 'full' })} data-day={k}
                    className={cn('relative min-w-0 border-r border-border last:border-r-0', d.getMonth() !== month.getMonth() && 'bg-muted/30', over === k && 'bg-[color-mix(in_oklab,var(--app-calendar)_10%,transparent)]')}
                    onClick={() => { if (!justDragged.current) onNew(d) }}
                  >
                    <button
                      type="button" onClick={(e) => { e.stopPropagation(); onDay(d) }} aria-label={`Open ${d.toLocaleDateString('en-IN', { dateStyle: 'full' })}`}
                      className={cn('mx-auto mt-1 flex h-6 min-w-6 items-center justify-center whitespace-nowrap rounded-full px-1.5 text-xs tabular-nums hover:bg-muted', sameDay(d, today) && 'font-semibold text-white hover:bg-[var(--app-calendar)]', d.getMonth() !== month.getMonth() && 'text-muted-foreground')}
                      style={sameDay(d, today) ? { background: 'var(--app-calendar)' } : undefined}
                    >
                      {d.getDate() === 1 && !sameDay(d, today) ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : d.getDate()}
                    </button>
                    {hidden > 0 && (
                      <button type="button" className="absolute left-1 right-1 rounded px-1.5 text-left text-[11px] font-medium text-muted-foreground hover:bg-muted" style={{ top: DAY_HEAD + (fit - 1) * LANE, height: LANE - 2 }}
                        onClick={(e) => { e.stopPropagation(); onDay(d) }} data-testid="calendar-more">
                        {hidden} more
                      </button>
                    )}
                  </div>
                )
              })}
              {placed.filter((p) => p.lane < fit && (p.lane < fit - 1 || Array.from({ length: p.span }, (_, i) => shown(p.lane, p.startCol + i)).every(Boolean))).map((p) => (
                <div key={p.item.key} className="absolute px-1" style={{ top: DAY_HEAD + p.lane * LANE, height: LANE - 2, left: `${(p.startCol / 7) * 100}%`, width: `${(p.span / 7) * 100}%` }}>
                  <Chip it={p.item} onOpen={openChip} past={p.item.end <= today} onPointerDown={(e) => onChipDown(e, p.item)} className={cn(dragging === p.item.key && 'opacity-40')} />
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ day and week */

interface Drag { key: string; mode: 'move' | 'resize'; x: number; y: number; colW: number; days: number; mins: number; moved: boolean }

function TimeView({ days, today, now, items, onOpen, onNew, onDay, onMove }: {
  days: Date[]; today: Date; now: Date; items: Item[]
  onOpen(it: Item): void; onNew(s: Date, e: Date, allDay: boolean): void; onDay(d: Date): void; onMove(o: Occurrence, s: Date, e: Date): void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const cols = useRef<HTMLDivElement>(null)
  const n = days.length
  const first = days[0]!
  // opens at the morning, or an hour before now when today is in view
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const showsToday = days.some((d) => sameDay(d, today))
    const hour = showsToday ? Math.max(0, now.getHours() - 1.5) : 7.5
    el.scrollTop = hour * HOUR
    // only when the days change, not every minute
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey(first), n])

  const [sb, setSb] = useState(0)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setSb(el.offsetWidth - el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const allDay = items.filter((i) => i.kind === 'task' || inAllDayRow(i.occ))
  const timed = items.filter((i): i is Extract<Item, { kind: 'event' }> => i.kind === 'event' && !inAllDayRow(i.occ))
  const bars = lanes(allDay, first, n)
  const barLanes = bars.reduce((m, b) => Math.max(m, b.lane + 1), 0)

  const [sel, setSel] = useState<{ col: number; a: number; b: number } | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  dragRef.current = drag

  const at = (x: number, y: number) => {
    const r = cols.current!.getBoundingClientRect()
    const colW = r.width / n
    return { col: Math.min(n - 1, Math.max(0, Math.floor((x - r.left) / colW))), mins: Math.min(1440, Math.max(0, (y - r.top) / PX_MIN)), colW }
  }
  const snap = (m: number) => Math.round(m / SNAP) * SNAP

  // drawing a new event on empty time
  const onGridDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-event]')) return
    const p = at(e.clientX, e.clientY)
    const start = Math.floor(p.mins / 30) * 30
    setSel({ col: p.col, a: start, b: start + 60 })
    let movedDraw = false
    const move = (ev: PointerEvent) => {
      const q = at(ev.clientX, ev.clientY)
      if (!movedDraw && Math.abs(q.mins - p.mins) < 6) return
      movedDraw = true
      const lo = Math.min(Math.floor(p.mins / SNAP) * SNAP, Math.floor(q.mins / SNAP) * SNAP)
      const hi = Math.max(Math.ceil(p.mins / SNAP) * SNAP, Math.ceil(q.mins / SNAP) * SNAP)
      setSel({ col: p.col, a: lo, b: Math.max(lo + SNAP, hi) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setSel((s) => {
        if (s) {
          const d = days[s.col]!
          const mk = (m: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, m)
          // after this render: the dialog opens with the slot still drawn under it
          setTimeout(() => { onNew(mk(s.a), mk(s.b), false); setSel(null) }, 0)
        }
        return s
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // moving an event, or making it longer by its bottom edge
  const onEventDown = (e: ReactPointerEvent<HTMLElement>, it: Extract<Item, { kind: 'event' }>, mode: Drag['mode']) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const p = at(e.clientX, e.clientY)
    const d0: Drag = { key: it.key, mode, x: e.clientX, y: e.clientY, colW: p.colW, days: 0, mins: 0, moved: false }
    setDrag(d0)
    const move = (ev: PointerEvent) => {
      const cur = dragRef.current
      if (!cur) return
      const dx = ev.clientX - cur.x, dy = ev.clientY - cur.y
      if (!cur.moved && Math.hypot(dx, dy) < 5) return
      setDrag({ ...cur, moved: true, days: mode === 'move' ? Math.round(dx / cur.colW) : 0, mins: snap(dy / PX_MIN) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const cur = dragRef.current
      setDrag(null)
      if (!cur) return
      if (!cur.moved) { onOpen(it); return }
      if (cur.mode === 'move') {
        const s = new Date(addDays(it.start, cur.days).getTime() + cur.mins * 60_000)
        onMove(it.occ, s, new Date(s.getTime() + (it.end.getTime() - it.start.getTime())))
      } else {
        const end = new Date(Math.max(it.start.getTime() + SNAP * 60_000, it.end.getTime() + cur.mins * 60_000))
        onMove(it.occ, it.start, end)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const gutter = 'w-14 shrink-0'
  const nowMin = now.getHours() * 60 + now.getMinutes()
  return (
    <div className="flex min-h-0 flex-1 flex-col select-none" data-testid="calendar-time">
      {/* the days, and the row of all-day events and tasks */}
      <div className="flex border-b border-border">
        <div className={gutter} />
        <div className="min-w-0 flex-1">
          <div className="grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {days.map((d) => {
              const isToday = sameDay(d, today)
              return (
                <button key={dayKey(d)} type="button" onClick={() => onDay(d)} className="flex flex-col items-center gap-0.5 py-1.5 hover:bg-muted/50" aria-label={`Open ${d.toLocaleDateString('en-IN', { dateStyle: 'full' })}`}>
                  <span className={cn('text-[11px] font-medium uppercase tracking-wide', isToday ? 'text-[var(--app-calendar)]' : 'text-muted-foreground')}>{d.toLocaleDateString('en-IN', { weekday: 'short' })}</span>
                  <span className={cn('flex size-9 items-center justify-center rounded-full text-xl tabular-nums', isToday && 'font-semibold text-white')} style={isToday ? { background: 'var(--app-calendar)' } : undefined}>{d.getDate()}</span>
                </button>
              )
            })}
          </div>
          <div className="relative grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, height: Math.max(1, barLanes) * LANE + 6 }} data-testid="calendar-all-day-row">
            {days.map((d) => (
              <div key={dayKey(d)} className="border-l border-border first:border-l-0 hover:bg-muted/40" onClick={() => onNew(d, addDays(d, 1), true)} aria-hidden />
            ))}
            {bars.map((b) => (
              <div key={b.item.key} className="absolute px-0.5" style={{ top: 3 + b.lane * LANE, height: LANE - 2, left: `${(b.startCol / n) * 100}%`, width: `${(b.span / n) * 100}%` }}>
                <Chip it={b.item} onOpen={onOpen} past={b.item.end <= today} />
              </div>
            ))}
          </div>
        </div>
        {/* room for the scroll bar of the hours below, so the columns line up */}
        <div className="shrink-0" style={{ width: sb }} />
      </div>

      {/* the hours */}
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="calendar-hours">
        <div className="flex" style={{ height: 24 * HOUR }}>
          <div className={cn(gutter, 'relative')}>
            {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground" style={{ top: h * HOUR }}>{fmtTime(new Date(2000, 0, 1, h))}</span>
            ))}
          </div>
          <div
            ref={cols} className="relative grid min-w-0 flex-1 cursor-cell" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR - 1}px, var(--border) ${HOUR - 1}px, var(--border) ${HOUR}px)` }}
            onPointerDown={onGridDown} data-testid="calendar-grid"
          >
            {days.map((d, col) => {
              const dayEnd = addDays(d, 1)
              const segs = timed.filter((i) => i.start < dayEnd && i.end > d).map((i) => ({ it: i, start: i.start < d ? d : i.start, end: i.end > dayEnd ? dayEnd : i.end }))
              const placed = layoutDay(segs)
              return (
                <div key={dayKey(d)} className="relative border-l border-border first:border-l-0" data-col={col}>
                  {sameDay(d, today) && (
                    <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: nowMin * PX_MIN - 1 }} data-testid="calendar-now">
                      <span className="-ml-1.5 size-3 rounded-full bg-red-500" />
                      <span className="h-0.5 flex-1 bg-red-500" />
                    </div>
                  )}
                  {sel && sel.col === col && (
                    <div className="pointer-events-none absolute inset-x-1 z-10 rounded-md border-l-[3px] px-1.5 py-0.5 text-[11px] font-medium shadow-md" style={{ top: sel.a * PX_MIN, height: Math.max(SNAP, sel.b - sel.a) * PX_MIN - 2, ...eventPaint('') }}>
                      (No title)<div className="font-normal tabular-nums">{fmtRange(new Date(2000, 0, 1, 0, sel.a), new Date(2000, 0, 1, 0, sel.b))}</div>
                    </div>
                  )}
                  {placed.map(({ item: s, col: c, cols: cs }) => {
                    const it = s.it
                    const e = it.occ.event
                    const top = (s.start.getTime() - d.getTime()) / 60_000
                    const len = Math.max(SNAP, (s.end.getTime() - s.start.getTime()) / 60_000)
                    const dr = drag?.key === it.key && drag.moved ? drag : null
                    const h = Math.max(SNAP, len + (dr?.mode === 'resize' ? dr.mins : 0)) * PX_MIN - 2
                    const short = h < 34
                    return (
                      <div
                        key={it.key + dayKey(d)} data-event={e.id} data-testid="calendar-event" role="button" tabIndex={0} aria-label={`${e.title}, ${fmtRange(it.start, it.end)}`}
                        onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(it) } }}
                        onPointerDown={(ev) => onEventDown(ev, it, 'move')}
                        className={cn('absolute overflow-hidden rounded-md border-l-[3px] px-1.5 text-[11px] leading-tight outline-none ring-[var(--app-calendar)] focus-visible:ring-2',
                          dr ? 'z-30 cursor-grabbing shadow-lg' : 'cursor-pointer hover:z-20 hover:shadow-md', short ? 'py-0' : 'py-0.5')}
                        style={{
                          top: top * PX_MIN, height: h,
                          left: `calc(${(c / cs) * 100}% + 1px)`, width: `calc(${(1 / cs) * 100}% - ${cs > 1 ? 3 : 6}px)`,
                          transform: dr?.mode === 'move' ? `translate(${dr.days * dr.colW}px, ${dr.mins * PX_MIN}px)` : undefined,
                          ...eventPaint(e.color, { past: it.end <= now }),
                        }}
                      >
                        <div className={cn('truncate font-semibold', short && 'inline')}>{e.title}</div>
                        <div className={cn('truncate tabular-nums text-muted-foreground', short && 'ml-1 inline')}>{short ? fmtTime(it.start) : fmtRange(it.start, it.end)}</div>
                        {!short && h > 52 && e.location && <div className="flex items-center gap-0.5 truncate text-muted-foreground"><MapPin className="size-2.5 shrink-0" />{e.location}</div>}
                        <div aria-hidden className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize" onPointerDown={(ev) => onEventDown(ev, it, 'resize')} data-testid="calendar-event-resize" />
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ schedule */

function ScheduleView({ from, items, today, onOpen, onNew }: { from: Date; items: Item[]; today: Date; onOpen(it: Item): void; onNew(): void }) {
  const groups = useMemo(() => {
    const out: { day: Date; items: Item[] }[] = []
    for (let i = 0; i < SCHEDULE_DAYS; i++) {
      const d = addDays(from, i), e = addDays(d, 1)
      const on = items.filter((it) => it.start < e && it.end > d)
      if (on.length) out.push({ day: d, items: on })
    }
    return out
  }, [from, items])
  if (!groups.length) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Empty icon={CalendarDays} title="Nothing planned" description={`Nothing in the ${SCHEDULE_DAYS} days from ${from.toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}.`}
          action={<Button size="sm" onClick={onNew}><Plus /> New event</Button>} />
      </div>
    )
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-testid="calendar-schedule">
      {groups.map(({ day, items: list }) => {
        const isToday = sameDay(day, today)
        return (
          <div key={dayKey(day)} className="flex gap-2 border-b border-border px-2 py-2.5 last:border-b-0 sm:gap-4 sm:px-4">
            <div className="flex w-14 shrink-0 flex-col items-center pt-0.5 sm:w-24 sm:flex-row sm:items-start sm:gap-2">
              <span className={cn('flex size-8 items-center justify-center rounded-full text-lg tabular-nums', isToday && 'font-semibold text-white')} style={isToday ? { background: 'var(--app-calendar)' } : undefined}>{day.getDate()}</span>
              <span className="text-[10px] uppercase text-muted-foreground sm:pt-1.5 sm:text-[11px]">{day.toLocaleDateString('en-IN', { month: 'short', weekday: 'short' })}</span>
            </div>
            <ul className="grid min-w-0 flex-1 gap-0.5">
              {list.map((it) => {
                const ev = it.kind === 'event' ? it.occ.event : null
                const whole = it.kind === 'task' || (it.kind === 'event' && inAllDayRow(it.occ))
                return (
                  <li key={it.key}>
                    <button type="button" onClick={() => onOpen(it)} className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted sm:flex-nowrap" data-testid="calendar-schedule-item">
                      <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: ev ? eventColor(ev.color) : appColor('tasks') }} />
                      <span className="shrink-0 tabular-nums text-muted-foreground max-sm:text-xs sm:w-32">{whole ? (it.kind === 'task' ? 'Task due' : 'All day') : fmtRange(it.start < day ? day : it.start, it.end)}</span>
                      <span className={cn('min-w-0 truncate font-medium', it.kind === 'task' && it.done && 'line-through opacity-60')}>{ev ? ev.title : it.kind === 'task' ? it.task.Subject : ''}</span>
                      {ev?.location && <span className="hidden min-w-0 items-center gap-1 truncate text-xs text-muted-foreground sm:flex"><MapPin className="size-3 shrink-0" />{ev.location}</span>}
                      {ev?.repeat && <Repeat className="size-3 shrink-0 text-muted-foreground" aria-label="Repeats" />}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

