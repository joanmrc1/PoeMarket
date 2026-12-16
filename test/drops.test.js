import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timeWeightedAvg, findDrops, windowReadings } from '../src/drops.js';
import { openDb, insertPrices } from '../src/db.js';

const now = new Date('2026-12-05T12:00:00Z');
const h = n => new Date(now - n * 3_600_000).toISOString();
const row = (item_id, ts, price_div) => ({ item_id, item_name: item_id, type: 'Currency', ts, price_div, volume_div: 10, chaos_per_div: 12 });

test('time-weighted average weights each price by how long it lasted', () => {
  // 1.0 for 5h, then 0.4 for the last 1h -> (5*1 + 1*0.4) / 6 = 0.9
  const avg = timeWeightedAvg([row('a', h(8), 1), row('a', h(1), 0.4)], now - 6 * 3_600_000, +now);
  assert.ok(Math.abs(avg - 0.9) < 1e-9);
});

test('flags a drop of 20% or more and ignores smaller ones', () => {
  const drops = findDrops([
    row('big', h(7), 1), row('big', h(0.5), 0.5),     // ~50% below avg
    row('small', h(7), 1), row('small', h(0.5), 0.9), // ~10% below avg
  ], now);
  assert.deepEqual(drops.map(d => d.item_id), ['big']);
});

test('ignores items priced above 5 divine', () => {
  assert.equal(findDrops([row('pricey', h(7), 20), row('pricey', h(0.5), 8)], now).length, 0);
});

test('ignores items traded below 1 divine of volume', () => {
  const thin = { ...row('thin', h(0.5), 0.1), volume_div: 0.0008 };
  assert.equal(findDrops([row('thin', h(7), 1), thin], now).length, 0);
});

test('stable price is not a drop', () => {
  assert.equal(findDrops([row('flat', h(10), 1)], now).length, 0);
});

test('window query includes the last reading before the window', () => {
  const db = openDb(':memory:');
  insertPrices(db, [row('a', h(10), 1), row('a', h(9), 0.9), row('a', h(1), 0.5)].map(r => ({ ...r, league: 'L' })));
  const got = windowReadings(db, 'L', h(6)).map(r => r.price_div);
  assert.deepEqual(got, [0.9, 0.5]);
});

test('currentDrops returns the league drops and its last collection time', async () => {
  const { currentDrops, leagues } = await import('../src/drops.js');
  const db = openDb(':memory:');
  insertPrices(db, [row('big', h(7), 1), row('big', h(0.5), 0.5)].map(r => ({ ...r, league: 'L' })));
  assert.deepEqual(leagues(db), ['L']);
  const res = currentDrops(db, 'L', now);
  assert.equal(res.lastTs, h(0.5));
  assert.deepEqual(res.drops.map(d => d.item_id), ['big']);
});

test('leagues lists season leagues still collected, not permanent or ended ones', async () => {
  const { leagues } = await import('../src/drops.js');
  const db = openDb(':memory:');
  insertPrices(db, [
    { ...row('a', h(1), 1), league: 'New Season' },
    { ...row('a', h(1), 1), league: 'Early Access' },
    { ...row('a', h(1), 1), league: 'Standard' },
    { ...row('a', h(47), 1), league: 'Two Days' },     // within 2 days of the newest reading
    { ...row('a', h(6 * 24), 1), league: 'Old Season' }, // ended last week
  ]);
  assert.deepEqual(leagues(db), ['New Season', 'Two Days']);
});
