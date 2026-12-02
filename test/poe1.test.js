import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, currentRate } from '../src/db.js';
import { collectOnce, seasonLeagues } from '../src/collector.js';
import { leagues, currentDrops } from '../src/drops.js';
import { recordTrade, positions } from '../src/trades.js';
import { detectGame } from '../src/games.js';

const load = f => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));
const poe1 = load('poe1-currency-covens.json');
const poe2 = load('currency-forbidden-rites.json');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('PoE1 season leagues drop Standard, Hardcore and "Hardcore <league>"', () => {
  assert.deepEqual(seasonLeagues(load('poe1-leagues.json')), ['Covens']);
});

test('PoE1 prices come in chaos and are stored in divine', async () => {
  const db = openDb(':memory:');
  await collectOnce({ db, game: 'poe1', league: 'Covens', types: ['Currency'], fetch: async () => structuredClone(poe1) });
  const line = poe1.lines.find(l => l.id === 'accelerating-catalyst');
  const row = db.prepare("SELECT * FROM prices WHERE item_id = 'accelerating-catalyst'").get();
  assert.equal(row.game, 'poe1');
  near(row.price_div, line.primaryValue * poe1.core.rates.divine);
  near(row.volume_div, line.volumePrimaryValue * poe1.core.rates.divine);
  near(row.chaos_per_div, 1 / poe1.core.rates.divine);
  near(currentRate(db, 'Covens', 'poe1'), 1 / poe1.core.rates.divine);
});

test('a second identical PoE1 collection saves nothing', async () => {
  const db = openDb(':memory:');
  const args = { db, game: 'poe1', league: 'Covens', types: ['Currency'], fetch: async () => structuredClone(poe1) };
  await collectOnce(args);
  assert.equal((await collectOnce(args)).saved, 0);
});

test('the same league name in both games is kept apart', async () => {
  const db = openDb(':memory:');
  const a = await collectOnce({ db, game: 'poe2', league: 'Standard', types: ['Currency'], fetch: async () => structuredClone(poe2) });
  const b = await collectOnce({ db, game: 'poe1', league: 'Standard', types: ['Currency'], fetch: async () => structuredClone(poe1) });
  assert.equal(a.saved, poe2.lines.length);
  assert.equal(b.saved, poe1.lines.length);
  assert.deepEqual(leagues(db, 'poe1'), ['Standard']);
  assert.notEqual(currentRate(db, 'Standard', 'poe1'), currentRate(db, 'Standard', 'poe2'));
  assert.equal(currentDrops(db, 'Standard', new Date(), { game: 'poe1' }).drops.every(d => d.game === 'poe1'), true);
});

test('trades of one game do not show up in the other', () => {
  const db = openDb(':memory:');
  const t = { league: 'Standard', item_id: 'x', item_name: 'x', side: 'buy', qty: 1, price: 1, currency: 'chaos', chaos_per_div: 100 };
  recordTrade(db, { ...t, game: 'poe1' });
  assert.equal(positions(db, 'Standard', 'poe1').length, 1);
  assert.equal(positions(db, 'Standard', 'poe2').length, 0);
  // Selling in poe2 must not see the poe1 stock.
  assert.throws(() => recordTrade(db, { ...t, side: 'sell', game: 'poe2' }), /estoque/);
});

test('an existing database is migrated and its rows become poe2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'poemarket-'));
  const file = join(dir, 'old.db');
  try {
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE prices (id INTEGER PRIMARY KEY, ts TEXT NOT NULL, league TEXT NOT NULL, type TEXT NOT NULL,
      item_id TEXT NOT NULL, item_name TEXT, price_div REAL NOT NULL, volume_div REAL, chaos_per_div REAL, season_day INTEGER);
      INSERT INTO prices (ts, league, type, item_id, price_div) VALUES ('2026-12-01T00:00:00Z', 'L', 'Currency', 'x', 1);`);
    old.close();
    const db = openDb(file);
    assert.deepEqual({ ...db.prepare('SELECT game, item_id FROM prices').get() }, { game: 'poe2', item_id: 'x' });
    openDb(file).close(); // a second open must not fail on an already migrated DB
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the game is detected from the executable folder, not the process name', () => {
  assert.equal(detectGame(['C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\PathOfExileSteam.exe']), 'poe2');
  assert.equal(detectGame(['C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile\\PathOfExileSteam.exe']), 'poe1');
  assert.equal(detectGame(['C:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile\\PathOfExile_x64.exe']), 'poe1');
  assert.equal(detectGame(['C:\\Windows\\explorer.exe']), null);
});

test('PoE1 flags drops from 10%, PoE2 still from 20%', async () => {
  const db = openDb(':memory:');
  const now = new Date();
  const h = n => new Date(now - n * 3_600_000).toISOString();
  const row = (game, ts, price_div) => ({ game, league: 'Standard', type: 'Currency', item_id: 'x', ts, price_div, volume_div: 10 });
  const { insertPrices } = await import('../src/db.js');
  for (const game of ['poe1', 'poe2']) insertPrices(db, [row(game, h(7), 1), row(game, h(0.5), 0.85)]); // ~14% drop
  assert.equal(currentDrops(db, 'Standard', now, { game: 'poe1' }).drops.length, 1);
  assert.equal(currentDrops(db, 'Standard', now, { game: 'poe2' }).drops.length, 0);
});
