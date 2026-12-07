import { app, BrowserWindow, globalShortcut, ipcMain, screen } from 'electron';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, lastPrices, currentRate } from '../src/db.js';
import { leagues, currentDrops } from '../src/drops.js';
import { positions, recordTrade } from '../src/trades.js';
import { logTag } from '../src/collector.js';
import { detectGame } from '../src/games.js';
import { perDivine, flipResult } from '../src/flip.js';
import { candidates, hourRates, baseSpreads, byProfitPerHour } from '../src/candidates.js';
import { namesOf, fallbackName } from '../src/names.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const db = openDb(process.env.POEMARKET_DB ?? path.join(here, '..', 'data', 'poemarket.db'));
ipcMain.handle('leagues', (_e, game) => leagues(db, game));
ipcMain.handle('drops', (_e, { game, league }) => ({ ...currentDrops(db, league, new Date(), { game }), lastRun: lastRun(game, league) }));
ipcMain.handle('positions', (_e, { game, league }) => {
  const now = lastPrices(db, league, game);
  return {
    chaos_per_div: currentRate(db, league, game),
    positions: positions(db, league, game).map(p => ({ ...p, price_div: now.get(p.item_id)?.price_div ?? null })),
  };
});
// The rate is taken here, not from the renderer, so a trade always uses the latest collected one.
ipcMain.handle('record', (_e, t) => recordTrade(db, { ...t, chaos_per_div: currentRate(db, t.league, t.game) }));
// Flip calculator: the math lives in src/flip.js (the page is a plain script and can't import it).
ipcMain.handle('flip', (_e, { game, league, buy, sell }) => {
  const rates = perDivine(lastPrices(db, league, game));
  const ratesTs = db.prepare("SELECT MAX(ts) AS ts FROM prices WHERE game = ? AND league = ? AND item_id IN ('chaos', 'exalted')")
    .get(game, league).ts ?? null;
  try {
    return { rates, ratesTs, result: flipResult(buy, sell, rates) };
  } catch (e) {
    return { rates, ratesTs, error: e.message };
  }
});

// Candidate markets from the GGG hourly digests of the last `hours` hours.
ipcMain.handle('markets', (_e, { game, league, hours, capitalDiv, cycleHours, returnBy }) => {
  const lastHour = db.prepare('SELECT MAX(hour_ts) AS h FROM cx_markets WHERE game = ? AND league = ?').get(game, league).h;
  if (!lastHour) return { lastHour: null, list: [] };
  const since = new Date(Date.parse(lastHour) - (hours - 1) * 3600_000).toISOString();
  const rows = db.prepare('SELECT * FROM cx_markets WHERE game = ? AND league = ? AND hour_ts >= ?').all(game, league, since);
  const names = namesOf(db, game);
  const spreads = baseSpreads(rows);
  return {
    lastHour,
    rates: hourRates(rows.filter(r => r.hour_ts === lastHour)),
    spreads,
    list: byProfitPerHour(candidates(rows, { limit: Infinity }), { capitalDiv, cycleHours, returnBy, spreads })
      .slice(0, 20)
      .map(c => ({ ...c, name: names.get(c.item) ?? fallbackName(c.item) })),
  };
});

// Asks Windows which game is running (by executable folder) and tells the page. Null when none is.
function detectRunningGame() {
  const ps = "Get-Process | Where-Object { $_.Path -like '*Path of Exile*' } | ForEach-Object { $_.Path }";
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 10_000 },
    (_err, stdout = '') => win?.webContents.send('game-detected', detectGame(stdout.split(/\r?\n/))));
}

// The DB only stores price changes, so the last collector run comes from its log.
function lastRun(game, league) {
  // Lines from before PoE1 support have no game in the tag.
  const tags = game === 'poe2' ? [logTag(game, league), `[${league}]`] : [logTag(game, league)];
  try {
    const file = path.join(here, '..', 'logs', 'collector.log');
    const size = statSync(file).size;
    const buf = Buffer.alloc(Math.min(size, 16_384));
    const fd = openSync(file, 'r');
    readSync(fd, buf, 0, buf.length, size - buf.length);
    closeSync(fd);
    const line = buf.toString('utf8').split('\n').findLast(l => tags.some(t => l.includes(t)) && /^\S+ (OK|PARTIAL) /.test(l));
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
    detectRunningGame();
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    createWindow();
    win.webContents.once('did-finish-load', detectRunningGame);
    if (!globalShortcut.register(HOTKEY, toggle)) {
      console.error(`Atalho ${HOTKEY} indisponível (outro programa já o usa).`);
    } else {
      console.log(`Overlay pronto. ${HOTKEY} mostra/esconde.`);
    }
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
