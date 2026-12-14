// Sandboxed preload — the ONLY surface the renderer can reach into the backend.
// CommonJS on purpose: sandboxed preloads do not support ESM.
// Phase 0 exposes a tiny stub; Phase 2 grows this into the full window.backend API.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('backend', {
  getVersions: () => ipcRenderer.invoke('app:getVersions'),
  dataDir: () => ipcRenderer.invoke('backend:dataDir'),
  listAccounts: () => ipcRenderer.invoke('backend:listAccounts'),
  selftest: () => ipcRenderer.invoke('backend:selftest'),
  login: (name, password) => ipcRenderer.invoke('backend:login', name, password),
  feed: {
    read: () => ipcRenderer.invoke('feed:read'),
    getFollowing: () => ipcRenderer.invoke('feed:getFollowing'),
    createPost: (opts) => ipcRenderer.invoke('feed:createPost', opts),
    follow: (swarmId) => ipcRenderer.invoke('feed:follow', swarmId),
    unfollow: (swarmId) => ipcRenderer.invoke('feed:unfollow', swarmId)
  },
  // Subscribe to backend-pushed events (feed:dataUpdate, feed:peerUpdate, …).
  // Returns an unsubscribe function.
  on: (channel, cb) => {
    const wrap = (_e, data) => cb(data)
    ipcRenderer.on(channel, wrap)
    return () => ipcRenderer.removeListener(channel, wrap)
  },
  // Phase 0 smoke channel (removed once the real UI + bridge land)
  reportSmoke: (payload) => ipcRenderer.send('app:smokeResult', payload)
})
