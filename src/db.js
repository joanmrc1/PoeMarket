import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const GAMES = ['poe2', 'poe1'];

export function openDb(file = 'data/poemarket.db') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS prices (
      id            INTEGER PRIMARY KEY,
      ts            TEXT NOT NULL,     -- ISO 8601 UTC
      league        TEXT NOT NULL,
      type          TEXT NOT NULL,     -- poe.ninja overview type (Currency, Runes, ...)
      item_id       TEXT NOT NULL,
      item_name     TEXT,
      price_div     REAL NOT NULL,     -- price in divine
      volume_div    REAL,              -- traded volume in divine
      chaos_per_div REAL,              -- divine->chaos rate at that moment
      season_day    INTEGER            -- filled by T4
    );
    -- Trades logged by the old Operações tab (removed 07/12). Kept so the logged history isn't lost.
    CREATE TABLE IF NOT EXISTS trades (
      id            INTEGER PRIMARY KEY,
      ts            TEXT NOT NULL,     -- ISO 8601 UTC
      league        TEXT NOT NULL,
      item_id       TEXT NOT NULL,
      item_name     TEXT,
      side          TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
      qty           INTEGER NOT NULL CHECK (qty > 0),
      price         REAL NOT NULL,     -- unit price as typed
      currency      TEXT NOT NULL CHECK (currency IN ('chaos', 'divine')),
      chaos_per_div REAL NOT NULL,     -- rate used to convert to divine
      price_div     REAL NOT NULL      -- unit price in divine
    );
  `);
  // League names repeat across games (Standard, Hardcore), so every row says which game it is from.
  // Rows from before PoE1 support are PoE2.
  for (const table of ['prices', 'trades']) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if (!cols.includes('game')) db.exec(`ALTER TABLE ${table} ADD COLUMN game TEXT NOT NULL DEFAULT 'poe2'`);
  }
  db.exec(`
    DROP INDEX IF EXISTS prices_item_ts;
    DROP INDEX IF EXISTS trades_item;
    CREATE INDEX IF NOT EXISTS prices_game_item_ts ON prices (game, league, item_id, ts);
    CREATE INDEX IF NOT EXISTS trades_game_item ON trades (game, league, item_id, ts);

    -- GGG Currency Exchange hourly digests (src/ggg.js). Ids lose the "Metadata/Items/" prefix.
    -- Ratios: lo_a:lo_b = lowest ratio of the hour (a of A for b of B); same for hi_*.
    CREATE TABLE IF NOT EXISTS cx_markets (
      game TEXT NOT NULL, hour_ts TEXT NOT NULL, league TEXT NOT NULL,
      item_a TEXT NOT NULL, item_b TEXT NOT NULL,
      vol_a INTEGER, vol_b INTEGER, lo_a INTEGER, lo_b INTEGER, hi_a INTEGER, hi_b INTEGER,
      lo_stock_a INTEGER, lo_stock_b INTEGER, hi_stock_a INTEGER, hi_stock_b INTEGER,
      PRIMARY KEY (game, hour_ts, league, item_a, item_b)
    );
    -- Next hour (unix) to ask the GGG API, per game.
    CREATE TABLE IF NOT EXISTS cx_cursor (game TEXT PRIMARY KEY, next_id INTEGER NOT NULL);
    -- Readable names for those ids (src/names.js).
    CREATE TABLE IF NOT EXISTS cx_names (game TEXT NOT NULL, gid TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (game, gid));
    -- The same ids' names in other game languages ("pt"), so F2 reads a client not in English.
    CREATE TABLE IF NOT EXISTS cx_aliases (game TEXT NOT NULL, gid TEXT NOT NULL, lang TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (game, gid, lang));
    -- Order books read from the screen with F2 (src/book.js): "want" bought with "have" (GGG ids).
    -- book: JSON { market, available, competing, issues } with prices in have per want.
    CREATE TABLE IF NOT EXISTS book_reads (
      game TEXT NOT NULL, league TEXT NOT NULL, ts TEXT NOT NULL,
      want TEXT NOT NULL, have TEXT NOT NULL, book TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS book_reads_game_ts ON book_reads (game, league, ts);
    -- Flips saved from the Flip tab (src/flips.js), as they were on screen. Item null = typed by hand.
    CREATE TABLE IF NOT EXISTS flip_log (
      id INTEGER PRIMARY KEY, ts TEXT NOT NULL, game TEXT NOT NULL, league TEXT NOT NULL,
      item_id TEXT, item_name TEXT,
      buy_amount REAL NOT NULL, buy_currency TEXT NOT NULL, buy_qty REAL NOT NULL,
      sell_amount REAL NOT NULL, sell_currency TEXT NOT NULL, sell_qty REAL NOT NULL,
      margin REAL NOT NULL, profit_div REAL NOT NULL, profit_buy REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS flip_log_game_ts ON flip_log (game, league, ts);
  `);
  // Cross-currency flips: the sell currency traded back into the buy currency (null = not typed).
  const flipCols = db.prepare('PRAGMA table_info(flip_log)').all().map(c => c.name);
  for (const c of ['back_give', 'back_get']) if (!flipCols.includes(c)) db.exec(`ALTER TABLE flip_log ADD COLUMN ${c} REAL`);
  return db;
}

export function lastPrices(db, league, game = 'poe2') {
  const rows = db.prepare(`
    SELECT item_id, price_div, volume_div FROM prices p
    WHERE game = :game AND league = :league
      AND ts = (SELECT MAX(ts) FROM prices WHERE game = p.game AND league = p.league AND item_id = p.item_id)
  `).all({ game, league });
  return new Map(rows.map(r => [r.item_id, r]));
}

export function insertPrices(db, rows) {
  const stmt = db.prepare(`
    INSERT INTO prices (game, ts, league, type, item_id, item_name, price_div, volume_div, chaos_per_div, season_day)
    VALUES (:game, :ts, :league, :type, :item_id, :item_name, :price_div, :volume_div, :chaos_per_div, :season_day)
  `);
  db.exec('BEGIN');
  try {
    for (const r of rows) stmt.run({ game: 'poe2', item_name: null, volume_div: null, chaos_per_div: null, season_day: null, ...r });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function firstSeen(db, league, game = 'poe2') {
  return db.prepare('SELECT MIN(ts) AS ts FROM prices WHERE game = ? AND league = ?').get(game, league).ts ?? null;
}

export function currentRate(db, league, game = 'poe2') {
  return db.prepare(`
    SELECT chaos_per_div FROM prices WHERE game = ? AND league = ? AND chaos_per_div > 0 ORDER BY ts DESC LIMIT 1
  `).get(game, league)?.chaos_per_div ?? null;
}
