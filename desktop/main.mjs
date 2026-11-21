/**
 * Appbuilder Personal: the desktop shell (Electron main process). docs/plan/personal-spec.md section 4, package P1;
 * docs/dev/personal.md.
 *
 *   npm run desktop            starts the server on this device and shows the portal in a window
 *
 * What it does: one instance per user-data folder; a free loopback port; the server (server/main.ts) as a child
 * process run by Electron's own Node with APPBUILDER_PRODUCT=personal; one sandboxed window on the server's origin;
 * the window never leaves that origin (other links go to the system browser, web and mail addresses only); closing the
 * last window stops the server cleanly; a shell that dies takes the server with it (IPC disconnect).
 *
 * Not here yet (package P2): the bundled database, first run without a console, the installer. Until then the
 * database comes from APPBUILDER_DB_* or the portal's setup screen, and the setup code is printed where the shell was
 * started.
 *
 * Settings (development and tests):
 *   APPBUILDER_DESKTOP_USER_DATA   the user-data folder (default: Electron's per-user folder for this app)
 *   APPBUILDER_WORKSPACE           the workspace folder (default: <user data>/workspace)
 *   APPBUILDER_DESKTOP_TEST=1      tests: the window is placed off the screen, never takes the focus, and links to the
 *                                  system browser are only recorded
 */
import { app, BrowserWindow, Menu, session, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { externalAllowed, freePort, permissionAllowed, sameOrigin, serverEnv, serverOrigin, startServer, waitForServer } from './lib.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEST = process.env.APPBUILDER_DESKTOP_TEST === '1'

app.setName('Appbuilder Personal')
// before anything reads it: the single-instance lock and every profile file live under the user-data folder
if (process.env.APPBUILDER_DESKTOP_USER_DATA) app.setPath('userData', path.resolve(process.env.APPBUILDER_DESKTOP_USER_DATA))

let mainWindow = null
let server = null
let origin = ''
let quitting = false
const stateFile = () => path.join(app.getPath('userData'), 'desktop-state.json')
const externalLog = []

function writeState(extra = {}) {
  // no secrets: where the shell's server listens, for diagnostics and the exit check
  const state = { pid: process.pid, serverPid: server?.child.pid ?? null, origin, external: externalLog, ...extra }
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(stateFile(), JSON.stringify(state, null, 2))
  } catch {
    // diagnostics only
  }
}

const page = (title, body) => 'data:text/html;charset=utf-8,' + encodeURIComponent(
  `<!doctype html><meta charset="utf-8"><title>Appbuilder Personal</title><body style="font:14px system-ui,sans-serif;margin:0;display:grid;place-items:center;height:100vh;background:#f6f7f9;color:#1f2933"><div style="max-width:640px;padding:24px"><h1 style="font-size:18px;margin:0 0 8px">${title}</h1>${body}</div></body>`,
)
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function openExternal(url) {
  if (!externalAllowed(url)) return
  externalLog.push(url)
  if (TEST) writeState()
  else void shell.openExternal(url)
}

/** every window and frame: stays on the server's origin; other web and mail links go to the system browser */
function guard(contents) {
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
      // the portal's own pop-outs (chat, an app in its own window): same origin, same restrictions
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, ...TEST_WINDOW, webPreferences: WEB_PREFERENCES } }
    }
    openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

// tests run with hidden windows: timers and painting must not be slowed down there
const WEB_PREFERENCES = { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: true, ...(TEST ? { backgroundThrottling: false } : {}) }

// tests: a real, painted window (screenshots need one) that nobody sees and that never takes the focus
const TEST_WINDOW = TEST ? { x: -20000, y: -20000, skipTaskbar: true, focusable: false, show: false } : {}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360, height: 860, minWidth: 940, minHeight: 600, autoHideMenuBar: true, ...TEST_WINDOW,
    title: 'Appbuilder Personal', backgroundColor: '#f6f7f9', webPreferences: WEB_PREFERENCES,
  })
  mainWindow.on('closed', () => { mainWindow = null })
  if (TEST) mainWindow.showInactive()
  return mainWindow
}

async function start() {
  const win = createWindow()
  await win.loadURL(page('Starting...', '<p>Appbuilder Personal is starting on this device.</p>'))
  try {
    const port = await freePort()
    origin = serverOrigin(port)
    const workspaceDir = path.resolve(process.env.APPBUILDER_WORKSPACE || path.join(app.getPath('userData'), 'workspace'))
    fs.mkdirSync(workspaceDir, { recursive: true })
    server = startServer({
      entry: path.join(root, 'server', 'main.ts'), cwd: root,
      env: serverEnv({ port, workspaceDir }),
      // the server's lines (the setup code among them) appear where the shell was started
      onLine: (line, stream) => (stream === 'err' ? process.stderr : process.stdout).write(line + '\n'),
    })
    server.done.then(({ code }) => {
      if (quitting) return
      // the server ended by itself: say so instead of showing a dead page
      const lines = server.lastLines(12).map(escapeHtml).join('\n')
      mainWindow?.loadURL(page('Appbuilder Personal stopped', `<p>The server on this device ended (code ${code ?? 'none'}). Close this window and start again.</p><pre style="white-space:pre-wrap;font-size:12px;background:#fff;border:1px solid #d9dde3;border-radius:8px;padding:12px">${lines}</pre>`)).catch(() => {})
    })
    await waitForServer(origin, { alive: server.alive })
    writeState()
    if (mainWindow) await mainWindow.loadURL(origin + '/')
  } catch (e) {
    const lines = (server?.lastLines(12) ?? []).map(escapeHtml).join('\n')
    writeState({ error: e instanceof Error ? e.message : String(e) })
    await mainWindow?.loadURL(page('Appbuilder Personal could not start', `<p>${escapeHtml(e instanceof Error ? e.message : String(e))}</p><pre style="white-space:pre-wrap;font-size:12px;background:#fff;border:1px solid #d9dde3;border-radius:8px;padding:12px">${lines}</pre>`)).catch(() => {})
  }
}

if (!app.requestSingleInstanceLock()) {
  // another shell owns this user-data folder: it shows its window (second-instance below); this one ends
  app.quit()
} else {
  app.on('second-instance', () => {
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
      { label: 'Appbuilder Personal', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'quit' }] },
      { role: 'editMenu' },
    ]))
    // permissions: only the server's own pages, only the listed ones; everything else is refused without a prompt
    const ses = session.defaultSession
    ses.setPermissionRequestHandler((contents, permission, callback, details) => callback(permissionAllowed(permission, details.requestingUrl || contents?.getURL() || '', origin)))
    ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) => permissionAllowed(permission, requestingOrigin || '', origin))
    // downloads from the portal (exports, PDFs) ask where to save; nothing is opened automatically
    ses.on('will-download', (_event, item) => { if (!TEST) item.setSaveDialogOptions({ title: 'Save' }) })
    void start()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', (event) => {
    if (quitting || !server || !server.alive()) return
    // stop the server cleanly first, then quit for real
    event.preventDefault()
    quitting = true
    server.stop().finally(() => {
      try { fs.rmSync(stateFile(), { force: true }) } catch { /* diagnostics only */ }
      app.quit()
    })
  })
}
