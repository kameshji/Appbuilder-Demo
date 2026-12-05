#!/usr/bin/env node
/**
 * DEVELOPER TOOL: records the tutorial takes from a running test copy (boot.mjs), one MP4 per scene, through the real
 * PA Studio window (recorder from rec.mjs). The scenes live in rentals-takes.mjs / subscriptions-takes.mjs.
 *
 *   OUT=.sandbox/samples-rentals node scripts/personal/samples/record.mjs rentals [scene,scene...]
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { connect, OUT, sleep, root } from './lib.mjs'
import { recorder, pointer, VW, VH, DPR } from './rec.mjs'

const [which, list] = process.argv.slice(2)
const { META } = await import(`./${which}.mjs`)
const { TAKES } = await import(`./${which}-takes.mjs`)
const { browser, page, state, must } = await connect()
await page.setViewport({ width: VW, height: VH, deviceScaleFactor: DPR })
const ids = () => JSON.parse(fs.readFileSync(path.join(OUT, `${META.key}.json`), 'utf8'))
const r = recorder(page)
const go = async (hash, wait = 3500) => {
  await page.goto(`${state.origin}/${hash}`)
  await page.reload()
  await sleep(wait)
  await pointer(page)
}
/** a Radix select: open it, then choose the option with this text */
const choose = async (trigger, text) => {
  await r.click(trigger)
  await sleep(400)
  const opt = await r.text(text, '[role=listbox]')
  // a long list scrolls inside its box: roll the wheel over it until the option shows
  for (let i = 0; i < 12; i++) {
    const [o, lb] = await opt.evaluate((e) => [e.getBoundingClientRect(), e.closest('[role=listbox]').getBoundingClientRect()].map((b) => ({ y: b.y, h: b.height, x: b.x, w: b.width })))
    if (o.y >= lb.y && o.y + o.h <= lb.y + lb.h) break
    await r.to([lb.x + lb.w / 2, lb.y + lb.h / 2])
    await page.mouse.wheel({ deltaY: o.y > lb.y ? 120 : -120 })
    await sleep(250)
  }
  await r.click(opt)
}
/** build.mjs steps off camera (the app back as designed, fresh sample rows) */
const build = (steps, ...extra) => {
  const b = spawnSync(process.execPath, [path.join(root, 'scripts', 'personal', 'samples', 'build.mjs'), which, '--only', steps, ...extra], { encoding: 'utf8', env: process.env })
  if (b.status !== 0) throw new Error(b.stderr)
}
const ctx = { page, r, go, choose, must, ids, sleep, state, build }
fs.mkdirSync(path.join(OUT, 'rec'), { recursive: true })
try {
  for (const name of (list ? list.split(',') : Object.keys(TAKES))) {
    const take = TAKES[name]
    if (take.prep) await take.prep(ctx)
    await r.start(name)
    try { await take.run(ctx) } finally { await r.stop() }
  }
} finally {
  browser.disconnect()
}
