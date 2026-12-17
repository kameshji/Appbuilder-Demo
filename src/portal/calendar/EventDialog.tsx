/**
 * Adding or changing an event (the calendar page). Opened on an occurrence of a repeating event it shows that
 * occurrence's times; a change of time moves every occurrence by as much, as the note under Repeat says.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AlignLeft, Clock, MapPin, Palette, Repeat as RepeatIcon, Trash2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { EVENT_COLORS, PLACE_MAX, REPEATS, TEXT_MAX, TITLE_MAX, addDays, dayKey, parseDay, repeatText, startOfDay, type CalEvent, type EventColor, type Repeat } from '@/platform/calendar'
import { fieldSelect } from '../ScheduleFields'
import { COLOR_NAMES, eventColor, type EventChange } from './api'

/** what the dialog opens on: a new event (its suggested times) or an occurrence of one */
export type EditTarget =
  | { kind: 'new'; start: Date; end: Date; allDay: boolean }
  | { kind: 'edit'; event: CalEvent; start: Date; end: Date }

interface Draft {
  title: string; allDay: boolean; startDay: string; startTime: string; endDay: string; endTime: string
  repeat: Repeat; repeatUntil: string; location: string; description: string; color: EventColor
}
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
function draftOf(t: EditTarget): Draft {
  const allDay = t.kind === 'new' ? t.allDay : t.event.allDay
  // an all-day event ends at midnight after its last day: the form shows the last day
  const lastDay = allDay ? addDays(t.end, -1) : t.end
  const e = t.kind === 'edit' ? t.event : null
  return {
    title: e?.title === '(No title)' ? '' : e?.title ?? '', allDay, startDay: dayKey(t.start), startTime: hhmm(t.start), endDay: dayKey(lastDay), endTime: hhmm(t.end),
    repeat: e?.repeat ?? '', repeatUntil: e?.repeatUntil ?? '', location: e?.location ?? '', description: e?.description ?? '', color: e?.color ?? '',
  }
}
/** the draft's start and end as instants; null and a reason when they do not make an event */
function draftTimes(d: Pick<Draft, 'allDay' | 'startDay' | 'startTime' | 'endDay' | 'endTime'>): { start: Date; end: Date } | { problem: string } {
  const sd = parseDay(d.startDay), ed = parseDay(d.endDay)
  if (!sd || !ed) return { problem: 'Pick the days.' }
  if (d.allDay) {
    if (ed < sd) return { problem: 'The last day is before the first.' }
    return { start: sd, end: addDays(ed, 1) }
  }
  const at = (day: Date, t: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t)
    return m ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(m[1]), Number(m[2])) : null
  }
  const s = at(sd, d.startTime), e = at(ed, d.endTime)
  if (!s || !e) return { problem: 'Pick the times.' }
  if (e <= s) return { problem: 'The event has to end after it starts.' }
  return { start: s, end: e }
}

export function EventDialog({ target, onClose, onSave, onDelete }: {
  target: EditTarget | null
  onClose(): void
  /** for a change: the fields that changed, and the series' new start and end */
  onSave(change: EventChange): Promise<void>
  onDelete(which: 'one' | 'all'): Promise<void>
}) {
  const [d, setD] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const title = useRef<HTMLInputElement>(null)
  useEffect(() => { setD(target ? draftOf(target) : null); setAsking(false); setBusy(false) }, [target])
  const times = useMemo(() => (d ? draftTimes(d) : null), [d])
  if (!target || !d) return <Dialog open={false} />
  const set = (p: Partial<Draft>) => setD((x) => (x ? { ...x, ...p } : x))
  const editing = target.kind === 'edit'
  const series = editing && !!target.event.repeat

  const submit = async (ev?: FormEvent) => {
    ev?.preventDefault()
    if (!times || 'problem' in times) return
    let start = times.start, end = times.end
    if (target.kind === 'edit' && target.event.repeat) {
      // the form shows one occurrence: the series moves by as much as it did
      const s0 = new Date(target.event.start)
      if (d.allDay) {
        // whole days, whatever the clock does in between
        const days = Math.round((times.start.getTime() - startOfDay(target.start).getTime()) / 86_400_000)
        start = addDays(startOfDay(s0), days)
        end = addDays(start, Math.round((times.end.getTime() - times.start.getTime()) / 86_400_000))
      } else {
        start = new Date(s0.getTime() + (times.start.getTime() - target.start.getTime()))
        end = new Date(start.getTime() + (times.end.getTime() - times.start.getTime()))
      }
    }
    setBusy(true)
    try {
      await onSave({
        title: d.title.trim(), start: start.toISOString(), end: end.toISOString(), allDay: d.allDay, color: d.color, location: d.location.trim(), description: d.description,
        repeat: d.repeat, repeatUntil: d.repeat && d.repeatUntil ? d.repeatUntil : null,
      })
    } finally {
      setBusy(false)
    }
  }
  const remove = async (which: 'one' | 'all') => {
    setBusy(true)
    try { await onDelete(which) } finally { setBusy(false) }
  }
  const problem = times && 'problem' in times ? times.problem : null
  const startDate = parseDay(d.startDay) ?? new Date()

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="sm:max-w-lg" data-testid="calendar-event-dialog" onOpenAutoFocus={(e) => { e.preventDefault(); title.current?.focus() }}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle className="sr-only">{editing ? 'Change the event' : 'New event'}</DialogTitle>
            <DialogDescription className="sr-only">Title, time, repeat, place and notes of the event.</DialogDescription>
            <input
              ref={title} value={d.title} onChange={(e) => set({ title: e.target.value })} maxLength={TITLE_MAX} placeholder="Add title" aria-label="Title"
              data-testid="calendar-event-title"
              className="w-full border-0 border-b-2 border-border bg-transparent px-0 pb-1.5 text-xl font-medium outline-none placeholder:text-muted-foreground/70 focus:border-[var(--app-calendar)]"
            />
          </DialogHeader>

          <div className="grid gap-3 text-sm">
            <Row icon={Clock} label="When">
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Input type="date" value={d.startDay} aria-label="Starts on" className="h-8 w-[9.5rem]" data-testid="calendar-start-day"
                    onChange={(e) => {
                      // the end keeps its distance from the start
                      const ns = parseDay(e.target.value), os = parseDay(d.startDay), oe = parseDay(d.endDay)
                      set({ startDay: e.target.value, ...(ns && os && oe ? { endDay: dayKey(addDays(ns, Math.round((oe.getTime() - os.getTime()) / 86_400_000))) } : {}) })
                    }} />
                  {!d.allDay && <Input type="time" value={d.startTime} aria-label="Starts at" className="h-8 w-[7rem]" data-testid="calendar-start-time" onChange={(e) => {
                    const t = draftTimes(d)
                    const len = 'problem' in t ? 60 * 60_000 : t.end.getTime() - t.start.getTime()
                    const m = /^(\d{1,2}):(\d{2})$/.exec(e.target.value)
                    const sd = parseDay(d.startDay)
                    if (!m || !sd) { set({ startTime: e.target.value }); return }
                    const ns = new Date(sd.getFullYear(), sd.getMonth(), sd.getDate(), Number(m[1]), Number(m[2]))
                    const ne = new Date(ns.getTime() + len)
                    set({ startTime: e.target.value, endDay: dayKey(ne), endTime: hhmm(ne) })
                  }} />}
                  <span className="text-muted-foreground">to</span>
                  {!d.allDay && <Input type="time" value={d.endTime} aria-label="Ends at" className="h-8 w-[7rem]" data-testid="calendar-end-time" onChange={(e) => set({ endTime: e.target.value })} />}
                  <Input type="date" value={d.endDay} aria-label={d.allDay ? 'Last day' : 'Ends on'} className="h-8 w-[9.5rem]" data-testid="calendar-end-day" onChange={(e) => set({ endDay: e.target.value })} />
                </div>
                <label className="flex w-fit items-center gap-2 text-sm">
                  <Switch checked={d.allDay} onCheckedChange={(v) => set({ allDay: v, ...(v ? {} : d.startTime === '00:00' ? { startTime: '09:00', endTime: '10:00', endDay: d.startDay } : {}) })} data-testid="calendar-all-day" />
                  All day
                </label>
              </div>
            </Row>

            <Row icon={RepeatIcon} label="Repeat">
              <div className="flex flex-wrap items-center gap-2">
                <select className={cn(fieldSelect, 'w-fit')} value={d.repeat} onChange={(e) => set({ repeat: e.target.value as Repeat })} aria-label="Repeat" data-testid="calendar-repeat">
                  {REPEATS.map((r) => <option key={r} value={r}>{repeatText(r, startDate)}</option>)}
                </select>
                {d.repeat && (
                  <label className="flex items-center gap-2 text-muted-foreground">
                    until
                    <Input type="date" value={d.repeatUntil} min={d.startDay} onChange={(e) => set({ repeatUntil: e.target.value })} aria-label="Repeat until" className="h-8 w-[9.5rem]" />
                  </label>
                )}
                {series && <p className="w-full text-xs text-muted-foreground">Changes here apply to every time this event repeats.</p>}
              </div>
            </Row>

            <Row icon={MapPin} label="Place">
              <Input value={d.location} onChange={(e) => set({ location: e.target.value })} maxLength={PLACE_MAX} placeholder="Add a place or a meeting link" className="h-8" data-testid="calendar-location" />
            </Row>

            <Row icon={AlignLeft} label="Notes">
              <Textarea value={d.description} onChange={(e) => set({ description: e.target.value })} maxLength={TEXT_MAX} placeholder="Add notes" rows={3} className="min-h-[4.5rem] resize-y" />
            </Row>

            <Row icon={Palette} label="Colour">
              <div role="radiogroup" aria-label="Colour" className="flex flex-wrap items-center gap-1.5">
                {EVENT_COLORS.map((c) => (
                  <button
                    key={c || 'default'} type="button" role="radio" aria-checked={d.color === c} aria-label={COLOR_NAMES[c]} title={COLOR_NAMES[c]} onClick={() => set({ color: c })}
                    className={cn('size-5 rounded-full ring-offset-2 ring-offset-background transition-shadow', d.color === c ? 'ring-2 ring-foreground/60' : 'hover:ring-2 hover:ring-border')}
                    style={{ background: eventColor(c) }}
                  />
                ))}
              </div>
            </Row>
          </div>

          {problem && <p className="text-sm text-destructive" role="alert">{problem}</p>}

          <DialogFooter className="items-center gap-2 sm:justify-between">
            <div className="flex items-center gap-1">
              {editing && !asking && (
                <Button type="button" variant="ghost" size="sm" className="text-destructive" disabled={busy} data-testid="calendar-delete"
                  onClick={() => (series ? setAsking(true) : void remove('all'))}>
                  <Trash2 /> Delete
                </Button>
              )}
              {asking && (
                <span className="flex flex-wrap items-center gap-1 text-sm" data-testid="calendar-delete-which">
                  <span className="text-muted-foreground">Delete</span>
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void remove('one')}>Only this one</Button>
                  <Button type="button" variant="outline" size="sm" className="text-destructive" disabled={busy} onClick={() => void remove('all')}>Every time</Button>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button type="submit" size="sm" disabled={busy || !!problem} data-testid="calendar-save">Save</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Row({ icon: Icon, label, children }: { icon: React.ComponentType<{ className?: string }>; label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[1.25rem_1fr] items-start gap-3">
      <Icon className="mt-2 size-4 text-muted-foreground" aria-label={label} />
      <div className="min-w-0">{children}</div>
    </div>
  )
}
