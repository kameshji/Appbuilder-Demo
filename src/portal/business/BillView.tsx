/**
 * A bill as the customer sees it (GET /business/bills/:kind/:id/print): the business with its logo, the customer, the
 * lines, GST when there is any, what is paid and due, and a UPI QR to pay the rest. Print or save as PDF (the
 * browser's print, from a frame holding only the bill) and share on WhatsApp (wa.me: the desktop app opens it outside).
 * One markup for the screen and the print: plain class names and PAPER_CSS, no Tailwind inside the paper.
 */
import { useEffect, useRef, useState } from 'react'
import { MessageCircle, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { QrSvg } from '@/phone/QrCode'
import { useToast } from '../kit'
import { useBusiness } from '../personal/business'
import { biz, inr, type BillPrint } from './api'

const PAPER_CSS = `
.pab{font:13px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;color:#1f2328;background:#fff;padding:24px;border-radius:12px}
.pab h1{font-size:18px;margin:0}.pab h2{font-size:14px;margin:0;font-weight:600;letter-spacing:.02em}
.pab .top{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;border-bottom:1px solid #d8dde3;padding-bottom:12px;margin-bottom:12px}
.pab .who{display:flex;gap:12px;align-items:flex-start}.pab .logo{width:52px;height:52px;object-fit:contain;border-radius:8px}
.pab .muted{color:#5b636d;font-size:12px}.pab .right{text-align:right}
.pab .to{margin-bottom:12px}.pab table{width:100%;border-collapse:collapse;margin:8px 0}
.pab th{font-size:11px;font-weight:600;color:#5b636d;text-align:left;border-bottom:1px solid #d8dde3;padding:6px 4px}
.pab td{padding:6px 4px;border-bottom:1px solid #eef0f3;vertical-align:top}.pab .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.pab .sum{margin-left:auto;width:min(260px,100%)}.pab .sum div{display:flex;justify-content:space-between;padding:2px 0}
.pab .total{font-weight:700;font-size:15px;border-top:1px solid #d8dde3;margin-top:4px;padding-top:6px!important}
.pab .due{font-weight:600;color:#9a3412}.pab .pay{display:flex;gap:12px;align-items:center;margin-top:14px;padding-top:12px;border-top:1px dashed #d8dde3}
.pab .pay svg{width:96px;height:96px}.pab .foot{margin-top:14px;font-size:11px;color:#5b636d;white-space:pre-line}
.pab .void{color:#b91c1c;font-weight:700}
@media print{@page{margin:12mm}.pab{padding:0}}
`

const rupees = (p: number) => (p / 100).toFixed(2)
/** upi://pay for the amount still due: any UPI app reads it */
export const upiLink = (b: BillPrint) =>
  `upi://pay?pa=${encodeURIComponent(b.business.upiId)}&pn=${encodeURIComponent(b.business.name || 'Payee')}&am=${rupees(b.due)}&cu=INR&tn=${encodeURIComponent(b.number)}`
/** a phone number as WhatsApp wants it: digits only, 91 in front of a ten-digit Indian number */
export const waPhone = (phone: string) => {
  const d = phone.replace(/\D/g, '').replace(/^0+/, '')
  return d.length === 10 ? `91${d}` : d
}
/** the message sent with the bill, in the language the person chose */
export function shareText(b: BillPrint, language: string): string {
  const from = b.business.name ? ` (${b.business.name})` : ''
  const who = b.party?.name ?? ''
  const upi = b.business.upiId && b.due > 0 ? b.business.upiId : ''
  if (language === 'hinglish' || language === 'hi') {
    return [`Namaste${who ? ` ${who}` : ''}, aapka ${b.title.toLowerCase()} ${b.number}${from}: ${inr(b.totals.total)}.`,
      b.paid ? `Mila: ${inr(b.paid)}.` : '', b.due ? `Baaki: ${inr(b.due)}.` : 'Poora paisa mil gaya, dhanyavaad!', upi ? `UPI: ${upi}` : ''].filter(Boolean).join(' ')
  }
  return [`Hello${who ? ` ${who}` : ''}, your ${b.title.toLowerCase()} ${b.number}${from}: ${inr(b.totals.total)}.`,
    b.paid ? `Received: ${inr(b.paid)}.` : '', b.due ? `Due: ${inr(b.due)}.` : 'Paid in full, thank you!', upi ? `UPI: ${upi}` : ''].filter(Boolean).join(' ')
}

export function BillPaper({ b }: { b: BillPrint }) {
  const gst = b.totals.cgst + b.totals.sgst + b.totals.igst + b.totals.cess > 0 || b.kind === 'gst'
  const showQr = b.direction === 'sale' && b.business.upiId && b.due > 0 && !b.cancelled
  return (
    <div className="pab" data-testid="bill-paper">
      <div className="top">
        <div className="who">
          {b.business.logo && <img className="logo" src={b.business.logo} alt="" />}
          <div>
            <h1>{b.business.name || 'Your business'}</h1>
            {b.business.address && <div className="muted">{b.business.address}</div>}
            {(b.business.phone || b.business.email) && <div className="muted">{[b.business.phone, b.business.email].filter(Boolean).join(', ')}</div>}
            {b.business.gstin && <div className="muted">GSTIN {b.business.gstin}</div>}
          </div>
        </div>
        <div className="right">
          <h2>{b.title}{b.cancelled && <span className="void"> (cancelled)</span>}</h2>
          <div className="muted">{b.number}</div>
          <div className="muted">{new Date(`${b.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</div>
        </div>
      </div>
      <div className="to">
        <div className="muted">{b.direction === 'sale' ? 'To' : 'From'}</div>
        <div>{b.party?.name ?? 'Cash sale'}</div>
        {b.party?.address && <div className="muted">{b.party.address}</div>}
        {b.party?.phone && <div className="muted">{b.party.phone}</div>}
        {b.party?.gstin && <div className="muted">GSTIN {b.party.gstin}</div>}
      </div>
      {b.lines.length > 0 && (
        <table>
          <thead><tr><th>Item</th>{gst && <th>HSN/SAC</th>}<th className="num">Qty</th><th className="num">Rate</th>{gst && <th className="num">GST</th>}<th className="num">Amount</th></tr></thead>
          <tbody>
            {b.lines.map((l, i) => (
              <tr key={i}><td>{l.description}</td>{gst && <td>{l.hsn}</td>}<td className="num">{l.quantity}</td><td className="num">₹{l.unitPrice}</td>{gst && <td className="num">{l.gstRate ? `${l.gstRate}%` : ''}</td>}<td className="num">{inr(l.amount)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="sum">
        {gst && <div><span>Taxable value</span><span className="num">{inr(b.totals.taxable)}</span></div>}
        {b.totals.cgst > 0 && <div><span>CGST</span><span className="num">{inr(b.totals.cgst)}</span></div>}
        {b.totals.sgst > 0 && <div><span>SGST</span><span className="num">{inr(b.totals.sgst)}</span></div>}
        {b.totals.igst > 0 && <div><span>IGST</span><span className="num">{inr(b.totals.igst)}</span></div>}
        {b.totals.cess > 0 && <div><span>Cess</span><span className="num">{inr(b.totals.cess)}</span></div>}
        {b.totals.roundOff !== 0 && <div><span>Round off</span><span className="num">{inr(b.totals.roundOff)}</span></div>}
        <div className="total"><span>Total</span><span className="num" data-testid="bill-paper-total">{inr(b.totals.total)}</span></div>
        {b.paid > 0 && <div><span>{b.direction === 'sale' ? 'Received' : 'Paid'}</span><span className="num">{inr(b.paid)}</span></div>}
        <div className={b.due ? 'due' : ''}><span>{b.due ? 'Due' : 'Paid in full'}</span><span className="num" data-testid="bill-paper-due">{b.due ? inr(b.due) : ''}</span></div>
      </div>
      {showQr && (
        <div className="pay" data-testid="bill-paper-upi">
          <QrSvg text={upiLink(b)} label={`UPI QR to pay ${inr(b.due)}`} />
          <div><div>Scan to pay {inr(b.due)} by UPI</div><div className="muted">{b.business.upiId}</div></div>
        </div>
      )}
      {(b.business.footer || b.notice) && <div className="foot">{[b.business.footer, b.notice].filter(Boolean).join('\n')}</div>}
    </div>
  )
}

/** prints only the bill: a hidden frame with the paper's markup and its CSS; "Save as PDF" is in the print window */
function printPaper(node: HTMLElement, title: string) {
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  Object.assign(f.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' })
  document.body.appendChild(f)
  const doc = f.contentDocument!
  doc.open()
  doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title></title><style>${PAPER_CSS}</style></head><body>${node.outerHTML}</body></html>`)
  doc.close()
  doc.title = title
  const go = () => { f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => f.remove(), 1000) }
  const imgs = [...doc.images]
  if (imgs.every((i) => i.complete)) go()
  else Promise.all(imgs.map((i) => new Promise((r) => { i.onload = i.onerror = r }))).then(go)
}

export function BillView({ bill, onClose }: { bill: { kind: 'bill' | 'gst'; id: string } | null; onClose(): void }) {
  const { fail } = useToast()
  const language = useBusiness()?.language ?? 'en'
  const [b, setB] = useState<BillPrint | null>(null)
  const paper = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!bill) return
    let live = true
    biz.print(bill.kind, bill.id).then((x) => { if (live) setB(x) }).catch((e) => { fail(e); onClose() })
    return () => { live = false; setB(null) }
  }, [bill, fail, onClose])
  const wa = b ? `https://wa.me/${b.party?.phone ? waPhone(b.party.phone) : ''}?text=${encodeURIComponent(shareText(b, language))}` : ''
  return (
    <Dialog open={!!bill} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" data-testid="bill-view">
        <DialogHeader>
          <DialogTitle>{b ? `${b.title} ${b.number}` : 'Bill'}</DialogTitle>
          <DialogDescription>Print it, save it as a PDF from the print window, or send it on WhatsApp.</DialogDescription>
        </DialogHeader>
        <style>{PAPER_CSS}</style>
        {b ? <div ref={paper} className="rounded-xl border border-border"><BillPaper b={b} /></div> : <p className="text-sm text-muted-foreground">Loading…</p>}
        {b && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => paper.current?.firstElementChild && printPaper(paper.current.firstElementChild as HTMLElement, `${b.title} ${b.number}`)} data-testid="bill-print"><Printer /> Print or PDF</Button>
            <Button asChild data-testid="bill-whatsapp">
              <a href={wa} target="_blank" rel="noreferrer"><MessageCircle /> {b.party?.phone ? `Send to ${b.party.name} on WhatsApp` : 'Send on WhatsApp'}</a>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
