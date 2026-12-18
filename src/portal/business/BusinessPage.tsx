/**
 * The Business page of PA Studio (server/core/business): how the business is doing, bills, customers and suppliers,
 * products and services, staff and pay. Every bill, payment and pay also goes into the books (Accounts).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Briefcase, CalendarSync, ClipboardList, Crown, FileSpreadsheet, Printer, IndianRupee, Package, Plus, ReceiptText, TrendingDown, TrendingUp, UserRound, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Empty, PageHeader, Segmented, usePageBar, useToast } from '../kit'
import { appColor } from '../personal/appColors'
import { askAssistant, useBusiness } from '../personal/business'
import { wordsFor, type BusinessWords } from '@/platform/business-starter'
import { biz, day, inr, thisMonth, type Bill, type BizState, type Item, type Party, type PayLine, type Staff, type StockRow, type Summary } from './api'
import { BillView } from './BillView'
import { ImportDialog } from './ImportDialog'
import { PrinterDialog } from './PrinterDialog'
import { MonthlyBillsDialog, RemindLink, StockCountDialog, reminderText } from './Upkeep'
import { BillDialog, GstDialog, ItemDialog, PartyDialog, PayDialog, PaymentDialog, StaffDialog } from './BusinessDialogs'

type Tab = 'summary' | 'bills' | 'people' | 'items' | 'staff'
const TABS: { value: Tab; label: string }[] = [
  { value: 'summary', label: 'Summary' }, { value: 'bills', label: 'Bills' }, { value: 'people', label: 'Customers' }, { value: 'items', label: 'Products' }, { value: 'staff', label: 'Staff & pay' },
]
/** the people the business sells to, in its own words (a clinic's patients, rentals' tenants) */
const useWords = (): BusinessWords => wordsFor(useBusiness()?.type ?? '')

/** #u-business?tab=bills&new=1 (the setup's "Make your first bill") opens a new sale */
const newBillInHash = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('new') === '1'
const tabOfHash = (): Tab | null => {
  const t = new URLSearchParams(location.hash.split('?')[1] ?? '').get('tab')
  return TABS.some((x) => x.value === t) ? (t as Tab) : null
}

export function BusinessPage() {
  const bar = usePageBar()
  const words = useWords()
  const { fail } = useToast()
  const [tab, setTab] = useState<Tab>(() => tabOfHash() ?? 'summary')
  // a link to a tab (#u-business?tab=bills, from a receipt in the chat) while the page is open
  useEffect(() => {
    const on = () => { const t = tabOfHash(); if (t) setTab(t) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const [state, setState] = useState<BizState | null>(null)
  const [parties, setParties] = useState<Party[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => {
    Promise.all([biz.state(), biz.parties(), biz.items()]).then(([s, p, i]) => { setState(s); setParties(p); setItems(i) }).catch(fail)
  }, [tick, fail])
  const [gstOpen, setGstOpen] = useState(false)
  const [printerOpen, setPrinterOpen] = useState(false)

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-5xl flex-col overflow-y-auto px-3 pb-8 sm:px-6 sm:pt-5" data-testid="business-page">
      {bar && <PageHeader title="Business" />}
      <div className="flex flex-wrap items-center gap-3 pb-4 max-sm:pt-3">
        {!bar && <h1 className="mr-2 flex items-center gap-2 text-xl font-semibold tracking-tight"><Briefcase className="size-5" style={{ color: appColor('business') }} aria-hidden /> Business</h1>}
        <Segmented<Tab> value={tab} onChange={setTab} label="Show" size="sm" options={TABS.map((t) => (t.value === 'people' ? { ...t, label: words.customers } : t))} />
        <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" onClick={() => setPrinterOpen(true)} data-testid="biz-printer"><Printer /> Printer</Button>
      </div>
      <PrinterDialog open={printerOpen} onClose={() => setPrinterOpen(false)} />
      {state?.sample && <SampleNote onRemoved={reload} />}
      {state && <RegistrationNote state={state} onSetUp={() => setGstOpen(true)} />}
      {tab === 'summary' && state && <SummaryView tick={tick} onTab={setTab} state={state} parties={parties} />}
      {tab === 'bills' && state && <BillsView state={state} parties={parties} items={items} onChanged={reload} tick={tick} />}
      {tab === 'people' && <PeopleView parties={parties} onChanged={reload} />}
      {tab === 'items' && state && <ItemsView items={items} gst={state.registration !== 'unregistered'} onChanged={reload} tick={tick} />}
      {tab === 'staff' && <StaffView tick={tick} onChanged={reload} />}
      <GstDialog open={gstOpen} onClose={() => setGstOpen(false)} onDone={() => { setGstOpen(false); reload() }} />
    </div>
  )
}

/** the sample shop is in: say so, and remove it in one step when the person is ready for their own */
function SampleNote({ onRemoved }: { onRemoved(): void }) {
  const { fail, toast } = useToast()
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const remove = async () => {
    setBusy(true)
    try { await biz.removeSample(); toast('The sample is removed. Your business starts empty.', 'success'); onRemoved() } catch (e) { fail(e) } finally { setBusy(false); setSure(false) }
  }
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm dark:border-amber-500/30 dark:bg-amber-500/10" data-testid="biz-sample">
      <span className="min-w-0 flex-1">This is a sample shop with made-up customers and bills, to look around in. Change anything; nothing is real.</span>
      {sure
        ? <><span className="text-xs">Remove every customer, product, bill and entry?</span><Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()} data-testid="biz-sample-remove-yes">Remove</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => setSure(false)}>Keep</Button></>
        : <Button size="sm" variant="outline" onClick={() => setSure(true)} data-testid="biz-sample-remove">Start my own business</Button>}
    </div>
  )
}

function RegistrationNote({ state, onSetUp }: { state: BizState; onSetUp(): void }) {
  const gst = state.registration === 'regular' || state.registration === 'composition'
  return (
    <p className="mb-4 text-xs text-muted-foreground" data-testid="biz-registration">
      {gst
        ? <>Sales are {state.registration === 'regular' ? 'GST tax invoices' : 'bills of supply'} for {state.business?.legalName} ({state.business?.gstin}). Check your first bills with your accountant.</>
        : <>Sales are plain bills, without GST. <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={onSetUp} data-testid="biz-setup-gst">Registered for GST?</button></>}
      {' '}Everything here also goes into your <a className="underline underline-offset-2 hover:text-foreground" href="#u-accounts">books</a>.
    </p>
  )
}

/* ------------------------------------------------------------------ summary */

function Figure({ label, value, icon: Icon, tone, testid }: { label: string; value: string; icon: typeof TrendingUp; tone?: 'up' | 'down'; testid: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3" data-testid={testid}>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className={cn('size-3.5', tone === 'up' && 'text-emerald-600 dark:text-emerald-400', tone === 'down' && 'text-rose-600 dark:text-rose-400')} aria-hidden /> {label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
    </div>
  )
}
function Block({ title, icon: Icon, children, empty, action }: { title: string; icon: typeof Users; children?: ReactNode; empty: string; action?: ReactNode }) {
  const has = Array.isArray(children) ? children.length > 0 : !!children
  return (
    <section className="min-w-0 rounded-2xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-medium"><Icon className="size-4 text-muted-foreground" aria-hidden /> {title}<span className="ml-auto">{action}</span></div>
      {has ? <ul className="grid grid-cols-1 gap-1.5 text-sm">{children}</ul> : <p className="text-sm text-muted-foreground">{empty}</p>}
    </section>
  )
}
const Row = ({ left, right, sub }: { left: ReactNode; right: ReactNode; sub?: ReactNode }) => (
  <li className="flex items-baseline gap-2"><span className="min-w-0 flex-1 truncate">{left}{sub && <span className="ml-1.5 text-xs text-muted-foreground">{sub}</span>}</span><span className="shrink-0 tabular-nums">{right}</span></li>
)

function SummaryView({ tick, onTab, state, parties }: { tick: number; onTab(t: Tab): void; state: BizState; parties: Party[] }) {
  const { fail } = useToast()
  const language = useBusiness()?.language ?? 'en'
  const [reminded, setReminded] = useState(state.reminded)
  const phoneOf = (id: string | null) => parties.find((p) => p.id === id)?.phone ?? ''
  const words = useWords()
  const [range, setRange] = useState<'month' | 'year'>('month')
  const [s, setS] = useState<Summary | null>(null)
  useEffect(() => {
    const now = new Date()
    const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
    biz.summary(range === 'month' ? undefined : `${y}-04-01`).then(setS).catch(fail)
  }, [range, tick, fail])
  if (!s) return <p className="text-sm text-muted-foreground">Loading…</p>
  return (
    <div className="grid grid-cols-1 gap-4" data-testid="biz-summary">
      <div className="flex items-center justify-between gap-2">
        <Segmented<'month' | 'year'> value={range} onChange={setRange} label="Period" size="sm" options={[{ value: 'month', label: 'This month' }, { value: 'year', label: 'This financial year' }]} />
        <Button variant="ghost" size="sm" onClick={() => askAssistant('Business ka haal batao: kitna aaya, kitna gaya, kaun paisa dega?')}>Ask about it</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Figure label="Money in" value={inr(s.moneyIn)} icon={TrendingUp} tone="up" testid="biz-money-in" />
        <Figure label="Money out" value={inr(s.moneyOut)} icon={TrendingDown} tone="down" testid="biz-money-out" />
        <Figure label="Still to come" value={inr(s.toCome)} icon={IndianRupee} testid="biz-to-come" />
        <Figure label="Still to pay" value={inr(s.toGo)} icon={IndianRupee} testid="biz-to-go" />
      </div>
      <p className="text-xs text-muted-foreground">
        Sales {inr(s.sales)} · purchases {inr(s.purchases)} · pay {inr(s.pay)}{s.profit !== null && <> · profit in the books {inr(s.profit)}</>}
      </p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Block title="Who owes you" icon={UserRound} empty="Nobody owes you money." action={<Button variant="ghost" size="sm" onClick={() => onTab('bills')}>Bills</Button>}>
          {s.owedBy.map((x) => (
            <Row key={x.partyId ?? x.name} left={x.name} sub={`since ${day(x.oldest)}`}
              right={<span className="flex items-center gap-2">{x.partyId && <RemindLink partyId={x.partyId} phone={phoneOf(x.partyId)} last={reminded[x.partyId]} onReminded={setReminded}
                text={reminderText({ name: x.name, due: x.due, oldest: x.oldest, business: state.business?.tradeName || state.business?.legalName || '', upiId: state.extra.upiId, language })} />}{inr(x.due)}</span>} />
          ))}
        </Block>
        <Block title="Pay due this month" icon={Users} empty="Everyone on your staff is paid for this month." action={<Button variant="ghost" size="sm" onClick={() => onTab('staff')}>Staff</Button>}>
          {s.payDue.map((x) => <Row key={x.staffId} left={x.name} right={x.expected === null ? 'by the day' : inr(x.expected)} />)}
        </Block>
        <Block title={`Best ${words.customers.toLowerCase()}`} icon={Crown} empty={`Bills with a ${words.customer.toLowerCase()}'s name show here.`}>
          {s.heroes.map((x) => <Row key={x.partyId} left={x.name} sub={`${x.bills} bill${x.bills === 1 ? '' : 's'}, ${x.paidShare}% paid`} right={inr(x.total)} />)}
        </Block>
        <Block title="Who sells cheaper" icon={Package} empty="When you buy the same thing from two suppliers, the cheaper one shows here.">
          {s.bestRates.map((r) => <Row key={r.item} left={r.item} sub={r.offers.map((o) => `${o.supplier} ₹${o.avgPrice}`).join(' · ')} right={<span className="text-emerald-700 dark:text-emerald-400">{r.cheapest}</span>} />)}
        </Block>
        <Block title="You owe" icon={ReceiptText} empty="You owe no supplier money.">
          {s.owedTo.map((x) => <Row key={x.partyId ?? x.name} left={x.name} sub={`since ${day(x.oldest)}`} right={inr(x.due)} />)}
        </Block>
        <Block title="Selling most" icon={TrendingUp} empty="Your best-selling items show here.">
          {s.topItems.map((x) => <Row key={x.item} left={x.item} sub={`× ${x.quantity}`} right={inr(x.amount)} />)}
        </Block>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ bills */

function BillsView({ state, parties, items, onChanged, tick }: { state: BizState; parties: Party[]; items: Item[]; onChanged(): void; tick: number }) {
  const { fail, toast } = useToast()
  const [dir, setDir] = useState<'sale' | 'purchase'>('sale')
  const [list, setList] = useState<Bill[] | null>(null)
  const [adding, setAdding] = useState(newBillInHash)
  const [monthly, setMonthly] = useState(() => location.hash.includes('monthly=1'))
  const [paying, setPaying] = useState<Bill | null>(null)
  const [viewing, setViewing] = useState<{ kind: 'bill' | 'gst'; id: string; justSaved?: boolean } | null>(null)
  const closeView = useCallback(() => setViewing(null), [])
  useEffect(() => {
    // the link is used once: a reload does not open the dialog again
    const clear = () => history.replaceState(null, '', location.hash.replace(/&new=1/, ''))
    if (newBillInHash()) clear()
    const on = () => { if (newBillInHash()) { clear(); setDir('sale'); setAdding(true) } }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  useEffect(() => { setList(null); biz.bills(dir).then(setList).catch(fail) }, [dir, tick, fail])
  const cancel = async (b: Bill) => {
    if (!confirm(`Cancel ${b.title.toLowerCase()} ${b.number}? Its number stays used and the books are corrected.`)) return
    try { await biz.cancelBill(b, 'Cancelled on the Business page'); toast(`${b.number} cancelled.`, 'success'); onChanged() } catch (e) { fail(e) }
  }
  return (
    <div className="grid grid-cols-1 gap-3" data-testid="biz-bills">
      <div className="flex items-center gap-2">
        <Segmented<'sale' | 'purchase'> value={dir} onChange={setDir} label="Bills" size="sm" options={[{ value: 'sale', label: 'Sales' }, { value: 'purchase', label: 'Purchases' }]} />
        {dir === 'sale' && <Button variant="outline" size="sm" className="ml-auto" onClick={() => setMonthly(true)} data-testid="biz-monthly-open"><CalendarSync /> Monthly bills</Button>}
        <Button size="sm" className={dir === 'sale' ? '' : 'ml-auto'} onClick={() => setAdding(true)} data-testid="biz-new-bill"><Plus /> {dir === 'sale' ? 'New bill' : 'New purchase'}</Button>
      </div>
      {list === null ? <p className="text-sm text-muted-foreground">Loading…</p> : !list.length
        ? <Empty icon={ReceiptText} title={dir === 'sale' ? 'No bills yet' : 'No purchases yet'} description={dir === 'sale' ? 'Make a bill here, or tell the assistant: "Ravi ko 10 kilo cheeni di, 450".' : 'Note what you buy, to see who sells cheaper.'} />
        : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" data-testid="biz-bill-list">
            {list.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                <span className="w-16 shrink-0 text-muted-foreground">{day(b.date)}</span>
                <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => setViewing({ kind: b.kind, id: b.id })} title="See the bill, print it or send it" data-testid="biz-bill-open">
                  <span className="font-medium">{b.partyName}</span> <span className="text-xs text-muted-foreground">{b.opening ? 'Owed from before' : b.number}</span>
                </button>
                <span className="tabular-nums">{inr(b.total)}</span>
                {b.due > 0
                  ? <Button variant="outline" size="sm" onClick={() => setPaying(b)} data-testid="biz-record-payment">{inr(b.due)} due</Button>
                  : <span className="w-24 text-right text-xs text-emerald-700 dark:text-emerald-400">Paid</span>}
                {b.paid === 0 && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void cancel(b)}>Cancel</Button>}
              </li>
            ))}
          </ul>
        )}
      <BillDialog open={adding} direction={dir} registration={state.registration} parties={parties} items={items} onClose={() => setAdding(false)}
        onDone={(saved) => { setAdding(false); onChanged(); if (saved && dir === 'sale') setViewing({ ...saved, justSaved: true }) }} />
      <BillView bill={viewing} onClose={closeView} autoPrint={!!viewing?.justSaved} />
      <MonthlyBillsDialog open={monthly} parties={parties} onClose={() => { setMonthly(false); if (location.hash.includes('monthly=1')) history.replaceState(null, '', location.hash.replace(/&monthly=1/, '')) }} onDone={onChanged} />
      <PaymentDialog bill={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); onChanged() }} />
    </div>
  )
}

/* ------------------------------------------------------------------ customers and suppliers */

function PeopleView({ parties, onChanged }: { parties: Party[]; onChanged(): void }) {
  const [role, setRole] = useState<'customer' | 'supplier'>('customer')
  const words = useWords()
  const [edit, setEdit] = useState<Party | null | 'new'>(null)
  const [importing, setImporting] = useState(false)
  const list = useMemo(() => parties.filter((p) => p.active && (p.role === role || p.role === 'both')), [parties, role])
  return (
    <div className="grid grid-cols-1 gap-3" data-testid="biz-people">
      <div className="flex items-center gap-2">
        <Segmented<'customer' | 'supplier'> value={role} onChange={setRole} label="Who" size="sm" options={[{ value: 'customer', label: words.customers }, { value: 'supplier', label: 'Suppliers' }]} />
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => setImporting(true)} data-testid="biz-import-parties"><FileSpreadsheet /> From Excel</Button>
        <Button size="sm" onClick={() => setEdit('new')} data-testid="biz-new-party"><Plus /> {role === 'customer' ? `New ${words.customer.toLowerCase()}` : 'New supplier'}</Button>
      </div>
      {!list.length ? <Empty icon={Users} title={role === 'customer' ? `No ${words.customers.toLowerCase()} yet` : 'No suppliers yet'} description="Add them once; bills and payments then keep track of who owes what." />
        : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" data-testid="biz-party-list">
            {list.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => setEdit(p)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/50">
                  <span className="min-w-0 flex-1 truncate"><span className="font-medium">{p.name}</span>{p.phone && <span className="ml-2 text-xs text-muted-foreground">{p.phone}</span>}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{role === 'customer' ? `bought ${inr(p.sold)}` : `bought from ${inr(p.bought)}`}</span>
                  {(role === 'customer' ? p.owesYou : p.youOwe) > 0 && <span className="w-28 text-right tabular-nums text-amber-700 dark:text-amber-400">{inr(role === 'customer' ? p.owesYou : p.youOwe)} due</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      <ImportDialog what={role === 'customer' ? 'customers' : 'suppliers'} open={importing} onClose={() => setImporting(false)} onDone={onChanged} />
      <PartyDialog open={edit !== null} party={edit === 'new' ? null : edit} role={role} onClose={() => setEdit(null)} onDone={() => { setEdit(null); onChanged() }} />
    </div>
  )
}

/* ------------------------------------------------------------------ products and services */

function ItemsView({ items, gst, onChanged, tick }: { items: Item[]; gst: boolean; onChanged(): void; tick: number }) {
  const { fail } = useToast()
  const [edit, setEdit] = useState<Item | null | 'new'>(null)
  const [importing, setImporting] = useState(false)
  const [counting, setCounting] = useState(false)
  const [stock, setStock] = useState<StockRow[]>([])
  useEffect(() => { biz.stock().then(setStock).catch(fail) }, [tick, fail])
  const stockOf = useMemo(() => new Map(stock.map((x) => [x.itemId, x])), [stock])
  const low = stock.filter((x) => x.low)
  const list = items.filter((i) => i.active)
  return (
    <div className="grid grid-cols-1 gap-3" data-testid="biz-items">
      <ImportDialog what="products" open={importing} onClose={() => setImporting(false)} onDone={onChanged} />
      <StockCountDialog open={counting} stock={stock} onClose={() => setCounting(false)} onDone={() => { setCounting(false); onChanged() }} />
      {low.length > 0 && <p className="rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm dark:border-amber-500/30 dark:bg-amber-500/10" data-testid="biz-stock-low">Running low: {low.map((x) => `${x.name} (${x.onHand} left)`).join(', ')}.</p>}
      <div className="flex items-center gap-2">{stock.length > 0 && <Button size="sm" variant="outline" onClick={() => setCounting(true)} data-testid="biz-stock-open"><ClipboardList /> Count stock</Button>}<Button size="sm" variant="outline" className="ml-auto" onClick={() => setImporting(true)} data-testid="biz-import-items"><FileSpreadsheet /> From Excel</Button><Button size="sm" onClick={() => setEdit('new')} data-testid="biz-new-item"><Plus /> New product or service</Button></div>
      {!list.length ? <Empty icon={Package} title="No products or services yet" description="Add what you sell, with its price, so bills fill themselves in." />
        : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" data-testid="biz-item-list">
            {list.map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => setEdit(i)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/50">
                  <span className="min-w-0 flex-1 truncate font-medium">{i.name}</span>
                  <span className="text-xs text-muted-foreground">{i.kind === 'service' ? 'Service' : 'Product'}</span>
                  {stockOf.get(i.id) && <span className={cn('w-20 text-right text-xs tabular-nums', stockOf.get(i.id)!.low ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground')} title={stockOf.get(i.id)!.counted ? `Counted ${day(stockOf.get(i.id)!.counted!.date)}` : 'Not counted yet: from purchases and sales'} data-testid="biz-item-stock">{stockOf.get(i.id)!.onHand} in stock</span>}
                  {gst && <span className="w-24 text-right text-xs text-muted-foreground">{i.gstRate !== null ? `GST ${i.gstRate}%` : i.hsn ? `HSN ${i.hsn}` : 'no GST rate'}</span>}
                  <span className="w-20 text-right tabular-nums">{i.unitPrice !== null ? `₹${i.unitPrice}` : <span className="text-xs text-muted-foreground">no price</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      <ItemDialog open={edit !== null} item={edit === 'new' ? null : edit} gst={gst} onClose={() => setEdit(null)} onDone={() => { setEdit(null); onChanged() }} />
    </div>
  )
}

/* ------------------------------------------------------------------ staff and pay */

function StaffView({ tick, onChanged }: { tick: number; onChanged(): void }) {
  const { fail, toast } = useToast()
  const month = thisMonth()
  const [sheet, setSheet] = useState<PayLine[] | null>(null)
  const [edit, setEdit] = useState<Staff | null | 'new'>(null)
  const [paying, setPaying] = useState<PayLine | null>(null)
  useEffect(() => { biz.paySheet(month).then(setSheet).catch(fail) }, [month, tick, fail])
  const undo = async (l: PayLine) => {
    if (!l.pay || !confirm(`Take back the pay of ${l.staff.name} for this month (${inr(l.pay.net)})? The books are corrected.`)) return
    try { await biz.undoPay(l.pay.id); toast('Pay taken back.', 'success'); onChanged() } catch (e) { fail(e) }
  }
  const label = new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
  return (
    <div className="grid grid-cols-1 gap-3" data-testid="biz-staff">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-medium">Pay for {label}</h2>
        <Button size="sm" className="ml-auto" onClick={() => setEdit('new')} data-testid="biz-new-staff"><Plus /> New person</Button>
      </div>
      {sheet === null ? <p className="text-sm text-muted-foreground">Loading…</p> : !sheet.length
        ? <Empty icon={Users} title="No staff yet" description="Add the people who work for you with their pay; then pay them here each month." />
        : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card" data-testid="biz-pay-list">
            {sheet.map((l) => (
              <li key={l.staff.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => setEdit(l.staff)}>
                  <span className="font-medium">{l.staff.name}</span>{l.staff.role && <span className="ml-2 text-xs text-muted-foreground">{l.staff.role}</span>}
                  <span className="ml-2 text-xs text-muted-foreground">{inr(l.staff.payRate)} a {l.staff.payType === 'daily' ? 'day' : 'month'}</span>
                </button>
                {l.pay
                  ? <><span className="text-xs text-emerald-700 dark:text-emerald-400">Paid {inr(l.pay.net)} on {day(l.pay.paidOn)}</span><Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void undo(l)}>Undo</Button></>
                  : <Button variant="outline" size="sm" onClick={() => setPaying(l)} data-testid="biz-pay-person">Pay</Button>}
              </li>
            ))}
          </ul>
        )}
      <StaffDialog open={edit !== null} staff={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); onChanged() }} />
      <PayDialog line={paying} month={month} onClose={() => setPaying(null)} onDone={() => { setPaying(null); onChanged() }} />
    </div>
  )
}
