/**
 * PA Studio, first run (docs/plan/ai-first-restructure.md, phase 1): three questions, then Today. What kind of
 * business, what to help with first, which language. A fourth line asks whether the person also builds apps (the
 * builder is then shown open). Shown once on the computer, until answered or skipped; never on a paired phone.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { usePlatform } from '@/platform'
import { errMsg, useToast } from '../kit'
import { FOCUS, LANGUAGES, TYPES, saveBusiness, useBusiness, type BusinessType, type Focus, type Language } from './business'

function Choice({ on, onClick, children, testId, title }: { on: boolean; onClick(): void; children: React.ReactNode; testId: string; title?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      title={title}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        'rounded-lg border px-3 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
        on ? 'border-primary bg-primary/10 font-medium text-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

export function WelcomeSetup() {
  const profile = useBusiness()
  const device = usePlatform((s) => s.session?.device === true)
  const hasApps = usePlatform((s) => s.apps.length > 0)
  const { toast } = useToast()
  const [type, setType] = useState<BusinessType | ''>('')
  const [focus, setFocus] = useState<Focus[]>([])
  const [language, setLanguage] = useState<Language>('en')
  // someone who already made apps keeps the builder in view
  const [builds, setBuilds] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  if (!profile || profile.setupDone || device) return null
  const building = builds ?? hasApps

  const save = async (skip: boolean) => {
    setBusy(true)
    try {
      await saveBusiness(skip ? { setupDone: true, level: hasApps ? 'build' : 'ask' } : { type, focus, language, level: building ? 'build' : 'ask', setupDone: true })
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const flip = (f: Focus) => setFocus((x) => (x.includes(f) ? x.filter((y) => y !== f) : [...x, f]))

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) void save(true) }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" data-testid="welcome-setup" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="text-xl">Welcome to PA Studio</DialogTitle>
          <DialogDescription>Three quick questions, so Today shows what your business needs. You can change them later in Settings, under Your business.</DialogDescription>
        </DialogHeader>

        <section aria-labelledby="w-type" className="space-y-2">
          <h3 id="w-type" className="text-sm font-semibold">What is your business?</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {TYPES.map((t) => (
              <Choice key={t.id} testId={`welcome-type-${t.id}`} on={type === t.id} onClick={() => setType(type === t.id ? '' : t.id)}>
                <span className="block font-medium text-foreground">{t.label}</span>
                <span className="block text-xs text-muted-foreground">{t.hint}</span>
              </Choice>
            ))}
          </div>
        </section>

        <section aria-labelledby="w-focus" className="space-y-2">
          <h3 id="w-focus" className="text-sm font-semibold">What do you want help with first? <span className="font-normal text-muted-foreground">Pick any.</span></h3>
          <div className="flex flex-wrap gap-2">
            {FOCUS.map((f) => <Choice key={f.id} testId={`welcome-focus-${f.id}`} on={focus.includes(f.id)} onClick={() => flip(f.id)}>{f.label}</Choice>)}
          </div>
        </section>

        <section aria-labelledby="w-lang" className="space-y-2">
          <h3 id="w-lang" className="text-sm font-semibold">Which language should the assistant use?</h3>
          <div className="flex flex-wrap gap-2">
            {LANGUAGES.map((l) => (
              <Choice key={l.id} testId={`welcome-language-${l.id}`} on={language === l.id} onClick={() => setLanguage(l.id)} title={l.sample}>
                {l.label} <span className="ml-1 text-xs text-muted-foreground">"{l.sample}"</span>
              </Choice>
            ))}
          </div>
        </section>

        <label className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={building} onChange={(e) => setBuilds(e.target.checked)} data-testid="welcome-builds" />
          <span>
            <span className="block font-medium">I also want to build apps myself</span>
            <span className="block text-xs text-muted-foreground">Shows the builder (apps, lists, automations) in the menu. Without it the builder is one click away under Build.</span>
          </span>
        </label>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" disabled={busy} onClick={() => void save(true)} data-testid="welcome-skip">Skip for now</Button>
          <Button disabled={busy} onClick={() => void save(false)} data-testid="welcome-start">Start</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
