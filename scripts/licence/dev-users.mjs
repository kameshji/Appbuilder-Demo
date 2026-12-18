#!/usr/bin/env node
/**
 * PA Studio: dev test users on the LIVE licence service and gateway, for trying the community and other cloud parts
 * with real licences. The OWNER runs this (it signs with his admin key, through scripts/licence/admin.mjs); nothing
 * here holds or prints a key.
 *
 *   node scripts/licence/dev-users.mjs create [name ...]   one licence per name (default: dev-free dev-hero dev-superhero;
 *                                                          the plan follows the name's ending: -free, -hero, -superhero,
 *                                                          else personal-hero), note "dev-test: <name>"
 *   node scripts/licence/dev-users.mjs list                the dev test licences on the service (by their note)
 *   node scripts/licence/dev-users.mjs remove <name ...> | --all
 *                                                          deletes the licence and everything kept for it (its community
 *                                                          account, posts, votes, devices), then the local file
 *
 * Each licence file goes to .sandbox/dev-users/<name>.json (git ignores .sandbox). It holds an install key: it stays on
 * this computer. A test copy uses one with:
 *
 *   $env:DESKTOP_LIVE = 'dev-hero'; node scripts/personal/dev-desktop.mjs
 *
 * Options passed on to admin.mjs: --url <https://...>, --admin-key <file>.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(import.meta.dirname, '..', '..')
export const DIR = path.join(root, '.sandbox', 'dev-users')
export const NOTE = 'dev-test: '
export const NAME_RE = /^dev-[a-z0-9-]{2,30}$/

/** the plan a test user's name asks for */
export function planOf(name) {
  if (name.endsWith('-free')) return 'personal-free'
  if (name.endsWith('-superhero')) return 'personal-superhero'
  return 'personal-hero'
}
/** the licence id inside a licence file (a signed stamp: { payload: base64 of JSON }) */
export function licenceIdOf(file) {
  const stamp = JSON.parse(fs.readFileSync(file, 'utf8'))
  const p = JSON.parse(Buffer.from(String(stamp.payload ?? ''), 'base64').toString('utf8'))
  if (typeof p.licenceId !== 'string' || !/^lic_/.test(p.licenceId)) throw new Error(`${path.basename(file)} is not a licence file.`)
  return p.licenceId
}

function admin(args, pass) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'licence', 'admin.mjs'), ...args, ...pass], { cwd: root, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] })
  if (r.status !== 0) throw new Error(`admin.mjs ${args[0]} failed.`)
  return JSON.parse(r.stdout)
}

async function main(argv) {
  const pass = []
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url' || argv[i] === '--admin-key') pass.push(argv[i], argv[++i])
    else rest.push(argv[i])
  }
  const [cmd, ...names] = rest
  const fileOf = (n) => path.join(DIR, `${n}.json`)
  const bad = names.filter((n) => n !== '--all' && !NAME_RE.test(n))
  if (bad.length) throw new Error(`A test user's name starts with "dev-" (small letters, digits, -): ${bad.join(', ')}`)

  if (cmd === 'create') {
    fs.mkdirSync(DIR, { recursive: true })
    for (const n of names.length ? names : ['dev-free', 'dev-hero', 'dev-superhero']) {
      if (fs.existsSync(fileOf(n))) { console.log(`${n}: already there (${fileOf(n)})`); continue }
      const out = admin(['create', '--plan', planOf(n), '--note', `${NOTE}${n}`, '--out', fileOf(n)], pass)
      console.log(`${n}: ${out.licence?.licenceId} (${planOf(n)}), file ${fileOf(n)}`)
    }
  } else if (cmd === 'list') {
    const all = admin(['list', '--limit', '500'], pass).licences ?? []
    const mine = all.filter((l) => typeof l.note === 'string' && l.note.startsWith(NOTE))
    for (const l of mine) console.log(`${l.note.slice(NOTE.length)}  ${l.licenceId}  ${l.plan}  ${l.state}  file: ${fs.existsSync(fileOf(l.note.slice(NOTE.length))) ? 'here' : 'not on this computer'}`)
    if (!mine.length) console.log('No dev test users on the service.')
  } else if (cmd === 'remove') {
    if (!names.length) throw new Error('Name the test users to remove, or --all.')
    const list = names.includes('--all') ? (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : []) : names
    for (const n of list) {
      if (!fs.existsSync(fileOf(n))) { console.log(`${n}: no file here, skipped (see "list")`); continue }
      const id = licenceIdOf(fileOf(n))
      const shown = admin(['show', id], pass)
      // only a licence this tool made: its note says so
      if (!String(shown.licence?.note ?? '').startsWith(NOTE)) throw new Error(`${id} is not a dev test licence; not removed.`)
      admin(['delete', id], pass)
      fs.rmSync(fileOf(n))
      console.log(`${n}: ${id} deleted with its community account and devices`)
    }
  } else {
    throw new Error('Commands: create [name ...], list, remove <name ...> | --all')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(`ERROR: ${e.message}`); process.exit(1) })
}
