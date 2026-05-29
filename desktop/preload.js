const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('quorum', {
  isDesktop: true,
  platform: process.platform,
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  getApiBase: () => ipcRenderer.invoke('get-api-base'),
})