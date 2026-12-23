// The only bridge between the game page and the desktop shell: control of the player's music app.
// CommonJS because sandboxed preload scripts cannot be ES modules.
const { contextBridge, ipcRenderer } = require('electron');

if (process.platform === 'darwin') {
  contextBridge.exposeInMainWorld('desktopMusic', {
    send: (app, action, value) => ipcRenderer.invoke('music:send', app, action, value),
    open: (app) => ipcRenderer.invoke('music:open', app),
    onChange: (listener) => {
      ipcRenderer.on('music:changed', (_event, app) => listener(app));
    },
  });
}
