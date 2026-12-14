// electron/backend.js — Node main-process backend host (Pear v3 migration).
//
// Phase 1 established the host (AccountManager + native stack in main, IPC bridge).
// Phase 2 grows it module by module. This slice adds the login spine: unlock an
// account and bring up the feed + media in the main process, converting the feed's
// UI-facing callbacks into pushed IPC events (the pattern every module will follow).
import { app, ipcMain, BrowserWindow } from 'electron'
import path from 'node:path'
import Corestore from 'corestore'
import b4a from 'b4a'
import { AccountManager } from '../lib/accounts.js'
import { Feed } from '../lib/feed.js'
import { Media } from '../lib/media.js'

let dataDir = null
let accountManager = null
let session = null // { identity, feed, media } for the logged-in account

// Broadcast a backend event to every renderer (replaces the old in-process callbacks).
function emit (channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
  }
}

export async function initBackend () {
  // NOTE: userData is a NEW location (~/Library/Application Support/Swarmnero),
  // so existing users' accounts/wallets/feeds from the old Pear storage are not
  // here yet — data migration is a Phase 6 transition task.
  dataDir = app.getPath('userData')
  accountManager = new AccountManager(dataDir)
  await accountManager.load()
  registerIpc()
  return {
    dataDir,
    accountCount: (accountManager.accounts || []).length,
    activeAccount: accountManager.activeAccount || null
  }
}

function serializeAccount (a) {
  return {
    name: a.name,
    encrypted: !!a.encrypted,
    pubkeyHex: a.pubkeyHex,
    profileName: a.profileName || null
  }
}

// Log into an account: unlock identity, then init feed + media in the main process.
// (Ported from app.js continueInit; the heavier objects — dm/discovery/fof/etc. —
// get added in subsequent Phase 2 slices behind this same login.)
async function login (name, password) {
  await accountManager.switchAccount(name, password || null)
  const identity = accountManager.currentIdentity

  const feed = new Feed(dataDir, identity)
  feed.onDataUpdate = () => emit('feed:dataUpdate')
  feed.onPeerUpdate = () => emit('feed:peerUpdate', { count: feed.peerCount })
  feed.onHypercoreKeyPairExtracted = async () => {
    try { await accountManager.persistHypercoreKeyPair() } catch (e) {}
  }
  await feed.init()

  const media = new Media(feed.store, feed.swarm)
  await media.init()

  session = { identity, feed, media }
  return {
    activeAccount: accountManager.activeAccount,
    swarmId: feed.swarmId,
    pubkeyHex: identity.pubkeyHex,
    postCount: feed.length,
    followingCount: feed.getFollowing().length,
    peerCount: feed.peerCount,
    mediaDriveKey: media.driveKey
  }
}

function registerIpc () {
  ipcMain.handle('backend:dataDir', () => dataDir)
  ipcMain.handle('backend:listAccounts', () =>
    (accountManager.accounts || []).map(serializeAccount)
  )
  ipcMain.handle('backend:login', (_e, name, password) => login(name, password))

  ipcMain.handle('feed:read', async () => {
    if (!session) throw new Error('not logged in')
    return await session.feed.read()
  })

  // Phase 1 self-test: exercise the native P2P stack (sodium-native via
  // hypercore) inside the main process, driven from the sandboxed renderer.
  ipcMain.handle('backend:selftest', async () => {
    const store = new Corestore(path.join(dataDir, '_selftest_store'))
    const core = store.get({ name: 'selftest' })
    await core.ready()
    await core.append(b4a.from('ok'))
    const corestore = b4a.toString(await core.get(0)) === 'ok'
    const key = b4a.toString(core.key, 'hex').slice(0, 10)
    await store.close()
    return { corestore, key }
  })
}
