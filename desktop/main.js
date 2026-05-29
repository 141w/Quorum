const { app, BrowserWindow, ipcMain, dialog } = require('electron')
const path = require('path')
const { spawn } = require('child_process')
const http = require('http')

const HOST = '127.0.0.1'
const PORT = 18473

let mainWindow = null
let backendProc = null

function getBackendExePath() {
  const devPath = path.join(__dirname, '..', 'backend', 'dist', 'quorum.exe')
  const prodPath = path.join(process.resourcesPath, 'backend', 'quorum.exe')
  if (require('fs').existsSync(prodPath)) return prodPath
  return devPath
}

function getDesktopAppPath() {
  // Dev: desktop-app/ relative to project root
  const devPath = path.join(__dirname, '..', 'desktop-app', 'index.html')
  // Prod: packaged
  const prodPath = path.join(process.resourcesPath, 'desktop-app', 'index.html')
  if (require('fs').existsSync(prodPath)) return prodPath
  return devPath
}

function startBackend() {
  const exePath = getBackendExePath()
  console.log('Starting backend:', exePath)

  backendProc = spawn(exePath, [], {
    env: {
      ...process.env,
      SERVE_STATIC: '0',
      BACKEND_HOST: HOST,
      BACKEND_PORT: String(PORT),
      QUORUM_NO_BROWSER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  backendProc.stdout.on('data', (data) => {
    console.log('[backend]', data.toString().trim())
  })
  backendProc.stderr.on('data', (data) => {
    console.log('[backend:err]', data.toString().trim())
  })
  backendProc.on('close', (code) => {
    console.log('Backend exited with code', code)
    backendProc = null
  })
}

function stopBackend() {
  if (backendProc) {
    backendProc.kill()
    backendProc = null
  }
}

function waitForBackend(maxRetries = 60) {
  return new Promise((resolve, reject) => {
    let attempts = 0
    const check = () => {
      attempts++
      const req = http.get(`http://${HOST}:${PORT}/health`, (res) => {
        if (res.statusCode === 200) resolve()
        else retry()
      })
      req.on('error', () => retry())
      req.setTimeout(2000, () => { req.destroy(); retry() })
      function retry() {
        if (attempts >= maxRetries) reject(new Error('Backend did not start in time'))
        else setTimeout(check, 500)
      }
    }
    check()
  })
}

// IPC: Folder picker
ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory'],
    title: 'Select Project Folder',
  })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]
})

// IPC: API base URL
ipcMain.handle('get-api-base', () => {
  return `http://${HOST}:${PORT}`
})

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 600,
    title: 'Quorum',
    backgroundColor: '#fdfcfc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  try {
    await waitForBackend()
    mainWindow.loadFile(getDesktopAppPath())
  } catch (err) {
    mainWindow.loadURL(`data:text/html,<h2>Failed to start backend</h2><pre>${err.message}</pre>`)
  }
}

app.on('ready', () => {
  startBackend()
  createWindow()
})

app.on('window-all-closed', () => {
  stopBackend()
  app.quit()
})

app.on('before-quit', () => {
  stopBackend()
})

app.on('activate', () => {
  if (mainWindow === null) createWindow()
})