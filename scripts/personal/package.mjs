#!/usr/bin/env node
/**
 * Builds a runnable copy of Appbuilder Personal for Windows: Electron, the server, the built portal, the production
 * dependencies and the PostgreSQL 16 programs in one folder. DEVELOPER / RELEASE TOOL.
 *
 *   npm run build
 *   node scripts/personal/package.mjs --pg <PostgreSQL 16 folder with bin, lib, share> [--out release-personal]
 *        [--stamp <personal-licence.json>] [--licence-url https://...]
 *
 * Result: <out>/PA Studio/PA Studio.exe. The copy is the same for every licence except for two
 * small files in resources/app/desktop/licence/: personal-licence.json (the licence stamped into this person's
 * download: `licence-service key stamp <licence> --out ...`) and service.json (the licence service address). Without
 * a stamp the copy starts and stays locked, saying its licence cannot be read.
 *
 * Then scripts/personal/release.mjs signs it and makes the ZIP that people download and copies update to (D91). The
 * copy installs itself for the Windows user at its first start and updates itself (desktop/install.mjs).
 * NOT done here: the program's icon and version details, code signing (the owner decided: not before there are
 * enough sales; an unsigned copy shows a Windows warning, see docs/install/windows.md). The licence public key of the build is server/core/licence/licence-keys.json, which
 * is empty in the repository until the vendor makes the key.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const die = (msg) => { console.error(`ERROR: ${msg}`); process.exit(2) }
const say = (msg) => console.log(msg)

if (process.platform !== 'win32') die('This script packages the Windows copy and runs on Windows.')
const pgHome = path.resolve(opt('pg') || process.env.APPBUILDER_PG_HOME || '')
const out = path.resolve(opt('out') || path.join(root, 'release-personal'))
// the folder and the program file carry the product's name (PA Studio); the user-data and install folders keep their
// first name (desktop/install.mjs ROOT_FOLDER)
const stage = path.join(out, 'PA Studio')
const appDir = path.join(stage, 'resources', 'app')
const TOOLS = ['initdb', 'pg_ctl', 'postgres', 'psql', 'createdb', 'pg_isready', 'pg_dump', 'pg_restore']
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) die('dist/index.html is missing: run npm run build first.')
for (const t of TOOLS) if (!fs.existsSync(path.join(pgHome, 'bin', `${t}.exe`))) die(`--pg must name a PostgreSQL 16 folder; ${t}.exe is not in ${path.join(pgHome, 'bin')}.`)
const pgVersion = execFileSync(path.join(pgHome, 'bin', 'postgres.exe'), ['--version'], { encoding: 'utf8' }).trim()
if (!/\) 16\./.test(pgVersion)) die(`The product ships PostgreSQL 16; ${pgHome} is "${pgVersion}".`)
const electronDist = path.join(root, 'node_modules', 'electron', 'dist')
if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) die('Electron is not installed (npm ci).')
if (out === root || !out.startsWith(root + path.sep) && !opt('out')) die('Refusing this output folder.')

const copyDir = (from, to, keep = () => true) => fs.cpSync(from, to, { recursive: true, filter: (src) => keep(src) })
const notTest = (src) => !/\.test\.ts$/.test(src) && !/[\\/]testdata([\\/]|$)/.test(src)

say(`[1/6] Electron -> ${stage}`)
fs.rmSync(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
fs.mkdirSync(stage, { recursive: true })
copyDir(electronDist, stage)
fs.renameSync(path.join(stage, 'electron.exe'), path.join(stage, 'PA Studio.exe'))
// Electron's own start page must never run in place of the product
fs.rmSync(path.join(stage, 'resources', 'default_app.asar'), { force: true })

say('[2/6] the server, the portal and the shell')
fs.mkdirSync(appDir, { recursive: true })
copyDir(path.join(root, 'server'), path.join(appDir, 'server'), notTest)
copyDir(path.join(root, 'src'), path.join(appDir, 'src'), notTest)
copyDir(path.join(root, 'dist'), path.join(appDir, 'dist'))
fs.mkdirSync(path.join(appDir, 'desktop', 'licence'), { recursive: true })
for (const f of ['main.mjs', 'lib.mjs', 'install.mjs', 'postgres.mjs', 'pg-supervisor.mjs', 'clipboard.mjs', 'browser.mjs', 'preload.cjs', 'pa-studio.ico']) fs.copyFileSync(path.join(root, 'desktop', f), path.join(appDir, 'desktop', f))
fs.copyFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), path.join(appDir, 'THIRD-PARTY-NOTICES.md'))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
  name: 'appbuilder-personal', productName: 'PA Studio', version: pkg.version, private: true, type: 'module', main: 'desktop/main.mjs',
  dependencies: pkg.dependencies, overrides: pkg.overrides, engines: pkg.engines,
}, null, 2) + '\n')
fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(appDir, 'package-lock.json'))

say('[3/6] production dependencies (npm ci --omit=dev)')
execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', '--loglevel=error'], { cwd: appDir, stdio: 'inherit', shell: true })
fs.rmSync(path.join(appDir, 'package-lock.json'), { force: true })
// npm links a package that lives in the project (the whiteboard's stub, a "file:" dependency) instead of copying it.
// A release holds no links (every file is listed and signed, release.ts): each link becomes a copy of what it points at.
const replaceLinks = (dir) => {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name)
    if (d.isSymbolicLink()) {
      const target = path.resolve(dir, fs.readlinkSync(p))
      if (!target.startsWith(appDir + path.sep)) die(`A dependency links outside the program folder: ${p} -> ${target}`)
      fs.rmSync(p, { recursive: true, force: true })
      fs.cpSync(target, p, { recursive: true, dereference: true })
    } else if (d.isDirectory()) replaceLinks(p)
  }
}
replaceLinks(path.join(appDir, 'node_modules'))

say(`[4/6] PostgreSQL programs (${pgVersion})`)
const pgOut = path.join(appDir, 'desktop', 'vendor', 'pgsql')
// programs and their libraries; no pgAdmin, StackBuilder, documentation, headers, import libraries or message catalogues
copyDir(path.join(pgHome, 'bin'), path.join(pgOut, 'bin'), (src) => !/[\\/](stackbuilder|pgAdmin)/i.test(src))
copyDir(path.join(pgHome, 'lib'), path.join(pgOut, 'lib'), (src) => !/\.(lib|a|pdb)$/i.test(src) && !/[\\/]pkgconfig([\\/]|$)/.test(src))
copyDir(path.join(pgHome, 'share'), path.join(pgOut, 'share'), (src) => !/[\\/]share[\\/](locale|doc|man)([\\/]|$)/.test(src))
for (const f of ['server_license.txt', 'COPYRIGHT', 'LICENSE']) if (fs.existsSync(path.join(pgHome, f))) fs.copyFileSync(path.join(pgHome, f), path.join(pgOut, f))

say('[5/6] the licence of this copy')
const stamp = opt('stamp')
if (stamp) fs.copyFileSync(path.resolve(stamp), path.join(appDir, 'desktop', 'licence', 'personal-licence.json'))
const url = opt('licence-url')
if (url) {
  if (!/^https:\/\/[^/]+$/.test(url)) die('--licence-url must be https://host without a path')
  // updates (D91): latest.json and the ZIPs lie on the same host unless --update-url names another place
  const updates = opt('update-url') ?? `${url}/updates/personal`
  if (!/^https:\/\//.test(updates)) die('--update-url must start with https://')
  fs.writeFileSync(path.join(appDir, 'desktop', 'licence', 'service.json'), JSON.stringify({ url, updates }) + '\n')
}

say('[6/6] done')
const size = (dir) => { let n = 0; for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) n += fs.statSync(path.join(e.parentPath ?? e.path, e.name)).size; return n }
const mb = (n) => `${Math.round(n / 1048576)} MB`
say(`  ${path.join(stage, 'PA Studio.exe')}`)
say(`  size: ${mb(size(stage))} (Electron ${mb(size(stage) - size(path.join(stage, 'resources')))}, PostgreSQL ${mb(size(pgOut))}, dependencies ${mb(size(path.join(appDir, 'node_modules')))})`)
say(`  licence file: ${stamp ? 'included (a copy made for one person)' : 'none: the person chooses the file from the sign-up at first start'}; licence service: ${url ?? 'not set'}`)
say('  not code-signed: Windows warns at the first start (docs/install/windows.md); next: scripts/personal/release.mjs')
