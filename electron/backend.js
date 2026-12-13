// electron/backend.js — Node main-process backend host (Pear v3 migration).
//
// Phase 1: resolve DATA_DIR from Electron's userData, initialize the REAL
// AccountManager here in the Node main process, and expose a first vertical
// slice over IPC. This proves the pattern the rest of lib/* (feed, wallet, dm,
// discovery, fof, …) will follow in Phase 2 behind the same window.backend bridge.
import { app, ipcMain } from 'electron'
import path from 'node:path'
import Corestore from 'corestore'
import b4a from 'b4a'
import { AccountManager } from '../lib/accounts.js'

let dataDir = null
let accountManager = null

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

function registerIpc () {
  ipcMain.handle('backend:dataDir', () => dataDir)

  ipcMain.handle('backend:listAccounts', () =>
    (accountManager.accounts || []).map(serializeAccount)
  )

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
