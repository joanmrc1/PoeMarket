// CommonJS: sandboxed preloads can't be ES modules.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('poe', {
  leagues: game => ipcRenderer.invoke('leagues', game),
  drops: (game, league) => ipcRenderer.invoke('drops', { game, league }),
  flip: (game, league, buy, sell, back, target, auto) => ipcRenderer.invoke('flip', { game, league, buy, sell, back, target, auto }),
  flipSave: (game, league, flip) => ipcRenderer.invoke('flip-save', { game, league, ...flip }),
  flipHistory: (game, league, dayStart) => ipcRenderer.invoke('flip-history', { game, league, dayStart }),
  flipDelete: (game, league, id, dayStart) => ipcRenderer.invoke('flip-delete', { game, league, id, dayStart }),
  markets: (game, league, opts) => ipcRenderer.invoke('markets', { game, league, ...opts }),
  onGameDetected: cb => ipcRenderer.on('game-detected', (_e, game) => cb(game)),
  onBook: cb => ipcRenderer.on('book', (_e, msg) => cb(msg)),
  bookForce: () => ipcRenderer.invoke('book-force'),
  // The overlay never has keyboard focus, so Ctrl+C can't copy: main writes the clipboard.
  giroPairs: (game, league, bases) => ipcRenderer.invoke('giro-pairs', { game, league, bases }),
  giro: (game, league, args) => ipcRenderer.invoke('giro', { game, league, ...args }),
  copy: text => ipcRenderer.send('copy', text),
  restart: () => ipcRenderer.send('restart'),
  // Typing with the real keyboard: main takes the number keys while on (see main.js).
  typing: on => ipcRenderer.send('typing', on),
  onTyping: cb => ipcRenderer.on('typing', (_e, on) => cb(on)),
  onTypingKey: cb => ipcRenderer.on('typing-key', (_e, k) => cb(k)),
});
