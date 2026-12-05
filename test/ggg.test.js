import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { marketsToRows, hourUrl, collectCxHour, HOUR } from '../src/ggg.js';

const hour = JSON.parse(readFileSync(new URL('./fixtures/cx-poe2-hour.json', import.meta.url)));
const ID = hour.next_change_id - HOUR; // the hour this fixture describes
const iso = id => new Date(id * 1000).toISOString();
const count = db => db.prepare('SELECT COUNT(*) n FROM cx_markets').get().n;

test('the realm goes in the URL only for PoE2', () => {
  assert.equal(hourUrl('poe1', 1796436000), 'https://web.poecdn.com/api/currency-exchange/1796436000');
  assert.equal(hourUrl('poe2', 1796436000), 'https://web.poecdn.com/api/currency-exchange/poe2/1796436000');
});

test('only season leagues with traded volume are kept (no Standard, HC, private, empty)', () => {
  const rows = marketsToRows(hour, 'poe2', ID);
  assert.deepEqual(rows.map(r => r.league).sort(), ['Forbidden Rites', 'Forbidden Rites', 'Runes of Aldur']);
});

test('a market becomes one row with short ids and both sides of each ratio', () => {
  const div = marketsToRows(hour, 'poe2', ID).find(r => r.item_a === 'Currency/CurrencyRerollRare' && r.item_b === 'Currency/CurrencyModValues');
  const m = hour.markets[0];
  assert.equal(div.hour_ts, iso(ID));
  assert.equal(div.game, 'poe2');
  assert.equal(div.vol_a, m.volume_traded['Metadata/Items/Currency/CurrencyRerollRare']);
  assert.equal(div.lo_b, m.lowest_ratio['Metadata/Items/Currency/CurrencyModValues']);
  assert.equal(div.hi_a, m.highest_ratio['Metadata/Items/Currency/CurrencyRerollRare']);
  assert.equal(div.hi_stock_b, m.highest_stock['Metadata/Items/Currency/CurrencyModValues']);
});

test('first run asks the last closed hour, saves it and moves the cursor', async () => {
  const db = openDb(':memory:');
  const asked = [];
  // Like the real API: asking hour X answers next_change_id = X + 1h.
  const fetch = async (game, id) => { asked.push([game, id]); return { ...hour, next_change_id: id + HOUR }; };
  const now = ID + 2 * HOUR + 600; // 10 min into the hour after the next one
  const r = await collectCxHour({ db, game: 'poe2', now, fetch });
  assert.deepEqual(asked, [['poe2', ID + HOUR]]); // the last hour that already closed
  assert.equal(r.saved, 3);
  assert.equal(db.prepare('SELECT next_id FROM cx_cursor WHERE game = ?').get('poe2').next_id, ID + 2 * HOUR);
});

test('an hour is only asked 5 min after it closes (the open hour answers 404)', async () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO cx_cursor (game, next_id) VALUES (?, ?)').run('poe2', ID);
  let calls = 0;
  const fetch = async () => { calls++; return hour; };
  assert.equal((await collectCxHour({ db, game: 'poe2', now: ID + HOUR + 60, fetch })).skipped, true);
  assert.equal(calls, 0);
  await collectCxHour({ db, game: 'poe2', now: ID + HOUR + 301, fetch });
  assert.equal(calls, 1);
});

test('saving the same hour twice does not duplicate rows', async () => {
  const db = openDb(':memory:');
  const fetch = async () => hour;
  db.prepare('INSERT INTO cx_cursor (game, next_id) VALUES (?, ?)').run('poe2', ID);
  await collectCxHour({ db, game: 'poe2', now: ID + 3 * HOUR, fetch });
  db.prepare('UPDATE cx_cursor SET next_id = ? WHERE game = ?').run(ID, 'poe2');
  await collectCxHour({ db, game: 'poe2', now: ID + 3 * HOUR, fetch });
  assert.equal(count(db), 3);
});

test('the cursor does not move when the API says there is nothing newer', async () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO cx_cursor (game, next_id) VALUES (?, ?)').run('poe2', ID);
  await collectCxHour({ db, game: 'poe2', now: ID + 3 * HOUR, fetch: async () => ({ next_change_id: ID, markets: [] }) });
  assert.equal(db.prepare('SELECT next_id FROM cx_cursor WHERE game = ?').get('poe2').next_id, ID);
});

test('a failed request leaves the cursor where it was', async () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO cx_cursor (game, next_id) VALUES (?, ?)').run('poe2', ID);
  await assert.rejects(collectCxHour({ db, game: 'poe2', now: ID + 3 * HOUR, fetch: async () => { throw new Error('HTTP 404'); } }), /404/);
  assert.equal(db.prepare('SELECT next_id FROM cx_cursor WHERE game = ?').get('poe2').next_id, ID);
});
