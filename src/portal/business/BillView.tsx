/**
 * A bill as the customer sees it (GET /business/bills/:kind/:id/print): the business with its logo, the customer, the
 * lines, GST when there is any, what is paid and due, and a UPI QR to pay the rest. Print (paper.ts: straight to the
 * chosen printer in the app, A4 or a receipt roll), save as PDF, and share on WhatsApp (wa.me: in the desktop app it opens WhatsApp Web under Socials, ./personal/socials.ts; elsewhere it opens outside).
 * One markup for the screen and the print: plain class names and PAPER_CSS, no Tailwind inside the paper.
 */
import { useEffect, useRef, useState } from 'react'
import { FileDown, MessageCircle, Printer, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { QrSvg } from '@/phone/QrCode'
import { useToast } from '../kit'
import { useBusiness } from '../personal/business'
import { biz, inr, type BillPrint } from './api'
import { PAPER_CSS, PAPER_LABEL, printBill, printerPrefs, shellPrinter } from './paper'
import { PrinterDialog } from './PrinterDialog'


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
          <thead><tr><th>Item</th>{gst && <th className="hsn">HSN/SAC</th>}<th className="num">Qty</th><th className="num">Rate</th>{gst && <th className="num gstcol">GST</th>}<th className="num">Amount</th></tr></thead>
          <tbody>
            {b.lines.map((l, i) => (
              <tr key={i}><td>{l.description}</td>{gst && <td className="hsn">{l.hsn}</td>}<td className="num">{l.quantity}</td><td className="num">₹{l.unitPrice}</td>{gst && <td className="num gstcol">{l.gstRate ? `${l.gstRate}%` : ''}</td>}<td className="num">{inr(l.amount)}</td></tr>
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

export function BillView({ bill, onClose, autoPrint = false }: { bill: { kind: 'bill' | 'gst'; id: string } | null; onClose(): void; autoPrint?: boolean }) {
  const { fail, toast } = useToast()
  const [printerOpen, setPrinterOpen] = useState(false)
  const [printing, setPrinting] = useState(false)
  const printed = useRef<string | null>(null)
  const language = useBusiness()?.language ?? 'en'
  const [b, setB] = useState<BillPrint | null>(null)
  const paper = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!bill) return
    let live = true
    biz.print(bill.kind, bill.id).then((x) => { if (live) setB(x) }).catch((e) => { fail(e); onClose() })
    return () => { live = false; setB(null) }
  }, [bill, fail, onClose])
  const print = async (pdf = false) => {
    const node = paper.current?.firstElementChild as HTMLElement | null
    if (!b || !node) return
    setPrinting(true)
    try {
      const r = await printBill(node, `${b.title} ${b.number}`, { pdf })
      if (r.direct) toast(r.ok ? `Sent to ${printerPrefs().printer}.` : r.problem ?? 'The bill was not printed.', r.ok ? 'success' : 'error')
    } catch (e) { fail(e) } finally { setPrinting(false) }
  }
  // a sale just saved prints by itself when the person asked for that (Printer), once
  useEffect(() => {
    if (!autoPrint || !b || printed.current === b.number || !printerPrefs().autoPrint) return
    printed.current = b.number
    const t = setTimeout(() => void print(), 50)
    return () => clearTimeout(t)
  })
  const direct = !!shellPrinter() && !!printerPrefs().printer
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
            <Button variant="ghost" size="sm" className="mr-auto text-muted-foreground" onClick={() => setPrinterOpen(true)} data-testid="bill-printer"><Settings2 /> Printer: {direct ? printerPrefs().printer : PAPER_LABEL[printerPrefs().paper]}</Button>
            {direct && <Button variant="outline" onClick={() => void print(true)} data-testid="bill-pdf"><FileDown /> PDF</Button>}
            <Button variant="outline" disabled={printing} onClick={() => void print()} data-testid="bill-print"><Printer /> {direct ? 'Print' : 'Print or PDF'}</Button>
            <Button asChild data-testid="bill-whatsapp">
              <a href={wa} target="_blank" rel="noreferrer"><MessageCircle /> {b.party?.phone ? `Send to ${b.party.name} on WhatsApp` : 'Send on WhatsApp'}</a>
            </Button>
          </div>
        )}
        <PrinterDialog open={printerOpen} onClose={() => setPrinterOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}
