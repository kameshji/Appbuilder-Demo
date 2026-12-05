#!/usr/bin/env node
/**
 * DEVELOPER TOOL: exports a built sample app from the running test copy (boot.mjs, then build.mjs) as two packages,
 * through the same API calls as the Export buttons:
 *   <name>.app.yaml       app package with table rows: Home > Import package (any PA Studio)
 *   <name>.solution.yaml  solution package with rows: the app, the tables, the automations and the dashboard
 *
 *   OUT=.sandbox/gift node scripts/personal/samples/export.mjs rentals|subscriptions <folder>
 */
import fs from 'node:fs'
import path from 'node:path'
import { connect, OUT } from './lib.mjs'

const [which, folder] = process.argv.slice(2)
const { META } = await import(`./${which}.mjs`)
const ids = JSON.parse(fs.readFileSync(path.join(OUT, `${META.key}.json`), 'utf8'))
const { browser, must } = await connect()
const slug = META.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
try {
  fs.mkdirSync(folder, { recursive: true })
  const app = await must('GET', `/apps/${ids.app}/package?data=1`)
  fs.writeFileSync(path.join(folder, `${slug}.app.yaml`), app.yaml)
  // a solution holding everything the build made (one per app; made again on each run)
  const name = `${META.name} sample`
  for (const s of (await must('GET', '/workspace')).solutions ?? []) if (s.displayName === name) await must('DELETE', `/solutions/${s.id}`)
  const sol = await must('POST', '/solutions', { displayName: name, publisher: 'PA Studio samples', version: '1.0.0', description: `${META.name}: a sample app with made-up data.` })
  const parts = [['app', ids.app], ...META.tables.map((t) => ['table', ids[t.name]]), ...Object.values(ids.flows ?? {}).map((f) => ['flow', f]), ...(ids.dashboard ? [['dashboard', ids.dashboard]] : [])]
  for (const [kind, id] of parts) await must('POST', `/solutions/${sol.id}/components`, { kind, id })
  const pkg = await must('GET', `/solutions/${sol.id}/package?data=1`)
  fs.writeFileSync(path.join(folder, `${slug}.solution.yaml`), pkg.yaml)
  for (const f of [`${slug}.app.yaml`, `${slug}.solution.yaml`]) console.log(f, (fs.statSync(path.join(folder, f)).size / 1e6).toFixed(2), 'MB')
} finally {
  browser.disconnect()
}
