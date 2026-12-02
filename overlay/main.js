import { app, BrowserWindow, globalShortcut, ipcMain, screen } from 'electron';
import path from 'node:path';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, lastPrices, currentRate } from '../src/db.js';
import { leagues, currentDrops } from '../src/drops.js';
import { positions, recordTrade } from '../src/trades.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const db = openDb(process.env.POEMARKET_DB ?? path.join(here, '..', 'data', 'poemarket.db'));
ipcMain.handle('leagues', () => leagues(db));
ipcMain.handle('drops', (_e, league) => ({ ...currentDrops(db, league), lastRun: lastRun(league) }));
ipcMain.handle('positions', (_e, league) => {
  const now = lastPrices(db, league);
  return {
    chaos_per_div: currentRate(db, league),
    positions: positions(db, league).map(p => ({ ...p, price_div: now.get(p.item_id)?.price_div ?? null })),
  };
});
// The rate is taken here, not from the renderer, so a trade always uses the latest collected one.
ipcMain.handle('record', (_e, t) => recordTrade(db, { ...t, chaos_per_div: currentRate(db, t.league) }));

// The DB only stores price changes, so the last collector run comes from its log.
function lastRun(league) {
  try {
    const file = path.join(here, '..', 'logs', 'collector.log');
    const size = statSync(file).size;
    const buf = Buffer.alloc(Math.min(size, 16_384));
    const fd = openSync(file, 'r');
    readSync(fd, buf, 0, buf.length, size - buf.length);
    closeSync(fd);
    const line = buf.toString('utf8').split('\n').findLast(l => l.includes(`[${league}]`) && /^\S+ (OK|PARTIAL) /.test(l));
    return line?.split(' ')[0] ?? null;
  } catch {
    return null;
  }
}
const HOTKEY = 'CommandOrControl+Shift+M';
const WIDTH = 460;

let win;

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    x: workArea.x + workArea.width - WIDTH - 20,
    y: workArea.y + 80,
    width: WIDTH,
    height: 600,
    show: false,
    frame: false,
    transparent: true,
    resizable: true,
    skipTaskbar: true,
    focusable: false, // clicks work, but the game keeps focus and doesn't minimize
    alwaysOnTop: true,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  });
  // 'screen-saver' sits above borderless-fullscreen game windows.
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  win.loadFile(path.join(here, 'index.html'));
}

function toggle() {
  if (win.isVisible()) {
    win.hide();
  } else {
    win.showInactive();
    win.setAlwaysOnTop(true, 'screen-saver'); // re-assert after the game grabs focus
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    createWindow();
    if (!globalShortcut.register(HOTKEY, toggle)) {
      console.error(`Atalho ${HOTKEY} indisponível (outro programa já o usa).`);
    } else {
      console.log(`Overlay pronto. ${HOTKEY} mostra/esconde.`);
    }
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
