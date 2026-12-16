/**
 * The first-run answers, changeable later (assistant > Settings > Your business): the kind of business, what to help
 * with first, the language the assistant uses, and whether the builder is shown open (personal/business.ts).
 */
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { errMsg, useToast } from '../kit'
import { FOCUS, LANGUAGES, PROFILE_LIMITS, TYPES, saveBusiness, useBusiness, type BusinessProfile } from './business'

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

/** the person's own texts, sent to the assistant with every request (its CLAUDE.md): what each is for, and an example */
const TEXTS: { key: keyof typeof PROFILE_LIMITS; title: string; hint: string; example: string; rows: number }[] = [
  { key: 'about', title: 'About you', rows: 3, hint: 'Your name, how to address you, what you do yourself and what you leave to others.',
    example: 'I am Asha. Call me Asha ji. I handle the customers and the money; Ravi does the site visits.' },
  { key: 'story', title: 'Your business', rows: 6, hint: 'What you sell or do, where, your hours, prices, usual customers, payment terms and the words you use.',
    example: 'AC and fridge repair in Bhopal, 9 to 7, closed Sunday. Visit ₹300, gas refill ₹2,500. Most customers are homes and small cafes. Udhaar up to 30 days for regulars.' },
  { key: 'instructions', title: 'How the assistant should work', rows: 5, hint: 'Standing instructions, as you would tell a new assistant on the first day.',
    example: 'Answer in Hinglish. Keep it short. Amounts always in ₹. Never message a customer before 9 am. Ask me before giving any discount.' },
]

/**
 * What the assistant knows about the person, in their own words (Settings > Your business, and the assistant's
 * settings): sent with every request, like a CLAUDE.md. Each text saves on its own.
 */
export function AssistantProfile() {
  const p = useBusiness()
  const { toast } = useToast()
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  useEffect(() => { if (p) setDraft({ about: p.about, story: p.story, instructions: p.instructions }) }, [p])
  if (!p) return <p className="text-sm text-muted-foreground">Loading...</p>
  const save = async (key: keyof typeof PROFILE_LIMITS) => {
    setBusy(key)
    try { await saveBusiness({ [key]: (draft[key] ?? '').trim() }); toast('Saved. The assistant uses it from the next message.') } catch (e) { toast(errMsg(e), 'error') } finally { setBusy('') }
  }
  return (
    <div className="space-y-5 text-sm" data-testid="assistant-profile">
      <p className="text-xs text-muted-foreground">The assistant reads these with every message, so you never have to say them twice. Write them as you would talk.</p>
      {TEXTS.map((t) => {
        const v = draft[t.key] ?? ''
        const max = PROFILE_LIMITS[t.key]
        const changed = v.trim() !== p[t.key]
        return (
          <div key={t.key} className="space-y-1.5">
            <label htmlFor={`profile-${t.key}`} className="block font-medium">{t.title}</label>
            <p id={`profile-${t.key}-hint`} className="text-xs text-muted-foreground">{t.hint}</p>
            <Textarea id={`profile-${t.key}`} value={v} rows={t.rows} maxLength={max} placeholder={t.example} aria-describedby={`profile-${t.key}-hint`}
              onChange={(e) => setDraft((d) => ({ ...d, [t.key]: e.target.value }))} data-testid={`profile-${t.key}`} className="resize-y" />
            <div className="flex items-center justify-between gap-2">
              <span className={cn('text-[11px] tabular-nums', v.length > max * 0.9 ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground')}>{v.length} / {max}</span>
              <Button size="sm" variant={changed ? 'default' : 'outline'} disabled={!changed || !!busy} onClick={() => void save(t.key)} data-testid={`profile-${t.key}-save`}>
                {busy === t.key ? 'Saving...' : 'Save'}
              </Button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
