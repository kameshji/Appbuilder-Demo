/**
 * Printing a bill straight to a printer (desktop/printer.mjs), with a stand-in window: no real printer is used.
 */
import { describe, expect, it, vi } from 'vitest'
import { printJob, printOptions, printerList, readJob } from './printer.mjs'

const HTML = '<!DOCTYPE html><html><body><div class="pab">Bill</div></body></html>'

function fakeWindow(result: [boolean, string] = [true, '']) {
  const handlers: Record<string, unknown> = {}
  const print = vi.fn((_opts: unknown, done: (ok: boolean, reason: string) => void) => done(...result))
  let destroyed = false
  const win = {
    loadURL: vi.fn(async () => {}),
    isDestroyed: () => destroyed,
    destroy: () => { destroyed = true },
    webContents: { on: (n: string, f: unknown) => { handlers[n] = f }, setWindowOpenHandler: vi.fn(), executeJavaScript: vi.fn(async () => 600), print },
  }
  return { win, print, handlers, get destroyed() { return destroyed } }
}

describe('printing a bill', () => {
  it('lists printers and checks what is sent', () => {
    expect(printerList([{ name: 'EPSON TM-T82', displayName: '', isDefault: true }, { name: '' }])).toEqual([{ name: 'EPSON TM-T82', displayName: 'EPSON TM-T82', isDefault: true }])
    expect(readJob({ html: '<p>x</p>' })).toEqual({ problem: 'Nothing to print.' })
    expect(readJob({ html: HTML, paper: 'legal', copies: 9 }).job).toMatchObject({ paper: 'a4', copies: 5, printer: '' })
  })

  it('A4 keeps margins; a receipt roll is as wide as the paper and as long as the bill', () => {
    expect(printOptions({ printer: 'P', paper: 'a4', copies: 1 }, 0)).toMatchObject({ silent: true, deviceName: 'P', pageSize: 'A4' })
    const r = printOptions({ printer: '', paper: '80mm', copies: 2 }, 1200)
    expect(r.pageSize).toEqual({ width: 80000, height: Math.ceil(1200 * 25400 / 96) + 10000 })
    expect(r).not.toHaveProperty('deviceName')
    expect(printOptions({ printer: '', paper: '58mm', copies: 1 }, 10).pageSize).toEqual({ width: 58000, height: 100000 })
  })

  it('prints in a hidden window and closes it; a missing printer or a failure is a problem', async () => {
    const f = fakeWindow()
    expect(await printJob({ html: HTML, printer: 'P', paper: '58mm' }, { makeWindow: () => f.win, printers: async () => [{ name: 'P' }] })).toEqual({ ok: true })
    expect(f.print.mock.calls[0]![0]).toMatchObject({ deviceName: 'P', pageSize: { width: 58000 } })
    expect(f.win.loadURL.mock.calls[0]![0]).toMatch(/^data:text\/html;charset=utf-8,/)
    expect(f.destroyed).toBe(true)
    const nav = { preventDefault: vi.fn() };
    (f.handlers['will-navigate'] as (e: unknown) => void)(nav)
    expect(nav.preventDefault).toHaveBeenCalled()

    expect(await printJob({ html: HTML, printer: 'Gone' }, { makeWindow: () => fakeWindow().win, printers: async () => [{ name: 'P' }] })).toMatchObject({ ok: false, problem: expect.stringMatching(/not connected/) })
    const bad = fakeWindow([false, 'Printer is offline'])
    expect(await printJob({ html: HTML }, { makeWindow: () => bad.win })).toEqual({ ok: false, problem: 'The bill was not printed (Printer is offline).' })
    expect(bad.destroyed).toBe(true)
  })
})
