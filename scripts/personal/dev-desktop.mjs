#!/usr/bin/env node
/**
 * The PA Studio desktop app from this checkout, for trying it by hand (printer, Socials, the in-app browser).
 * DEVELOPER TOOL, never the real install: its own user-data folder (~/pa-desktop-test; DESKTOP_USER_DATA) with its own
 * database (started by the app from the sandbox PostgreSQL programs), and a licence service of this process on the
 * sample's licence database (scripts/personal/dev-sample.mjs must have run once).
 *
 *   npx vite build && npx vite build -c vite.whiteboard.config.ts     (the app shows dist/)
 *   node scripts/personal/dev-desktop.mjs
 *
 * First start: the app asks for the first-run setup (you choose a test account), then for the licence: the test
 * licence id and key are in .sandbox/desktop-test/licence.txt (git ignores .sandbox). Closing the window ends this.
 * DESKTOP_RESET=1 starts again from nothing. DESKTOP_DEBUG_PORT=9333 opens Chromium's debugging port on 127.0.0.1, so a script
 * can drive the window (puppeteer-core); anything on this computer can then reach the copy's pages, so only for a test.
 *
 * DESKTOP_LIVE=<name> runs a copy as one of the owner's dev test users on the LIVE licence service and gateway
 * (scripts/licence/dev-users.mjs made the licence file .sandbox/dev-users/<name>.json): its own user data
 * (~/pa-dev-<name>, so two test users can run side by side with DESKTOP_DEBUG_PORT apart), the licence file given, the
 * live address for the licence and the cloud (DESKTOP_LIVE_URL, default https://cloud.pothipath.com), and the
 * licence key built into the product. What it posts in the community is real and seen by others until removed.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const root = path.resolve(import.meta.dirname, '..', '..')
const E = process.env

if (E.DESKTOP_LIVE) {
  const name = E.DESKTOP_LIVE
  if (!/^dev-[a-z0-9-]{2,30}$/.test(name)) throw new Error('DESKTOP_LIVE is the name of a dev test user (dev-...).')
  const licence = path.join(root, '.sandbox', 'dev-users', `${name}.json`)
  if (!fs.existsSync(licence)) throw new Error(`No licence file for ${name}: the owner makes it with node scripts/licence/dev-users.mjs create ${name}`)
  const url = (E.DESKTOP_LIVE_URL || 'https://cloud.pothipath.com').replace(/\/+$/, '')
  if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(url)) throw new Error('DESKTOP_LIVE_URL is https://host without a path.')
  const pgBinLive = E.APPBUILDER_PG_BIN || [path.join(root, '.sandbox', 'pg', 'pgsql', 'bin'), path.resolve(root, '..', '..', '..', '.sandbox', 'pg', 'pgsql', 'bin')].find((d) => fs.existsSync(path.join(d, 'postgres.exe')))
  if (!pgBinLive) throw new Error('No PostgreSQL programs found: set APPBUILDER_PG_BIN.')
  if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Build the app first: npx vite build')
  const userData = path.join(os.homedir(), `pa-${name}`)
  if (E.DESKTOP_RESET === '1') fs.rmSync(userData, { recursive: true, force: true })
  const env = { ...E, APPBUILDER_DESKTOP_USER_DATA: userData, APPBUILDER_PG_BIN: pgBinLive, APPBUILDER_PERSONAL_LICENCE_FILE: licence, APPBUILDER_LICENCE_URL: url, APPBUILDER_CLOUD_URL: url }
  delete env.APPBUILDER_LICENCE_PUBLIC_KEY
  delete env.APPBUILDER_LICENCE_PUBLIC_KEY_FILE
  for (const k of Object.keys(env)) if (/^APPBUILDER_DB_/.test(k)) delete env[k]
  console.log(`[desktop-live] ${name} on ${url}; user data ${userData}. Its community posts are real: remove them with dev-users.mjs remove ${name}.`)
  const debugLive = /^\d{4,5}$/.test(E.DESKTOP_DEBUG_PORT ?? '') ? [`--remote-debugging-port=${E.DESKTOP_DEBUG_PORT}`, '--remote-debugging-address=127.0.0.1'] : []
  const live = spawn(path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), [...debugLive, path.join(root, 'desktop', 'main.mjs')], { cwd: root, env, stdio: 'inherit' })
  live.on('exit', (code) => { console.log(`[desktop-live] the app closed (${code})`); process.exit(0) })
  for (const sg of ['SIGINT', 'SIGTERM']) process.on(sg, () => live.kill())
  await new Promise(() => {})
}
const DB = { host: '127.0.0.1', port: Number(E.EXIT_DB_PORT || 5436), user: E.EXIT_DB_USER || 'abdev', password: E.EXIT_DB_PASSWORD || 'abdev-sandbox-only' }
if ([5433, 5174].includes(DB.port)) throw new Error('That port belongs to the real install.')
const SAMPLE = path.join(root, '.sandbox', 'sample', 'state.json')
if (!fs.existsSync(SAMPLE)) throw new Error('Run the sample once first (node scripts/personal/dev-sample.mjs): its licence database is used here.')
const sample = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'))
const HOME = path.join(root, '.sandbox', 'desktop-test')
if (E.DESKTOP_RESET === '1') { fs.rmSync(HOME, { recursive: true, force: true }); fs.rmSync(E.DESKTOP_USER_DATA || path.join(os.homedir(), 'pa-desktop-test'), { recursive: true, force: true }) }
fs.mkdirSync(HOME, { recursive: true })
const STATE = path.join(HOME, 'state.json')

// the PostgreSQL programs: this checkout's sandbox, else the main checkout's (a worktree has none of its own)
const pgBin = E.APPBUILDER_PG_BIN || [path.join(root, '.sandbox', 'pg', 'pgsql', 'bin'), path.resolve(root, '..', '..', '..', '.sandbox', 'pg', 'pgsql', 'bin')].find((d) => fs.existsSync(path.join(d, 'postgres.exe')))
if (!pgBin) throw new Error('No PostgreSQL programs found: set APPBUILDER_PG_BIN.')
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Build the app first: npx vite build')

const mod = (...p) => import(pathToFileURL(path.join(root, ...p)).href)
const { loadSigningKey } = await mod('server', 'core', 'licence', 'answer.ts')
const { runLicenceCli } = await mod('server', 'licence-service', 'cli.ts')
const { createHandler, listen } = await mod('server', 'licence-service', 'service.ts')
const { openDb } = await mod('server', 'licence-service', 'store.ts')
const svcEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${DB.user}:${encodeURIComponent(DB.password)}@${DB.host}:${DB.port}/appbuilder_sample_lic` }
const cli = async (...argv) => { const lines = []; const c = await runLicenceCli(argv, svcEnv, { out: (s) => lines.push(s), err: (s) => lines.push(s) }); if (c !== 0) throw new Error(lines.join('\n')); return lines.join('\n') }

// a test licence of its own, made once
let state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : null
if (!state) {
  const lic = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Desktop test', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', 'personal-hero'))[1]
  const licKey = /^(abl_\S+)$/m.exec(await cli('key', 'issue', lic))[1]
  state = { lic, licKey }
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2), { mode: 0o600 })
  fs.writeFileSync(path.join(HOME, 'licence.txt'), `Test licence for the desktop test copy (not a real licence)\nLicence id: ${lic}\nInstall key: ${licKey}\n`, { mode: 0o600 })
}

const licServer = await listen(createHandler({ db: openDb(svcEnv), key: loadSigningKey(sample.privatePem, sample.keyPass) }), { host: '127.0.0.1', port: 0 })
const env = {
  ...E,
  // a short path: Chromium's site storage (WhatsApp Web's cache) nests deep, and Windows refuses paths over 260 characters
  APPBUILDER_DESKTOP_USER_DATA: E.DESKTOP_USER_DATA || path.join(os.homedir(), 'pa-desktop-test'),
  APPBUILDER_PG_BIN: pgBin,
  APPBUILDER_LICENCE_URL: `http://127.0.0.1:${licServer.address().port}`,
  APPBUILDER_LICENCE_PUBLIC_KEY: sample.publicPem,
}
for (const k of Object.keys(env)) if (/^APPBUILDER_DB_/.test(k)) delete env[k]
console.log(`[desktop-test] starting the app; user data ${env.APPBUILDER_DESKTOP_USER_DATA}; licence for activation in ${path.join(HOME, 'licence.txt')}`)
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
const debug = /^\d{4,5}$/.test(E.DESKTOP_DEBUG_PORT ?? '') ? [`--remote-debugging-port=${E.DESKTOP_DEBUG_PORT}`, '--remote-debugging-address=127.0.0.1'] : []
const child = spawn(electron, [...debug, path.join(root, 'desktop', 'main.mjs')], { cwd: root, env, stdio: 'inherit' })
child.on('exit', (code) => { console.log(`[desktop-test] the app closed (${code})`); licServer.close(); process.exit(0) })
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill())
