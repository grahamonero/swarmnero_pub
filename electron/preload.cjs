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
  wallet: {
    has: (account) => ipcRenderer.invoke('wallet:has', account),
    create: (account, password) => ipcRenderer.invoke('wallet:create', account, password),
    restore: (account, seed, password, restoreHeight) => ipcRenderer.invoke('wallet:restore', account, seed, password, restoreHeight),
    unlock: (account, password) => ipcRenderer.invoke('wallet:unlock', account, password),
    lock: () => ipcRenderer.invoke('wallet:lock'),
    isUnlocked: () => ipcRenderer.invoke('wallet:isUnlocked'),
    getPrimaryAddress: (account) => ipcRenderer.invoke('wallet:getPrimaryAddress', account),
    getMeta: (account) => ipcRenderer.invoke('wallet:getMeta', account),
    getBalance: () => ipcRenderer.invoke('wallet:getBalance'),
    getReceiveAddress: (newSub) => ipcRenderer.invoke('wallet:getReceiveAddress', newSub),
    sync: () => ipcRenderer.invoke('wallet:sync'),
    getSyncStatus: () => ipcRenderer.invoke('wallet:getSyncStatus'),
    getTransactions: (limit) => ipcRenderer.invoke('wallet:getTransactions', limit),
    getSeed: () => ipcRenderer.invoke('wallet:getSeed'),
    deleteWallet: (account, password) => ipcRenderer.invoke('wallet:delete', account, password),
    createTransaction: (address, amount) => ipcRenderer.invoke('wallet:createTransaction', address, amount),
    relayTransaction: () => ipcRenderer.invoke('wallet:relayTransaction'),
    cancelPendingTransaction: () => ipcRenderer.invoke('wallet:cancelPendingTransaction'),
    getSelectedNode: () => ipcRenderer.invoke('wallet:getSelectedNode'),
    getTransactionDetails: (txid) => ipcRenderer.invoke('wallet:getTransactionDetails', txid)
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
