#!/usr/bin/env node
/**
 * DEVELOPER TOOL: tries the WhatsApp CRM template end to end in the running test copy (boot.mjs) and takes screenshots:
 * the Marketplace, the install dialog with the SAMPLE rows, the plan, then the desktop app (pipeline board, a contact,
 * the WhatsApp sheet, follow-ups, message templates) and the phone app.
 *
 *   OUT=.sandbox/crm node scripts/personal/samples/whatsapp-crm-try.mjs        (screenshots in OUT/shots)
 *
 * WEB=<folder with an index.html> serves that build of the page instead of dist/ (for a UI change not yet in dist/).
 * WhatsApp is never opened: window.open is replaced in the page, and the link it was given is checked.
 */
import fs from 'node:fs'
import path from 'node:path'
import { connect, OUT, sleep, until } from './lib.mjs'

const ID = 'builtin.pa-whatsapp-crm'
const { browser, page, state, must } = await connect()
const shots = path.join(OUT, 'shots')
fs.mkdirSync(shots, { recursive: true })
const shot = async (name) => { await sleep(900); const f = path.join(shots, `${name}.png`); await page.screenshot({ path: f }); console.log('shot', f) }
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1 }
/** clicks the first visible element (inside `within`) whose own text is exactly `text` */
async function clickText(text, within = 'body') {
  const box = await until(() => page.evaluate((t, w) => {
    const root = document.querySelector(w)
    if (!root) return null
    for (const el of root.querySelectorAll('*')) {
      if ([...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim() === t)) {
        const r = el.getBoundingClientRect()
        if (r.width > 0 && r.height > 0) return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      }
    }
    return null
  }, text, within), 15_000)
  if (!box) throw new Error(`no "${text}" on the page`)
  await page.mouse.click(box.x, box.y)
}
const clickControl = async (name) => { const el = await page.waitForSelector(`[data-testid="control-${name}"] button, [data-testid="control-${name}"]`, { visible: true, timeout: 15_000 }); await el.click() }
const opened = () => page.evaluate(() => window.__opened ?? [])
const trapOpen = () => page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null } })

try {
  await page.setBypassServiceWorker(true)
  if (process.env.WEB) {
    const html = fs.readFileSync(path.join(process.env.WEB, 'index.html'), 'utf8')
    await page.setRequestInterception(true)
    page.on('request', (r) => { if (r.isNavigationRequest() && r.url().startsWith(state.origin)) void r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html }); else void r.continue() })
  }
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })

  /* ---- the Marketplace and the install dialog ---- */
  let rec = (await must('GET', '/templates/installed')).items.find((x) => x.templateId === ID && x.status === 'installed')
  if (!rec) {
    await page.goto(`${state.origin}/?t=${Date.now()}#marketplace`, { waitUntil: 'domcontentloaded' })
    const card = `[data-testid="mkt-card-builtin:${ID}"]`
    await page.waitForSelector(card, { timeout: 60_000 })
    // a fresh copy greets with the welcome questions first
    await sleep(1500)
    if (await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Skip setup'))) { await clickText('Skip setup'); await sleep(1200) }
    await shot('01-marketplace')
    await page.click(`[data-testid="mkt-use-builtin:${ID}"]`)
    await page.waitForSelector('[data-testid=tpl-sample]:not([disabled])', { timeout: 30_000 })
    await sleep(2500)
    const ticked = () => page.$eval('[data-testid=tpl-sample]', (b) => b.getAttribute('aria-checked') === 'true' || b.getAttribute('data-state') === 'checked')
    for (let i = 0; i < 3 && !(await ticked()); i++) { await page.click('[data-testid=tpl-sample]'); await sleep(2500) }
    check(await ticked(), 'the SAMPLE rows are ticked')
    await shot('02-install-dialog')
    await page.click('[data-testid=tpl-review]')
    await page.waitForSelector('[data-testid=tpl-main-plan]', { timeout: 30_000 })
    await shot('03-plan')
    await page.click('[data-testid=tpl-install]')
    rec = await until(async () => {
      const without = await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Install without a backup')))
      if (without) await clickText('Install without a backup').catch(() => null)
      return (await must('GET', '/templates/installed')).items.find((x) => x.templateId === ID && x.status === 'installed')
    }, 120_000, 1000)
    check(!!rec, 'installed from the Marketplace')
    await shot('04-installed')
  }
  check(rec.sampleRemaining === 25, `25 SAMPLE rows (${rec.sampleRemaining})`)
  const desk = rec.created.apps.find((a) => a.name === 'WhatsApp CRM')
  const phone = rec.created.apps.find((a) => a.name === 'WhatsApp CRM on the phone')
  check(!!desk && !!phone, `two apps: ${rec.created.apps.map((a) => a.name).join(', ')}`)
  const appId = (x) => x.id
  const contactsTable = rec.created.tables.find((t) => t.slot === 'Contacts').name
  const notesTable = rec.created.tables.find((t) => t.slot === 'Notes').name

  /* ---- the desktop app ---- */
  await page.goto(`${state.origin}/#run-${appId(desk)}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="control-PpBoard"] [data-kanban-card]', { timeout: 60_000 })
  await shot('05-pipeline')
  const totals = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="control-PpSum"][data-testid$="Value"]')].map((e) => e.textContent.trim()))
  check(totals.length === 6 && totals.every((t) => t.startsWith('₹')), `a deal value total per column: ${totals.join(' | ')}`)
  await clickText('SAMPLE Fatima Khan', '[data-testid="control-PpBoard"]')
  await page.waitForSelector('[data-testid="control-CtWhatsApp"]', { visible: true, timeout: 20_000 })
  await shot('06-contact')
  await clickControl('CtWhatsApp')
  await sleep(800)
  await clickText('Price quote', '[data-testid="control-CtWaPick"]')
  await sleep(1200)
  const text = await page.$eval('[data-testid="control-CtWaText"] textarea', (t) => t.value)
  check(text.includes('Fatima Khan') && text.includes('65,000') && !text.includes('{name}'), `the message is filled in: ${text}`)
  await shot('07-whatsapp-sheet')
  const before = (await must('POST', '/query', { plan: { version: 2, table: contactsTable, select: ['id', 'Name', 'LastContacted'], take: { n: 50, from: 'start' } } })).rows.find((r) => r.Name === 'SAMPLE Fatima Khan')
  await trapOpen()
  await clickControl('CtWaGo')
  const urls = await until(async () => { const u = await opened(); return u.length ? u : null }, 10_000)
  const url = urls?.[0] ?? ''
  check(url.startsWith('https://wa.me/919000010003?text='), `the link: ${url.slice(0, 60)}...`)
  check(decodeURIComponent(url.split('?text=')[1] ?? '') === text, 'the link carries the message as written')
  await sleep(1500)
  const after = (await must('POST', '/query', { plan: { version: 2, table: contactsTable, select: ['id', 'Name', 'LastContacted'], take: { n: 50, from: 'start' } } })).rows.find((r) => r.Name === 'SAMPLE Fatima Khan')
  check(!!after?.LastContacted && after.LastContacted !== before?.LastContacted, `last contacted is now (${before?.LastContacted} -> ${after?.LastContacted})`)
  const notes = (await must('POST', '/query', { plan: { version: 2, table: notesTable, select: ['id', 'Note', 'Kind'], take: { n: 200, from: 'start' } } })).rows
  check(notes.some((r) => r.Note === 'WhatsApp opened: Price quote' && r.Kind === 'WhatsApp'), 'the WhatsApp is logged in the notes')
  await shot('08-after-whatsapp')
  await clickText('Follow-ups', '[data-testid="control-CtRail"]')
  await page.waitForSelector('[data-testid="control-FuList"]', { visible: true, timeout: 20_000 })
  await shot('09-follow-ups')
  await clickText('Message templates', '[data-testid="control-FuRail"]')
  await page.waitForSelector('[data-testid="control-MsGrid"]', { visible: true, timeout: 20_000 })
  await shot('10-message-templates')

  /* ---- the phone app ---- */
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 })
  await page.goto(`${state.origin}/#run-${appId(phone)}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="control-PhList"]', { timeout: 60_000 })
  await shot('11-phone-due')
  await clickText('SAMPLE Priya Sharma', '[data-testid="control-PhList"]')
  await page.waitForSelector('[data-testid="control-PcWaList"]', { visible: true, timeout: 20_000 })
  await shot('12-phone-contact')
  await trapOpen()
  await clickText('Namaste', '[data-testid="control-PcWaList"]')
  const purl = (await until(async () => { const u = await opened(); return u.length ? u : null }, 10_000))?.[0] ?? ''
  check(purl.startsWith('https://wa.me/919000010001?text=') && decodeURIComponent(purl.split('?text=')[1] ?? '').startsWith('Namaste Priya Sharma ji!'), `the phone link: ${purl.slice(0, 70)}...`)
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })
  await page.goto(`${state.origin}/#templates`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid=tpl-installed]', { timeout: 30_000 }).catch(() => null)
  await shot('13-templates-installed')
} finally {
  await page.setViewport(null).catch(() => null)
  browser.disconnect()
}
