/**
 * Appbuilder Personal: the only things a page of the window can ask the shell for: the system clipboard for the
 * Clipboard page (package P4), the in-app browser for the Browser page (package P5) and the printers (bills). The shell answers only its
 * own server's pages (desktop/main.mjs checks who asks). Tabs of the in-app browser do not get this script.
 * CommonJS: a sandboxed preload script cannot be an ES module.
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('appbuilderDesktop', {
  clipboard: {
    /** what is on the system clipboard now: { items, problem } (desktop/clipboard.mjs readClips) */
    read: () => ipcRenderer.invoke('ab:clipboard:read'),
    /** puts text or an image on the system clipboard: { ok, problem? } */
    write: (item) => ipcRenderer.invoke('ab:clipboard:write', item),
    /** clipboard v2: watch the system clipboard (on) or stop; { ok, watching } */
    watch: (on) => ipcRenderer.invoke('ab:clipboard:watch', on === true),
    /** is Windows' Phone Link running (it moves copies between phone and computer itself)? { running } */
    phoneLink: () => ipcRenderer.invoke('ab:clipboard:phoneLink'),
    /** each new copy while watching: { kind, text } | { kind, name, data }, with copiedAt; returns the function that stops listening */
    onCopied: (listener) => {
      const fn = (_event, item) => listener(item)
      ipcRenderer.on('ab:clipboard:copied', fn)
      return () => ipcRenderer.removeListener('ab:clipboard:copied', fn)
    },
    /** files from Explorer's "Send to" entries: { action: keep | send, items, problems }; listening also says the page is ready */
    onFiles: (listener) => {
      const fn = (_event, batch) => listener(batch)
      ipcRenderer.on('ab:clipboard:files', fn)
      ipcRenderer.send('ab:clipboard:ready')
      return () => ipcRenderer.removeListener('ab:clipboard:files', fn)
    },
  },
  printer: {
    /** the system's printers: { printers: [{ name, displayName, isDefault }], problem? } */
    list: () => ipcRenderer.invoke('ab:printers'),
    /** prints a whole HTML document to a printer without a print window: { html, printer, paper: a4|80mm|58mm, copies } -> { ok, problem? } */
    print: (job) => ipcRenderer.invoke('ab:print', job),
  },
  update: {
    /** quit and install the update the server has checked (desktop/install.mjs swaps the program folders): { ok, problem? } */
    restart: () => ipcRenderer.invoke('ab:update:restart'),
  },
  browser: {
    /** a command of the Browser page (desktop/browser.mjs commands): { ok, problem?, state } */
    call: (name, arg) => ipcRenderer.invoke('ab:browser', String(name), arg),
    /** tabs and profiles changed; returns the function that stops listening */
    onState: (listener) => {
      const fn = (_event, state) => listener(state)
      ipcRenderer.on('ab:browser:state', fn)
      return () => ipcRenderer.removeListener('ab:browser:state', fn)
    },
  },
})
