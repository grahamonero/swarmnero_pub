// electron/backend.js — Node main-process backend host (Pear v3 migration).
//
// Phase 1 established the host (AccountManager + native stack in main, IPC bridge).
// Phase 2 grows it module by module behind window.backend + pushed events:
//   slice 1 — login spine: feed + media init, feed callbacks -> IPC events
//   slice 2 — feed read/write ops (createPost/follow/unfollow) + new-account
//             business logic. Signing stays in main (feed.append signs with the
//             identity's secret key), so the sandboxed renderer never sees key
//             material — it asks for a post, main builds + signs + appends it.
import { app, ipcMain, BrowserWindow } from 'electron'
import path from 'node:path'
import Corestore from 'corestore'
import b4a from 'b4a'
import { AccountManager } from '../lib/accounts.js'
import { Feed } from '../lib/feed.js'
import { Media } from '../lib/media.js'
import {
  createPostEvent,
  createFollowEvent,
  createUnfollowEvent,
  createProfileEvent
} from '../lib/events.js'
import * as wallet from '../lib/wallet.js'
import { DM } from '../lib/dm.js'
import { Discovery } from '../lib/discovery.js'
import { FoF } from '../lib/fof.js'
import { FoFCache } from '../lib/fof-cache.js'
import { ReplyNotify } from '../lib/reply-notify.js'
import { getTagIndex } from '../lib/tag-index.js'

// Official Swarmnero account new users auto-follow (mirrors app.js constants).
const OFFICIAL_SWARM_ID = '9aa8bf64357d4db09ea62aa6ddd771affc161d43624e3d162e1d115af5503e74'
const LEGACY_OFFICIAL_SWARM_IDS = ['5f5ef421cd609b2d98d8ef3d11eb53bfb623ac3d8126e4189b1aaead1298ee52']

let dataDir = null
let accountManager = null
let session = null // { identity, feed, media } for the logged-in account

// Broadcast a backend event to every renderer (replaces old in-process callbacks).
function emit (channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
  }
}

function requireSession () {
  if (!session) throw new Error('not logged in')
  return session
}

export async function initBackend () {
  // NOTE: userData is a NEW location (~/Library/Application Support/Swarmnero),
  // so existing users' accounts/wallets/feeds from the old Pear storage are not
  // here yet — data migration is a Phase 6 transition task.
  dataDir = app.getPath('userData')
  // Wallet is a stateful singleton; point it at userData and route its sync/
  // balance callbacks to renderer events (the old in-process callbacks).
  wallet.setDataDir(dataDir)
  wallet.onSyncComplete(() => emit('wallet:syncComplete'))
  wallet.onBalanceChange(() => emit('wallet:balanceChange'))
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

// New-account / legacy-official housekeeping, ported from app.js continueInit.
// (Supporter-listing restore is deferred until SupporterManager moves to main.)
async function runLoginHousekeeping (feed) {
  const activeAccount = accountManager.accounts.find(a => a.name === accountManager.activeAccount)
  const wasImported = !!activeAccount?.imported
  const isNewAccount = feed.length === 0 && !wasImported
  const following = feed.getFollowing()

  try {
    if (isNewAccount && !following.includes(OFFICIAL_SWARM_ID) && feed.swarmId !== OFFICIAL_SWARM_ID) {
      await feed.append(createFollowEvent({ swarmId: OFFICIAL_SWARM_ID }))
      await feed.follow(OFFICIAL_SWARM_ID)
    } else if (!isNewAccount && !wasImported) {
      const stale = LEGACY_OFFICIAL_SWARM_IDS.filter(id => following.includes(id))
      const needsNew = !following.includes(OFFICIAL_SWARM_ID) && feed.swarmId !== OFFICIAL_SWARM_ID
      for (const id of stale) {
        await feed.append(createUnfollowEvent({ swarmId: id }))
        await feed.unfollow(id)
      }
      if (needsNew) {
        await feed.append(createFollowEvent({ swarmId: OFFICIAL_SWARM_ID }))
        await feed.follow(OFFICIAL_SWARM_ID)
      }
    }
  } catch (e) { console.log('[backend] official-follow housekeeping:', e && e.message) }

  try {
    if (isNewAccount) {
      await feed.append(createProfileEvent({ name: accountManager.activeAccount, swarmId: feed.swarmId }))
    }
  } catch (e) { console.log('[backend] auto-profile:', e && e.message) }

  try {
    if (wasImported) await accountManager.clearImportedFlag(accountManager.activeAccount)
  } catch (e) { console.log('[backend] clear imported flag:', e && e.message) }
}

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

  await runLoginHousekeeping(feed)

  // P2P social protocols (ported from continueInit): DM, Discovery, FoF, ReplyNotify.
  // Their UI-facing callbacks (duplicate-instance banner, pending-reply badge)
  // become pushed IPC events.
  const dm = new DM(feed.store, feed.swarm, identity)
  await dm.init(dataDir, feed)

  const discovery = new Discovery(feed.swarm, identity)
  discovery.setDataDir(dataDir)
  discovery.setFeed(feed)
  discovery.onDuplicateInstance = (info) => emit('discovery:duplicateInstance', info)

  const tagIndex = getTagIndex()
  tagIndex.setDataDir(dataDir, identity.pubkeyHex)
  await tagIndex.load()
  const fofCache = new FoFCache(dataDir, { pubkeyHex: identity.pubkeyHex })
  const fof = new FoF({ feed, fofCache, tagIndex, dataDir })
  await fof.init()
  feed.setFoF(fof)

  const replyNotify = new ReplyNotify({
    feed,
    dataDir,
    onPendingReply: (info) => emit('replyNotify:pending', {
      pending: !!(info && info.pending),
      autoApproved: !!(info && info.autoApproved),
      author: (info && info.author) || null,
      postTimestamp: (info && info.postTimestamp) || null
    })
  })
  await replyNotify.init()
  feed.setReplyNotify(replyNotify)

  session = { identity, feed, media, dm, discovery, tagIndex, fofCache, fof, replyNotify }

  return {
    activeAccount: accountManager.activeAccount,
    swarmId: feed.swarmId,
    pubkeyHex: identity.pubkeyHex,
    postCount: feed.length,
    followingCount: feed.getFollowing().length,
    peerCount: feed.peerCount,
    mediaDriveKey: media.driveKey,
    modules: { dm: !!dm, discovery: !!discovery, fof: !!fof, replyNotify: !!replyNotify, tagIndex: !!tagIndex }
  }
}

function registerIpc () {
  ipcMain.handle('backend:dataDir', () => dataDir)
  ipcMain.handle('backend:listAccounts', () =>
    (accountManager.accounts || []).map(serializeAccount)
  )
  ipcMain.handle('backend:login', (_e, name, password) => login(name, password))

  // --- feed read/write (all signing happens here in main) ---
  ipcMain.handle('feed:read', async () => requireSession().feed.read())
  ipcMain.handle('feed:getFollowing', () => requireSession().feed.getFollowing())
  ipcMain.handle('feed:createPost', async (_e, opts) => {
    const { feed } = requireSession()
    const entry = await feed.append(createPostEvent(opts || {}))
    return { timestamp: entry.timestamp, length: feed.length }
  })
  ipcMain.handle('feed:follow', async (_e, swarmId) => {
    const { feed } = requireSession()
    await feed.append(createFollowEvent({ swarmId }))
    await feed.follow(swarmId)
    return feed.getFollowing()
  })
  ipcMain.handle('feed:unfollow', async (_e, swarmId) => {
    const { feed } = requireSession()
    await feed.append(createUnfollowEvent({ swarmId }))
    await feed.unfollow(swarmId)
    return feed.getFollowing()
  })

  // --- wallet (monero-ts), stateful singleton in main. Secret key + seed never
  // leave main except when the user explicitly views the seed. sync() streams
  // progress back as wallet:syncProgress events. ---
  ipcMain.handle('wallet:has', (_e, account) => wallet.hasWallet(account))
  ipcMain.handle('wallet:create', (_e, account, password) => wallet.createWallet(account, password))
  ipcMain.handle('wallet:restore', (_e, account, seed, password, rh) => wallet.restoreWallet(account, seed, password, rh))
  ipcMain.handle('wallet:unlock', (_e, account, password) => wallet.unlock(account, password))
  ipcMain.handle('wallet:lock', () => wallet.lock())
  ipcMain.handle('wallet:isUnlocked', () => wallet.isWalletUnlocked())
  ipcMain.handle('wallet:getPrimaryAddress', (_e, account) => wallet.getPrimaryAddress(account))
  ipcMain.handle('wallet:getMeta', (_e, account) => wallet.getWalletMeta(account))
  ipcMain.handle('wallet:getBalance', () => wallet.getBalance())
  ipcMain.handle('wallet:getReceiveAddress', (_e, newSub) => wallet.getReceiveAddress(newSub))
  ipcMain.handle('wallet:sync', () => wallet.sync((p) => emit('wallet:syncProgress', p)))
  ipcMain.handle('wallet:getSyncStatus', () => wallet.getSyncStatus())
  ipcMain.handle('wallet:getTransactions', (_e, limit) => wallet.getTransactions(limit))
  ipcMain.handle('wallet:getSeed', () => wallet.getSeed())
  ipcMain.handle('wallet:delete', (_e, account, password) => wallet.deleteWallet(account, password))
  ipcMain.handle('wallet:createTransaction', (_e, address, amount) => wallet.createTransaction(address, amount))
  ipcMain.handle('wallet:relayTransaction', () => wallet.relayTransaction())
  ipcMain.handle('wallet:cancelPendingTransaction', () => wallet.cancelPendingTransaction())
  ipcMain.handle('wallet:getSelectedNode', () => wallet.getSelectedNode())
  ipcMain.handle('wallet:getTransactionDetails', (_e, txid) => wallet.getTransactionDetails(txid))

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
