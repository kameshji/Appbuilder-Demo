/**
 * Appbuilder Personal: the only thing a page of the window can ask the shell for (package P4): the system clipboard,
 * for the Clipboard page. The shell answers only its own server's pages (desktop/main.mjs checks who asks).
 * CommonJS: a sandboxed preload script cannot be an ES module.
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('appbuilderDesktop', {
  clipboard: {
    /** what is on the system clipboard now: { items, problem } (desktop/clipboard.mjs readClips) */
    read: () => ipcRenderer.invoke('ab:clipboard:read'),
    /** puts text or an image on the system clipboard: { ok, problem? } */
    write: (item) => ipcRenderer.invoke('ab:clipboard:write', item),
  },
})
