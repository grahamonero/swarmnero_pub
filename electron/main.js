// Swarmnero — Electron main process. Pear v3 migration, Phase 0 scaffold.
// Lean shell: creates a sandboxed renderer and a secure IPC surface.
// The real backend (lib/*) moves here in Phase 1; the IPC bridge grows in Phase 2.
// NOTE: we deliberately do NOT use the boilerplate's Bare-worker model —
// monero-ts cannot run under Bare, so the whole backend lives in this Node process.
import { app, BrowserWindow, ipcMain } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { initBackend } from './backend.js'

const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const DIR = path.dirname(fileURLToPath(import.meta.url))
const SMOKE = process.argv.includes('--smoke')
const gui = (pkg.pear && pkg.pear.gui) || {}

// --- Phase 0 stub endpoints (replaced by real backend handlers in Phase 1) ---
ipcMain.handle('app:getVersions', () => ({
  app: pkg.version,
  productName: pkg.productName || pkg.name,
  electron: process.versions.electron,
  node: process.versions.node,
  chrome: process.versions.chrome
}))

ipcMain.on('app:smokeResult', (_e, payload) => {
  console.log('SMOKE_RESULT ' + JSON.stringify(payload))
  if (SMOKE) setTimeout(() => app.quit(), 150)
})

function createWindow () {
  const win = new BrowserWindow({
    width: gui.width || 1400,
    height: gui.height || 900,
    minWidth: gui.minWidth || 1000,
    minHeight: gui.minHeight || 600,
    show: !SMOKE,
    webPreferences: {
      preload: path.join(DIR, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.loadFile(path.join(DIR, '..', 'renderer', 'index.html'))
  console.log('SMOKE_BOOT main ready; sandboxed window created (smoke=' + SMOKE + ')')
  return win
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) { if (win.isMinimized()) win.restore(); win.focus() }
  })

  app.whenReady().then(async () => {
    try {
      const info = await initBackend()
      console.log('BACKEND_INIT ' + JSON.stringify(info))
    } catch (e) {
      console.log('BACKEND_INIT_FAIL ' + (e && e.stack ? e.stack : e))
    }
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  // Phase-0 headless verification backstop
  if (SMOKE) setTimeout(() => { console.log('SMOKE_TIMEOUT'); app.quit() }, 120000)
}
