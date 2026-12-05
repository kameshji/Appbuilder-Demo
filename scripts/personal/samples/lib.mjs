/**
 * Shared helpers for the sample-app scripts: connect to the test copy started by boot.mjs, call its API from inside
 * the signed-in window (the same calls the screens make), and a few drawing helpers for recordings. DEVELOPER TOOL.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const OUT = path.resolve(process.env.OUT || path.join(root, '.sandbox', 'samples'))
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(fn, ms, step = 300) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(step) } }

export async function connect() {
  const state = JSON.parse(fs.readFileSync(path.join(OUT, 'state.json'), 'utf8'))
  const shim = process.env.PUPPETEER_CORE || path.join(root, '.sandbox', 'tools', 'shim')
  const puppeteer = (await import(pathToFileURL(path.join(shim, 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${state.debugPort}`, defaultViewport: null })
  const page = await until(async () => { for (const p of await browser.pages()) if ((await p.evaluate(() => location.href).catch(() => '')).startsWith(state.origin)) return p; return null }, 60_000, 500)
  if (!page) throw new Error('no PA Studio window')
  const api = async (m, p, b) => {
    const r = await page.evaluate(async (m, p, b) => { const r = await fetch('/api/v1' + p, { method: m, headers: { 'X-Appbuilder': '1', ...(b !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: b !== undefined ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json() } catch {} return { status: r.status, data: d } }, m, p, b)
    return r
  }
  // the window has its own cookie jar: sign it in once (the made-up person of boot.mjs)
  if ((await api('GET', '/auth/session')).status !== 200) {
    await api('POST', '/auth/login', { email: state.email, password: state.password })
    await page.goto(state.origin + '/#home', { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-testid="portal-root"]', { timeout: 60_000 }).catch(() => null)
  }
  const must = async (m, p, b) => { const r = await api(m, p, b); if (r.status >= 300) throw new Error(`${m} ${p}: ${r.status} ${JSON.stringify(r.data).slice(0, 600)}`); return r.data }
  return { browser, page, state, api, must }
}

/** A seeded random source: every run makes the same sample rows. */
export function rng(seed) {
  let s = seed >>> 0
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  return { next, int: (a, b) => a + Math.floor(next() * (b - a + 1)), pick: (arr) => arr[Math.floor(next() * arr.length)] }
}
