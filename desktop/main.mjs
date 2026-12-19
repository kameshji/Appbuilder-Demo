/**
 * Appbuilder Personal: the desktop shell (Electron main process). docs/plan/personal-spec.md section 4, packages P1
 * and P2; docs/dev/personal.md.
 *
 *   npm run desktop            starts the database and the server on this device and shows the portal in a window
 *
 * What it does: one instance per user-data folder; the bundled PostgreSQL through its supervisor process
 * (desktop/pg-supervisor.mjs: created at first run, loopback only, a password generated here and sealed by the
 * operating system); a free loopback port; the server (server/main.ts) as a child process run by Electron's own Node
 * with APPBUILDER_PRODUCT=personal; one sandboxed window on the server's origin; the first run opens with the setup
 * code already filled in (no console); the window never leaves that origin (other links go to the system browser, web
 * and mail addresses only); quitting stops the server, then the database; a shell that dies takes both with it (IPC
 * disconnect).
 *
 * Files of a copy (next to this file):
 *   vendor/pgsql/bin                 the PostgreSQL programs (scripts/personal/prepare-postgres.mjs puts them there)
 *   licence/personal-licence.json    only in a copy made for one person: handed over to <user data>/licence/ at first start
 *                                    (D90: the licence file is chosen at first start and kept there)
 *   licence/service.json             { "url": "https://..." }: the licence service of this build
 *
 * Settings (development and tests):
 *   APPBUILDER_DESKTOP_USER_DATA   the user-data folder (default: Electron's per-user folder for this app)
 *   APPBUILDER_WORKSPACE           the workspace folder (default: <user data>/workspace)
 *   APPBUILDER_PG_BIN              the PostgreSQL programs (default: vendor/pgsql/bin)
 *   APPBUILDER_DB_HOST ...         an existing PostgreSQL instead of the bundled one (development only: ignored by a
 *                                  packaged copy)
 *   APPBUILDER_DESKTOP_TEST=1      tests: the window is placed off the screen, never takes the focus, and links to the
 *                                  system browser are only recorded
 *   APPBUILDER_DESKTOP_TEST_PERMISSION  tests only: 'allow' answers a web page's permission question in the in-app
 *                                  browser with yes (nobody can press the system dialog); anything else: no
 *   APPBUILDER_DESKTOP_TEST_CLIPBOARD   tests only (with APPBUILDER_DESKTOP_TEST=1): a JSON file that stands in for the
 *                                  system clipboard, so a test never reads or changes what the person has copied
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, safeStorage, session, shell, WebContentsView } from 'electron'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  externalAllowed, freePort, loadDbSettings, permissionAllowed, safeStorageSealer, sameOrigin, saveDbSettings, serverEnv, serverOrigin, setupCodeFrom, startDatabase, startServer,
  waitForServer,
} from './lib.mjs'
import { DB_NAME, DB_USER, binariesProblem, newPassword } from './postgres.mjs'
import { SEND_TO_ARGS, createPhoneLinkCheck, createWatcher, fileClipboard, readClips, readSentFiles, sentToArgs, writeClip } from './clipboard.mjs'
import { createBrowser } from './browser.mjs'
import { printJob, printerList } from './printer.mjs'
import { OLD_SHORTCUT_NAMES, PRODUCT_NAME, iconFor, ROOT_FOLDER, UNINSTALL_KEY, copyIntoPlace, programExe, folderVersion, installRoot, runsInstalled, swapScript, uninstallEntry, uninstallScript, updatesDir } from './install.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const TEST = process.env.APPBUILDER_DESKTOP_TEST === '1'
// the program folder (where the exe is) and the place of the installed copy (desktop/install.mjs, D91)
const exeDir = path.dirname(process.execPath)
const ROOT = installRoot()
const INSTALLED = app.isPackaged && process.platform === 'win32' && runsInstalled(exeDir, ROOT)

app.setName(PRODUCT_NAME)
if (TEST) {
  // the test window is off the screen: Windows would treat it as covered and stop its animation frames, and a page
  // that draws per frame (the whiteboard) would stand still
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  // the install and update check drives copies that the program itself starts (no arguments): the port comes this way
  if (/^\d{1,5}$/.test(process.env.APPBUILDER_DESKTOP_TEST_DEBUG_PORT ?? '')) app.commandLine.appendSwitch('remote-debugging-port', process.env.APPBUILDER_DESKTOP_TEST_DEBUG_PORT)
}
// before anything reads it: the single-instance lock and every profile file live under the user-data folder
// the user-data folder keeps its first name (Appbuilder Personal) whatever the product is called: renaming it would
// leave people's data, licence and database behind
if (process.env.APPBUILDER_DESKTOP_USER_DATA) app.setPath('userData', path.resolve(process.env.APPBUILDER_DESKTOP_USER_DATA))
else app.setPath('userData', path.join(app.getPath('appData'), ROOT_FOLDER))

let mainWindow = null
let server = null
let database = null
let origin = ''
let quitting = false
let browser = null
const browserLog = []
const stateFile = () => path.join(app.getPath('userData'), 'desktop-state.json')
const externalLog = []

function writeState(extra = {}) {
  // no secrets: where the shell's server listens, for diagnostics and the exit check
  const state = { pid: process.pid, serverPid: server?.child.pid ?? null, databasePid: database?.child.pid ?? null, origin, packaged: app.isPackaged, external: externalLog, ...(TEST ? { browser: browserLog } : {}), ...extra }
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(stateFile(), JSON.stringify(state, null, 2))
  } catch {
    // diagnostics only
  }
}

const page = (title, body) => 'data:text/html;charset=utf-8,' + encodeURIComponent(
  `<!doctype html><meta charset="utf-8"><title>PA Studio</title><body style="font:14px system-ui,sans-serif;margin:0;display:grid;place-items:center;height:100vh;background:#f6f7f9;color:#1f2933"><div style="max-width:640px;padding:24px"><h1 style="font-size:18px;margin:0 0 8px">${title}</h1>${body}</div></body>`,
)
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const pre = (lines) => `<pre style="white-space:pre-wrap;font-size:12px;background:#fff;border:1px solid #d9dde3;border-radius:8px;padding:12px">${lines.map(escapeHtml).join('\n')}</pre>`

function openExternal(url) {
  if (!externalAllowed(url)) return
  externalLog.push(url)
  if (TEST) writeState()
  else void shell.openExternal(url)
}

// tests run with windows nobody sees: timers and painting must not be slowed down there
// the preload script offers a page two things: the system clipboard and the in-app browser (answered below, own pages only)
const WEB_PREFERENCES = { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: true, preload: path.join(here, 'preload.cjs'), ...(TEST ? { backgroundThrottling: false } : {}) }
// tests: a real, painted window (screenshots need one) that nobody sees and that never takes the focus
const TEST_WINDOW = TEST ? { x: -20000, y: -20000, skipTaskbar: true, focusable: false, show: false } : {}

/** every window and frame: stays on the server's origin; other web and mail links go to the system browser */
function guard(contents) {
  // a tab of the in-app browser lives in a profile's own session and has its own rules (desktop/browser.mjs)
  if (contents.session !== session.defaultSession) return
  const block = (event, url) => {
    // the shell's own start and error pages are data: pages loaded by the shell, never navigated to by a page
    if (origin && sameOrigin(url, origin)) return
    event.preventDefault()
    openExternal(url)
  }
  contents.on('will-navigate', block)
  contents.on('will-redirect', block)
  contents.setWindowOpenHandler(({ url }) => {
    if (origin && sameOrigin(url, origin)) {
      // the portal's own pop-outs (an app in its own window): same origin, same restrictions
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, ...TEST_WINDOW, webPreferences: WEB_PREFERENCES } }
    }
    openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

/**
 * The system clipboard for the Clipboard page (desktop/preload.cjs asks, desktop/clipboard.mjs decides what is taken).
 * Answered only for the top page of a window when that page is the server's own. Clipboard v2
 * (docs/plan/pa-clipboard-v2.md): while the page has "Keep what I copy" on, the watcher looks once a second and sends
 * each new copy to that page (ab:clipboard:copied); files from Explorer's "Send to" entries go to it too
 * (ab:clipboard:files), kept until a page is there to take them.
 */
/** is the asker the top page of a window of the shell, and one of the server's own pages? (never a tab of the in-app browser: those have no way to ask) */
const own = (event) => !!origin && !!event.senderFrame && event.senderFrame === event.sender.mainFrame && sameOrigin(event.senderFrame.url, origin) && event.sender.session === session.defaultSession

/** files from the "Send to" entries that no page has taken yet, and the page that takes them */
const sentFiles = []
let filesPage = null
function takeSentTo(argv) {
  const got = sentToArgs(argv)
  if (!got) return
  sentFiles.push({ ...readSentFiles(got), action: got.action })
  deliverSentFiles()
}
function deliverSentFiles() {
  if (!filesPage || filesPage.isDestroyed()) return
  while (sentFiles.length) filesPage.send('ab:clipboard:files', sentFiles.shift())
}

function clipboardBridge() {
  const testFile = TEST && process.env.APPBUILDER_DESKTOP_TEST_CLIPBOARD
  const sys = testFile ? fileClipboard(path.resolve(testFile)) : { clipboard, imageFrom: (buf) => nativeImage.createFromBuffer(buf) }
  let watchPage = null
  let timer = null
  const watcher = createWatcher({
    clip: sys.clipboard,
    onItem: (item) => { if (watchPage && !watchPage.isDestroyed()) watchPage.send('ab:clipboard:copied', item) },
  })
  const stopWatching = () => {
    if (timer) clearInterval(timer)
    timer = null
    watchPage = null
  }
  // Windows' Phone Link: when it runs, it moves copies between the phone and this computer itself
  const phoneLink = createPhoneLinkCheck({
    list: (exe) => new Promise((resolve, reject) => {
      execFile('tasklist.exe', ['/FI', `IMAGENAME eq ${exe}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000 }, (e, out) => (e ? reject(e) : resolve(String(out))))
    }),
  })
  ipcMain.handle('ab:clipboard:phoneLink', async (event) => {
    if (!own(event)) return { running: false }
    return { running: await phoneLink() }
  })
  ipcMain.handle('ab:clipboard:watch', (event, on) => {
    if (!own(event)) return { ok: false, problem: 'Not available on this page.' }
    if (!on) {
      if (watchPage === event.sender) stopWatching()
      return { ok: true, watching: false }
    }
    if (watchPage !== event.sender) {
      stopWatching()
      watchPage = event.sender
      event.sender.once('destroyed', () => { if (watchPage === event.sender) stopWatching() })
      // a reload of the page: it switches watching on again when it is back
      event.sender.once('did-navigate', () => { if (watchPage === event.sender) stopWatching() })
      watcher.settle()
      timer = setInterval(() => watcher.tick(), Number(process.env.APPBUILDER_CLIPBOARD_TICK_MS) || 1000)
    }
    return { ok: true, watching: true }
  })
  ipcMain.on('ab:clipboard:ready', (event) => {
    if (!own(event)) return
    filesPage = event.sender
    deliverSentFiles()
  })
  ipcMain.handle('ab:clipboard:read', (event) => {
    if (!own(event)) return { items: [], problem: 'Not available on this page.' }
    try {
      return readClips(sys.clipboard)
    } catch {
      return { items: [], problem: 'The clipboard could not be read.' }
    }
  })
  ipcMain.handle('ab:clipboard:write', (event, item) => {
    if (!own(event)) return { ok: false, problem: 'Not available on this page.' }
    try {
      watcher.wrote()
      const r = writeClip(sys.clipboard, item, sys.imageFrom)
      watcher.settle()
      return r
    } catch {
      return { ok: false, problem: 'The clipboard could not be changed.' }
    }
  })
}

/**
 * The in-app browser for the Browser page (desktop/browser.mjs holds the rules). The page draws the tab strip and
 * says where the page area is; the tabs are views of the main window. Asked through desktop/preload.cjs, answered
 * only for the server's own top page of the main window.
 */
function browserBridge() {
  browser = createBrowser({
    WebContentsView, session, dialog, downloadsDir: () => app.getPath('downloads'),
    window: () => mainWindow, serverOrigin: () => origin, file: path.join(app.getPath('userData'), 'browser.json'),
    test: TEST, testAnswers: { permission: process.env.APPBUILDER_DESKTOP_TEST_PERMISSION },
    log: (entry) => { if (TEST) { browserLog.push(entry); writeState() } },
    onState: (state) => {
      const wc = mainWindow?.webContents
      if (wc && !wc.isDestroyed() && origin && sameOrigin(wc.getURL(), origin)) wc.send('ab:browser:state', state)
    },
  })
  ipcMain.handle('ab:browser', async (event, name, arg) => {
    if (!own(event) || event.sender !== mainWindow?.webContents) return { ok: false, problem: 'Not available on this page.' }
    // tests only: what the assistant of a later package would get, and a picture of a tab
    if (TEST && name === 'test:text') return browser.textOfTab(arg?.tabId)
    if (TEST && name === 'test:picture') return { ok: true, base64: (await browser.pictureOfTab(arg?.tabId))?.toString('base64') ?? null }
    return browser.call(String(name), arg)
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360, height: 860, minWidth: 940, minHeight: 600, autoHideMenuBar: true, ...TEST_WINDOW,
    title: PRODUCT_NAME, icon: path.join(import.meta.dirname, 'pa-studio.ico'), backgroundColor: '#f6f7f9',
    // not slowed down when minimised: the page brings the phone's copies to this computer's clipboard every 2 seconds
    webPreferences: { ...WEB_PREFERENCES, backgroundThrottling: false },
  })
  mainWindow.on('closed', () => { mainWindow = null })
  // the page that placed the tabs is going away (reload, the whiteboard page): hide them until a page asks again
  mainWindow.webContents.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) browser?.hide() })
  if (TEST) mainWindow.showInactive()
  return mainWindow
}

const say = (stream) => (line) => (stream === 'err' ? process.stderr : process.stdout).write(line + '\n')

/** the bundled database: its settings for the server, or null when an existing PostgreSQL is used (development) */
async function startBundledDatabase() {
  const userData = app.getPath('userData')
  // a packaged copy always uses its own database: nothing in the environment points it elsewhere
  if (!app.isPackaged && process.env.APPBUILDER_DB_HOST) return null
  const binDir = (!app.isPackaged && process.env.APPBUILDER_PG_BIN) || path.join(here, 'vendor', 'pgsql', 'bin')
  const problem = binariesProblem(binDir)
  if (problem) throw new Error(problem)
  const file = path.join(userData, 'database.json')
  const dataDir = path.join(userData, 'pgdata')
  const sealer = safeStorageSealer(safeStorage)
  let settings = loadDbSettings(file, sealer)
  if (!settings) {
    if (fs.existsSync(path.join(dataDir, 'PG_VERSION'))) throw new Error('The database of this profile exists, but its password cannot be read (database.json is missing or was made by another Windows user). Nothing was changed.')
    settings = { password: newPassword() }
    // stored before the database is created: a crash in between must not leave a database nobody can open
    saveDbSettings(file, settings, sealer)
  }
  database = startDatabase({
    entry: path.join(here, 'pg-supervisor.mjs'), binDir, dataDir, logFile: path.join(userData, 'logs', 'postgres.log'),
    port: settings.port, password: settings.password, onLine: (line, stream) => say(stream)(line),
  })
  const { port } = await database.ready
  if (port !== settings.port) saveDbSettings(file, { ...settings, port }, sealer)
  return {
    APPBUILDER_DB_HOST: '127.0.0.1', APPBUILDER_DB_PORT: port, APPBUILDER_DB_NAME: DB_NAME, APPBUILDER_DB_USER: DB_USER, APPBUILDER_DB_PASSWORD: settings.password, APPBUILDER_DB_SSL: null,
    // backups use the bundled pg_dump and pg_restore
    APPBUILDER_PG_BIN: binDir,
  }
}

/** the licence of this copy: the stamp file and the licence service address that ship with it */
function licenceSettings() {
  const out = {}
  const shipped = path.join(here, 'licence', 'personal-licence.json')
  // one download for everybody (D90): the licence file the person chooses at first start is kept next to their data,
  // so an update (a new program folder) keeps it. A copy made for one person (with the file inside) hands it over once.
  const kept = path.join(app.getPath('userData'), 'licence', 'personal-licence.json')
  if (app.isPackaged) {
    if (!fs.existsSync(kept) && fs.existsSync(shipped)) {
      fs.mkdirSync(path.dirname(kept), { recursive: true })
      fs.copyFileSync(shipped, kept)
    }
    out.APPBUILDER_PERSONAL_LICENCE_FILE = kept
  } else if (fs.existsSync(shipped)) out.APPBUILDER_PERSONAL_LICENCE_FILE = shipped
  else if (!process.env.APPBUILDER_PERSONAL_LICENCE_FILE) out.APPBUILDER_PERSONAL_LICENCE_FILE = null
  try {
    const service = JSON.parse(fs.readFileSync(path.join(here, 'licence', 'service.json'), 'utf8'))
    if (typeof service.url === 'string' && service.url && (app.isPackaged || !process.env.APPBUILDER_LICENCE_URL)) out.APPBUILDER_LICENCE_URL = service.url
    // updates (D91): only the installed copy updates itself; its program folder and the folder for downloads
    if (typeof service.updates === 'string' && service.updates && INSTALLED) out.APPBUILDER_UPDATE_URL = service.updates
  } catch {
    // no address in this copy: the environment's (development), or activation says so
  }
  if (INSTALLED) {
    out.APPBUILDER_PROGRAM_DIR = exeDir
    out.APPBUILDER_UPDATES_DIR = updatesDir(ROOT)
  }
  return out
}

/* ------------------------------------------------------------------ install, update, uninstall (D91) */

const hiddenPowerShell = (script) => {
  const file = path.join(os.tmpdir(), `appbuilder-personal-${Date.now()}-${process.pid}.ps1`)
  fs.writeFileSync(file, script)
  // started in the temp folder: a process whose working folder is inside the program folder keeps it from being moved.
  // Through "cmd /c start": PowerShell started directly without a console (detached) ends at once without running the
  // script (seen on Windows 11), and one started attached ends with this program; "start" gives it a life of its own
  const ps = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', file].map((a) => `"${a}"`).join(' ')
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `start "" /min ${ps}`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, cwd: os.tmpdir() })
  child.unref()
}

/** shortcuts: the Start menu and the desktop (tests: one folder of their own) */
function shortcutFiles() {
  const testDir = TEST && process.env.APPBUILDER_SHORTCUT_DIR
  if (testDir) return [path.join(testDir, `${PRODUCT_NAME}.lnk`)]
  return [
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${PRODUCT_NAME}.lnk`),
    path.join(app.getPath('desktop'), `${PRODUCT_NAME}.lnk`),
  ]
}

/**
 * Explorer's "Send to" entries (clipboard v2): shortcuts in this user's SendTo folder that start the program with
 * --pa-keep or --pa-send; Explorer adds the chosen files. No registry, no administrator rights.
 */
function sendToFiles() {
  const testDir = TEST && process.env.APPBUILDER_SHORTCUT_DIR
  const dir = testDir || path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'SendTo')
  return [
    { lnk: path.join(dir, `${PRODUCT_NAME} (keep).lnk`), args: SEND_TO_ARGS.keep, description: `Keep in ${PRODUCT_NAME}'s clipboard` },
    { lnk: path.join(dir, `${PRODUCT_NAME} (send to phone).lnk`), args: SEND_TO_ARGS.send, description: `Send to the phone paired with ${PRODUCT_NAME}` },
  ]
}
function writeSendTo(exe, onlyRepair) {
  for (const e of sendToFiles()) {
    try {
      let link = null
      try { link = fs.existsSync(e.lnk) ? shell.readShortcutLink(e.lnk) : null } catch { /* made anew */ }
      if (onlyRepair && link && path.resolve(link.target).toLowerCase() === path.resolve(exe).toLowerCase() && link.args === e.args) continue
      fs.mkdirSync(path.dirname(e.lnk), { recursive: true })
      shell.writeShortcutLink(e.lnk, link ? 'replace' : 'create', { target: exe, args: e.args, cwd: path.dirname(exe), description: e.description, icon: iconFor(exe), iconIndex: 0 })
    } catch { /* a menu entry is a convenience */ }
  }
}

function registerUninstall(version) {
  // Windows' list of installed programs, for this user only (no administrator rights); tests leave the registry alone
  if (TEST) return
  for (const [name, value] of Object.entries(uninstallEntry({ root: ROOT, version }))) {
    const type = typeof value === 'number' ? 'REG_DWORD' : 'REG_SZ'
    try { spawn('reg.exe', ['add', UNINSTALL_KEY, '/v', name, '/t', type, '/d', String(value), '/f'], { stdio: 'ignore', windowsHide: true }) } catch { /* the list entry is a convenience */ }
  }
}

/** first start of a downloaded copy: install it for this Windows user (asks first), then start the installed one */
async function offerInstall() {
  const answer = TEST
    ? (process.env.APPBUILDER_DESKTOP_TEST_INSTALL === 'yes' ? 0 : 1)
    : dialog.showMessageBoxSync({
      type: 'question', buttons: ['Install', 'Run without installing'], defaultId: 0, cancelId: 1, noLink: true, title: PRODUCT_NAME,
      message: `Install ${PRODUCT_NAME} for this Windows user?`,
      detail: `The program is copied to ${ROOT}, with an entry in the Start menu and on the desktop. No administrator rights are needed. Only the installed program updates itself. Your data is kept apart from the program and stays when it is updated or removed.`,
    })
  if (answer !== 0) return false
  const win = createWindow()
  await win.loadURL(page('Installing...', `<p>${PRODUCT_NAME} is being copied to ${escapeHtml(ROOT)}. This takes a minute.</p>`))
  try {
    const exe = await copyIntoPlace(exeDir, ROOT)
    // shortcuts an earlier version made under its old name point at a program file that is gone now
    for (const lnk of shortcutFiles()) for (const old of OLD_SHORTCUT_NAMES) fs.rmSync(path.join(path.dirname(lnk), old), { force: true })
    for (const lnk of shortcutFiles()) {
      fs.mkdirSync(path.dirname(lnk), { recursive: true })
      shell.writeShortcutLink(lnk, 'create', { target: exe, cwd: path.dirname(exe), description: PRODUCT_NAME, icon: iconFor(exe), iconIndex: 0 })
    }
    writeSendTo(exe, false)
    registerUninstall(folderVersion(path.dirname(exe)))
    writeState({ installed: exe })
    // the installed program takes over: it must be able to take the single-instance lock
    app.releaseSingleInstanceLock()
    spawn(exe, [], { detached: true, stdio: 'ignore', env: process.env, cwd: path.dirname(exe) }).unref()
    quitting = true
    app.quit()
    return true
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    writeState({ error: `install: ${msg}` })
    if (!TEST) dialog.showMessageBoxSync({ type: 'error', title: PRODUCT_NAME, message: 'The program could not be installed.', detail: `${msg}

If ${PRODUCT_NAME} is open, close it and try again. This time it runs without installing.` })
    win.close()
    return false
  }
}

/** the entry in Windows' list of installed programs runs this: remove the program (asks first), keep the data */
function uninstall() {
  const answer = TEST
    ? (process.env.APPBUILDER_DESKTOP_TEST_UNINSTALL === 'yes' ? 0 : 1)
    : dialog.showMessageBoxSync({
      type: 'warning', buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, title: PRODUCT_NAME,
      message: `Remove ${PRODUCT_NAME} from this computer?`,
      detail: `The program in ${ROOT} is removed. Your data stays in ${app.getPath('userData')}; delete that folder yourself if you want it gone.`,
    })
  if (answer === 0) {
    for (const lnk of shortcutFiles()) fs.rmSync(lnk, { force: true })
    for (const e of sendToFiles()) fs.rmSync(e.lnk, { force: true })
    if (!TEST) { try { spawn('reg.exe', ['delete', UNINSTALL_KEY, '/f'], { stdio: 'ignore', windowsHide: true }) } catch { /* not there */ } }
    hiddenPowerShell(uninstallScript({ root: ROOT, pid: process.pid }))
  }
  quitting = true
  app.quit()
}

/**
 * An update can bring a program file with another name (1.1.0: "Appbuilder Personal.exe" became "PA Studio.exe"), and
 * the update itself does not touch the shortcuts. At each start of the installed program: a shortcut under an old name
 * is replaced by one under the current name, and a current one that points elsewhere is pointed at this program. A
 * shortcut the person deleted is not made again.
 */
function repairShortcuts() {
  if (TEST && !process.env.APPBUILDER_SHORTCUT_DIR) return // a test never touches the real Start menu
  // the "Send to" entries came with clipboard v2: made once for an earlier install, then only kept pointing here
  const made = path.join(app.getPath('userData'), 'sendto-made')
  if (!fs.existsSync(made)) {
    writeSendTo(process.execPath, false)
    try { fs.writeFileSync(made, new Date().toISOString()) } catch { /* made again next time */ }
  } else writeSendTo(process.execPath, true)
  for (const lnk of shortcutFiles()) {
    try {
      let had = false
      for (const old of OLD_SHORTCUT_NAMES) {
        const p = path.join(path.dirname(lnk), old)
        if (fs.existsSync(p)) { fs.rmSync(p, { force: true }); had = true }
      }
      let link = null
      try { link = fs.existsSync(lnk) ? shell.readShortcutLink(lnk) : null } catch { /* unreadable: made anew */ }
      const same = (a, b) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
      const icon = iconFor(process.execPath)
      // also when only the icon is old (versions before 1.1.1 used the program file's own icon)
      if (had || (fs.existsSync(lnk) && (!same(link?.target, process.execPath) || !same(link?.icon, icon)))) {
        shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', { target: process.execPath, cwd: path.dirname(process.execPath), description: PRODUCT_NAME, icon, iconIndex: 0 })
      }
    } catch { /* a shortcut is a convenience */ }
  }
}

/** the page's "Restart and update": the server has checked updates\staged; swap the folders once this program ended */
/**
 * Printing a bill straight to the printer the person chose (desktop/printer.mjs). Answered only for the server's own
 * pages; the bill is printed from a hidden, sandboxed window with no preload script.
 */
function printerBridge() {
  ipcMain.handle('ab:printers', async (event) => {
    if (!own(event)) return { printers: [], problem: 'Not available on this page.' }
    try { return { printers: printerList(await event.sender.getPrintersAsync()) } } catch { return { printers: [], problem: 'The printers could not be listed.' } }
  })
  ipcMain.handle('ab:print', async (event, job) => {
    if (!own(event)) return { ok: false, problem: 'Not available on this page.' }
    return printJob(job, {
      printers: async () => printerList(await event.sender.getPrintersAsync()),
      makeWindow: () => new BrowserWindow({ show: false, width: 800, height: 1000, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, javascript: true } }),
    })
  })
}

function updateBridge() {
  ipcMain.handle('ab:update:restart', (event) => {
    if (!own(event)) return { ok: false, problem: 'Not available on this page.' }
    if (!INSTALLED) return { ok: false, problem: 'Only the installed program updates itself.' }
    let ready = null
    try { ready = JSON.parse(fs.readFileSync(path.join(updatesDir(ROOT), 'ready.json'), 'utf8')) } catch { /* none */ }
    const staged = path.join(updatesDir(ROOT), 'staged')
    if (!ready || path.resolve(ready.dir ?? '') !== path.resolve(staged) || !programExe(staged)) return { ok: false, problem: 'No checked update is ready.' }
    hiddenPowerShell(swapScript({ root: ROOT, staged, pid: process.pid, log: path.join(updatesDir(ROOT), 'update.log') }))
    writeState({ updating: ready.version })
    setTimeout(() => app.quit(), 300)
    return { ok: true }
  })
}

async function start() {
  const win = createWindow()
  await win.loadURL(page('Starting...', `<p>${PRODUCT_NAME} is starting on this device.</p>`))
  try {
    const userData = app.getPath('userData')
    const db = await startBundledDatabase()
    const port = await freePort()
    origin = serverOrigin(port)
    const workspaceDir = path.resolve((!app.isPackaged && process.env.APPBUILDER_WORKSPACE) || path.join(userData, 'workspace'))
    fs.mkdirSync(workspaceDir, { recursive: true })
    const setupCodeFile = path.join(userData, 'setup-code.txt')
    server = startServer({
      entry: path.join(root, 'server', 'main.ts'), cwd: root,
      env: serverEnv({ port, workspaceDir, clean: app.isPackaged, extra: { ...(db ?? {}), ...licenceSettings(), APPBUILDER_SETUP_CODE_FILE: setupCodeFile } }),
      onLine: (line, stream) => say(stream)(line),
    })
    server.done.then(({ code }) => {
      if (quitting) return
      // the server ended by itself: say so instead of showing a dead page
      mainWindow?.loadURL(page(`${PRODUCT_NAME} stopped`, `<p>The server on this device ended (code ${code ?? 'none'}). Close this window and start again.</p>${pre(server.lastLines(12))}`)).catch(() => {})
    })
    const status = await waitForServer(origin, { alive: server.alive })
    writeState()
    // first run: the setup code goes to the setup screen in the address, so nobody has to read a console
    const code = status?.setup?.needsAdmin ? setupCodeFrom(fs.existsSync(setupCodeFile) ? fs.readFileSync(setupCodeFile, 'utf8') : '') : ''
    if (mainWindow) await mainWindow.loadURL(origin + (code ? `/?setup=${code}` : '/'))
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    writeState({ error: msg })
    await mainWindow?.loadURL(page(`${PRODUCT_NAME} could not start`, `<p>${escapeHtml(msg)}</p>${pre([...(database?.lastLines(8) ?? []), ...(server?.lastLines(12) ?? [])])}`)).catch(() => {})
  }
}

/** the server first (it closes its database connections), then the database */
async function stopAll() {
  await browser?.flush()
  if (server?.alive()) await server.stop()
  if (database?.alive()) await database.stop()
}

if (!app.requestSingleInstanceLock()) {
  // another shell owns this user-data folder: it shows its window (second-instance below); this one ends
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    // a file from Explorer's "Send to" entries: kept for the page, shown with the window
    takeSentTo(argv)
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!TEST) mainWindow.show()
    mainWindow.focus()
    externalLog.push('second-instance')
    if (TEST) writeState()
  })
  app.on('web-contents-created', (_e, contents) => guard(contents))
  app.whenReady().then(() => {
    Menu.setApplicationMenu(app.isPackaged ? null : Menu.buildFromTemplate([
      { label: PRODUCT_NAME, submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'quit' }] },
      { role: 'editMenu' },
    ]))
    // permissions: only the server's own pages, only the listed ones; everything else is refused without a prompt
    const ses = session.defaultSession
    ses.setPermissionRequestHandler((contents, permission, callback, details) => callback(permissionAllowed(permission, details.requestingUrl || contents?.getURL() || '', origin, details)))
    ses.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => permissionAllowed(permission, requestingOrigin || '', origin, details))
    // downloads from the portal (exports, PDFs) ask where to save; nothing is opened automatically
    clipboardBridge()
    browserBridge()
    printerBridge()
    updateBridge()
    ses.on('will-download', (_event, item) => { if (!TEST) item.setSaveDialogOptions({ title: 'Save' }) })
    if (process.argv.includes('--uninstall')) return uninstall()
    takeSentTo(process.argv)
    if (INSTALLED) repairShortcuts()
    // a downloaded copy that is not the installed one: offer to install it (D91); "no" runs it where it is
    const offer = app.isPackaged && process.platform === 'win32' && !INSTALLED && !process.argv.includes('--no-install') ? offerInstall() : Promise.resolve(false)
    void offer.then((installed) => { if (!installed) void start() })
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', (event) => {
    if (quitting || !(server?.alive() || database?.alive())) return
    // stop the server and the database cleanly first, then quit for real
    event.preventDefault()
    quitting = true
    stopAll().finally(() => {
      try { fs.rmSync(stateFile(), { force: true }) } catch { /* diagnostics only */ }
      app.quit()
    })
  })
}
