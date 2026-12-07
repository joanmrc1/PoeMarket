// CommonJS: sandboxed preloads can't be ES modules.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('poe', {
  leagues: game => ipcRenderer.invoke('leagues', game),
  drops: (game, league) => ipcRenderer.invoke('drops', { game, league }),
  flip: (game, league, buy, sell) => ipcRenderer.invoke('flip', { game, league, buy, sell }),
  markets: (game, league, opts) => ipcRenderer.invoke('markets', { game, league, ...opts }),
  onGameDetected: cb => ipcRenderer.on('game-detected', (_e, game) => cb(game)),
  onBook: cb => ipcRenderer.on('book', (_e, msg) => cb(msg)),
});
