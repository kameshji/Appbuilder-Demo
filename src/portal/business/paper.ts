/**
 * How a bill is printed: the paper's CSS (A4, or a 58 mm / 80 mm receipt roll), the printer the person chose on this
 * computer (kept on this computer: printers belong to a machine), and the print itself. In the PA Studio app the bill
 * goes straight to the chosen printer (desktop/printer.mjs, no print window); in a browser, or with no printer chosen,
 * the browser's print window opens, where "Save as PDF" is.
 */
export type Paper = 'a4' | '80mm' | '58mm'
export interface PrinterPrefs { printer: string; paper: Paper; copies: number; autoPrint: boolean }
export const DEFAULT_PREFS: PrinterPrefs = { printer: '', paper: 'a4', copies: 1, autoPrint: false }
export const PAPER_LABEL: Record<Paper, string> = { a4: 'A4 page', '80mm': 'Receipt roll, 80 mm', '58mm': 'Receipt roll, 58 mm' }

export const PAPER_CSS = `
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

/** a receipt roll: one narrow column, black on white, small type; HSN and GST columns folded into the item line */
const RECEIPT_CSS = (mm: 58 | 80) => `
@page{size:${mm}mm 400mm;margin:0}
html,body{margin:0;background:#fff}
.pab{width:${mm - 6}mm;padding:2mm 3mm;border-radius:0;font-size:${mm === 58 ? 10 : 11}px;line-height:1.3;color:#000}
.pab .top{display:block;text-align:center;border-bottom:1px dashed #000;padding-bottom:4px;margin-bottom:4px}
.pab .who{display:block}.pab .logo{display:block;margin:0 auto 2px;width:36px;height:36px}
.pab h1{font-size:${mm === 58 ? 12 : 14}px}.pab h2{font-size:inherit;margin-top:4px}.pab .right{text-align:center}
.pab .muted{color:#000;font-size:inherit}.pab .to{margin-bottom:4px}
.pab th,.pab td{padding:1px 0;border:0;color:#000;font-size:inherit}.pab thead{border-bottom:1px dashed #000}
.pab .sum{width:100%;border-top:1px dashed #000;padding-top:2px}.pab .total{font-size:inherit;border-top:0}
.pab .due{color:#000}.pab .pay{display:block;text-align:center;border-top:1px dashed #000;margin-top:4px;padding-top:4px}
.pab .pay svg{width:${mm === 58 ? 30 : 36}mm;height:auto;display:block;margin:0 auto}
.pab .foot{color:#000;font-size:inherit;text-align:center;margin-top:4px}
.pab .hsn,.pab .gstcol{display:none}
`

/** the whole HTML document a bill is printed from */
export function paperDocument(paperHtml: string, paper: Paper, title: string): string {
  const css = PAPER_CSS + (paper === 'a4' ? '' : RECEIPT_CSS(paper === '58mm' ? 58 : 80))
  const esc = title.replace(/[<&>]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' })[c]!)
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc}</title><style>${css}</style></head><body>${paperHtml}</body></html>`
}

const KEY = 'pa.printer'
export function printerPrefs(): PrinterPrefs {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PrinterPrefs>
    return {
      printer: typeof o.printer === 'string' ? o.printer : '',
      paper: o.paper === '80mm' || o.paper === '58mm' ? o.paper : 'a4',
      copies: Math.min(5, Math.max(1, Number(o.copies) || 1)),
      autoPrint: o.autoPrint === true,
    }
  } catch { return DEFAULT_PREFS }
}
export function savePrinterPrefs(p: PrinterPrefs): void {
  try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* private window: the choice lasts this visit */ }
}

export interface ShellPrinter {
  list(): Promise<{ printers: { name: string; displayName: string; isDefault: boolean }[]; problem?: string }>
  print(job: { html: string; printer: string; paper: Paper; copies: number }): Promise<{ ok: boolean; problem?: string }>
}
/** the PA Studio app's printers (desktop/preload.cjs); null in a browser */
export const shellPrinter = (): ShellPrinter | null => (window as unknown as { appbuilderDesktop?: { printer?: ShellPrinter } }).appbuilderDesktop?.printer ?? null

/** the browser's print window, from a hidden frame holding only the bill */
function printWindow(doc: string) {
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  Object.assign(f.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' })
  document.body.appendChild(f)
  const d = f.contentDocument!
  d.open()
  d.write(doc)
  d.close()
  const go = () => { f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => f.remove(), 1000) }
  const imgs = [...d.images]
  if (imgs.every((i) => i.complete)) go()
  else Promise.all(imgs.map((i) => new Promise((r) => { i.onload = i.onerror = r }))).then(go)
}

/**
 * prints a bill's paper. In the app with a printer chosen: straight to it, and the answer says whether it printed.
 * Otherwise (or pdf: true) the print window opens, where the person can also save it as a PDF.
 */
export async function printBill(node: HTMLElement, title: string, o: { pdf?: boolean; prefs?: PrinterPrefs } = {}): Promise<{ ok: boolean; problem?: string; direct: boolean }> {
  const prefs = o.prefs ?? printerPrefs()
  const shell = shellPrinter()
  if (shell && prefs.printer && !o.pdf) {
    const r = await shell.print({ html: paperDocument(node.outerHTML, prefs.paper, title), printer: prefs.printer, paper: prefs.paper, copies: prefs.copies })
    return { ...r, direct: true }
  }
  printWindow(paperDocument(node.outerHTML, o.pdf ? 'a4' : prefs.paper, title))
  return { ok: true, direct: false }
}
