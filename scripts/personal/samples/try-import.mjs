#!/usr/bin/env node
/**
 * DEVELOPER TOOL: imports a sample package into a fresh test copy (boot.mjs) the way a person would, through
 * Home > Import package > Choose file > Import, then runs the app and takes a screenshot of each screen
 * (OUT/shots/import-<name>-<screen>.png).
 *
 *   OUT=.sandbox/gift-test node scripts/personal/samples/try-import.mjs <file.app.yaml> <Screen,Screen,...>
 */
import fs from 'node:fs'
import path from 'node:path'
import { connect, OUT, sleep, until } from './lib.mjs'

const [file, screens] = process.argv.slice(2)
const name = path.basename(file).split('.')[0]
const { browser, page, state, must } = await connect()
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })
const shot = async (s) => { fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true }); await page.screenshot({ path: path.join(OUT, 'shots', `import-${name}-${s}.png`) }) }
try {
  const before = new Set(((await must('GET', '/workspace')).apps ?? []).map((a) => a.id))
  await page.goto(`${state.origin}/#home`); await page.reload(); await sleep(3000)
  await page.click('[data-testid=import-package-button]')
  await page.waitForSelector('[data-testid=import-dialog]')
  const input = await page.$('[data-testid=import-file]')
  await input.uploadFile(path.resolve(file))
  await until(async () => (await page.$eval('[data-testid=import-text]', (e) => e.value.length)) > 100, 20_000)
  const t0 = Date.now()
  await page.click('[data-testid=import-run]')
  const app = await until(async () => ((await must('GET', '/workspace')).apps ?? []).find((a) => !before.has(a.id)), 120_000, 1000)
  if (!app) { await shot('failed'); throw new Error('no new app after the import') }
  console.log(`imported "${app.name}" (${app.id}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  await sleep(4000); await shot('studio')
  await page.goto(`${state.origin}/#run-${app.id}`); await page.reload(); await sleep(6000)
  for (const s of screens.split(',')) {
    const hit = await page.evaluateHandle((s) => [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === s && e.offsetParent), s)
    if (hit.asElement()) { await hit.asElement().click(); await sleep(2500) } else console.log('no nav item', s)
    await shot(s.toLowerCase())
  }
  const errs = await page.evaluate(() => [...document.querySelectorAll('[role=alert], [data-sonner-toast]')].map((e) => e.textContent.trim()).filter(Boolean))
  if (errs.length) console.log('messages on screen:', errs)
  const tables = (await must('GET', '/workspace')).tables ?? []
  for (const t of tables.filter((x) => !x.system)) {
    const r = await must('POST', '/query', { plan: { version: 2, table: t.name, select: ['id'], take: { n: 5000, from: 'start' } } }).catch(() => null)
    console.log(t.name, r ? ((r.rows ?? r.data ?? []).length >= 5000 ? '5000+' : (r.rows ?? r.data ?? []).length) : 'error', 'rows')
  }
} finally {
  browser.disconnect()
}
