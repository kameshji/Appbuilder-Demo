/** The Today page's calendar card: what is left of today, or the next thing coming this week. */
import { useEffect, useState } from 'react'
import { CalendarDays, MapPin, Plus } from 'lucide-react'
import { addDays, inAllDayRow, occurrences, sameDay, startOfDay, type CalEvent, type Occurrence } from '@/platform/calendar'
import { appColor } from '../personal/appColors'
import { eventColor, listEvents } from './api'

export interface TodayLine { occ: Occurrence; when: string; state: 'past' | 'now' | 'later' }

const t = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })

/** today's occurrences, all-day ones first, each with its time and whether it is over, on now or still to come */
export function todaysEvents(events: CalEvent[], now: Date): TodayLine[] {
  const from = startOfDay(now), to = addDays(from, 1)
  return occurrences(events, from, to).map((o) => ({
    occ: o,
    when: inAllDayRow(o) ? 'All day' : `${o.start < from ? 'Until' : t(o.start)}${o.start < from ? ` ${t(o.end)}` : ` – ${o.end > to ? 'tomorrow' : t(o.end)}`}`,
    state: inAllDayRow(o) ? 'now' : o.end <= now ? 'past' : o.start <= now ? 'now' : 'later',
  }))
}

/** what the card shows: today's events still to come (or on now), else the first one of the next seven days */
export function comingUp(events: CalEvent[], now: Date): { today: TodayLine[]; next: Occurrence | null } {
  const today = todaysEvents(events, now).filter((l) => l.state !== 'past')
  if (today.length) return { today, next: null }
  const from = addDays(startOfDay(now), 1)
  return { today: [], next: occurrences(events, from, addDays(from, 7))[0] ?? null }
}

function dayWord(d: Date, now: Date): string {
  return sameDay(d, addDays(now, 1)) ? 'Tomorrow' : d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })
}

const rowBtn = 'flex w-full min-w-0 items-center gap-2.5 rounded-md text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/40'

export function CalendarCard() {
  const [events, setEvents] = useState<CalEvent[] | null>(null)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let live = true
    const read = () => {
      const from = startOfDay(new Date())
      listEvents(from, addDays(from, 8)).then((l) => { if (live) { setEvents(l); setNow(new Date()) } }, () => { if (live) setEvents([]) })
    }
    read()
    // what is on now moves along through the day
    const timer = setInterval(read, 5 * 60_000)
    return () => { live = false; clearInterval(timer) }
  }, [])
  const { today, next } = events ? comingUp(events, now) : { today: [], next: null }
  const open = () => { location.hash = '#u-calendar' }
  return (
    <section aria-label="Calendar" data-testid="today-events" className="flex min-h-[140px] flex-col rounded-2xl border border-border bg-card p-4">
      <button type="button" onClick={open} className="mb-3 flex items-center gap-2 self-start rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40">
        <CalendarDays className="size-4" style={{ color: appColor('calendar') }} aria-hidden />
        {today.length ? 'Still on today' : 'Next on your calendar'}
      </button>
      {events === null ? null : today.length ? (
        <ul className="space-y-1">
          {today.slice(0, 3).map(({ occ, when, state }) => (
            <li key={occ.key} data-testid="today-event" data-state={state}>
              <button type="button" onClick={open} className={rowBtn}>
                <span aria-hidden className="h-8 w-1 shrink-0 rounded-full" style={{ background: eventColor(occ.event.color) }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{occ.event.title}</span>
                  <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                    <span className="shrink-0 tabular-nums">{when}</span>
                    {occ.event.location && <><MapPin className="ml-1.5 size-3 shrink-0" aria-hidden /><span className="truncate">{occ.event.location}</span></>}
                  </span>
                </span>
                {state === 'now' && !inAllDayRow(occ) && <span className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold text-white" style={{ background: 'var(--app-calendar)' }}>Now</span>}
              </button>
            </li>
          ))}
          {today.length > 3 && <li className="pl-3.5 text-xs text-muted-foreground">and {today.length - 3} more</li>}
        </ul>
      ) : next ? (
        <button type="button" onClick={open} className={rowBtn} data-testid="today-event-next">
          <span aria-hidden className="h-10 w-1 shrink-0 rounded-full" style={{ background: eventColor(next.event.color) }} />
          <span className="min-w-0">
            <span className="block truncate text-lg font-medium leading-tight">{next.event.title}</span>
            <span className="block truncate text-xs text-muted-foreground">{dayWord(next.start, now)}{inAllDayRow(next) ? '' : `, ${t(next.start)}`}{next.event.location ? `, ${next.event.location}` : ''}</span>
          </span>
        </button>
      ) : (
        <div className="flex flex-1 flex-col items-start justify-between gap-3">
          <p className="text-sm text-muted-foreground">Nothing planned for the next seven days.</p>
          <button type="button" onClick={open} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40">
            <Plus className="size-4" aria-hidden /> Add an event
          </button>
        </div>
      )}
    </section>
  )
}
