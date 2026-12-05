#!/usr/bin/env node
/** DEVELOPER TOOL: a screenshot of the running test copy. node shot.mjs <hash> <name> [width height] [waitMs] */
import path from 'node:path'
import { connect, OUT, sleep } from './lib.mjs'

const [hash = '#home', name = 'shot', w = '1440', h = '900', wait = '2500'] = process.argv.slice(2)
const { browser, page, state } = await connect()
await page.setViewport({ width: Number(w), height: Number(h), deviceScaleFactor: 1 })
if (hash !== '-') { await page.goto(`${state.origin}/${hash}`, { waitUntil: 'domcontentloaded' }); if (process.env.RELOAD) await page.reload({ waitUntil: 'domcontentloaded' }) }
await sleep(Number(wait))
const file = path.join(OUT, 'shots', `${name}.png`)
await import('node:fs').then((fs) => fs.mkdirSync(path.dirname(file), { recursive: true }))
await page.screenshot({ path: file })
console.log(file)
browser.disconnect()
