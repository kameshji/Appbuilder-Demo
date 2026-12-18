/**
 * "Getting started" on Today (docs/plan/pa-onboarding-smb.md, phase A): the first steps after the setup, each ticked
 * when it is really done (read from the business, the assistant, the phone and the backups, not clicked away), each
 * one link. Put away, or finished, it does not come back (the profile's guideDone). Computer only.
 */
import { useEffect, useState } from 'react'
import { Check, ChevronRight, Rocket } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { idCall } from '../identityApi'
import { fetchBackupHealth } from '../backupApi'
import { biz } from '../business/api'
import { appColor } from './appColors'
import { saveBusiness } from './business'

export interface GuideStep { id: string; title: string; text: string; href: string; done: boolean }

/** the steps for what is known; a step whose answer could not be read counts as not done */
export function guideSteps(k: {
  counts: { bills: number; payments: number; customers: number; suppliers: number; staff: number; pay: number } | null
  model: boolean | null; phone: boolean | null; backup: boolean | null
}): GuideStep[] {
  const c = k.counts
  const steps: GuideStep[] = [
    { id: 'bill', title: 'Make your first bill', text: 'Then print it or send it on WhatsApp.', href: '#u-business?tab=bills&new=1', done: !!c && c.bills > 0 },
    { id: 'payment', title: 'Note money you received', text: 'Press "due" next to a bill.', href: '#u-business?tab=bills', done: !!c && c.payments > 0 },
    { id: 'customers', title: 'Add your customers', text: 'Name and phone, to send bills and reminders.', href: '#u-business?tab=people', done: !!c && c.customers > 0 },
    { id: 'suppliers', title: 'Add a supplier', text: 'To see who sells to you cheaper.', href: '#u-business?tab=people', done: !!c && c.suppliers > 0 },
  ]
  if (c && c.staff > 0) steps.push({ id: 'pay', title: 'Pay your staff once', text: 'Each pay goes into your books.', href: '#u-business?tab=staff', done: c.pay > 0 })
  steps.push(
    { id: 'assistant', title: 'Set up the assistant', text: 'Choose a model: on this computer, PA Studio AI or your own key.', href: '#u-assistant', done: k.model === true },
    { id: 'phone', title: 'Link your phone', text: 'Bills and tasks in your pocket.', href: '#u-phonesync', done: k.phone === true },
    { id: 'backup', title: 'Make a backup', text: 'Choose where copies of your data are kept.', href: '#settings-backups', done: k.backup === true },
  )
  return steps
}

export function GettingStarted() {
  const [steps, setSteps] = useState<GuideStep[] | null>(null)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    let live = true
    const soft = <T,>(p: Promise<T>) => p.catch(() => null)
    Promise.all([
      soft(biz.state()),
      soft(idCall<{ settings: { models: { small: { id: string } } } }>('GET', '/assistant')),
      soft(idCall<{ devices: unknown[] }>('GET', '/devices')),
      soft(fetchBackupHealth()),
    ]).then(([s, a, d, b]) => {
      if (!live) return
      setSteps(guideSteps({ counts: s?.counts ?? null, model: a ? !!a.settings.models.small.id : null, phone: d ? d.devices.length > 0 : null, backup: b ? !!b.lastOk : null }))
    })
    return () => { live = false }
  }, [])
  if (!steps || hidden) return null
  const done = steps.filter((s) => s.done).length
  const all = done === steps.length
  const putAway = () => { setHidden(true); void saveBusiness({ guideDone: true }).catch(() => setHidden(false)) }
  const color = appColor('business')
  return (
    <section aria-label="Getting started" data-testid="today-guide" className="rounded-2xl border p-4" style={{ borderColor: `color-mix(in oklab, ${color} 28%, var(--border))`, background: `color-mix(in oklab, ${color} 6%, var(--card))` }}>
      <div className="mb-2 flex items-center gap-2 text-sm">
        <Rocket className="size-4" style={{ color }} aria-hidden />
        <span className="font-medium">{all ? 'You are all set' : 'Getting started'}</span>
        <span className="text-muted-foreground" data-testid="today-guide-count">{done} of {steps.length} done</span>
        <Button variant="ghost" size="sm" className="ml-auto h-7 text-muted-foreground" onClick={putAway} data-testid="today-guide-hide">{all ? 'Close' : 'Hide'}</Button>
      </div>
      <div className="mb-3 h-1 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full rounded-full transition-[width]" style={{ width: `${(done / steps.length) * 100}%`, background: color }} /></div>
      <ul className="grid gap-0.5 sm:grid-cols-2 sm:gap-x-4">
        {steps.map((s) => (
          <li key={s.id}>
            <a href={s.href} data-testid={`today-guide-${s.id}`} data-done={s.done || undefined}
              className="flex items-start gap-2.5 rounded-md px-1.5 py-1.5 text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/40">
              <span className={cn('mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border', s.done ? 'border-transparent text-white' : 'border-muted-foreground/40')} style={s.done ? { background: color } : undefined} aria-hidden>
                {s.done && <Check className="size-3" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn('block', s.done && 'text-muted-foreground line-through decoration-muted-foreground/40')}>{s.title}</span>
                {!s.done && <span className="block text-xs text-muted-foreground">{s.text}</span>}
              </span>
              {!s.done && <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
