/** The Business page's forms: a bill, a payment, a customer or supplier, a product, a person on staff, a pay, GST setup. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fieldSelect } from '../ScheduleFields'
import { useToast } from '../kit'
import { useBusiness } from '../personal/business'
import { wordsFor } from '@/platform/business-starter'
import { biz, inr, type Bill, type Item, type Party, type PayLine, type Registration, type Staff } from './api'

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

function Shell({ open, title, description, onClose, onSubmit, busy, submit, children, testid }: {
  open: boolean; title: string; description?: string; onClose(): void; onSubmit(): Promise<void>; busy: boolean; submit: string; children: ReactNode; testid: string
}) {
  const go = (e: FormEvent) => { e.preventDefault(); void onSubmit() }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" data-testid={testid}>
        <form onSubmit={go} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
            <Button type="submit" disabled={busy} data-testid={`${testid}-save`}>{submit}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function useSubmit(onDone: () => void) {
  const { fail, toast } = useToast()
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<string>) => {
    setBusy(true)
    try { toast(await fn(), 'success'); onDone() } catch (e) { fail(e) } finally { setBusy(false) }
  }
  return { busy, run }
}

const MONEY = ({ value, onChange, id, placeholder }: { value: string; onChange(v: string): void; id?: string; placeholder?: string }) => (
  <Input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} placeholder={placeholder ?? '0'} data-testid={id} />
)

/* ------------------------------------------------------------------ a bill */

interface LineDraft { item: string; quantity: string; price: string }
export function BillDialog({ open, direction, registration, parties, items, onClose, onDone }: {
  open: boolean; direction: 'sale' | 'purchase'; registration: Registration; parties: Party[]; items: Item[]; onClose(): void
  /** saved: the bill just made, to show it (print, WhatsApp) */
  onDone(saved?: { kind: 'bill' | 'gst'; id: string }): void
}) {
  const saved = useRef<{ kind: 'bill' | 'gst'; id: string } | undefined>(undefined)
  const customerWord = wordsFor(useBusiness()?.type ?? '').customer
  const [partyId, setPartyId] = useState('')
  const [lines, setLines] = useState<LineDraft[]>([{ item: '', quantity: '1', price: '' }])
  const [paidNow, setPaidNow] = useState('')
  const [by, setBy] = useState<'cash' | 'bank'>('cash')
  const [ref, setRef] = useState('')
  const { busy, run } = useSubmit(() => onDone(saved.current))
  useEffect(() => { if (open) { setPartyId(''); setLines([{ item: '', quantity: '1', price: '' }]); setPaidNow(''); setRef('') } }, [open])
  const who = parties.filter((p) => p.active && (p.role === 'both' || p.role === (direction === 'sale' ? 'customer' : 'supplier')))
  const priceOf = (name: string) => items.find((i) => i.name.toLowerCase() === name.trim().toLowerCase())?.unitPrice ?? ''
  const set = (i: number, k: keyof LineDraft, v: string) => setLines((l) => l.map((x, j) => {
    if (j !== i) return x
    const next = { ...x, [k]: v }
    if (k === 'item' && !x.price) next.price = priceOf(v) ?? ''
    return next
  }))
  const total = lines.reduce((a, l) => a + (Number(l.quantity) || 0) * (Number(l.price) || 0), 0)
  const gst = direction === 'sale' && (registration === 'regular' || registration === 'composition')
  return (
    <Shell open={open} onClose={onClose} busy={busy} testid="biz-bill" submit={direction === 'sale' ? 'Save bill' : 'Save purchase'}
      title={direction === 'sale' ? (registration === 'regular' ? 'New tax invoice' : 'New bill') : 'New purchase'}
      description={gst ? 'GST is worked out from the HSN/SAC code and rate of each product.' : direction === 'sale' ? 'A plain bill (you are not set up for GST).' : 'A bill from a supplier.'}
      onSubmit={() => run(async () => {
        saved.current = undefined
        const b = await biz.addBill({ direction, partyId: partyId || null, ref, paidNow: paidNow || undefined, moneyAccount: by, lines: lines.filter((l) => l.item.trim()).map((l) => ({ item: l.item, quantity: l.quantity || '1', price: l.price || undefined })) })
        saved.current = { kind: b.kind, id: b.id }
        return `${b.title} ${b.number} saved: ${inr(b.total)}.`
      })}>
      <Field label={direction === 'sale' ? customerWord : 'Supplier'}>
        <select className={fieldSelect} value={partyId} onChange={(e) => setPartyId(e.target.value)} data-testid="biz-bill-party">
          {direction === 'sale' ? <option value="">Cash sale (no name)</option> : <option value="">Choose the supplier</option>}
          {who.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <div className="grid gap-2">
        <div className="grid grid-cols-[1fr_4.5rem_6rem_2rem] gap-2 text-xs font-medium text-muted-foreground"><span>Item</span><span>Qty</span><span>Price</span><span /></div>
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_4.5rem_6rem_2rem] gap-2">
            <Input list="biz-items" value={l.item} onChange={(e) => set(i, 'item', e.target.value)} placeholder="What" aria-label={`Item ${i + 1}`} data-testid={`biz-line-item-${i}`} />
            <Input inputMode="decimal" value={l.quantity} onChange={(e) => set(i, 'quantity', e.target.value)} aria-label={`Quantity ${i + 1}`} />
            <MONEY value={l.price} onChange={(v) => set(i, 'price', v)} id={`biz-line-price-${i}`} />
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((x) => x.filter((_, j) => j !== i))}><Trash2 /></Button>
          </div>
        ))}
        <datalist id="biz-items">{items.filter((i) => i.active).map((i) => <option key={i.id} value={i.name} />)}</datalist>
        <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => setLines((l) => [...l, { item: '', quantity: '1', price: '' }])}><Plus /> Add a line</Button>
      </div>
      <div className="flex items-baseline justify-between border-t border-border pt-3 text-sm">
        <span className="text-muted-foreground">{gst ? 'Before GST' : 'Total'}</span>
        <span className="text-lg font-semibold tabular-nums" data-testid="biz-bill-total">{inr(Math.round(total * 100))}</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={direction === 'sale' ? 'Received now' : 'Paid now'}><MONEY value={paidNow} onChange={setPaidNow} id="biz-bill-paid" /></Field>
        <Field label="By">
          <select className={fieldSelect} value={by} onChange={(e) => setBy(e.target.value as 'cash' | 'bank')}><option value="cash">Cash</option><option value="bank">Bank or UPI</option></select>
        </Field>
      </div>
      {direction === 'purchase' && <Field label="Their bill number (optional)"><Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={40} /></Field>}
    </Shell>
  )
}

/* ------------------------------------------------------------------ money against a bill */

export function PaymentDialog({ bill, onClose, onDone }: { bill: Bill | null; onClose(): void; onDone(): void }) {
  const [amount, setAmount] = useState('')
  const [by, setBy] = useState<'cash' | 'bank'>('cash')
  const { busy, run } = useSubmit(onDone)
  useEffect(() => { if (bill) setAmount(String(bill.due / 100)) }, [bill])
  if (!bill) return null
  const sale = bill.direction === 'sale'
  return (
    <Shell open onClose={onClose} busy={busy} testid="biz-payment" submit={sale ? 'Record money received' : 'Record money paid'}
      title={sale ? `Money from ${bill.partyName}` : `Money to ${bill.partyName}`} description={`${bill.title} ${bill.number}: ${inr(bill.due)} still due of ${inr(bill.total)}.`}
      onSubmit={() => run(async () => {
        await biz.pay({ direction: sale ? 'in' : 'out', againstKind: bill.kind, againstId: bill.id, amount, moneyAccount: by })
        return `${inr(Math.round(Number(amount) * 100))} recorded against ${bill.number}.`
      })}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount"><MONEY value={amount} onChange={setAmount} id="biz-payment-amount" /></Field>
        <Field label="By">
          <select className={fieldSelect} value={by} onChange={(e) => setBy(e.target.value as 'cash' | 'bank')}><option value="cash">Cash</option><option value="bank">Bank or UPI</option></select>
        </Field>
      </div>
    </Shell>
  )
}

/* ------------------------------------------------------------------ a customer or supplier */

export function PartyDialog({ open, party, role, onClose, onDone }: { open: boolean; party: Party | null; role: 'customer' | 'supplier'; onClose(): void; onDone(): void }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', gstin: '', address: '', role: role as string })
  const { busy, run } = useSubmit(onDone)
  useEffect(() => { if (open) setF(party ? { name: party.name, phone: party.phone, email: party.email, gstin: party.gstin, address: party.address, role: party.role } : { name: '', phone: '', email: '', gstin: '', address: '', role }) }, [open, party, role])
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  return (
    <Shell open={open} onClose={onClose} busy={busy} testid="biz-party" submit="Save" title={party ? party.name : role === 'customer' ? 'New customer' : 'New supplier'}
      onSubmit={() => run(async () => {
        const p = await biz.saveParty(party?.id ?? null, { ...f, gstin: f.gstin.trim() || undefined, regType: f.gstin.trim() ? 'regular' : party ? undefined : 'unregistered' })
        return `${p.name} saved.`
      })}>
      <Field label="Name"><Input value={f.name} onChange={set('name')} required maxLength={200} autoFocus data-testid="biz-party-name" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} maxLength={40} inputMode="tel" /></Field>
        <Field label="E-mail"><Input value={f.email} onChange={set('email')} maxLength={200} type="email" /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Is a">
          <select className={fieldSelect} value={f.role} onChange={set('role')}><option value="customer">Customer</option><option value="supplier">Supplier</option><option value="both">Both</option></select>
        </Field>
        <Field label="GSTIN (if they have one)"><Input value={f.gstin} onChange={set('gstin')} maxLength={15} className="uppercase" /></Field>
      </div>
      <Field label="Address"><Input value={f.address} onChange={set('address')} maxLength={500} /></Field>
    </Shell>
  )
}

/* ------------------------------------------------------------------ a product or service */

export function ItemDialog({ open, item, gst, onClose, onDone }: { open: boolean; item: Item | null; gst: boolean; onClose(): void; onDone(): void }) {
  const [f, setF] = useState({ name: '', kind: 'goods', unitPrice: '', hsn: '', gstRate: '' })
  const { busy, run } = useSubmit(onDone)
  const { toast } = useToast()
  useEffect(() => { if (open) setF(item ? { name: item.name, kind: item.kind, unitPrice: item.unitPrice ?? '', hsn: item.hsn, gstRate: item.gstRate ?? '' } : { name: '', kind: 'goods', unitPrice: '', hsn: '', gstRate: '' }) }, [open, item])
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  return (
    <Shell open={open} onClose={onClose} busy={busy} testid="biz-item" submit="Save" title={item ? item.name : 'New product or service'}
      description={gst ? 'For a GST bill, give the HSN code (goods) or SAC code (services) and its rate, as your accountant tells you.' : undefined}
      onSubmit={() => run(async () => {
        const it = await biz.saveItem(item?.id ?? null, { name: f.name, kind: f.kind, unitPrice: f.unitPrice, hsn: f.hsn, gstRate: f.gstRate && f.gstRate !== item?.gstRate ? f.gstRate : undefined })
        if (it.rateNote) toast(it.rateNote, 'info')
        return `${it.name} saved.`
      })}>
      <Field label="Name"><Input value={f.name} onChange={set('name')} required maxLength={200} autoFocus data-testid="biz-item-name" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Kind">
          <select className={fieldSelect} value={f.kind} onChange={set('kind')}><option value="goods">Product</option><option value="service">Service</option></select>
        </Field>
        <Field label="Price"><MONEY value={f.unitPrice} onChange={(v) => setF((x) => ({ ...x, unitPrice: v }))} id="biz-item-price" /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={f.kind === 'service' ? 'SAC code' : 'HSN code'}><Input value={f.hsn} onChange={set('hsn')} maxLength={8} inputMode="numeric" /></Field>
        <Field label="GST rate (%)"><Input value={f.gstRate} onChange={set('gstRate')} maxLength={6} inputMode="decimal" /></Field>
      </div>
    </Shell>
  )
}

/* ------------------------------------------------------------------ a person on staff */

export function StaffDialog({ open, staff, onClose, onDone }: { open: boolean; staff: Staff | null; onClose(): void; onDone(): void }) {
  const [f, setF] = useState({ name: '', role: '', phone: '', payType: 'monthly', payRate: '', joinedOn: '' })
  const { busy, run } = useSubmit(onDone)
  useEffect(() => { if (open) setF(staff ? { name: staff.name, role: staff.role, phone: staff.phone, payType: staff.payType, payRate: String(staff.payRate / 100), joinedOn: staff.joinedOn ?? '' } : { name: '', role: '', phone: '', payType: 'monthly', payRate: '', joinedOn: '' }) }, [open, staff])
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  return (
    <Shell open={open} onClose={onClose} busy={busy} testid="biz-staff" submit="Save" title={staff ? staff.name : 'New person on staff'}
      onSubmit={() => run(async () => {
        const s = await biz.saveStaff(staff?.id ?? null, { ...f, payRate: f.payRate || '0', joinedOn: f.joinedOn || null })
        return `${s.name} saved.`
      })}>
      <Field label="Name"><Input value={f.name} onChange={set('name')} required maxLength={200} autoFocus data-testid="biz-staff-name" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Work"><Input value={f.role} onChange={set('role')} maxLength={100} placeholder="Helper, cashier" /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} maxLength={40} inputMode="tel" /></Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Paid">
          <select className={fieldSelect} value={f.payType} onChange={set('payType')}><option value="monthly">By the month</option><option value="daily">By the day</option></select>
        </Field>
        <Field label={f.payType === 'daily' ? 'Per day' : 'Per month'}><MONEY value={f.payRate} onChange={(v) => setF((x) => ({ ...x, payRate: v }))} id="biz-staff-rate" /></Field>
        <Field label="Joined on"><Input type="date" value={f.joinedOn} onChange={set('joinedOn')} /></Field>
      </div>
    </Shell>
  )
}

/* ------------------------------------------------------------------ a pay */

export function PayDialog({ line, month, onClose, onDone }: { line: PayLine | null; month: string; onClose(): void; onDone(): void }) {
  const [f, setF] = useState({ days: '', bonus: '', deductions: '', moneyAccount: 'cash' })
  const { busy, run } = useSubmit(onDone)
  useEffect(() => { if (line) setF({ days: '', bonus: '', deductions: '', moneyAccount: 'cash' }) }, [line])
  if (!line) return null
  const s = line.staff
  const base = s.payType === 'daily' ? Math.round(s.payRate * (Number(f.days) || 0)) : s.payRate
  const net = base + Math.round((Number(f.bonus) || 0) * 100) - Math.round((Number(f.deductions) || 0) * 100)
  return (
    <Shell open onClose={onClose} busy={busy} testid="biz-pay" submit={`Pay ${inr(Math.max(0, net))}`} title={`Pay ${s.name} for ${new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}`}
      description={`${inr(s.payRate)} a ${s.payType === 'daily' ? 'day' : 'month'}. It goes into your books as salaries and wages.`}
      onSubmit={() => run(async () => {
        const p = await biz.paySalary({ employeeId: s.id, month, ...f })
        return `${s.name} paid ${inr(p.net)}.`
      })}>
      <div className="grid grid-cols-3 gap-3">
        {s.payType === 'daily' && <Field label="Days worked"><Input inputMode="decimal" value={f.days} onChange={(e) => setF((x) => ({ ...x, days: e.target.value }))} required data-testid="biz-pay-days" /></Field>}
        <Field label="Bonus"><MONEY value={f.bonus} onChange={(v) => setF((x) => ({ ...x, bonus: v }))} /></Field>
        <Field label="Cut" hint="Leave, advance back"><MONEY value={f.deductions} onChange={(v) => setF((x) => ({ ...x, deductions: v }))} /></Field>
      </div>
      <Field label="Paid by">
        <select className={fieldSelect} value={f.moneyAccount} onChange={(e) => setF((x) => ({ ...x, moneyAccount: e.target.value }))}><option value="cash">Cash</option><option value="bank">Bank or UPI</option></select>
      </Field>
    </Shell>
  )
}

/* ------------------------------------------------------------------ GST registration */

export function GstDialog({ open, onClose, onDone }: { open: boolean; onClose(): void; onDone(): void }) {
  const [f, setF] = useState({ legalName: '', address: '', stateCode: '', regType: 'regular', gstin: '', category: 'other', from: '' })
  const { busy, run } = useSubmit(onDone)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  return (
    <Shell open={open} onClose={onClose} busy={busy} testid="biz-gst" submit="Save" title="Your GST registration"
      description="With a GSTIN, your sales become tax invoices with GST worked out. The GST rules here are a draft no accountant has checked yet: check your first bills with your accountant."
      onSubmit={() => run(async () => {
        const { category, from, ...rest } = f
        const r = await biz.start({ ...rest, stateCode: f.stateCode || f.gstin.slice(0, 2), ...(f.regType === 'composition' ? { composition: { category, from } } : {}) })
        return r.registration === 'unregistered' ? 'Saved: your sales stay plain bills.' : 'Saved: your sales are now GST bills.'
      })}>
      <Field label="Business name (as registered)"><Input value={f.legalName} onChange={set('legalName')} required maxLength={200} /></Field>
      <Field label="Address"><Input value={f.address} onChange={set('address')} required maxLength={500} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Registration">
          <select className={fieldSelect} value={f.regType} onChange={set('regType')}>
            <option value="regular">Regular</option><option value="composition">Composition</option><option value="unregistered">Not registered</option>
          </select>
        </Field>
        <Field label="GSTIN"><Input value={f.gstin} onChange={set('gstin')} maxLength={15} disabled={f.regType === 'unregistered'} className="uppercase" /></Field>
      </div>
      {f.regType === 'composition' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Composition as">
            <select className={fieldSelect} value={f.category} onChange={set('category')}>
              <option value="other">Trader</option><option value="manufacturer">Manufacturer</option><option value="restaurant">Restaurant</option><option value="services">Services</option>
            </select>
          </Field>
          <Field label="Composition from"><Input type="date" value={f.from} onChange={set('from')} required /></Field>
        </div>
      )}
      {f.regType === 'unregistered' && <Field label="State code" hint="Two digits, e.g. 23 for Madhya Pradesh"><Input value={f.stateCode} onChange={set('stateCode')} maxLength={2} inputMode="numeric" required /></Field>}
    </Shell>
  )
}
