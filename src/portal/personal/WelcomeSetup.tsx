/**
 * PA Studio, first run (docs/plan/pa-onboarding-smb.md, phase A): a few short screens, one subject each, every one
 * skippable, then "Make your first bill".
 *   1. you: the assistant's language, what to help with first, the builder
 *   2. business: name, kind, address and State, phone, UPI ID and logo (printed on every bill)
 *   3. sell: the starter products and services of that kind, with prices; more of their own
 *   4. GST: registered or not (only with the business details: the registration is the same record)
 *   5. money today: cash, bank, who owes you, whom you owe (opening balances in the books)
 *   6. staff: who works with you and their pay
 * Nothing is saved until Finish; a part that saved is not sent again when Finish is pressed after an error.
 * Shown once on the computer, until finished or skipped; never on a paired phone.
 */
import { useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { usePlatform } from '@/platform'
import { INDIA_STATES } from '@/platform/system-tables'
import { starterFor } from '@/platform/business-starter'
import { errMsg, useToast } from '../kit'
import { fieldSelect } from '../ScheduleFields'
import { biz } from '../business/api'
import { FOCUS, LANGUAGES, TYPES, askAssistant, saveBusiness, useBusiness, type BusinessType, type Focus, type Language } from './business'

function Choice({ on, onClick, children, testId, title }: { on: boolean; onClick(): void; children: ReactNode; testId: string; title?: string }) {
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

function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('grid gap-1 text-sm', className)}>
      <span className="font-medium">{label}{hint && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{hint}</span>}</span>
      {children}
    </label>
  )
}

const money = (v: string) => v.replace(/[^\d.]/g, '')
const STEPS = ['you', 'business', 'sell', 'gst', 'money', 'staff'] as const
type Step = (typeof STEPS)[number] | 'done'
const TITLES: Record<Step, { title: string; text: string }> = {
  you: { title: 'Welcome to PA Studio', text: 'A few short questions so PA Studio fits your business. Skip anything; change it later in Settings, under Your business.' },
  business: { title: 'Your business', text: 'Printed on every bill you make.' },
  sell: { title: 'What do you sell?', text: 'Take off what you don\'t sell, add a price if you like, and add your own.' },
  gst: { title: 'GST', text: 'With a GSTIN, your sales become GST tax invoices. Without one, they are plain bills.' },
  money: { title: 'Money today', text: 'Where you stand today, so "who owes you" is right from day one. Leave out what you don\'t know.' },
  staff: { title: 'Anyone working with you?', text: 'Their pay is then due each month on the Business page.' },
  done: { title: 'You are set up', text: 'Make your first bill now: print it, save it as a PDF or send it on WhatsApp.' },
}
interface Due { name: string; amount: string }
interface StaffRow { name: string; payType: 'monthly' | 'daily'; amount: string }
const LOGO_MAX = 200_000

export function WelcomeSetup() {
  const profile = useBusiness()
  const device = usePlatform((s) => s.session?.device === true)
  const hasApps = usePlatform((s) => s.apps.length > 0)
  const { toast } = useToast()
  const [step, setStep] = useState<Step>('you')
  const [skipped, setSkipped] = useState<Set<Step>>(new Set())
  const [busy, setBusy] = useState(false)
  // step 1
  const [language, setLanguage] = useState<Language>('en')
  const [focus, setFocus] = useState<Focus[]>([])
  const [builds, setBuilds] = useState<boolean | null>(null)
  // step 2
  const [type, setType] = useState<BusinessType | ''>('')
  const [biz1, setBiz1] = useState({ name: '', address: '', stateCode: '', phone: '', upiId: '', logo: '' })
  // step 3: the starter items of the kind, all ticked; prices typed next to them
  const [off, setOff] = useState<string[]>([])
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [own, setOwn] = useState('')
  // step 4
  const [gst, setGst] = useState({ registered: false, gstin: '', regType: 'regular' as 'regular' | 'composition', category: 'other', from: '' })
  // step 5
  const [cash, setCash] = useState('')
  const [bank, setBank] = useState('')
  const [owedBy, setOwedBy] = useState<Due[]>([{ name: '', amount: '' }])
  const [owedTo, setOwedTo] = useState<Due[]>([{ name: '', amount: '' }])
  // step 6
  const [staff, setStaff] = useState<StaffRow[]>([{ name: '', payType: 'monthly', amount: '' }])
  // what Finish saved already (a second Finish after an error sends only the rest)
  const saved = useRef(new Set<string>())
  const [finished, setFinished] = useState(false)

  if (!profile || device || (profile.setupDone && !finished)) return null
  const building = builds ?? hasApps
  const hasBusiness = !skipped.has('business') && biz1.name.trim() !== ''
  // GST lives with the business details: without a name there is nothing to register
  const order = STEPS.filter((s) => s !== 'gst' || hasBusiness)
  const at = step === 'done' ? order.length : order.indexOf(step)
  const go = (d: 1 | -1) => setStep(order[at + d] ?? (d === 1 ? 'done' : 'you'))

  const skipAll = async () => {
    setBusy(true)
    try { await saveBusiness({ setupDone: true, level: hasApps ? 'build' : 'ask' }) } catch (e) { toast(errMsg(e), 'error') } finally { setBusy(false) }
  }
  /** another way in: a sample shop to look around in, or the assistant asking about the business in a chat */
  const other = async (how: 'sample' | 'assistant') => {
    setBusy(true)
    try {
      if (how === 'sample') await biz.addSample()
      await saveBusiness({ ...(how === 'sample' ? { type: 'shop' as const } : {}), focus, language, level: building ? 'build' : 'ask', setupDone: true })
      if (how === 'sample') location.hash = '#u-business'
      else askAssistant('Help me set up my business in PA Studio. Ask me about it a few questions at a time (name and place, what I sell and at what price, staff, cash and bank today, who owes me and whom I owe), then set it up.')
    } catch (e) { toast(errMsg(e), 'error') } finally { setBusy(false) }
  }
  const once = async (key: string, fn: () => Promise<unknown>) => {
    if (saved.current.has(key)) return
    await fn()
    saved.current.add(key)
  }
  const finish = async (skipping: Step | null) => {
    setBusy(true)
    try {
      const kept = (s: Step) => s !== skipping && !skipped.has(s)
      if (hasBusiness) {
        const reg = kept('gst') && gst.registered
        await once('business', () => biz.start({
          legalName: biz1.name.trim(), address: biz1.address.trim(), phone: biz1.phone.trim(),
          stateCode: (reg ? gst.gstin.trim().slice(0, 2) : '') || biz1.stateCode,
          regType: reg ? gst.regType : 'unregistered', gstin: reg ? gst.gstin.trim().toUpperCase() : '',
          ...(reg && gst.regType === 'composition' ? { composition: { category: gst.category, from: gst.from } } : {}),
        }))
        if (biz1.upiId.trim() || biz1.logo) await once('extra', () => biz.extra({ upiId: biz1.upiId.trim(), logo: biz1.logo }))
      }
      if (kept('sell')) {
        const picked = [
          ...starterFor(type).filter((i) => !off.includes(i.name)).map((i) => ({ ...i, price: prices[i.name] || undefined })),
          ...own.split(',').map((n) => n.trim()).filter(Boolean).map((name) => ({ name, kind: 'goods' as const })),
        ]
        if (picked.length) await once('items', () => biz.addStarter(picked))
      }
      if (kept('money')) {
        const dues = (xs: Due[]) => xs.filter((d) => d.name.trim() && Number(d.amount) > 0).map((d) => ({ name: d.name.trim(), amount: d.amount }))
        const o = { cash: Number(cash) > 0 ? cash : undefined, bank: Number(bank) > 0 ? bank : undefined, owedBy: dues(owedBy), owedTo: dues(owedTo) }
        if (o.cash || o.bank || o.owedBy.length || o.owedTo.length) await once('opening', () => biz.opening(o))
      }
      if (kept('staff')) {
        for (const [i, s] of staff.entries()) {
          if (s.name.trim()) await once(`staff-${i}`, () => biz.saveStaff(null, { name: s.name.trim(), payType: s.payType, payRate: s.amount || '0' }))
        }
      }
      await once('profile', () => saveBusiness({ type: kept('business') ? type : '', focus, language, level: building ? 'build' : 'ask', setupDone: true }))
      setFinished(true)
      setStep('done')
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const next = () => {
    if (step === 'business' && biz1.name.trim() && (!biz1.address.trim() || !biz1.stateCode)) { toast('Add the address and the State too: they are printed on your bills.', 'error'); return }
    if (step === 'gst' && gst.registered && !/^\d{2}[A-Z0-9]{13}$/i.test(gst.gstin.trim())) { toast('A GSTIN has 15 letters and numbers, starting with your State code.', 'error'); return }
    if (step === 'gst' && gst.registered && gst.regType === 'composition' && !gst.from) { toast('Add the date the composition scheme started for you.', 'error'); return }
    setSkipped((x) => { const y = new Set(x); y.delete(step); return y })
    if (at === order.length - 1) void finish(null)
    else go(1)
  }
  const skip = () => {
    setSkipped((x) => new Set(x).add(step))
    if (at === order.length - 1) void finish(step)
    else setStep(order[at + 1])
  }
  const pickLogo = (f: File | undefined) => {
    if (!f) return
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { toast('The logo is a PNG, JPEG or WebP picture.', 'error'); return }
    if (f.size > LOGO_MAX) { toast('The logo is at most 200 KB. Use a smaller picture.', 'error'); return }
    const r = new FileReader()
    r.onload = () => setBiz1((b) => ({ ...b, logo: String(r.result) }))
    r.readAsDataURL(f)
  }
  const close = () => { setFinished(false) }
  const t = TITLES[step]

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) { if (step === 'done') close(); else void skipAll() } }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" data-testid="welcome-setup" data-step={step} showCloseButton={false}>
        <DialogHeader>
          {step !== 'done' && (
            <div className="mb-1 flex items-center gap-3">
              <div className="flex flex-1 gap-1" aria-label={`Step ${at + 1} of ${order.length}`} role="progressbar" aria-valuemin={1} aria-valuemax={order.length} aria-valuenow={at + 1}>
                {order.map((s, i) => <span key={s} className={cn('h-1 flex-1 rounded-full', i <= at ? 'bg-primary' : 'bg-muted')} />)}
              </div>
              <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={busy} onClick={() => void skipAll()} data-testid="welcome-skip">Skip setup</Button>
            </div>
          )}
          <DialogTitle className="text-xl">{t.title}</DialogTitle>
          <DialogDescription>{t.text}</DialogDescription>
        </DialogHeader>

        {step === 'you' && (
          <div className="grid gap-5">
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
            <section aria-labelledby="w-focus" className="space-y-2">
              <h3 id="w-focus" className="text-sm font-semibold">What do you want help with first? <span className="font-normal text-muted-foreground">Pick any.</span></h3>
              <div className="flex flex-wrap gap-2">
                {FOCUS.map((f) => <Choice key={f.id} testId={`welcome-focus-${f.id}`} on={focus.includes(f.id)} onClick={() => setFocus((x) => (x.includes(f.id) ? x.filter((y) => y !== f.id) : [...x, f.id]))}>{f.label}</Choice>)}
              </div>
            </section>
            <label className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 p-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={building} onChange={(e) => setBuilds(e.target.checked)} data-testid="welcome-builds" />
              <span>
                <span className="block font-medium">I also want to build apps myself</span>
                <span className="block text-xs text-muted-foreground">Shows the builder (apps, lists, automations) in the menu. Without it the builder is one click away under Build.</span>
              </span>
            </label>
            <p className="text-xs text-muted-foreground" data-testid="welcome-other">
              Rather not fill in screens?{' '}
              <button type="button" disabled={busy} className="underline underline-offset-2 hover:text-foreground" onClick={() => void other('assistant')} data-testid="welcome-assistant">Tell the assistant about your business</button>
              {' '}or{' '}
              <button type="button" disabled={busy} className="underline underline-offset-2 hover:text-foreground" onClick={() => void other('sample')} data-testid="welcome-sample">look around a sample shop first</button>.
            </p>
          </div>
        )}

        {step === 'business' && (
          <div className="grid gap-4" data-testid="welcome-business">
            <Field label="Business name"><Input value={biz1.name} onChange={(e) => setBiz1({ ...biz1, name: e.target.value })} maxLength={200} placeholder="Sharma Kirana Store" data-testid="welcome-name" /></Field>
            <section aria-labelledby="w-type" className="space-y-2">
              <h3 id="w-type" className="text-sm font-medium">What kind of business?</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {TYPES.map((x) => (
                  <Choice key={x.id} testId={`welcome-type-${x.id}`} on={type === x.id} onClick={() => { setType(type === x.id ? '' : x.id); setOff([]); setPrices({}) }}>
                    <span className="block font-medium text-foreground">{x.label}</span>
                    <span className="block text-xs text-muted-foreground">{x.hint}</span>
                  </Choice>
                ))}
              </div>
            </section>
            <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
              <Field label="Address"><Input value={biz1.address} onChange={(e) => setBiz1({ ...biz1, address: e.target.value })} maxLength={500} placeholder="Shop 4, Rajwada, Indore" data-testid="welcome-address" /></Field>
              <Field label="State">
                <select className={cn(fieldSelect, 'h-9')} value={biz1.stateCode} onChange={(e) => setBiz1({ ...biz1, stateCode: e.target.value })} data-testid="welcome-state">
                  <option value="">Choose</option>
                  {INDIA_STATES.filter((s) => s[3]).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                </select>
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Phone"><Input value={biz1.phone} onChange={(e) => setBiz1({ ...biz1, phone: e.target.value })} maxLength={40} inputMode="tel" data-testid="welcome-phone" /></Field>
              <Field label="UPI ID" hint="a QR to pay on every bill"><Input value={biz1.upiId} onChange={(e) => setBiz1({ ...biz1, upiId: e.target.value.replace(/\s+/g, '') })} maxLength={300} placeholder="name@okaxis" data-testid="welcome-upi" /></Field>
            </div>
            <div className="flex items-center gap-3 text-sm">
              {biz1.logo && <img src={biz1.logo} alt="Your logo" className="size-10 rounded-md border border-border object-contain" />}
              <label className="cursor-pointer text-muted-foreground underline underline-offset-2 hover:text-foreground">
                {biz1.logo ? 'Change the logo' : 'Add a logo (optional)'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => pickLogo(e.target.files?.[0])} data-testid="welcome-logo" />
              </label>
              {biz1.logo && <button type="button" className="text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setBiz1({ ...biz1, logo: '' })}>Remove</button>}
            </div>
          </div>
        )}

        {step === 'sell' && (
          <div className="grid gap-3" data-testid="welcome-sell">
            {type ? (
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {starterFor(type).map((i) => {
                  const on = !off.includes(i.name)
                  return (
                    <li key={i.name} className={cn('flex items-center gap-2 rounded-lg border px-2.5 py-1.5', on ? 'border-primary/50 bg-primary/5' : 'border-border opacity-60')}>
                      <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={on} aria-label={i.name} data-testid={`welcome-sell-${i.name}`}
                        onChange={() => setOff((x) => (on ? [...x, i.name] : x.filter((y) => y !== i.name)))} />
                      <span className="min-w-0 flex-1 truncate text-sm">{i.name}</span>
                      <span className="text-xs text-muted-foreground">₹</span>
                      <Input className="h-7 w-20 text-right" inputMode="decimal" disabled={!on} value={prices[i.name] ?? ''} placeholder="price" aria-label={`Price of ${i.name}`}
                        onChange={(e) => setPrices((p) => ({ ...p, [i.name]: money(e.target.value) }))} />
                    </li>
                  )
                })}
              </ul>
            ) : <p className="text-sm text-muted-foreground">Write what you sell below, or go back and choose the kind of business to see a starting list.</p>}
            <Input value={own} onChange={(e) => setOwn(e.target.value)} maxLength={500} placeholder="Something else? Write it, separated by commas" aria-label="Other products or services" data-testid="welcome-sell-own" />
          </div>
        )}

        {step === 'gst' && (
          <div className="grid gap-4" data-testid="welcome-gst">
            <div className="flex flex-wrap gap-2">
              <Choice testId="welcome-gst-no" on={!gst.registered} onClick={() => setGst({ ...gst, registered: false })}>Not registered for GST</Choice>
              <Choice testId="welcome-gst-yes" on={gst.registered} onClick={() => setGst({ ...gst, registered: true })}>Registered, I have a GSTIN</Choice>
            </div>
            {gst.registered && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="GSTIN"><Input value={gst.gstin} onChange={(e) => setGst({ ...gst, gstin: e.target.value.toUpperCase() })} maxLength={15} className="uppercase" data-testid="welcome-gstin" /></Field>
                  <Field label="Registration">
                    <select className={cn(fieldSelect, 'h-9')} value={gst.regType} onChange={(e) => setGst({ ...gst, regType: e.target.value as 'regular' | 'composition' })} data-testid="welcome-gst-type">
                      <option value="regular">Regular</option><option value="composition">Composition</option>
                    </select>
                  </Field>
                </div>
                {gst.regType === 'composition' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Composition as">
                      <select className={cn(fieldSelect, 'h-9')} value={gst.category} onChange={(e) => setGst({ ...gst, category: e.target.value })}>
                        <option value="other">Trader</option><option value="manufacturer">Manufacturer</option><option value="restaurant">Restaurant</option><option value="services">Services</option>
                      </select>
                    </Field>
                    <Field label="Since"><Input type="date" value={gst.from} onChange={(e) => setGst({ ...gst, from: e.target.value })} /></Field>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">The GST rules in PA Studio are a draft no accountant has checked yet. Show your first bills to your accountant.</p>
              </>
            )}
          </div>
        )}

        {step === 'money' && (
          <div className="grid gap-4" data-testid="welcome-money">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Cash in hand"><Input inputMode="decimal" value={cash} onChange={(e) => setCash(money(e.target.value))} placeholder="₹" data-testid="welcome-cash" /></Field>
              <Field label="In the bank"><Input inputMode="decimal" value={bank} onChange={(e) => setBank(money(e.target.value))} placeholder="₹" data-testid="welcome-bank" /></Field>
            </div>
            <Dues title="Who owes you money?" rows={owedBy} onChange={setOwedBy} testid="welcome-owed-by" placeholder="Customer" />
            <Dues title="Whom do you owe?" rows={owedTo} onChange={setOwedTo} testid="welcome-owed-to" placeholder="Supplier" />
          </div>
        )}

        {step === 'staff' && (
          <div className="grid gap-2" data-testid="welcome-staff">
            {staff.map((s, i) => (
              <div key={i} className="grid grid-cols-[1fr_7.5rem_6.5rem_2rem] gap-2">
                <Input value={s.name} onChange={(e) => setStaff((x) => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} placeholder="Name" aria-label={`Name ${i + 1}`} maxLength={200} data-testid={`welcome-staff-name-${i}`} />
                <select className={cn(fieldSelect, 'h-9')} value={s.payType} aria-label={`Paid ${i + 1}`} onChange={(e) => setStaff((x) => x.map((y, j) => (j === i ? { ...y, payType: e.target.value as 'monthly' | 'daily' } : y)))}>
                  <option value="monthly">By the month</option><option value="daily">By the day</option>
                </select>
                <Input inputMode="decimal" value={s.amount} onChange={(e) => setStaff((x) => x.map((y, j) => (j === i ? { ...y, amount: money(e.target.value) } : y)))} placeholder="₹" aria-label={`Pay ${i + 1}`} data-testid={`welcome-staff-pay-${i}`} />
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove" disabled={staff.length === 1} onClick={() => setStaff((x) => x.filter((_, j) => j !== i))}><Trash2 /></Button>
              </div>
            ))}
            <Button type="button" variant="ghost" size="sm" className="w-fit" disabled={staff.length >= 20} onClick={() => setStaff((x) => [...x, { name: '', payType: 'monthly', amount: '' }])}><Plus /> Add someone</Button>
          </div>
        )}

        {step === 'done' && (
          <ul className="grid gap-1 text-sm text-muted-foreground" data-testid="welcome-done">
            {hasBusiness && <li>{biz1.name.trim()}: {gst.registered && !skipped.has('gst') ? 'sales are GST bills' : 'sales are plain bills'}{biz1.upiId ? ', with a UPI QR' : ''}.</li>}
            <li>The Today page has a short "Getting started" list for the next steps.</li>
          </ul>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {step === 'done' ? (
            <>
              <Button variant="ghost" onClick={() => { close(); location.hash = '#home' }} data-testid="welcome-later">Go to Today</Button>
              <Button onClick={() => { close(); location.hash = '#u-business?tab=bills&new=1' }} data-testid="welcome-first-bill">Make your first bill</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" disabled={busy || at === 0} onClick={() => go(-1)} className={cn(at === 0 && 'invisible')}><ArrowLeft /> Back</Button>
              <div className="flex gap-2">
                {step !== 'you' && <Button variant="ghost" disabled={busy} onClick={skip} data-testid="welcome-skip-step">Skip</Button>}
                <Button disabled={busy} onClick={next} data-testid={at === order.length - 1 ? 'welcome-start' : 'welcome-next'}>{at === order.length - 1 ? (busy ? 'Saving…' : 'Finish') : 'Next'}</Button>
              </div>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Dues({ title, rows, onChange, testid, placeholder }: { title: string; rows: Due[]; onChange(r: Due[]): void; testid: string; placeholder: string }) {
  const set = (i: number, k: keyof Due, v: string) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: k === 'amount' ? money(v) : v } : r)))
  return (
    <section className="grid gap-2" data-testid={testid}>
      <h3 className="text-sm font-medium">{title}</h3>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_7rem_2rem] gap-2">
          <Input value={r.name} onChange={(e) => set(i, 'name', e.target.value)} placeholder={placeholder} aria-label={`${title} name ${i + 1}`} maxLength={200} data-testid={`${testid}-name-${i}`} />
          <Input inputMode="decimal" value={r.amount} onChange={(e) => set(i, 'amount', e.target.value)} placeholder="₹" aria-label={`${title} amount ${i + 1}`} data-testid={`${testid}-amount-${i}`} />
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove" disabled={rows.length === 1} onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 /></Button>
        </div>
      ))}
      <Button type="button" variant="ghost" size="sm" className="w-fit" disabled={rows.length >= 50} onClick={() => onChange([...rows, { name: '', amount: '' }])}><Plus /> Add a name</Button>
    </section>
  )
}
