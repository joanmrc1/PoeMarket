import { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, ipcMain, screen } from 'electron';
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
import { perDivine, flipResult, targetSell, backAt } from '../src/flip.js';
import { saveFlip, listFlips, deleteFlip, dayTotalDiv } from '../src/flips.js';
import { giroPairs, giroOrder, toBase, latestRates } from '../src/giro.js';
import { candidates, hourRates, baseSpreads, byProfitPerHour, pairMedian, withBook, BASES } from '../src/candidates.js';
import { namesOf, fallbackName, aliasesOf, displayNames, translateEnglish } from '../src/names.js';
import { keepShot } from '../src/shots.js';
import { locatePanel, parseBook, resolveName, quoteOf, usableRead, staleByMedian } from '../src/book.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const db = openDb(process.env.POEMARKET_DB ?? path.join(here, '..', 'data', 'poemarket.db'));
ipcMain.handle('leagues', (_e, game) => leagues(db, game));
// Names are shown in Portuguese where known (the game runs in Portuguese); poe.ninja's drops only
// carry English names, translated through the GGG ids. The English name goes along as `en`.
ipcMain.handle('drops', (_e, { game, league }) => {
  const res = currentDrops(db, league, new Date(), { game });
  const pt = translateEnglish(db, game);
  const drops = res.drops.map(d => ({ ...d, en: d.item_name, item_name: pt.get(d.item_name.toLowerCase()) ?? d.item_name }));
  return { ...res, drops, lastRun: lastRun(game, league) };
});
// Flip calculator: the math lives in src/flip.js (the page is a plain script and can't import it).
// auto: { sell, back } = fields the page fills itself. The sale price is the one that makes the
// meta (target, 0.25 = +25%); the trade back is the sale money at poe.ninja's rate. The result is
// counted with the filled values, and `fill` goes back to the page to show them.
ipcMain.handle('flip', (_e, { game, league, buy, sell, back, target = null, auto = {} }) => {
  const rates = perDivine(lastPrices(db, league, game));
  const ratesTs = db.prepare("SELECT MAX(ts) AS ts FROM prices WHERE game = ? AND league = ? AND item_id IN ('chaos', 'exalted')")
    .get(game, league).ts ?? null;
  const fill = {};
  if (auto.sell) sell = { ...sell, amount: fill.sellAmount = targetSell(buy, sell, rates, target, auto.back ? null : back) };
  if (auto.back) { fill.back = backAt(buy, sell, rates); back = null; }
  try {
    return { rates, ratesTs, fill, result: flipResult(buy, sell, rates, back) };
  } catch (e) {
    return { rates, ratesTs, fill, error: e.message };
  }
});

// Flip history: the flip on screen, saved with the button under the result.
// dayStart: the page's local midnight, for the day's total.
function flipHistory(game, league, dayStart) {
  return { list: listFlips(db, game, league), dayDiv: dayTotalDiv(db, game, league, new Date(dayStart)) };
}
ipcMain.handle('flip-save', (_e, { game, league, item, buy, sell, back, dayStart }) => {
  try {
    saveFlip(db, { game, league, item, buy, sell, back }, perDivine(lastPrices(db, league, game)));
    return flipHistory(game, league, dayStart);
  } catch (e) {
    return { ...flipHistory(game, league, dayStart), error: e.message };
  }
});
ipcMain.handle('flip-history', (_e, { game, league, dayStart }) => flipHistory(game, league, dayStart));
ipcMain.handle('flip-delete', (_e, { game, league, id, dayStart }) => { deleteFlip(db, id); return flipHistory(game, league, dayStart); });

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
ipcMain.handle('markets', (_e, { game, league, hours, capitalDiv, holdings = null, cycleHours, returnBy, qty, bases = Object.keys(BASES) }) => {
  context = { game, league };
  const lastHour = db.prepare('SELECT MAX(hour_ts) AS h FROM cx_markets WHERE game = ? AND league = ?').get(game, league).h;
  if (!lastHour) return { lastHour: null, list: [] };
  const since = new Date(Date.parse(lastHour) - (hours - 1) * 3600_000).toISOString();
  const rows = db.prepare('SELECT * FROM cx_markets WHERE game = ? AND league = ? AND hour_ts >= ?').all(game, league, since);
  const names = displayNames(db, game), english = namesOf(db, game);
  const spreads = baseSpreads(rows);
  const rates = hourRates(rows.filter(r => r.hour_ts === lastHour));
  // The newest read of a pair, in either direction, wins.
  const reads = recentReads(game, league);
  const quote = (item, cur) => {
    for (const r of reads) { const q = quoteOf(r, item, cur); if (q) return { ...q, ts: r.ts }; }
    return null;
  };
  const ranked = byProfitPerHour(withBook(candidates(rows, { limit: Infinity }).filter(m => bases.includes(m.buy) && bases.includes(m.sell)), quote, rates), { capitalDiv, holdings, cycleHours, returnBy, spreads, qty });
  // Top 20, plus any market with a fresh read even if it sank below them.
  const list = [...ranked.slice(0, 20), ...ranked.slice(20).filter(m => m.live)];
  return { lastHour, rates, spreads, list: list.map(c => ({ ...c, name: names.get(c.item) ?? fallbackName(c.item), en: english.get(c.item) ?? null })) };
});

// ---- Giro: cheap currency bought low and sold high in the same pair (src/giro.js) ----

// The GGG rows of the last 24 hours, up to the newest hour collected.
function lastDayRows(game, league) {
  const lastHour = db.prepare('SELECT MAX(hour_ts) AS h FROM cx_markets WHERE game = ? AND league = ?').get(game, league).h;
  if (!lastHour) return { lastHour: null, rows: [] };
  const since = new Date(Date.parse(lastHour) - 23 * 3600_000).toISOString();
  return { lastHour, rows: db.prepare('SELECT * FROM cx_markets WHERE game = ? AND league = ? AND hour_ts >= ?').all(game, league, since) };
}

ipcMain.handle('giro-pairs', (_e, { game, league, bases }) => {
  const { lastHour, rows } = lastDayRows(game, league);
  if (!lastHour) return { lastHour: null, list: [] };
  const names = displayNames(db, game);
  const list = giroPairs(rows, { bases }).map(p => ({ ...p, name: names.get(p.item) ?? fallbackName(p.item) }));
  return { lastHour, rates: latestRates(rows), list };
});

// target: the gain wanted, in targetCur; converted to the pair's base at the last hour's rates.
ipcMain.handle('giro', (_e, { game, league, base, buy, sell, target, targetCur, qty, maxUnits }) => {
  // Only the base pairs: this runs on every key.
  const ids = Object.values(BASES);
  const rates = latestRates(db.prepare('SELECT * FROM cx_markets WHERE game = ? AND league = ? AND item_a IN (?, ?, ?) AND item_b IN (?, ?, ?) ORDER BY hour_ts DESC LIMIT 30')
    .all(game, league, ...ids, ...ids));
  if (!rates[base] || !rates[targetCur]) return { error: 'sem-cotacao' };
  const targetBase = toBase(target, targetCur, base, rates);
  return { targetBase, order: giroOrder({ buy, sell, target: targetBase, maxUnits, qty }) };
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
// of the capture (setContentProtection), so it can never cover the panel: when it shows in prints,
// it hides from captures just for the read.
const IN_PRINTS = process.env.POEMARKET_CAPTURE !== '0';
async function captureScreen() {
  if (process.env.POEMARKET_SCREEN) return process.env.POEMARKET_SCREEN; // a saved screenshot, for testing
  if (!IN_PRINTS) return grabScreen();
  win.setContentProtection(true);
  await new Promise(r => setTimeout(r, 150)); // until Windows draws the screen without it
  try {
    return await grabScreen();
  } finally {
    win.setContentProtection(false);
  }
}

async function grabScreen() {
  const d = screen.getPrimaryDisplay();
  const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = sources.find(s => s.display_id === String(d.id)) ?? sources[0];
  if (!src) throw new Error('Não consegui capturar a tela.');
  const file = path.join(os.tmpdir(), 'poemarket-book.png');
  writeFileSync(file, src.thumbnail.toPNG());
  return file;
}

// Names of the items traded in this game, to recognise what the OCR read: `display` in Portuguese where known,
// `match` has every language's names ([id, name] pairs, so an id can have several).
const tradedNames = {};
function namesFor(game) {
  if (!tradedNames[game]) {
    const all = namesOf(db, game), local = displayNames(db, game);
    const ids = db.prepare('SELECT DISTINCT item_a AS id FROM cx_markets WHERE game = ? UNION SELECT DISTINCT item_b FROM cx_markets WHERE game = ?').all(game, game);
    const english = new Map(ids.map(({ id }) => [id, all.get(id) ?? fallbackName(id)]));
    const display = new Map(ids.map(({ id }) => [id, local.get(id) ?? english.get(id)]));
    tradedNames[game] = { display, match: [...english, ...aliasesOf(db, game).filter(([id]) => english.has(id))] };
  }
  return tradedNames[game];
}

// The order list looks like the previous pair's. The check can be wrong, so the page offers a
// button to use the read anyway (staleRead keeps it until then; a new F2 replaces it).
class StaleRead extends Error {}
const STALE = 'A lista de ordens parece ainda ser do item anterior (o jogo atualiza ela depois dos nomes). Espere ela mudar e aperte F2 de novo.';
let staleRead = null;

const sendBook = msg => { win.webContents.send('book', msg); win.showInactive(); };

// A parsed book -> resolved, checked against the GGG median, saved and sent to the page.
// force: the player confirmed the list is this pair's, so the stale checks are skipped.
function useRead({ game, league, book, t0, shot }, force = false) {
  if (book.stale && !force) throw new StaleRead(STALE);
  const names = namesFor(game);
  const want = resolveName(book.wantName, names.match), have = resolveName(book.haveName, names.match);
  if (!want || !have) throw new Error(`Não reconheci os itens ("${book.wantName ?? '?'}" / "${book.haveName ?? '?'}").`);
  // GGG median of the last 24h for the same pair, to compare.
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const rows = db.prepare('SELECT * FROM cx_markets WHERE game = ? AND league = ? AND hour_ts >= ? AND ((item_a = ? AND item_b = ?) OR (item_a = ? AND item_b = ?))')
    .all(game, league, since, want, have, have, want);
  const ggg = pairMedian(rows, want, have);
  const issues = [...book.issues];
  // Without the market ratio (the order popup may cover it) the median checks the list instead.
  if (!book.market) {
    if (!ggg && !force) throw new Error('O popup de ordens cobre o Market Ratio e a GGG não tem mediana desse par para conferir a lista. Mova o popup para baixo e aperte F2 de novo.');
    if (!force && staleByMedian(book, ggg)) throw new StaleRead(STALE);
    issues.push(ggg && !force ? 'Market Ratio coberto pelo popup: lista conferida contra a mediana GGG 24h' : 'Market Ratio coberto pelo popup');
  }
  if (force) issues.push('lista confirmada por você');
  const ts = new Date().toISOString();
  const { wantName, haveName, stale, ...rest } = { ...book, issues, ...(force && { forced: true }), ...(shot && { shot }) };
  db.prepare('INSERT INTO book_reads (game, league, ts, want, have, book) VALUES (?, ?, ?, ?, ?, ?)')
    .run(game, league, ts, want, have, JSON.stringify(rest));
  // unused: the Markets tab will skip this read (same check as recentReads), so the page says so.
  sendBook({ ts, ms: Date.now() - t0, want, have, wantName: names.display.get(want), haveName: names.display.get(have), ggg, ...rest, unused: !usableRead(rest) });
}

// Every F2 print, failed reads too, in data/book-shots (not in git: it shows the chat). The read
// saved in book_reads names its print in `shot`.
const SHOTS = path.join(here, '..', 'data', 'book-shots'), KEEP_SHOTS = 40;
function saveShot(file) {
  if (process.env.POEMARKET_SCREEN) return null; // already a saved print
  try {
    return keepShot(file, SHOTS, KEEP_SHOTS);
  } catch (e) {
    console.error('Não consegui guardar o print do F2:', e.message);
    return null;
  }
}

let reading = false;
async function readBook() {
  if (reading || !context) return;
  reading = true;
  staleRead = null;
  const t0 = Date.now();
  sendBook({ reading: true });
  let read;
  try {
    const { game, league } = context;
    const file = await captureScreen();
    const shot = saveShot(file);
    const where = locatePanel((await ocr(file)).passes[0].words);
    if (!where) throw new Error('Não achei o livro na tela. Abra o Currency Exchange (Casa de Câmbio) com a lista de ordens (Available / Competing Trades, ou Trocas Disponíveis / Concorrentes) aparecendo.');
    read = { game, league, book: parseBook((await ocr(file, where.passes)).passes), t0, shot };
    useRead(read);
  } catch (e) {
    if (e instanceof StaleRead) staleRead = read;
    sendBook({ error: e.message, stale: e instanceof StaleRead, ms: Date.now() - t0 });
  } finally {
    reading = false;
  }
}

// "Não é: usar esta leitura" under the stale warning.
ipcMain.handle('book-force', () => {
  if (!staleRead || reading) return;
  const read = staleRead;
  staleRead = null;
  try {
    useRead(read, true);
  } catch (e) {
    sendBook({ error: e.message, ms: Date.now() - read.t0 });
  }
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
const BOOK_KEYS = ['F2', 'Alt+F6'];
const WIDTH = 552; // 460 + 20% (17/12: room for the Flip Qtd)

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
  // Shows in prints (Print Screen, Snipping Tool, recordings); F2 hides it for its own capture.
  // POEMARKET_CAPTURE=0 leaves it out of every capture, as before.
  win.setContentProtection(!IN_PRINTS);
  win.loadFile(path.join(here, 'index.html'));
}

// Typing into a field: the overlay never takes focus (the game would minimize), so while a field
// is being typed into, the number keys are taken as global shortcuts and sent to the page.
// They go back to the game on Enter/Esc (the page stops), when the overlay hides, or after a pause.
const TYPING_KEYS = {
  ...Object.fromEntries([...'0123456789'].flatMap(d => [[d, d], [`num${d}`, d]])),
  '.': '.', ',': '.', numdec: '.', Backspace: 'back', Delete: 'clear',
  Tab: 'tab', Enter: 'enter', Escape: 'enter',
};
const TYPING_IDLE_MS = 15_000;
let typingTimer = null;

function stopTyping() {
  if (!typingTimer) return;
  clearTimeout(typingTimer);
  typingTimer = null;
  for (const key of Object.keys(TYPING_KEYS)) globalShortcut.unregister(key);
  if (!win.isDestroyed()) win.webContents.send('typing', false);
}

function armTypingTimer() {
  clearTimeout(typingTimer);
  typingTimer = setTimeout(stopTyping, TYPING_IDLE_MS);
}

function startTyping() {
  if (!typingTimer) {
    for (const [key, k] of Object.entries(TYPING_KEYS)) {
      globalShortcut.register(key, () => { armTypingTimer(); win.webContents.send('typing-key', k); });
    }
  }
  armTypingTimer();
  win.webContents.send('typing', true);
}

ipcMain.on('copy', (_e, text) => clipboard.writeText(String(text)));
ipcMain.on('typing', (_e, on) => (on ? startTyping() : stopTyping()));
// The ⟳ in the title bar: a new instance starts once this one has quit (and freed the hotkeys
// and the single-instance lock), so code changes take effect without the terminal.
ipcMain.on('restart', () => { app.relaunch(); app.quit(); });

function toggle() {
  if (win.isVisible()) {
    stopTyping();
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
