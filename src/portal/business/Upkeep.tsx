/**
 * Staying with the owner (docs/plan/pa-onboarding-smb.md, phase C; server/core/business/upkeep.ts): a reminder of what
 * someone owes, as a WhatsApp message in the person's language; the monthly bills (rent, a delivery round, a fee),
 * made for the month in one step; and a stock count.
 */
import { useEffect, useMemo, useState } from 'react'
import { BellRing, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { fieldSelect } from '../ScheduleFields'
import { useToast } from '../kit'
import { biz, day, inr, type Party, type Repeat, type RepeatLine, type StockRow } from './api'
import { waPhone } from './BillView'

/* ------------------------------------------------------------------ reminders */

/** the reminder sent on WhatsApp: polite, the amount, since when, and the UPI ID to pay to */
export function reminderText(o: { name: string; due: number; oldest: string; business: string; upiId: string; language: string }): string {
  const since = day(o.oldest)
  const from = o.business ? ` ${o.business}` : ''
  if (o.language === 'hi') {
    return [`नमस्ते ${o.name},${from} की ओर से याद दिलाना था: ${inr(o.due)} बाकी है (${since} से)।`, o.upiId ? `UPI से भेज सकते हैं: ${o.upiId}` : '', 'धन्यवाद।'].filter(Boolean).join(' ')
  }
  if (o.language === 'hinglish') {
    return [`Namaste ${o.name},${from} ki taraf se yaad dilana tha: ${inr(o.due)} baaki hai (${since} se).`, o.upiId ? `UPI se bhej sakte hain: ${o.upiId}.` : '', 'Dhanyavaad.'].filter(Boolean).join(' ')
  }
  return [`Hello ${o.name}, a gentle reminder from${from || ' us'}: ${inr(o.due)} is due since ${since}.`, o.upiId ? `You can pay by UPI to ${o.upiId}.` : '', 'Thank you.'].filter(Boolean).join(' ')
}

/** "Remind" next to someone who owes money: opens WhatsApp with the message and notes the day */
export function RemindLink({ partyId, phone, text, last, onReminded }: { partyId: string; phone: string; text: string; last?: string; onReminded(m: Record<string, string>): void }) {
  const { fail } = useToast()
  const href = `https://wa.me/${phone ? waPhone(phone) : ''}?text=${encodeURIComponent(text)}`
  return (
    <a href={href} target="_blank" rel="noreferrer" title={last ? `Last reminded ${day(last)}` : 'Send a reminder on WhatsApp'}
      onClick={() => { biz.reminded(partyId).then(onReminded).catch(fail) }}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="biz-remind">
      <BellRing className="size-3.5" aria-hidden /> {last ? `Reminded ${day(last)}` : 'Remind'}
    </a>
  )
}

/* ------------------------------------------------------------------ monthly bills */

const thisMonth = () => new Date().toISOString().slice(0, 7)
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
const ordinal = (n: number) => `${n}${n === 1 || n === 21 ? 'st' : n === 2 || n === 22 ? 'nd' : n === 3 || n === 23 ? 'rd' : 'th'}`
const blankLine = (): RepeatLine => ({ item: '', quantity: '1', price: '' })

/** the monthly bills: those to make for this month (quantities can change, as on a delivery round), and the list to keep */
export function MonthlyBillsDialog({ open, parties, onClose, onDone }: { open: boolean; parties: Party[]; onClose(): void; onDone(): void }) {
  const { fail, toast } = useToast()
  const [all, setAll] = useState<Repeat[] | null>(null)
  const [month, setMonth] = useState(thisMonth())
  const [edit, setEdit] = useState<{ id?: string; partyId: string; day: number; lines: RepeatLine[]; note: string } | null>(null)
  const [picked, setPicked] = useState<Record<string, RepeatLine[] | false>>({})
  const [busy, setBusy] = useState(false)
  const load = () => biz.repeats().then(setAll).catch(fail)
  useEffect(() => {
    if (!open) return
    setEdit(null); setPicked({})
    biz.repeats().then(setAll).catch(fail)
  }, [open, fail])
  const due = useMemo(() => (all ?? []).filter((r) => r.active && (!r.lastMonth || r.lastMonth < month)), [all, month])
  const customers = parties.filter((p) => p.active && p.role !== 'supplier')

  const save = async () => {
    if (!edit) return
    setBusy(true)
    try {
      await biz.saveRepeat({ ...(edit.id ? { id: edit.id } : {}), partyId: edit.partyId, day: edit.day, note: edit.note, lines: edit.lines.filter((l) => l.item.trim()) })
      setEdit(null)
      await load()
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const remove = async (id: string) => {
    setBusy(true)
    try { await biz.deleteRepeat(id); await load() } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const make = async () => {
    const bills = due.filter((r) => picked[r.id] !== false).map((r) => ({ id: r.id, ...(picked[r.id] ? { lines: picked[r.id] as RepeatLine[] } : {}) }))
    if (!bills.length) return
    setBusy(true)
    try {
      const r = await biz.makeRepeats(month, bills)
      toast(`${r.made.length} bill${r.made.length === 1 ? '' : 's'} made for ${monthName(month)}${r.problems.length ? `; ${r.problems.length} not made: ${r.problems.map((p) => `${p.party} (${p.message})`).join(', ')}` : ''}.`, r.problems.length ? 'error' : 'success')
      setPicked({})
      await load()
      onDone()
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const qtyOf = (r: Repeat) => (picked[r.id] || r.lines) as RepeatLine[]

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" data-testid="biz-monthly">
        <DialogHeader>
          <DialogTitle>Monthly bills</DialogTitle>
          <DialogDescription>Rent, a delivery round, a monthly fee: set it once, then make every customer's bill for the month in one step. A month's bill is never made twice.</DialogDescription>
        </DialogHeader>

        {edit ? (
          <div className="grid gap-3 text-sm" data-testid="biz-monthly-edit">
            <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
              <label className="grid gap-1"><span className="font-medium">Customer</span>
                <select className={fieldSelect} value={edit.partyId} onChange={(e) => setEdit({ ...edit, partyId: e.target.value })} data-testid="biz-monthly-party">
                  <option value="">Choose</option>
                  {customers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="grid gap-1"><span className="font-medium">Day of month</span>
                <Input type="number" min={1} max={28} value={edit.day} onChange={(e) => setEdit({ ...edit, day: Number(e.target.value) })} data-testid="biz-monthly-day" />
              </label>
            </div>
            <div className="grid gap-2">
              <span className="font-medium">On the bill</span>
              {edit.lines.map((l, i) => (
                <div key={i} className="grid grid-cols-[1fr_5rem_6rem_2rem] gap-2">
                  <Input placeholder="Monthly rent, Milk (litre)…" value={l.item} onChange={(e) => setEdit({ ...edit, lines: edit.lines.map((x, j) => (j === i ? { ...x, item: e.target.value } : x)) })} aria-label="What for" data-testid="biz-monthly-item" />
                  <Input inputMode="decimal" value={l.quantity} onChange={(e) => setEdit({ ...edit, lines: edit.lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) })} aria-label="Quantity" />
                  <Input inputMode="decimal" placeholder="₹ each" value={l.price} onChange={(e) => setEdit({ ...edit, lines: edit.lines.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)) })} aria-label="Price" data-testid="biz-monthly-price" />
                  <Button variant="ghost" size="icon" aria-label="Remove line" disabled={edit.lines.length === 1} onClick={() => setEdit({ ...edit, lines: edit.lines.filter((_, j) => j !== i) })}><Trash2 /></Button>
                </div>
              ))}
              <Button variant="ghost" size="sm" className="w-fit" onClick={() => setEdit({ ...edit, lines: [...edit.lines, blankLine()] })}><Plus /> Another line</Button>
            </div>
            <Input placeholder="Note on the bill (optional)" value={edit.note} maxLength={300} onChange={(e) => setEdit({ ...edit, note: e.target.value })} />
          </div>
        ) : (
          <div className="grid gap-5 text-sm">
            <section className="grid gap-2">
              <div className="flex items-center gap-2">
                <h3 className="font-medium">To make for</h3>
                <Input type="month" className="h-8 w-40" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value || thisMonth())} aria-label="Month" data-testid="biz-monthly-month" />
              </div>
              {!due.length ? <p className="text-muted-foreground">{all?.length ? `Every monthly bill for ${monthName(month)} is made.` : 'No monthly bills yet. Add one below.'}</p> : (
                <ul className="divide-y divide-border rounded-xl border border-border" data-testid="biz-monthly-due">
                  {due.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={picked[r.id] !== false} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.checked ? r.lines : false })} aria-label={`Make ${r.partyName}'s bill`} />
                      <span className="min-w-0 flex-1 truncate font-medium">{r.partyName}</span>
                      {qtyOf(r).map((l, i) => (
                        <label key={i} className="flex items-center gap-1 text-xs text-muted-foreground">
                          {l.item}
                          <Input className="h-7 w-16 text-right" inputMode="decimal" value={l.quantity} disabled={picked[r.id] === false}
                            onChange={(e) => setPicked({ ...picked, [r.id]: qtyOf(r).map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) })} aria-label={`${l.item} quantity for ${r.partyName}`} data-testid="biz-monthly-qty" />
                        </label>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="grid gap-2">
              <h3 className="font-medium">Your monthly bills</h3>
              <ul className="grid gap-1" data-testid="biz-monthly-list">
                {(all ?? []).map((r) => (
                  <li key={r.id} className={cn('flex items-center gap-2', !r.active && 'opacity-60')}>
                    <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => setEdit({ id: r.id, partyId: r.partyId, day: r.day, lines: r.lines, note: r.note })}>
                      {r.partyName} <span className="text-xs text-muted-foreground">on the {ordinal(r.day)}{r.lastMonth ? `, last made for ${monthName(r.lastMonth)}` : ''}</span>
                    </button>
                    <span className="tabular-nums">{inr(r.total)}</span>
                    <Button variant="ghost" size="icon" aria-label={`Remove ${r.partyName}'s monthly bill`} disabled={busy} onClick={() => void remove(r.id)}><Trash2 /></Button>
                  </li>
                ))}
              </ul>
              <Button variant="outline" size="sm" className="w-fit" onClick={() => setEdit({ partyId: '', day: 1, lines: [blankLine()], note: '' })} data-testid="biz-monthly-new"><Plus /> New monthly bill</Button>
            </section>
          </div>
        )}

        <DialogFooter className="gap-2">
          {edit ? (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setEdit(null)}>Back</Button>
              <Button disabled={busy || !edit.partyId || !edit.lines.some((l) => l.item.trim())} onClick={() => void save()} data-testid="biz-monthly-save">Save</Button>
            </>
          ) : (
            <Button disabled={busy || !due.some((r) => picked[r.id] !== false)} onClick={() => void make()} data-testid="biz-monthly-make">
              Make {due.filter((r) => picked[r.id] !== false).length} bill{due.filter((r) => picked[r.id] !== false).length === 1 ? '' : 's'} for {monthName(month)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ stock count */

/** counting the stock: what the books expect, the number counted, and when to order more */
export function StockCountDialog({ open, stock, onClose, onDone }: { open: boolean; stock: StockRow[]; onClose(): void; onDone(): void }) {
  const { fail, toast } = useToast()
  const [counted, setCounted] = useState<Record<string, string>>({})
  const [reorder, setReorder] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setCounted({}); setReorder({}) } }, [open])
  const save = async () => {
    setBusy(true)
    try {
      for (const [itemId, at] of Object.entries(reorder)) await biz.reorder(itemId, at)
      const counts = Object.entries(counted).filter(([, v]) => v.trim() !== '').map(([itemId, v]) => ({ itemId, counted: v }))
      if (counts.length) {
        const ch = await biz.count(counts)
        const off = ch.filter((c) => Number(c.expected) !== Number(c.counted))
        toast(off.length ? `Counted. Different from the books: ${off.map((c) => `${c.item} (${c.expected} → ${c.counted})`).join(', ')}.` : 'Counted. Everything matches the books.', 'success')
      }
      onDone()
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl" data-testid="biz-stock-count">
        <DialogHeader>
          <DialogTitle>Count your stock</DialogTitle>
          <DialogDescription>Type what is on the shelf today. Leave a row empty to skip it. "Order at" flags a product as low.</DialogDescription>
        </DialogHeader>
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground"><tr><th className="py-1 text-left font-medium">Product</th><th className="text-right font-medium">Books say</th><th className="w-24 text-right font-medium">Counted</th><th className="w-24 text-right font-medium">Order at</th></tr></thead>
          <tbody>
            {stock.map((s) => (
              <tr key={s.itemId} className="border-t border-border">
                <td className="py-1.5">{s.name}</td>
                <td className="text-right tabular-nums text-muted-foreground">{s.onHand}</td>
                <td className="pl-2"><Input className="h-8 text-right" inputMode="decimal" value={counted[s.itemId] ?? ''} onChange={(e) => setCounted({ ...counted, [s.itemId]: e.target.value })} aria-label={`${s.name} counted`} data-testid="biz-stock-counted" /></td>
                <td className="pl-2"><Input className="h-8 text-right" inputMode="decimal" value={reorder[s.itemId] ?? s.reorderAt ?? ''} onChange={(e) => setReorder({ ...reorder, [s.itemId]: e.target.value })} aria-label={`${s.name} order at`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <DialogFooter><Button disabled={busy} onClick={() => void save()} data-testid="biz-stock-save">{busy ? 'Saving…' : 'Save count'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
