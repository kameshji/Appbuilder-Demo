/**
 * The first-run answers, changeable later (assistant > Settings > Your business): the kind of business, what to help
 * with first, the language the assistant uses, and whether the builder is shown open (personal/business.ts).
 */
import { useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { errMsg, useToast } from '../kit'
import { FOCUS, LANGUAGES, TYPES, saveBusiness, useBusiness, type BusinessProfile } from './business'

const chip = (on: boolean) => cn('rounded-md border px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40', on ? 'border-primary bg-primary/10 font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground')

export function BusinessSettings() {
  const p = useBusiness()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  if (!p) return <p className="text-sm text-muted-foreground">Loading...</p>
  const save = async (change: Partial<BusinessProfile>) => {
    setBusy(true)
    try { await saveBusiness({ ...change, setupDone: true }) } catch (e) { toast(errMsg(e), 'error') } finally { setBusy(false) }
  }
  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="mb-1.5 font-medium">Kind of business</div>
        <div className="flex flex-wrap gap-1.5">
          {TYPES.map((t) => <button key={t.id} type="button" disabled={busy} className={chip(p.type === t.id)} aria-pressed={p.type === t.id} onClick={() => void save({ type: p.type === t.id ? '' : t.id })}>{t.label}</button>)}
        </div>
      </div>
      <div>
        <div className="mb-1.5 font-medium">Help with first</div>
        <div className="flex flex-wrap gap-1.5">
          {FOCUS.map((f) => {
            const on = p.focus.includes(f.id)
            return <button key={f.id} type="button" disabled={busy} className={chip(on)} aria-pressed={on} onClick={() => void save({ focus: on ? p.focus.filter((x) => x !== f.id) : [...p.focus, f.id] })}>{f.label}</button>
          })}
        </div>
      </div>
      <div>
        <div className="mb-1.5 font-medium">The assistant answers in</div>
        <div className="flex flex-wrap gap-1.5">
          {LANGUAGES.map((l) => <button key={l.id} type="button" disabled={busy} className={chip(p.language === l.id)} aria-pressed={p.language === l.id} onClick={() => void save({ language: l.id })}>{l.label}</button>)}
        </div>
      </div>
      <label className="flex items-center gap-3">
        <span className="flex-1"><span className="block font-medium">Show the builder</span><span className="block text-xs text-muted-foreground">Apps, lists, automations and the rest of Build, open in the menu and on Today.</span></span>
        <Switch checked={p.level === 'build'} disabled={busy} onCheckedChange={(v) => void save({ level: v ? 'build' : 'ask' })} data-testid="business-level" />
      </label>
    </div>
  )
}
