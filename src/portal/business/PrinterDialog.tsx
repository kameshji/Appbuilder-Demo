/**
 * The printer for bills on this computer: which printer, A4 or a receipt roll, how many copies, and whether a sale
 * prints as soon as it is saved. In the PA Studio app the printers are listed and a test page can be printed; in a
 * browser only the paper is chosen and the browser's print window opens.
 */
import { useEffect, useState } from 'react'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { fieldSelect } from '../ScheduleFields'
import { useToast } from '../kit'
import { PAPER_LABEL, paperDocument, printerPrefs, savePrinterPrefs, shellPrinter, type Paper, type PrinterPrefs } from './paper'

const TEST_PAGE = (paper: Paper) => `<div class="pab"><div class="top"><div><h1>Test page</h1><div class="muted">PA Studio</div></div></div>
<p>If you can read this, bills print on this printer.</p><table><tbody><tr><td>Paper</td><td class="num">${PAPER_LABEL[paper]}</td></tr><tr><td>Printed</td><td class="num">${new Date().toLocaleString('en-IN')}</td></tr></tbody></table></div>`

export function PrinterDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const { toast } = useToast()
  const shell = shellPrinter()
  const [p, setP] = useState<PrinterPrefs>(printerPrefs)
  const [list, setList] = useState<{ name: string; displayName: string; isDefault: boolean }[] | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setP(printerPrefs())
    if (!shell) return
    let live = true
    shell.list().then((r) => {
      if (!live) return
      setList(r.printers)
      if (r.problem) toast(r.problem, 'error')
    }).catch(() => { if (live) setList([]) })
    return () => { live = false }
  }, [open, shell, toast])

  const test = async () => {
    if (!shell) return
    setBusy(true)
    try {
      const r = await shell.print({ html: paperDocument(TEST_PAGE(p.paper), p.paper, 'Test page'), printer: p.printer, paper: p.paper, copies: 1 })
      toast(r.ok ? 'The test page was sent to the printer.' : r.problem ?? 'The test page was not printed.', r.ok ? 'success' : 'error')
    } finally { setBusy(false) }
  }
  const save = () => { savePrinterPrefs(p); toast('Printer saved for this computer.', 'success'); onClose() }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md" data-testid="printer-dialog">
        <DialogHeader>
          <DialogTitle>Printer for bills</DialogTitle>
          <DialogDescription>{shell ? 'Bills go straight to this printer, with no print window. It is kept on this computer.' : 'In a browser the print window opens. In the PA Studio app you can pick a printer, and bills print straight to it.'}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          {shell && (
            <label className="grid gap-1">
              <span className="font-medium">Printer</span>
              <select className={fieldSelect} value={p.printer} onChange={(e) => setP({ ...p, printer: e.target.value })} data-testid="printer-name">
                <option value="">Ask each time (print window)</option>
                {(list ?? []).map((x) => <option key={x.name} value={x.name}>{x.displayName}{x.isDefault ? ' (default)' : ''}</option>)}
              </select>
              {list && !list.length && <span className="text-xs text-muted-foreground">No printer is set up in Windows. Add one in Windows settings, then open this again.</span>}
            </label>
          )}
          <fieldset className="grid gap-1.5">
            <legend className="mb-1 font-medium">Paper</legend>
            {(Object.keys(PAPER_LABEL) as Paper[]).map((k) => (
              <label key={k} className={cn('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2', p.paper === k ? 'border-primary bg-primary/5' : 'border-border')}>
                <input type="radio" name="paper" className="accent-[var(--primary)]" checked={p.paper === k} onChange={() => setP({ ...p, paper: k })} data-testid={`printer-paper-${k}`} />
                {PAPER_LABEL[k]}
                {k !== 'a4' && <span className="ml-auto text-xs text-muted-foreground">thermal printer</span>}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2">
            <span className="w-20 font-medium">Copies</span>
            <select className={cn(fieldSelect, 'w-20')} value={p.copies} onChange={(e) => setP({ ...p, copies: Number(e.target.value) })} data-testid="printer-copies">
              {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={p.autoPrint} onChange={(e) => setP({ ...p, autoPrint: e.target.checked })} data-testid="printer-auto" />
            <span>Print each sale as soon as it is saved</span>
          </label>
        </div>
        <DialogFooter className="gap-2">
          {shell && <Button variant="outline" disabled={busy} onClick={() => void test()} data-testid="printer-test"><Printer /> Print a test page</Button>}
          <Button onClick={save} data-testid="printer-save">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
