/**
 * Bring in customers, suppliers or products from the Excel or CSV sheet the person already keeps (docs/plan/
 * pa-onboarding-smb.md, phase B). The server reads the first sheet; each field is matched to a column by its heading
 * (the person can change it); the first rows are shown; names already there are skipped; what a customer still owes
 * becomes an opening balance. A ready template can be downloaded.
 */
import { useEffect, useMemo, useState } from 'react'
import { Download, FileSpreadsheet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { fieldSelect } from '../ScheduleFields'
import { useToast } from '../kit'
import { biz, inr, type ImportResult, type ImportWhat } from './api'
import { useBusiness } from '../personal/business'
import { wordsFor } from '@/platform/business-starter'

interface FieldDef { key: string; label: string; words: string[]; required?: boolean }
const PARTY = (owes: string): FieldDef[] => [
  { key: 'name', label: 'Name', words: ['name', 'naam', 'customer', 'party', 'supplier', 'client', 'patient', 'tenant'], required: true },
  { key: 'phone', label: 'Phone', words: ['phone', 'mobile', 'contact', 'whatsapp', 'number', 'no.'] },
  { key: 'email', label: 'E-mail', words: ['email', 'e-mail', 'mail'] },
  { key: 'address', label: 'Address', words: ['address', 'pata', 'city', 'area'] },
  { key: 'gstin', label: 'GSTIN', words: ['gstin', 'gst'] },
  { key: 'owes', label: owes, words: ['owe', 'due', 'baaki', 'baki', 'udhaar', 'udhar', 'balance', 'outstanding', 'receivable', 'payable', 'amount'] },
]
export const FIELDS: Record<ImportWhat, FieldDef[]> = {
  customers: PARTY('They owe you (₹)'),
  suppliers: PARTY('You owe them (₹)'),
  products: [
    { key: 'name', label: 'Name', words: ['name', 'naam', 'product', 'item', 'service', 'saman'], required: true },
    { key: 'price', label: 'Price (₹)', words: ['sale price', 'price', 'rate', 'mrp', 'amount', 'daam'] },
    { key: 'kind', label: 'Goods or service', words: ['kind', 'type'] },
    { key: 'hsn', label: 'HSN/SAC', words: ['hsn', 'sac'] },
    { key: 'gstRate', label: 'GST %', words: ['gst', 'tax'] },
  ],
}
const TEMPLATE: Record<ImportWhat, string> = {
  customers: 'Name,Phone,E-mail,Address,GSTIN,They owe you\r\nRavi Kumar,98260 11111,,Rajwada Indore,,1500\r\n',
  suppliers: 'Name,Phone,E-mail,Address,GSTIN,You owe them\r\nGupta Wholesale,98270 11111,,Siyaganj Indore,,3000\r\n',
  products: 'Name,Price,Goods or service,HSN/SAC,GST %\r\nSugar,45,goods,,\r\nHome delivery,30,service,,\r\n',
}
const WHAT_WORD: Record<ImportWhat, string> = { customers: 'customers', suppliers: 'suppliers', products: 'products and services' }

/** each field's column: the first heading (not taken yet) that holds one of its words; the name falls back to the first column */
export function matchColumns(what: ImportWhat, headers: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  const used = new Set<string>()
  for (const f of FIELDS[what]) {
    // the words in order: "sale price" wins over "price" (a Vyapar export has both a sale and a purchase price)
    let h: string | undefined
    for (const w of f.words) if (!h) h = headers.find((x) => !used.has(x) && x.toLowerCase().includes(w))
    if (h) { out[f.key] = h; used.add(h) }
  }
  if (!out.name && headers[0] && !used.has(headers[0])) out.name = headers[0]
  return out
}

const readBase64 = (f: File) => new Promise<string>((ok, no) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''))
  r.onerror = () => no(new Error('The file could not be read.'))
  r.readAsDataURL(f)
})

export function ImportDialog({ what, open, onClose, onDone }: { what: ImportWhat; open: boolean; onClose(): void; onDone(): void }) {
  const { fail, toast } = useToast()
  const customers = wordsFor(useBusiness()?.type ?? '').customers.toLowerCase()
  const word = what === 'customers' ? customers : WHAT_WORD[what]
  const [sheet, setSheet] = useState<{ name: string; headers: string[]; records: Record<string, string>[]; more: boolean } | null>(null)
  const [cols, setCols] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  useEffect(() => { if (open) { setSheet(null); setCols({}); setResult(null) } }, [open])
  const rows = useMemo(() => (sheet ? sheet.records.map((r) => Object.fromEntries(FIELDS[what].filter((f) => cols[f.key]).map((f) => [f.key, r[cols[f.key]] ?? '']))) : []), [sheet, cols, what])

  const pick = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    try {
      const s = await biz.readSheet(f.name, await readBase64(f), what)
      if (!s.records.length) { toast('That sheet has no rows under its headings.', 'error'); return }
      setSheet({ name: f.name, ...s })
      setCols(matchColumns(what, s.headers))
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const run = async () => {
    setBusy(true)
    try { setResult(await biz.importRows(what, rows)); onDone() } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const template = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿', TEMPLATE[what]], { type: 'text/csv' }))
    a.download = `pa-studio-${what}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" data-testid="biz-import">
        <DialogHeader>
          <DialogTitle>Bring in your {word}</DialogTitle>
          <DialogDescription>From the sheet you keep now, or from Tally or Vyapar. Names already in PA Studio are left as they are.</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="grid gap-2 text-sm" data-testid="biz-import-result">
            <p><span className="font-medium">{result.added} added.</span>{result.owed > 0 && <> {inr(result.owed)} still owed, as opening balances.</>}</p>
            {result.skipped.length > 0 && <p className="text-muted-foreground">Already there, left as they are: {result.skipped.slice(0, 12).join(', ')}{result.skipped.length > 12 ? ` and ${result.skipped.length - 12} more` : ''}.</p>}
            {result.problems.length > 0 && (
              <div>
                <p className="font-medium text-amber-700 dark:text-amber-400">Not added ({result.problems.length}):</p>
                <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">{result.problems.slice(0, 20).map((p) => <li key={p.row}>Row {p.row}: {p.message}</li>)}</ul>
              </div>
            )}
          </div>
        ) : !sheet ? (
          <div className="grid gap-3">
            <label className={cn('flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm hover:bg-muted/50', busy && 'pointer-events-none opacity-60')}>
              <FileSpreadsheet className="size-6 text-muted-foreground" aria-hidden />
              <span className="font-medium">{busy ? 'Reading…' : 'Choose an Excel, CSV or Tally file'}</span>
              <span className="text-xs text-muted-foreground">The first sheet is read: one row each, headings in the first row. Up to 2,000 rows. From Vyapar: its Excel export. From Tally: Display &gt; List of Accounts, export as XML.</span>
              <input type="file" accept=".xlsx,.csv,.xml,text/csv,text/xml,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} data-testid="biz-import-file" />
            </label>
            <button type="button" onClick={template} className="flex w-fit items-center gap-1.5 text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground" data-testid="biz-import-template">
              <Download className="size-3.5" aria-hidden /> Get a ready sheet to fill in
            </button>
          </div>
        ) : (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">{sheet.name}: {sheet.records.length} row{sheet.records.length === 1 ? '' : 's'}{sheet.more ? ' (only the first 2,000)' : ''}. Check which column is which.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {FIELDS[what].map((f) => (
                <label key={f.key} className="grid grid-cols-[8rem_1fr] items-center gap-2 text-sm">
                  <span>{f.label}{f.required && <span className="text-muted-foreground"> *</span>}</span>
                  <select className={cn(fieldSelect, 'h-8')} value={cols[f.key] ?? ''} onChange={(e) => setCols((c) => ({ ...c, [f.key]: e.target.value }))} data-testid={`biz-import-col-${f.key}`}>
                    <option value="">{f.required ? 'Choose' : 'Not in the sheet'}</option>
                    {sheet.headers.filter(Boolean).map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-xs" data-testid="biz-import-preview">
                <thead className="bg-muted/50 text-muted-foreground"><tr>{FIELDS[what].filter((f) => cols[f.key]).map((f) => <th key={f.key} className="px-2 py-1.5 text-left font-medium">{f.label}</th>)}</tr></thead>
                <tbody>{rows.slice(0, 5).map((r, i) => <tr key={i} className="border-t border-border">{FIELDS[what].filter((f) => cols[f.key]).map((f) => <td key={f.key} className="max-w-48 truncate px-2 py-1.5">{r[f.key]}</td>)}</tr>)}</tbody>
              </table>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          {result ? <Button onClick={onClose} data-testid="biz-import-close">Done</Button> : (
            <>
              <Button variant="ghost" disabled={busy} onClick={sheet ? () => setSheet(null) : onClose}>{sheet ? 'Another file' : 'Cancel'}</Button>
              {sheet && <Button disabled={busy || !cols.name} onClick={() => void run()} data-testid="biz-import-run">{busy ? 'Adding…' : `Add ${rows.length} ${word}`}</Button>}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
