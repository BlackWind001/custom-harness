import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import { registerAiIpc } from './aiIpc'
import { registerGraphIpc } from './graphIpc'
import { shutdownSandbox } from './sandboxService'

function loadDevEnvFile(): void {
  const envPath = join(app.getAppPath(), '.env')
  if (!existsSync(envPath)) return
  try {
    process.loadEnvFile(envPath)
  } catch (err) {
    console.error(`[main] Failed to load ${envPath}; continuing without it`, err)
  }
}

loadDevEnvFile()

function createWindow(): void {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl !== undefined) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  registerGraphIpc()
  registerAiIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.once('will-quit', (event) => {
  event.preventDefault()
  void shutdownSandbox().finally(() => {
    // Electron ignores `quit` until this event has finished dispatching.
    setImmediate(() => app.quit())
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
