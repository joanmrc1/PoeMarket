// CommonJS: sandboxed preloads can't be ES modules.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('poe', {
  leagues: () => ipcRenderer.invoke('leagues'),
  drops: league => ipcRenderer.invoke('drops', league),
});
