import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { closeSync, openSync, readSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, lastPrices } from '../src/db.js';
import { leagues, currentDrops } from '../src/drops.js';
import { logTag } from '../src/collector.js';
import { detectGame } from '../src/games.js';
import { perDivine, flipResult } from '../src/flip.js';
import { candidates, hourRates, baseSpreads, byProfitPerHour, pairMedian, withBook, BASES } from '../src/candidates.js';
import { namesOf, fallbackName } from '../src/names.js';
import { locatePanel, parseBook, resolveName, quoteOf, usableRead } from '../src/book.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const db = openDb(process.env.POEMARKET_DB ?? path.join(here, '..', 'data', 'poemarket.db'));
ipcMain.handle('leagues', (_e, game) => leagues(db, game));
ipcMain.handle('drops', (_e, { game, league }) => ({ ...currentDrops(db, league, new Date(), { game }), lastRun: lastRun(game, league) }));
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

// The game and league the page shows; a book read with F2 is saved under them.
let context = null;

// Book reads younger than this re-price the markets they touch.
const BOOK_FRESH_MS = 60 * 60_000;
function recentReads(game, league) {
  const since = new Date(Date.now() - BOOK_FRESH_MS).toISOString();
  return db.prepare('SELECT * FROM book_reads WHERE game = ? AND league = ? AND ts >= ? ORDER BY ts DESC').all(game, league, since)
    .map(r => ({ ...JSON.parse(r.book), want: r.want, have: r.have, ts: r.ts })).filter(usableRead);
}

// Candidate markets from the GGG hourly digests of the last `hours` hours.
ipcMain.handle('markets', (_e, { game, league, hours, capitalDiv, cycleHours, returnBy, qty, bases = Object.keys(BASES) }) => {
  context = { game, league };
  const lastHour = db.prepare('SELECT MAX(hour_ts) AS h FROM cx_markets WHERE game = ? AND league = ?').get(game, league).h;
  if (!lastHour) return { lastHour: null, list: [] };
  const since = new Date(Date.parse(lastHour) - (hours - 1) * 3600_000).toISOString();
  const rows = db.prepare('SELECT * FROM cx_markets WHERE game = ? AND league = ? AND hour_ts >= ?').all(game, league, since);
  const names = namesOf(db, game);
  const spreads = baseSpreads(rows);
  const rates = hourRates(rows.filter(r => r.hour_ts === lastHour));
  // The newest read of a pair, in either direction, wins.
  const reads = recentReads(game, league);
  const quote = (item, cur) => {
    for (const r of reads) { const q = quoteOf(r, item, cur); if (q) return { ...q, ts: r.ts }; }
    return null;
  };
  const ranked = byProfitPerHour(withBook(candidates(rows, { limit: Infinity }).filter(m => bases.includes(m.buy) && bases.includes(m.sell)), quote, rates), { capitalDiv, cycleHours, returnBy, spreads, qty });
  // Top 20, plus any market with a fresh read even if it sank below them.
  const list = [...ranked.slice(0, 20), ...ranked.slice(20).filter(m => m.live)];
  return { lastHour, rates, spreads, list: list.map(c => ({ ...c, name: names.get(c.item) ?? fallbackName(c.item) })) };
});

// ---- Order book from the screen (F2) ----

const run = promisify(execFile);
const OCR = path.join(here, '..', 'src', 'ocr.ps1');
async function ocr(file, passes) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', OCR, '-Path', file];
  if (passes) args.push('-Passes', passes.map(p => p.join(',')).join(';'));
  const { stdout } = await run('powershell.exe', args, { windowsHide: true, timeout: 30_000, maxBuffer: 16 << 20 });
  return JSON.parse(stdout.replace(/^﻿/, ''));
}

// The whole primary screen at its real resolution, as a PNG file. The overlay itself is left out
// of captures (setContentProtection), so it can never cover the panel.
async function captureScreen() {
  if (process.env.POEMARKET_SCREEN) return process.env.POEMARKET_SCREEN; // a saved screenshot, for testing
  const d = screen.getPrimaryDisplay();
  const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = sources.find(s => s.display_id === String(d.id)) ?? sources[0];
  if (!src) throw new Error('Não consegui capturar a tela.');
  const file = path.join(os.tmpdir(), 'poemarket-book.png');
  writeFileSync(file, src.thumbnail.toPNG());
  return file;
}

// Names of the items traded in this game, to recognise what the OCR read.
const tradedNames = {};
function namesFor(game) {
  if (!tradedNames[game]) {
    const all = namesOf(db, game);
    const ids = db.prepare('SELECT DISTINCT item_a AS id FROM cx_markets WHERE game = ? UNION SELECT DISTINCT item_b FROM cx_markets WHERE game = ?').all(game, game);
    tradedNames[game] = new Map(ids.map(({ id }) => [id, all.get(id) ?? fallbackName(id)]));
  }
  return tradedNames[game];
}

let reading = false;
async function readBook() {
  if (reading || !context) return;
  reading = true;
  const t0 = Date.now();
  const send = msg => { win.webContents.send('book', msg); win.showInactive(); };
  send({ reading: true });
  try {
    const { game, league } = context;
    const file = await captureScreen();
    const where = locatePanel((await ocr(file)).passes[0].words);
    if (!where) throw new Error('Não achei o livro na tela. Abra o Currency Exchange com a lista de ordens (Available / Competing Trades) aparecendo.');
    const book = parseBook((await ocr(file, where.passes)).passes);
    // Without the market ratio a list left over from the previous item cannot be told apart.
    if (!book.market) throw new Error('Não consegui ler o Market Ratio no topo do painel. Aperte F2 de novo.');
    if (book.stale) throw new Error('A lista de ordens ainda é do item anterior (o jogo atualiza ela depois dos nomes). Espere ela mudar e aperte F2 de novo.');
    const names = namesFor(game);
    const want = resolveName(book.wantName, names), have = resolveName(book.haveName, names);
    if (!want || !have) throw new Error(`Não reconheci os itens ("${book.wantName ?? '?'}" / "${book.haveName ?? '?'}").`);
    const ts = new Date().toISOString();
    const { wantName, haveName, stale, ...rest } = book;
    db.prepare('INSERT INTO book_reads (game, league, ts, want, have, book) VALUES (?, ?, ?, ?, ?, ?)')
      .run(game, league, ts, want, have, JSON.stringify(rest));
    // GGG median of the last 24h for the same pair, to compare.
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const rows = db.prepare('SELECT * FROM cx_markets WHERE game = ? AND league = ? AND hour_ts >= ? AND ((item_a = ? AND item_b = ?) OR (item_a = ? AND item_b = ?))')
      .all(game, league, since, want, have, have, want);
    send({ ts, ms: Date.now() - t0, want, have, wantName: names.get(want), haveName: names.get(have), ggg: pairMedian(rows, want, have), ...rest });
  } catch (e) {
    send({ error: e.message, ms: Date.now() - t0 });
  } finally {
    reading = false;
  }
}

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
const BOOK_KEYS = ['F2', 'Alt+F6'];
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
  win.setContentProtection(true); // left out of screen captures, so F2 reads the game, not the overlay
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
    // F2 reads the order book on screen. Alt+F6 too: the book may be showing because Alt is held
    // (Alt+F2 is taken by the NVIDIA overlay's photo mode).
    for (const key of BOOK_KEYS) {
      if (!globalShortcut.register(key, readBook)) console.error(`Atalho ${key} indisponível (outro programa já o usa).`);
    }
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
