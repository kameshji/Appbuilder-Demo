/**
 * Appbuilder Personal: the in-app browser (package P5; docs/plan/personal-spec.md section 8; docs/dev/personal.md).
 * No Electron import: createBrowser() gets what it needs, so the rules in this file are tested without Electron
 * (desktop/browser.test.ts) and the whole in a real Electron (scripts/exit-check/personal-p5.mjs).
 *
 * A tab is a WebContentsView on the main window: sandboxed, isolated, no Node, NO preload script (a web page gets
 * nothing from the shell). A profile is a session partition (persist:profile-<id>): its own cookies, storage and cache.
 * No profile shares anything with the portal's own session, and no tab may load or call the shell's own server.
 * The Browser page of the portal (src/portal/personal/BrowserPage.tsx) draws the tab strip and the address bar and
 * tells the shell where the page area is; the shell puts the active tab's view there.
 *
 * Rules:
 *  - a tab loads http and https only; never the shell's own server; never file:, data: (as a page), or other schemes
 *  - a page that opens a window gets a tab in the same profile, never a native window
 *  - a download asks where to save; nothing is opened by itself
 *  - permissions: full screen, writing to the clipboard and keeping the site's data (persistent storage) are allowed; notifications, camera and microphone are
 *    asked once per site and profile and the answer is kept; everything else is refused
 *  - profiles marked social are for the official web clients of messaging sites: the product does not read their
 *    pages or type in them. textOfTab() (for the assistant of package P6) refuses them here, in the shell.
 *    The one exception is opt-in, per WhatsApp account ("sendForMe", off unless the owner switches it on and confirms):
 *    for each message the shell shows the number and the exact text in its own dialog, and only after the owner
 *    presses Send there it opens that chat with the text and presses WhatsApp's Send button (whatsAppSendScript).
 *    That script looks at the message box and the Send button only, and returns a word, nothing of the page.
 *  - approveSend: the shell's own dialog before a message of the official WhatsApp Business API goes out (the server
 *    sends it; the shell only shows the number, the exact text and the cost note, and answers yes or no)
 *  - a social profile kept open ("keepOpen") gets a background tab when the shell starts, so the site stays connected
 *    and its title (WhatsApp's "(3) WhatsApp") can show how many chats are unread
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

export const MAX_TABS = 12
export const MAX_PROFILES = 12
export const DEFAULT_PROFILE = { id: 'browsing', name: 'Browsing', social: false, home: '' }
export const SEARCH_URL = 'https://duckduckgo.com/?q='
export const NEW_TAB_URL = 'about:blank'
const NAME_MAX = 40

/* ------------------------------------------------------------------ addresses */

const isIp4 = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h)
/** http(s) only, with a host; the address as the browser will load it, or null */
export function webAddress(url) {
  try {
    const u = new URL(url)
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? u.href : null
  } catch {
    return null
  }
}

/**
 * What the address bar means: { url } to load, or { problem }. A web address is loaded (https when no scheme is
 * given; http for localhost and plain IP addresses); words are searched; any other scheme is refused, not searched
 * (a file path must not travel to a search site).
 */
export function addressFromInput(input, searchUrl = SEARCH_URL) {
  const text = typeof input === 'string' ? input.trim() : ''
  if (!text) return { problem: 'Type an address or something to search for.' }
  if (text.length > 2000) return { problem: 'This address is too long.' }
  if (/^https?:\/\//i.test(text)) {
    const url = webAddress(text)
    return url ? { url } : { problem: 'This is not a web address.' }
  }
  const hostLike = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?([/?#]\S*)?$/i.test(text)
  const host = text.split(/[/?#:]/)[0].toLowerCase()
  if (hostLike && (host === 'localhost' || isIp4(host))) return { url: webAddress(`http://${text}`) ?? '' }
  if (hostLike && host.includes('.') && /[a-z]/i.test(host.slice(host.lastIndexOf('.') + 1))) return { url: webAddress(`https://${text}`) ?? '' }
  // something with a scheme that is not the web's (file:, javascript:, data:, chrome:, C:\...): refused
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/\s/.test(text.split(':')[0])) return { problem: 'Only web addresses (http and https) can be opened here.' }
  return { url: searchUrl + encodeURIComponent(text) }
}

const originOf = (url) => { try { return new URL(url).origin } catch { return '' } }

/**
 * May a tab load or call this address? http and https only, and never the shell's own server (by its origin, and by
 * any other name of this device on the same port).
 */
export function tabMayLoad(url, serverOrigin) {
  let u
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:' && u.protocol !== 'wss:' && u.protocol !== 'ws:') return false
  if (!serverOrigin) return true
  let s
  try {
    s = new URL(serverOrigin)
  } catch {
    return true
  }
  const port = (x) => x.port || (x.protocol === 'https:' || x.protocol === 'wss:' ? '443' : '80')
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  const local = host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host === '0.0.0.0' || /^127\./.test(host) || host === '[::]' || host === s.hostname.toLowerCase()
  return !(local && port(u) === port(s))
}
/** requests of a page in a tab: the web, and what a page carries in itself (data:, blob:); never the shell's server, never files */
export function tabMayRequest(url, serverOrigin) {
  if (/^(data|blob|about):/i.test(url)) return true
  return tabMayLoad(url, serverOrigin)
}

/** the browser's name as a web site sees it: Chrome, without the names of the shell (sites refuse browsers they do not know) */
export function browserUserAgent(ua) {
  return String(ua).split(' ').filter((p) => /^(Mozilla|AppleWebKit|Chrome|Safari)\//.test(p) || !/^[\w.-]+\/[\w.-]+$/.test(p)).join(' ')
}

/* ------------------------------------------------------------------ profiles (a file of the shell, no secrets) */

const cleanName = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX) : '')
/** a profile as stored, or null when it is not one */
function cleanProfile(p) {
  if (!p || typeof p !== 'object') return null
  const id = typeof p.id === 'string' && /^[a-z0-9]{4,32}$/.test(p.id) ? p.id : ''
  const name = cleanName(p.name)
  if (!id || !name) return null
  const home = typeof p.home === 'string' && p.home ? (webAddress(p.home) ?? '') : ''
  const social = p.social === true
  return { id, name, social, home, ...(social && p.keepOpen === true ? { keepOpen: true } : {}), ...(social && p.sendForMe === true && isWhatsAppProfile({ social, home }) ? { sendForMe: true } : {}) }
}
const PERMISSIONS_ASKED = ['notifications', 'media']
function cleanPermissions(v) {
  const out = {}
  if (!v || typeof v !== 'object') return out
  for (const [key, answer] of Object.entries(v)) {
    // "<profile>|<origin>|<permission>"
    const [profile, origin, permission] = key.split('|')
    if (profile && origin && PERMISSIONS_ASKED.includes(permission) && (answer === 'allow' || answer === 'deny') && originOf(origin) === origin) out[key] = answer
  }
  return out
}

/** the profiles and the permission answers of this user-data folder; the "Browsing" profile is always there, first */
export function loadBrowserFile(file) {
  let raw = {}
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    // first run, or an unreadable file: start with the default profile
  }
  const seen = new Set([DEFAULT_PROFILE.id])
  const profiles = [{ ...DEFAULT_PROFILE }]
  for (const p of Array.isArray(raw?.profiles) ? raw.profiles : []) {
    const c = cleanProfile(p)
    if (!c || seen.has(c.id) || profiles.length >= MAX_PROFILES) continue
    seen.add(c.id)
    profiles.push(c)
  }
  const permissions = cleanPermissions(raw?.permissions)
  for (const key of Object.keys(permissions)) if (!seen.has(key.split('|')[0])) delete permissions[key]
  return { profiles, permissions }
}
export function saveBrowserFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, profiles: data.profiles, permissions: data.permissions }, null, 2))
  fs.renameSync(tmp, file)
}

/** a new profile from what the page sent: { profile } or { problem } */
export function newProfile(input, existing, id = randomBytes(6).toString('hex')) {
  const name = cleanName(input?.name)
  if (!name) return { problem: 'Give the profile a name.' }
  if (existing.length >= MAX_PROFILES) return { problem: `There can be ${MAX_PROFILES} profiles at most. Remove one first.` }
  if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) return { problem: 'There is already a profile with this name.' }
  let home = ''
  if (typeof input?.home === 'string' && input.home.trim()) {
    const a = addressFromInput(input.home, '')
    if (!a.url || !webAddress(a.url) || a.url.startsWith('?')) return { problem: 'The start address is not a web address.' }
    home = a.url
  }
  const social = input?.social === true
  if (social && !home) return { problem: 'A social account needs the address of its web site.' }
  return { profile: { id, name, social, home } }
}

/* ------------------------------------------------------------------ WhatsApp: send for the owner (opt-in) */

export const WHATSAPP_HOST = 'web.whatsapp.com'
const hostOf = (url) => { try { return new URL(url).hostname } catch { return '' } }
/** a Socials account on WhatsApp Web (WhatsApp, WhatsApp Business): the only kind that can send for the owner */
export const isWhatsAppProfile = (p) => !!p?.social && hostOf(p.home) === WHATSAPP_HOST
/** the message the page asks to send: { phone, text } or { problem } */
export function cleanMessage(a) {
  const phone = String(a?.phone ?? '').replace(/[\s+()-]/g, '')
  if (!/^\d{8,15}$/.test(phone)) return { problem: 'The phone number is not complete.' }
  const text = typeof a?.text === 'string' ? a.text.replace(/\r\n?/g, '\n').trim() : ''
  if (!text) return { problem: 'The message is empty.' }
  if (text.length > 4000) return { problem: 'The message is too long for one WhatsApp message here.' }
  return { phone, text }
}
export const sendQuestion = (profileName, phone, text) => ({
  message: `Send this WhatsApp message to +${phone}?`,
  detail: `${text}\n\nFrom: ${profileName}. It is sent exactly as shown.`,
})
/**
 * The question before a message goes out through the official WhatsApp Business API (server/core/pa-whatsapp): the
 * number, who it is, the exact text and what Meta may charge. The shell only asks; the server sends the draft.
 */
export function approveQuestion(a) {
  const to = String(a?.to ?? '').replace(/[^\d+]/g, '').slice(0, 16)
  const preview = typeof a?.preview === 'string' ? a.preview.slice(0, 4096) : ''
  if (!/^\+\d{8,15}$/.test(to) || !preview.trim()) return null
  const who = typeof a?.customer === 'string' && a.customer.trim() ? ` (${a.customer.trim().slice(0, 80)})` : ''
  const kind = a?.kind === 'template' ? 'template message' : 'WhatsApp message'
  const cost = typeof a?.cost === 'string' ? a.cost.slice(0, 300) : ''
  return {
    message: `Send this ${kind} to ${to}${who}?`,
    detail: `${preview}\n\nFrom: your WhatsApp Business number, through Meta's official API. It is sent exactly as shown.${cost ? `\n${cost}` : ''}`,
  }
}
export const SEND_SWITCH_QUESTION = {
  message: 'Let PA Studio press Send in WhatsApp for you?',
  detail: 'Before every message PA Studio shows you the number and the exact text, and sends only when you press Send. '
    + 'WhatsApp does not allow automated or bulk messages: use this for your own customers, one message at a time. You can switch it off in Socials, Accounts.',
}
/**
 * The only script PA Studio runs in a social page: in WhatsApp Web, after the owner approved this text. It looks at the
 * message box (which WhatsApp filled from the address PA Studio opened) and, when press is true and the box holds
 * exactly the approved text, presses Send. It returns one word, never anything of the page:
 * wait | signed-out | invalid | different | ready | no-button | pressed
 */
export function whatsAppSendScript(text, press) {
  return `(() => {
  const dialog = document.querySelector('[role="dialog"], [data-animate-modal-popup]')
  if (dialog && /invalid/i.test(dialog.textContent || '')) return 'invalid'
  if (!document.querySelector('#side, #pane-side')) return document.querySelector('[data-ref], canvas[aria-label]') ? 'signed-out' : 'wait'
  const box = document.querySelector('footer [contenteditable="true"]')
  if (!box) return 'wait'
  const norm = (s) => String(s || '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim()
  const now = norm(box.innerText)
  if (now !== norm(${JSON.stringify(text)})) return now ? 'different' : 'wait'
  if (!${press ? 'true' : 'false'}) return 'ready'
  const icon = document.querySelector('footer button[aria-label="Send"], footer [data-icon="send"], footer [data-icon="wds-ic-send-filled"]')
  const button = icon && (icon.closest('button') || icon)
  if (!button) return 'no-button'
  button.click()
  return 'pressed'
})()`
}
/** after Send: is the message box empty again (WhatsApp took the message)? 'empty' | 'full' */
export const WHATSAPP_SENT_SCRIPT = `(() => { const box = document.querySelector('footer [contenteditable="true"]'); return box && !box.innerText.trim() ? 'empty' : 'full' })()`
export const SEND_PROBLEMS = {
  'signed-out': 'WhatsApp is not signed in. Open Socials and scan the code with your phone. Nothing was sent.',
  invalid: 'WhatsApp says this number is not on WhatsApp. Nothing was sent.',
  different: 'The message in WhatsApp is not the one you approved, so nothing was sent. The chat is open: send it yourself.',
  'no-button': 'WhatsApp\'s Send button was not found. Nothing was sent. The chat is open: send it yourself.',
  wait: 'WhatsApp did not open the chat in time. Nothing was sent.',
}

/* ------------------------------------------------------------------ permissions */

export const permissionKey = (profileId, origin, permission) => `${profileId}|${origin}|${permission}`
/**
 * 'allow' | 'deny' | 'ask' for a permission a page in a tab wants. Only secure pages (https, or http on this
 * device) can ask; an answer once given is kept per profile and site.
 */
export function permissionDecision(permission, requestingUrl, profileId, stored) {
  // persistent-storage: the site's data is kept, not cleared when the disk is short; messaging sites (WhatsApp Web)
  // refuse to work without it. It gives the page nothing new to read.
  if (permission === 'fullscreen' || permission === 'clipboard-sanitized-write' || permission === 'persistent-storage') return 'allow'
  if (!PERMISSIONS_ASKED.includes(permission)) return 'deny'
  let u
  try {
    u = new URL(requestingUrl)
  } catch {
    return 'deny'
  }
  const secure = u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || /^127\./.test(u.hostname)))
  if (!secure) return 'deny'
  return stored[permissionKey(profileId, u.origin, permission)] ?? 'ask'
}
export const permissionQuestion = (permission, origin, profileName) =>
  `${origin} (profile "${profileName}") wants to ${permission === 'notifications' ? 'show notifications' : 'use the camera or the microphone'}.`

/* ------------------------------------------------------------------ the page area */

/** the rectangle the page reported, as whole pixels inside the window; null hides the tabs */
export function cleanBounds(b, content) {
  if (!b || typeof b !== 'object') return null
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : NaN)
  let [x, y, width, height] = [n(b.x), n(b.y), n(b.width), n(b.height)]
  if ([x, y, width, height].some(Number.isNaN)) return null
  x = Math.max(0, x)
  y = Math.max(0, y)
  width = Math.min(width, content.width - x)
  height = Math.min(height, content.height - y)
  return width >= 50 && height >= 50 ? { x, y, width, height } : null
}

/* ------------------------------------------------------------------ the browser of one shell */

/**
 * deps: {
 *   WebContentsView, session (Electron's), dialog, downloadsDir: () => string,
 *   window: () => BrowserWindow | null, serverOrigin: () => string, file: string (browser.json),
 *   test: boolean, testAnswers: { permission?: 'allow' | 'deny' }, log: (entry) => void, onState: (state) => void
 * }
 */
export function createBrowser(deps) {
  const data = loadBrowserFile(deps.file)
  const save = () => { try { saveBrowserFile(deps.file, data) } catch { /* the next change tries again */ } }
  /** id -> { id, profileId, view } */
  const tabs = new Map()
  const order = []
  const sessions = new Map()
  let activeId = null
  let bounds = null
  let seq = 0
  let closed = false
  let sending = false
  let keptOpen = false
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  const profile = (id) => data.profiles.find((p) => p.id === id) ?? null
  const origin = () => deps.serverOrigin()
  const tabOf = (contents) => [...tabs.values()].find((t) => t.view.webContents === contents) ?? null

  /** the session of a profile, set up once: no access to the shell's server, own permission and download rules */
  function sessionOf(p) {
    let ses = sessions.get(p.id)
    if (ses) return ses
    ses = deps.session.fromPartition(`persist:profile-${p.id}`)
    sessions.set(p.id, ses)
    ses.setUserAgent(browserUserAgent(ses.getUserAgent()))
    ses.webRequest.onBeforeRequest((details, done) => done({ cancel: !tabMayRequest(details.url, origin()) }))
    ses.setPermissionCheckHandler((_c, permission, requestingOrigin) => permissionDecision(permission, requestingOrigin || '', p.id, data.permissions) === 'allow')
    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
      const url = details.requestingUrl || contents?.getURL() || ''
      const decision = permissionDecision(permission, url, p.id, data.permissions)
      if (decision !== 'ask') return callback(decision === 'allow')
      const site = originOf(url)
      const answer = (allow) => {
        data.permissions[permissionKey(p.id, site, permission)] = allow ? 'allow' : 'deny'
        save()
        deps.log({ kind: 'permission', profile: p.id, origin: site, permission, answer: allow ? 'allow' : 'deny' })
        callback(allow)
      }
      // tests: nobody can press a button of a system dialog; the answer comes from the test's settings (default: no)
      if (deps.test) return answer(deps.testAnswers?.permission === 'allow')
      const win = deps.window()
      if (!win) return callback(false)
      deps.dialog.showMessageBox(win, {
        type: 'question', buttons: ['Allow', 'Do not allow'], defaultId: 1, cancelId: 1, noLink: true,
        title: 'PA Studio', message: permissionQuestion(permission, site, p.name), detail: 'Your answer is kept for this site in this profile. Clear the profile to be asked again.',
      }).then((r) => answer(r.response === 0), () => callback(false))
    })
    ses.on('will-download', (_event, item) => {
      deps.log({ kind: 'download', profile: p.id, url: item.getURL(), fileName: item.getFilename(), asks: true })
      // tests: there is nobody to answer the save dialog; the download is recorded and stopped
      if (deps.test) return item.cancel()
      // no save path is set, so the system's save dialog is shown; the file is never opened by the shell
      item.setSaveDialogOptions({ title: 'Save', defaultPath: path.join(deps.downloadsDir(), item.getFilename()) })
    })
    return ses
  }

  const view = (t) => ({
    id: t.id, profileId: t.profileId, url: t.view.webContents.getURL() === NEW_TAB_URL ? '' : t.view.webContents.getURL(), title: t.view.webContents.getTitle(),
    loading: t.view.webContents.isLoading(), canGoBack: t.view.webContents.navigationHistory.canGoBack(), canGoForward: t.view.webContents.navigationHistory.canGoForward(),
    problem: t.problem ?? '',
  })
  const state = () => ({
    profiles: data.profiles.map((p) => ({ ...p })), tabs: order.map((id) => view(tabs.get(id))), activeTabId: activeId, shown: !!bounds, area: bounds,
    limits: { tabs: MAX_TABS, profiles: MAX_PROFILES },
  })
  let pending = false
  const changed = () => {
    if (pending || closed) return
    pending = true
    // several events of one navigation make one update
    setTimeout(() => { pending = false; if (!closed) deps.onState(state()) }, 30)
  }

  function place() {
    for (const t of tabs.values()) {
      const on = !!bounds && t.id === activeId
      t.view.setVisible(on)
      if (on) t.view.setBounds(bounds)
    }
  }

  function closeTab(id) {
    const t = tabs.get(id)
    if (!t) return
    tabs.delete(id)
    const at = order.indexOf(id)
    order.splice(at, 1)
    if (activeId === id) activeId = order[Math.min(at, order.length - 1)] ?? null
    try { deps.window()?.contentView.removeChildView(t.view) } catch { /* the window is gone */ }
    try { t.view.webContents.close() } catch { /* already closed */ }
    place()
    changed()
  }

  /** { tab } or { problem } */
  function openTab(profileId, url, { activate = true } = {}) {
    const p = profile(profileId)
    if (!p) return { problem: 'This profile does not exist any more.' }
    if (tabs.size >= MAX_TABS) return { problem: `There can be ${MAX_TABS} tabs at most. Close one first.` }
    const win = deps.window()
    if (!win) return { problem: 'The window is closed.' }
    const target = url || p.home || ''
    if (target && !tabMayLoad(target, origin())) return { problem: 'This address cannot be opened here.' }
    const v = new deps.WebContentsView({
      // a web page: sandboxed, isolated, no Node, no preload script, nothing of the shell
      webPreferences: { session: sessionOf(p), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: true, ...(deps.test || p.keepOpen ? { backgroundThrottling: false } : {}) },
    })
    const t = { id: `t${++seq}`, profileId: p.id, view: v, problem: '' }
    const wc = v.webContents
    const block = (event, to) => {
      if (tabMayLoad(to, origin())) return
      event.preventDefault()
      t.problem = 'This address cannot be opened here.'
      changed()
    }
    wc.on('will-navigate', block)
    wc.on('will-redirect', block)
    wc.on('will-attach-webview', (event) => event.preventDefault())
    // a page that opens a window gets a tab in its own profile, never a native window
    wc.setWindowOpenHandler(({ url: to }) => {
      if (tabMayLoad(to, origin())) {
        const r = openTab(p.id, to)
        deps.log({ kind: 'window-open', profile: p.id, url: to, tab: r.tab?.id ?? null })
      }
      return { action: 'deny' }
    })
    for (const e of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) wc.on(e, () => { if (e === 'did-navigate') t.problem = ''; changed() })
    wc.on('did-fail-load', (_e, code, text, failedUrl, isMainFrame) => {
      // -3: the load was replaced by another one, not a failure
      if (!isMainFrame || code === -3) return
      t.problem = code === -10 || code === -20 ? 'This address cannot be opened here.' : `The page could not be loaded (${text || code}).`
      changed()
    })
    wc.on('render-process-gone', () => { t.problem = 'This tab stopped. Reload it.'; changed() })
    wc.on('destroyed', () => { if (tabs.has(t.id)) closeTab(t.id) })
    tabs.set(t.id, t)
    order.push(t.id)
    win.contentView.addChildView(v)
    v.setVisible(false)
    if (activate) activeId = t.id
    place()
    wc.loadURL(target || NEW_TAB_URL).catch(() => { /* did-fail-load says why */ })
    changed()
    return { tab: view(t) }
  }

  /** a background tab for every social profile kept open (once the window is there) */
  function openKept() {
    if (!deps.window()) return
    keptOpen = true
    for (const p of data.profiles) if (p.keepOpen && p.social && ![...tabs.values()].some((t) => t.profileId === p.id)) openTab(p.id, '', { activate: false })
  }
  const ask = async (q, buttons, cancelId) => {
    if (deps.test) return deps.testAnswers?.send === 'yes' ? 0 : cancelId
    const win = deps.window()
    if (!win) return cancelId
    const r = await deps.dialog.showMessageBox(win, { type: 'question', buttons, defaultId: cancelId, cancelId, noLink: true, title: 'PA Studio', message: q.message, detail: q.detail })
    return r.response
  }

  function removeProfileData(p) {
    const ses = sessionOf(p)
    for (const key of Object.keys(data.permissions)) if (key.startsWith(`${p.id}|`)) delete data.permissions[key]
    save()
    return Promise.all([ses.clearStorageData(), ses.clearCache()]).then(() => ses.cookies.flushStore()).catch(() => {})
  }

  const need = (id) => {
    const t = tabs.get(String(id))
    if (!t) throw new Error('This tab is closed.')
    return t
  }
  const ok = (extra = {}) => ({ ok: true, ...extra, state: state() })
  const no = (problem) => ({ ok: false, problem, state: state() })

  /** what the Browser page can ask (desktop/preload.cjs); every answer carries the state */
  const commands = {
    state: () => ok(),
    /** where the page area is, or null when the Browser page is not shown (or something of the portal covers it) */
    setBounds: (b) => {
      const win = deps.window()
      const c = win ? win.getContentBounds() : { width: 0, height: 0 }
      bounds = cleanBounds(b, c)
      place()
      changed()
      return ok()
    },
    newTab: (a) => {
      let url = ''
      if (a?.address) {
        const r = addressFromInput(a.address)
        if (!r.url) return no(r.problem)
        url = r.url
      }
      const r = openTab(typeof a?.profileId === 'string' ? a.profileId : DEFAULT_PROFILE.id, url)
      return r.tab ? ok({ tabId: r.tab.id }) : no(r.problem)
    },
    closeTab: (a) => { closeTab(String(a?.tabId)); return ok() },
    activate: (a) => { activeId = need(a?.tabId).id; place(); changed(); return ok() },
    navigate: (a) => {
      const t = need(a?.tabId)
      const r = addressFromInput(a?.address)
      if (!r.url) return no(r.problem)
      if (!tabMayLoad(r.url, origin())) return no('This address cannot be opened here.')
      t.problem = ''
      t.view.webContents.loadURL(r.url).catch(() => {})
      return ok()
    },
    back: (a) => { const h = need(a?.tabId).view.webContents.navigationHistory; if (h.canGoBack()) h.goBack(); return ok() },
    forward: (a) => { const h = need(a?.tabId).view.webContents.navigationHistory; if (h.canGoForward()) h.goForward(); return ok() },
    reload: (a) => { const t = need(a?.tabId); t.problem = ''; t.view.webContents.reload(); return ok() },
    stop: (a) => { need(a?.tabId).view.webContents.stop(); return ok() },
    addProfile: (a) => {
      const r = newProfile(a, data.profiles)
      if (!r.profile) return no(r.problem)
      data.profiles.push(r.profile)
      save()
      changed()
      return ok({ profileId: r.profile.id })
    },
    /** signs the profile out everywhere: cookies, storage, cache and permission answers; its tabs are closed */
    clearProfile: async (a) => {
      const p = profile(a?.profileId)
      if (!p) return no('This profile does not exist any more.')
      for (const t of [...tabs.values()]) if (t.profileId === p.id) closeTab(t.id)
      await removeProfileData(p)
      return ok()
    },
    /** a Socials account's switches: keepOpen (a background tab, unread count), sendForMe (WhatsApp only, asks first) */
    setProfile: async (a) => {
      const p = profile(a?.profileId)
      if (!p) return no('This profile does not exist any more.')
      if (!p.social) return no('Only an account of Socials has these settings.')
      if (a.sendForMe === true && !p.sendForMe) {
        if (!isWhatsAppProfile(p)) return no('Only a WhatsApp account can send from PA Studio.')
        if (await ask(SEND_SWITCH_QUESTION, ['Switch on', 'Cancel'], 1) !== 0) return ok({ changed: false })
        p.sendForMe = true
        deps.log({ kind: 'send-switch', profile: p.id, on: true })
      } else if (a.sendForMe === false && p.sendForMe) {
        delete p.sendForMe
        deps.log({ kind: 'send-switch', profile: p.id, on: false })
      }
      if (typeof a.keepOpen === 'boolean') {
        if (a.keepOpen) p.keepOpen = true
        else delete p.keepOpen
        for (const t of tabs.values()) if (t.profileId === p.id) t.view.webContents.setBackgroundThrottling(!p.keepOpen)
      }
      save()
      if (p.keepOpen) openKept()
      changed()
      return ok({ changed: true })
    },
    /**
     * Sends one WhatsApp message for the owner, only on an account with sendForMe and only after the owner pressed Send
     * in the shell's own dialog, which shows the number and the exact text. { sent: true } or { sent: false, choice } or a problem.
     */
    sendWhatsApp: async (a) => {
      const p = profile(a?.profileId)
      if (!p || !isWhatsAppProfile(p)) return no('This is not a WhatsApp account of Socials.')
      if (!p.sendForMe) return no('Sending from PA Studio is off for this account. Switch it on in Socials, Accounts.')
      const m = cleanMessage(a)
      if (m.problem) return no(m.problem)
      if (sending) return no('Another message is being sent. Try again in a moment.')
      sending = true
      try {
        const choice = await ask(sendQuestion(p.name, m.phone, m.text), ['Send', 'Open the chat to change it', 'Cancel'], 2)
        if (choice !== 0 && choice !== 1) return ok({ sent: false, choice: 'cancel' })
        const url = `https://${WHATSAPP_HOST}/send?phone=${m.phone}&text=${encodeURIComponent(m.text)}`
        let t = [...tabs.values()].find((x) => x.profileId === p.id)
        if (t) t.view.webContents.loadURL(url).catch(() => {})
        else {
          const r = openTab(p.id, url, { activate: false })
          if (!r.tab) return no(r.problem)
          t = tabs.get(r.tab.id)
        }
        if (choice === 1) {
          activeId = t.id
          place()
          changed()
          return ok({ sent: false, choice: 'open', tabId: t.id })
        }
        const wc = t.view.webContents
        const run = (script) => wc.executeJavaScript(script, true).catch(() => 'wait')
        await sleep(1500)
        let word = 'wait'
        for (let i = 0; i < 90 && word === 'wait'; i++) {
          word = await run(whatsAppSendScript(m.text, true))
          if (word === 'wait') await sleep(500)
        }
        deps.log({ kind: 'whatsapp-send', profile: p.id, result: word })
        if (word !== 'pressed') return { ...no(SEND_PROBLEMS[word] ?? SEND_PROBLEMS.wait), tabId: t.id }
        for (let i = 0; i < 20; i++) {
          await sleep(500)
          if (await run(WHATSAPP_SENT_SCRIPT) === 'empty') return ok({ sent: true, tabId: t.id })
        }
        return { ...no('Send was pressed but WhatsApp still shows the message in the box. Look at the chat.'), tabId: t.id }
      } finally {
        sending = false
      }
    },
    /** the owner's yes or no before a message of the official WhatsApp Business API is sent (the server sends it) */
    approveSend: async (a) => {
      const q = approveQuestion(a)
      if (!q) return no('The message to approve is not complete.')
      const choice = await ask(q, ['Send', 'Cancel'], 1)
      deps.log({ kind: 'whatsapp-api-approve', result: choice === 0 ? 'send' : 'cancel' })
      return ok({ approved: choice === 0 })
    },
    removeProfile: async (a) => {
      const p = profile(a?.profileId)
      if (!p) return no('This profile does not exist any more.')
      if (p.id === DEFAULT_PROFILE.id) return no('The "Browsing" profile cannot be removed. It can be cleared.')
      for (const t of [...tabs.values()]) if (t.profileId === p.id) closeTab(t.id)
      await removeProfileData(p)
      data.profiles.splice(data.profiles.indexOf(p), 1)
      sessions.delete(p.id)
      save()
      changed()
      return ok()
    },
  }

  return {
    /** runs a command of the Browser page; never throws */
    async call(name, arg) {
      const fn = Object.hasOwn(commands, name) ? commands[name] : null
      if (!fn) return no('Unknown request.')
      if (!keptOpen) openKept()
      try {
        return await fn(arg && typeof arg === 'object' ? arg : {})
      } catch (e) {
        return no(e instanceof Error ? e.message : 'This did not work.')
      }
    },
    state,
    /** is this one of the browser's tabs (and not a page of the shell)? */
    isTab: (contents) => !!tabOf(contents),
    /** the portal page went away (reload, another page of the shell): the tabs are hidden until a page asks again */
    hide() { bounds = null; place() },
    /**
     * The text of a tab's page, for the assistant (package P6). Refused for a profile marked social, here in the
     * shell, whatever the caller says. Nothing calls this yet.
     */
    async textOfTab(tabId) {
      const t = tabs.get(String(tabId))
      if (!t) return { ok: false, problem: 'This tab is closed.' }
      if (profile(t.profileId)?.social !== false) return { ok: false, problem: 'Pages of a social profile are never read.' }
      const text = await t.view.webContents.executeJavaScript('document.body ? document.body.innerText.slice(0, 200000) : ""', true)
      return { ok: true, url: t.view.webContents.getURL(), title: t.view.webContents.getTitle(), text: String(text) }
    },
    /** tests only: a picture of a tab's page as PNG bytes, to see that it is drawn */
    async pictureOfTab(tabId) {
      const t = tabs.get(String(tabId))
      return t ? (await t.view.webContents.capturePage()).toPNG() : null
    },
    /** before the shell quits: cookies of every profile reach the disk */
    async flush() {
      closed = true
      await Promise.all([...sessions.values()].map((s) => s.cookies.flushStore().catch(() => {})))
    },
  }
}
