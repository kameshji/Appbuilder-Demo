/** The Today page's card of today's events, from the calendar (hidden when the day has none). */
import { useEffect, useState } from 'react'
import { CalendarDays, MapPin, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { addDays, inAllDayRow, occurrences, startOfDay, type CalEvent, type Occurrence } from '@/platform/calendar'
import { appColor } from '../personal/appColors'
import { eventColor, listEvents } from './api'

export interface TodayLine { occ: Occurrence; when: string; state: 'past' | 'now' | 'later' }

/** today's occurrences, all-day ones first, each with its time and whether it is over, on now or still to come */
export function todaysEvents(events: CalEvent[], now: Date): TodayLine[] {
  const from = startOfDay(now), to = addDays(from, 1)
  const t = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
  return occurrences(events, from, to).map((o) => ({
    occ: o,
    when: inAllDayRow(o) ? 'All day' : `${o.start < from ? 'Until' : t(o.start)}${o.start < from ? ` ${t(o.end)}` : ` – ${o.end > to ? 'tomorrow' : t(o.end)}`}`,
    state: inAllDayRow(o) ? 'now' : o.end <= now ? 'past' : o.start <= now ? 'now' : 'later',
  }))
}

export function TodayEvents() {
  const [lines, setLines] = useState<TodayLine[] | null>(null)
  useEffect(() => {
    let live = true
    const read = () => {
      const now = new Date(), from = startOfDay(now)
      listEvents(from, addDays(from, 1)).then((l) => { if (live) setLines(todaysEvents(l, new Date())) }, () => { if (live) setLines([]) })
    }
    read()
    // what is on now moves along through the day
    const timer = setInterval(read, 5 * 60_000)
    return () => { live = false; clearInterval(timer) }
  }, [])
  if (!lines?.length) return null
  const left = lines.filter((l) => l.state !== 'past').length
  return (
    <section aria-label="Today's calendar" className="mt-9" data-testid="today-events">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><CalendarDays className="size-4" style={{ color: appColor('calendar') }} aria-hidden /> Today's calendar</h2>
        <span className="text-xs text-muted-foreground">{left === 0 ? 'All done for today' : `${left} to go`}</span>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={() => { location.hash = '#u-calendar' }}>Calendar</Button>
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {lines.map(({ occ, when, state }) => (
          <li key={occ.key} className={cn('flex items-center gap-3 px-3 py-2 text-sm', state === 'past' && 'text-muted-foreground')} data-testid="today-event" data-state={state}>
            <span aria-hidden className="h-5 w-1 shrink-0 rounded-full" style={{ background: eventColor(occ.event.color), opacity: state === 'past' ? 0.4 : 1 }} />
            <span className={cn('w-36 shrink-0 tabular-nums text-xs max-sm:w-24', state === 'past' ? '' : 'text-muted-foreground')}>{when}</span>
            <span className={cn('min-w-0 flex-1 truncate', state !== 'past' && 'font-medium', state === 'past' && 'line-through decoration-muted-foreground/40')}>{occ.event.title}</span>
            {occ.event.location && <span className="hidden min-w-0 max-w-[30%] items-center gap-1 truncate text-xs text-muted-foreground sm:flex"><MapPin className="size-3 shrink-0" />{occ.event.location}</span>}
            {occ.event.repeat && <Repeat className="size-3 shrink-0 text-muted-foreground" aria-label="Repeats" />}
            {state === 'now' && !inAllDayRow(occ) && <span className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold text-white" style={{ background: 'var(--app-calendar)' }}>Now</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}
