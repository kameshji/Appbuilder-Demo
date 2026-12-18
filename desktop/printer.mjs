/**
 * PA Studio: printing a bill straight to a printer the person chose (A4, or a 58 mm / 80 mm receipt printer), with no
 * print window. No Electron import: the window maker is passed in, so this is tested with a stand-in
 * (desktop/printer.test.ts). desktop/main.mjs answers only the server's own pages.
 *
 * The page sends the bill as a whole HTML document (its own markup and CSS, no script of its own). It is loaded in a
 * hidden, sandboxed window with no preload script, no navigation and no new windows, measured, printed, and closed.
 */

export const PAPERS = ['a4', '80mm', '58mm']
export const MAX_HTML = 2 * 1024 * 1024
const MICRONS_PER_PX = 25400 / 96

/** the printers the system has, as the page shows them */
export function printerList(list) {
  return (Array.isArray(list) ? list : []).map((p) => ({ name: String(p.name ?? ''), displayName: String(p.displayName || p.name || ''), isDefault: !!p.isDefault }))
    .filter((p) => p.name)
}

/** what is asked to print, checked: { html, printer, paper, copies } or a problem */
export function readJob(job) {
  const j = job && typeof job === 'object' ? job : {}
  const html = typeof j.html === 'string' ? j.html : ''
  if (!html.startsWith('<!DOCTYPE html>')) return { problem: 'Nothing to print.' }
  if (html.length > MAX_HTML) return { problem: 'The bill is too large to print.' }
  const paper = PAPERS.includes(j.paper) ? j.paper : 'a4'
  const copies = Math.min(5, Math.max(1, Math.floor(Number(j.copies) || 1)))
  const printer = typeof j.printer === 'string' ? j.printer.slice(0, 300) : ''
  return { job: { html, printer, paper, copies } }
}

/** Electron's print options: A4 with margins, or a receipt roll as wide as the paper and as long as the bill */
export function printOptions({ printer, paper, copies }, heightPx) {
  const base = { silent: true, printBackground: true, copies, ...(printer ? { deviceName: printer } : {}) }
  if (paper === 'a4') return { ...base, pageSize: 'A4', margins: { marginType: 'default' } }
  const width = paper === '58mm' ? 58000 : 80000
  const height = Math.max(100000, Math.ceil((Number(heightPx) || 0) * MICRONS_PER_PX) + 10000)
  return { ...base, pageSize: { width, height }, margins: { marginType: 'none' } }
}

/**
 * prints one job: makeWindow() gives a hidden BrowserWindow (sandboxed, no preload). Resolves { ok, problem? }.
 * A printer that is not there, or turned off, ends in a problem the page shows.
 */
export async function printJob(raw, { makeWindow, printers = async () => [], timeoutMs = 60_000 }) {
  const { job, problem } = readJob(raw)
  if (problem) return { ok: false, problem }
  if (job.printer && !(await printers()).some((p) => p.name === job.printer)) return { ok: false, problem: `The printer "${job.printer}" is not connected. Choose another under Printer.` }
  const win = makeWindow()
  const wc = win.webContents
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(job.html)}`)
    const height = job.paper === 'a4' ? 0 : await wc.executeJavaScript('document.documentElement.scrollHeight', true).catch(() => 0)
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, problem: 'The printer did not answer.' }), timeoutMs)
      wc.print(printOptions(job, height), (ok, reason) => {
        clearTimeout(timer)
        resolve(ok ? { ok: true } : { ok: false, problem: reason === 'cancelled' ? 'Printing was cancelled.' : `The bill was not printed${reason ? ` (${reason})` : ''}.` })
      })
    })
  } catch {
    return { ok: false, problem: 'The bill could not be printed.' }
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}
