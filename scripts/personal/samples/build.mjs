#!/usr/bin/env node
/**
 * DEVELOPER TOOL: builds a sample app in the running test copy (boot.mjs) through the app's own API, the same calls
 * its screens make: the tables and their columns, the made-up rows, the canvas app, the automations, a dashboard.
 *
 *   node scripts/personal/samples/build.mjs rentals|subscriptions [--only tables|data|app|flows|dashboard] [--skip <Table>]
 *
 * `--only clean` removes the starter sample (Contacts, Orders and the Contacts app) so a tutorial starts from an empty
 * workspace. `--skip <Table>` leaves one table out (the tutorial makes that one on screen, through the UI); run again without it
 * afterwards and the steps that already happened are kept. Writes OUT/<key>.json with the ids.
 */
import fs from 'node:fs'
import path from 'node:path'
import { connect, OUT } from './lib.mjs'

const args = process.argv.slice(2)
const which = args[0]
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null
const skip = args.includes('--skip') ? args[args.indexOf('--skip') + 1] : null
const step = (s) => (!only && s !== 'clean') || (only && only.includes(s))
const { META } = await import(`./${which}.mjs`)
const { browser, must, api } = await connect()
const idsFile = path.join(OUT, `${META.key}.json`)
const ids = fs.existsSync(idsFile) ? JSON.parse(fs.readFileSync(idsFile, 'utf8')) : {}
const save = () => fs.writeFileSync(idsFile, JSON.stringify(ids, null, 2))

try {
  if (step('clean')) {
    const w = await must('GET', '/workspace')
    for (const a of w.apps ?? []) if (a.name === 'Contacts app') await must('DELETE', `/apps/${a.id}`)
    for (const n of ['Orders', 'Contacts']) { const t = (w.tables ?? []).find((x) => x.name === n); if (t) await must('DELETE', `/tables/${t.id}`) }
    console.log('starter sample removed')
  }
  const ws = await must('GET', '/workspace')
  const have = new Map((ws.tables ?? []).map((t) => [t.name, t]))
  if (step('tables')) {
    for (const t of META.tables) {
      if (t.name === skip) continue
      let tid = have.get(t.name)?.id
      if (!tid) {
        const [first, ...rest] = t.columns
        const made = await must('POST', '/tables', { displayName: t.displayName, name: t.name, description: t.description, columns: [first] })
        tid = made.id ?? made.table?.id
        console.log(`table ${t.name} ${tid}`)
        for (const c of rest) await must('POST', `/tables/${tid}/columns`, c)
      } else {
        // a table made on screen: add the columns it does not have yet
        const def = await must('GET', `/tables/${tid}`)
        const names = new Set((def.columns ?? def.table?.columns ?? []).map((c) => c.name))
        for (const c of t.columns) if (!names.has(c.name)) await must('POST', `/tables/${tid}/columns`, c)
      }
      ids[t.name] = tid
    }
    save()
  }
  if (step('data')) {
    const counts = {}
    for (const t of META.tables) {
      if (t.name === skip) continue
      const r = await must('POST', '/query', { plan: { version: 2, table: t.name, select: ['id'], take: { n: 5000, from: 'start' } } })
      const rows = r.rows ?? r.data ?? []
      counts[t.name] = rows.length
      if (args.includes('--reset') && rows.length) await must('POST', `/data/${t.name}/delete`, { ids: rows.map((x) => x.id) })
    }
    if (args.includes('--reset')) { console.log('rows removed', counts); for (const k in counts) counts[k] = 0 }
    if (Object.values(counts).some((n) => n > 0) && !args.includes('--force')) console.log('rows exist already, data kept', counts)
    else {
      let n = 0
      await META.seed(async (table, values) => {
        if (table === skip) return null
        const v = Object.fromEntries(Object.entries(values).filter(([, x]) => x !== undefined && x !== null && x !== ''))
        const r = await must('POST', `/data/${table}/rows`, { values: v })
        n++
        return r.row.id
      })
      console.log(`${n} rows`)
    }
  }
  if (step('app')) {
    const def = META.appDef()
    if (!ids.app) ids.app = (await must('POST', '/apps', { name: META.name, width: def.width, height: def.height, template: 'blank' })).id
    await must('PUT', `/apps/${ids.app}`, { definition: def })
    console.log(`app ${ids.app}`)
    save()
  }
  if (step('flows')) {
    ids.flows = ids.flows ?? {}
    for (const f of META.flows) {
      const v = await api('POST', '/flows/validate', f)
      if (v.status >= 300 || v.data?.ok === false || (v.data?.issues ?? v.data?.errors ?? []).length) console.log(`flow ${f.name} check:`, JSON.stringify(v.data).slice(0, 800))
      const r = ids.flows[f.name] ? await must('PUT', `/flows/${ids.flows[f.name]}`, f) : await must('POST', '/flows', f)
      ids.flows[f.name] = ids.flows[f.name] ?? r.id ?? r.flow?.id
      console.log(`flow ${f.name} ${ids.flows[f.name]}`)
    }
    save()
  }
  if (step('dashboard') && META.dashboard) {
    const d = META.dashboard
    const r = ids.dashboard ? await must('PATCH', `/dashboards/${ids.dashboard}`, d) : await must('POST', '/dashboards', d)
    ids.dashboard = ids.dashboard ?? r.id ?? r.dashboard?.id
    console.log(`dashboard ${ids.dashboard}`)
    save()
  }
} finally {
  browser.disconnect()
}
