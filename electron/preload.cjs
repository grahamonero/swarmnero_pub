// Sandboxed preload — the ONLY surface the renderer can reach into the backend.
// CommonJS on purpose: sandboxed preloads do not support ESM.
// Phase 0 exposes a tiny stub; Phase 2 grows this into the full window.backend API.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('backend', {
  getVersions: () => ipcRenderer.invoke('app:getVersions'),
  dataDir: () => ipcRenderer.invoke('backend:dataDir'),
  listAccounts: () => ipcRenderer.invoke('backend:listAccounts'),
  selftest: () => ipcRenderer.invoke('backend:selftest'),
  // Phase 0 smoke channel (removed once the real UI + bridge land)
  reportSmoke: (payload) => ipcRenderer.send('app:smokeResult', payload)
})
