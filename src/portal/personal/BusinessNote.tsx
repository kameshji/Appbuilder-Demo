/**
 * One short note on Today about the business, at the moments that matter (docs/plan/pa-onboarding-smb.md, phase C):
 * the second day (send a reminder), the end of the first week (how it went), the end of a month (make the monthly
 * bills, count the stock, pay the staff) and stock running low. One at a time; put away, that note does not come back.
 */
import { useEffect, useState } from 'react'
import { ChevronRight, Lightbulb, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { biz, inr } from '../business/api'

export interface BizNote { key: string; title: string; text: string; href: string; action: string }

const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long' })
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** the note for today, or null; today: YYYY-MM-DD */
export function businessNote(k: {
  today: string; startedOn: string | null; bills: number; staff: number
  owedCount: number; toCome: number; dueMonthly: number; low: string[]; weekSales: number
}): BizNote | null {
  if (!k.startedOn) return null
  const days = Math.round((Date.parse(`${k.today}T00:00:00Z`) - Date.parse(`${k.startedOn}T00:00:00Z`)) / 864e5)
  const dom = Number(k.today.slice(8, 10))
  const month = k.today.slice(0, 7)
  if (k.dueMonthly > 0 && (dom >= 25 || dom <= 5)) {
    const forMonth = dom <= 5 ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7) : month
    return { key: `monthly-${forMonth}`, title: 'Monthly bills', text: `${plural(k.dueMonthly, 'monthly bill')} to make for ${monthName(forMonth)}. Check the quantities, then make them all at once.`, href: '#u-business?tab=bills&monthly=1', action: 'Make them' }
  }
  if (k.low.length) return { key: `low-${k.today}`, title: 'Running low', text: `${k.low.slice(0, 3).join(', ')}${k.low.length > 3 ? ` and ${k.low.length - 3} more` : ''}: time to order.`, href: '#u-business?tab=items', action: 'See stock' }
  if (dom >= 28 && (k.bills > 0 || k.staff > 0)) {
    return { key: `month-${month}`, title: `End of ${monthName(month)}`, text: [k.staff ? 'pay your staff' : '', 'count your stock', k.owedCount ? `remind ${plural(k.owedCount, 'customer')} who owe ${inr(k.toCome)}` : ''].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase()) + '.', href: '#u-business?tab=summary', action: 'Open Business' }
  }
  if (days >= 7 && days < 14 && k.bills > 0) {
    return { key: 'week-1', title: 'Your first week', text: `${inr(k.weekSales)} in sales this week.${k.toCome ? ` ${inr(k.toCome)} is still to come in.` : ' Everyone has paid.'}`, href: '#u-business?tab=summary', action: 'See the summary' }
  }
  if (days >= 1 && days < 7 && k.owedCount > 0) {
    return { key: 'day-2', title: 'Money to come in', text: `${plural(k.owedCount, 'customer')} owe you ${inr(k.toCome)}. A polite WhatsApp reminder is one tap from the summary.`, href: '#u-business?tab=summary', action: 'Send reminders' }
  }
  return null
}

const HIDDEN = 'pa.notes.hidden'
const hidden = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN) ?? '[]') as string[] } catch { return [] } }

export function BusinessNote() {
  const [note, setNote] = useState<BizNote | null>(null)
  useEffect(() => {
    let live = true
    const today = new Date().toLocaleDateString('en-CA')
    const weekAgo = new Date(Date.now() - 6 * 864e5).toLocaleDateString('en-CA')
    Promise.all([biz.state(), biz.summary(), biz.summary(weekAgo, today), biz.repeats(today.slice(0, 7)), biz.stock()]).then(([s, sum, week, due, stock]) => {
      if (!live) return
      const n = businessNote({ today, startedOn: s.startedOn, bills: s.counts.bills, staff: s.counts.staff, owedCount: sum.owedBy.length, toCome: sum.toCome, dueMonthly: due.length, low: stock.filter((x) => x.low).map((x) => x.name), weekSales: week.sales })
      setNote(n && !hidden().includes(n.key) ? n : null)
    }).catch(() => { /* no note when the business cannot be read */ })
    return () => { live = false }
  }, [])
  if (!note) return null
  const hide = () => {
    try { localStorage.setItem(HIDDEN, JSON.stringify([...hidden(), note.key].slice(-50))) } catch { /* the note goes for this visit */ }
    setNote(null)
  }
  return (
    <section className="flex items-start gap-3 rounded-2xl border border-border bg-card px-4 py-3" data-testid="today-biz-note" data-note={note.key}>
      <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-medium">{note.title}</div>
        <div className="text-muted-foreground">{note.text}</div>
      </div>
      <Button asChild size="sm" variant="outline"><a href={note.href} data-testid="today-biz-note-go">{note.action} <ChevronRight /></a></Button>
      <Button variant="ghost" size="icon" className="size-8" aria-label="Put this note away" onClick={hide} data-testid="today-biz-note-hide"><X /></Button>
    </section>
  )
}
