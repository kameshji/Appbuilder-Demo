#!/usr/bin/env node
/**
 * Renders HTML or SVG files to PNG with the local Chrome (headless). Used for the logo's PNG sizes and for the
 * marketing images. DEVELOPER TOOL.
 *
 *   node scripts/brand/render.mjs jobs.json
 *   jobs.json: [{ "in": "file.html|svg", "out": "file.png", "width": 1080, "height": 1350, "scale": 1, "transparent": false }]
 *
 * PUPPETEER_CORE names the folder of puppeteer-core (as for the exit checks); CHROME_PATH the browser.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromePath, puppeteerCorePath } from '../exit-check/browser-env.mjs'

const root = path.resolve(import.meta.dirname, '..', '..')
const jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const puppeteer = (await import(pathToFileURL(path.join(puppeteerCorePath(root), 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default
const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: ['--allow-file-access-from-files', '--force-color-profile=srgb'] })
try {
  const page = await browser.newPage()
  for (const j of jobs) {
    await page.setViewport({ width: j.width, height: j.height, deviceScaleFactor: j.scale ?? 1 })
    const file = path.resolve(j.in)
    if (file.endsWith('.svg')) {
      // an SVG opened on its own, sized to fill the frame (kept in proportion, centred)
      await page.goto(pathToFileURL(file).href, { waitUntil: 'load' })
      await page.evaluate((w, h) => { const s = document.documentElement; s.setAttribute('width', String(w)); s.setAttribute('height', String(h)); s.setAttribute('preserveAspectRatio', 'xMidYMid meet'); s.style.display = 'block' }, j.width, j.height)
    } else {
      await page.goto(pathToFileURL(file).href, { waitUntil: 'load' })
    }
    await page.evaluate(() => document.fonts?.ready)
    fs.mkdirSync(path.dirname(path.resolve(j.out)), { recursive: true })
    const jpeg = /\.jpe?g$/i.test(j.out)
    await page.screenshot({ path: j.out, type: jpeg ? 'jpeg' : 'png', ...(jpeg ? { quality: 92 } : { omitBackground: !!j.transparent }), clip: { x: 0, y: 0, width: j.width, height: j.height } })
  }
  console.log(`rendered ${jobs.length}`)
} finally {
  await browser.close()
}
