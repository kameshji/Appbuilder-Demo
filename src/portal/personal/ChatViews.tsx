/**
 * PA Studio, AI first (docs/plan/ai-first-restructure.md, phase 2): what a tool read or changed, shown in the chat as a
 * small table, a card or a bar chart. Built only from the tool's own result (viewFor in platform/assistant-ui.ts), never
 * from the model's text, so what the person sees is what the app holds.
 */
import { useMemo, useState } from 'react'
import { AppWindow, BarChart3, ExternalLink, Table2, FileText, LayoutGrid, ListPlus, MessageCircle, Printer, ReceiptText, Share2 } from 'lucide-react'
import { platform } from '@/platform'
import { billText, whatsappLink, type View } from '@/platform/assistant-ui'
import { Button } from '@/components/ui/button'
import { phoneShare } from '@/phone/app-bridge'
import { createAutoApp } from '@/autoapp/create'
import { errMsg, useToast } from '../kit'
import { openAppTab } from '../workspace'
import { setAppChatOpen } from './AppChat'

const BOX = 'w-full max-w-2xl overflow-hidden rounded-lg border border-border bg-background text-sm'
const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })

function Head({ icon: Icon, title, href, note }: { icon: typeof Table2; title: string; href?: string; note?: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      {note && <span className="shrink-0 text-[11px] text-muted-foreground">{note}</span>}
      {href && (
        <a href={href} className="inline-flex shrink-0 items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" data-testid="assistant-view-open">
          Open <ExternalLink className="size-3" aria-hidden />
        </a>
      )}
    </div>
  )
}

/** lists the assistant just made: their columns, and one click to make an app for them (the same generator as Today's kits) */
function ListsView({ view }: { view: Extract<View, { type: 'lists' }> }) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<string | null>(null)
  const make = async () => {
    setBusy(true)
    try {
      await platform.tables.refreshDefs?.()
      const known = new Set(platform.getState().tables.map((t) => t.name))
      const tables = view.lists.map((l) => l.table).filter((t) => known.has(t))
      if (!tables.length) throw new Error('These lists are not here any more.')
      const name = view.lists.length === 1 ? `${view.lists[0]!.title} app` : `${view.lists.slice(0, 3).map((l) => l.title).join(', ')} app`
      const { meta } = await createAutoApp({ name, device: 'desktop', width: 1280, height: 800, tables })
      setMade(meta.id)
      openAppTab(meta.id)
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={BOX} data-testid="assistant-view" data-view="lists">
      <Head icon={ListPlus} title={view.title} href="#tables" />
      <ul className="grid gap-1.5 px-3 py-2">
        {view.lists.map((l) => (
          <li key={l.table} className="text-xs" data-testid="assistant-view-list" data-table={l.table}>
            <span className="font-medium">{l.title}</span>
            <span className="text-muted-foreground">: {l.columns.join(', ')}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        {made
          ? <Button size="sm" variant="outline" onClick={() => openAppTab(made)} data-testid="assistant-open-app"><LayoutGrid /> Open the app</Button>
          : <Button size="sm" disabled={busy} onClick={() => void make()} data-testid="assistant-make-app"><LayoutGrid /> {busy ? 'Making the app...' : view.lists.length === 1 ? 'Make an app for it' : 'Make an app for them'}</Button>}
        <span className="text-[11px] text-muted-foreground">Or tell the assistant the first entries.</span>
      </div>
    </section>
  )
}

/** an app the assistant made or changed: what was done, and the button that opens it with the chat beside it */
function AppView({ view }: { view: Extract<View, { type: 'app' }> }) {
  const { toast } = useToast()
  const open = async () => {
    try {
      await platform.tables.refreshDefs?.()
      if (!platform.getState().apps.some((a) => a.id === view.app)) throw new Error('This app is not there any more.')
      setAppChatOpen(true)
      openAppTab(view.app)
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }
  return (
    <section className={BOX} data-testid="assistant-view" data-view="app" data-app={view.app}>
      <Head icon={AppWindow} title={view.made ? `New app: ${view.title}` : view.title} note={view.made ? undefined : 'changed'} />
      {view.changes.length > 0 && (
        <ul className="grid gap-1 px-3 py-2 text-xs" data-testid="assistant-app-changes">
          {view.changes.map((c, i) => <li key={i} className="flex gap-1.5"><span aria-hidden className="text-muted-foreground">•</span><span className="min-w-0">{c}</span></li>)}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        <Button size="sm" variant={view.made ? 'default' : 'outline'} onClick={() => void open()} data-testid="assistant-open-app"><AppWindow /> Open the app</Button>
        <span className="text-[11px] text-muted-foreground">It opens with this chat beside it; ask for more changes there.</span>
      </div>
    </section>
  )
}

/** a WhatsApp message to send: the text, and the link that opens WhatsApp with it written (sending stays the person's tap) */
function ShareView({ view }: { view: Extract<View, { type: 'share' }> }) {
  const share = useMemo(phoneShare, [])
  return (
    <section className={`${BOX} max-w-md`} data-testid="assistant-view" data-view="share">
      <Head icon={MessageCircle} title={view.title} note={view.phone ? `+${view.phone}` : undefined} />
      <p className="whitespace-pre-wrap break-words px-3 py-2 text-sm" data-testid="assistant-share-text">{view.text}</p>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        <Button size="sm" asChild>
          <a href={whatsappLink(view.text, view.phone)} target="_blank" rel="noopener noreferrer" data-testid="assistant-share-whatsapp"><MessageCircle /> Open in WhatsApp</a>
        </Button>
        {share && <Button size="sm" variant="outline" onClick={() => share(view.text)} data-testid="assistant-share-phone"><Share2 /> Share</Button>}
        <span className="text-[11px] text-muted-foreground">{view.phone ? 'You send it from WhatsApp.' : 'Pick the chat in WhatsApp, then send.'}</span>
      </div>
    </section>
  )
}

type Bill = Extract<View, { type: 'bill' }>
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!)
/** the bill as a page of its own, printed from a hidden frame (the browser's Print also saves a PDF) */
function printBill(b: Bill) {
  const rows = b.lines.map((l) => `<tr><td>${esc(l.item)}</td><td class="n">${l.qty ?? ''}</td><td class="n">${l.rate !== null ? fmt(l.rate) : ''}</td><td class="n">${fmt(l.amount)}</td></tr>`).join('')
  const sums = [`<tr class="t"><td colspan="3">Total</td><td class="n">${fmt(b.total)}</td></tr>`]
  if (b.paid !== null) sums.push(`<tr><td colspan="3">Paid</td><td class="n">${fmt(b.paid)}</td></tr>`, `<tr class="t"><td colspan="3">Due</td><td class="n">${fmt(b.due ?? b.total - b.paid)}</td></tr>`)
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(b.title)}</title><style>
body{font:14px/1.5 system-ui,sans-serif;color:#111;margin:32px}h1{font-size:20px;margin:0 0 4px}p{margin:0;color:#555}
table{width:100%;border-collapse:collapse;margin-top:20px}th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left}
th{font-weight:600;color:#555}.n{text-align:right}.t td{font-weight:600}.note{margin-top:16px;white-space:pre-wrap}</style></head><body>
<h1>${esc(b.from)}</h1><p>Bill to ${esc(b.to)} &middot; ${esc(b.date)}</p>
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>${rows}${sums.join('')}</tbody></table>
${b.note ? `<p class="note">${esc(b.note)}</p>` : ''}</body></html>`
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'
  frame.setAttribute('aria-hidden', 'true')
  document.body.appendChild(frame)
  const doc = frame.contentDocument!
  doc.open()
  doc.write(html)
  doc.close()
  setTimeout(() => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 60_000)
  }, 100)
}

/** a bill to print or share: what the assistant read or was told, added up here */
function BillView({ view }: { view: Bill }) {
  const share = useMemo(phoneShare, [])
  return (
    <section className={`${BOX} max-w-md`} data-testid="assistant-view" data-view="bill">
      <Head icon={ReceiptText} title={view.title} note={view.date} />
      <div className="px-3 py-2">
        <p className="text-xs text-muted-foreground">From {view.from} to {view.to}</p>
        <table className="mt-1.5 w-full border-collapse text-xs">
          <tbody>
            {view.lines.map((l, i) => (
              <tr key={i} className="border-b border-border/60">
                <td className="py-1 pr-2">{l.item}{l.qty !== null && l.rate !== null ? <span className="text-muted-foreground"> ({fmt(l.qty)} x {fmt(l.rate)})</span> : null}</td>
                <td className="py-1 text-right tabular-nums">{fmt(l.amount)}</td>
              </tr>
            ))}
            <tr className="font-medium"><td className="py-1">Total</td><td className="py-1 text-right tabular-nums" data-testid="assistant-bill-total">{fmt(view.total)}</td></tr>
            {view.paid !== null && <tr><td className="py-0.5 text-muted-foreground">Paid</td><td className="py-0.5 text-right tabular-nums">{fmt(view.paid)}</td></tr>}
            {view.paid !== null && <tr className="font-medium"><td className="py-0.5">Due</td><td className="py-0.5 text-right tabular-nums" data-testid="assistant-bill-due">{fmt(view.due ?? view.total - view.paid)}</td></tr>}
          </tbody>
        </table>
        {view.note && <p className="mt-1.5 whitespace-pre-wrap text-xs text-muted-foreground">{view.note}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        {/* the phone app's WebView cannot print: there, the phone's share menu */}
        {share
          ? <Button size="sm" variant="outline" onClick={() => share(billText(view))} data-testid="assistant-bill-share"><Share2 /> Share</Button>
          : <Button size="sm" variant="outline" onClick={() => printBill(view)} data-testid="assistant-bill-print"><Printer /> Print or save PDF</Button>}
        <Button size="sm" asChild>
          <a href={whatsappLink(billText(view), view.phone)} target="_blank" rel="noopener noreferrer" data-testid="assistant-bill-whatsapp"><MessageCircle /> Share on WhatsApp</a>
        </Button>
      </div>
    </section>
  )
}

export function ViewBlock({ view }: { view: View }) {
  if (view.type === 'bill') return <BillView view={view} />
  if (view.type === 'lists') return <ListsView view={view} />
  if (view.type === 'app') return <AppView view={view} />
  if (view.type === 'share') return <ShareView view={view} />
  if (view.type === 'table') {
    return (
      <section className={BOX} data-testid="assistant-view" data-view="table">
        <Head icon={Table2} title={view.title} href={view.href} note={`${view.rows.length}${view.more ? '+' : ''} ${view.rows.length === 1 ? 'row' : 'rows'}`} />
        {view.rows.length === 0 ? <p className="px-3 py-2 text-xs text-muted-foreground">Nothing here yet.</p> : (
          <div className="max-h-80 overflow-auto">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-background">
                <tr>{view.columns.map((c, i) => <th key={i} scope="col" className="border-b border-border px-3 py-1.5 text-left font-medium text-muted-foreground">{c}</th>)}</tr>
              </thead>
              <tbody>
                {view.rows.map((r, i) => (
                  <tr key={i} className="border-b border-border/60 last:border-0">
                    {r.map((v, j) => <td key={j} className="max-w-56 truncate px-3 py-1.5" title={v}>{v || <span className="text-muted-foreground">-</span>}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {view.more && <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">Showing the first {view.rows.length}. Open the list to see all.</p>}
      </section>
    )
  }
  if (view.type === 'card') {
    return (
      <section className={`${BOX} max-w-md`} data-testid="assistant-view" data-view="card">
        <Head icon={FileText} title={view.title} href={view.href} />
        <dl className="grid gap-1 px-3 py-2">
          {view.fields.map(([k, v], i) => (
            <div key={i} className="grid grid-cols-[7rem_1fr] gap-2 text-xs">
              <dt className="truncate text-muted-foreground">{k}</dt>
              <dd className="min-w-0 whitespace-pre-wrap break-words">{v || <span className="text-muted-foreground">-</span>}</dd>
            </div>
          ))}
        </dl>
      </section>
    )
  }
  const top = Math.max(0, ...view.values)
  return (
    <section className={BOX} data-testid="assistant-view" data-view="chart">
      <Head icon={BarChart3} title={view.title} href={view.href} note={view.measure} />
      {view.labels.length === 0 ? <p className="px-3 py-2 text-xs text-muted-foreground">Nothing to count yet.</p> : (
        <ul className="grid gap-1.5 px-3 py-2" aria-label={`${view.title}: ${view.measure}`}>
          {view.labels.map((l, i) => {
            const v = view.values[i] ?? 0
            return (
              <li key={i} className="grid grid-cols-[minmax(5rem,9rem)_1fr_auto] items-center gap-2 text-xs">
                <span className="truncate text-muted-foreground" title={l}>{l}</span>
                <span className="h-2.5 overflow-hidden rounded-sm bg-muted" aria-hidden>
                  <span className="block h-full rounded-sm bg-primary/70" style={{ width: `${top > 0 ? Math.max(2, (Math.max(0, v) / top) * 100) : 0}%` }} />
                </span>
                <span className="tabular-nums">{fmt(v)}</span>
              </li>
            )
          })}
        </ul>
      )}
      {view.total !== undefined && view.labels.length > 1 && <p className="border-t border-border px-3 py-1.5 text-xs" data-testid="assistant-view-total">Total: <span className="font-medium tabular-nums">{fmt(view.total)}</span></p>}
    </section>
  )
}
