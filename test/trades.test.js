import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { recordTrade, positions } from '../src/trades.js';

const RATE = 100; // chaos per divine
const trade = (side, qty, price, currency = 'chaos', item_id = 'orb') =>
  ({ league: 'L', item_id, item_name: item_id, side, qty, price, currency, chaos_per_div: RATE });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('buy 10 at 2c and sell 10 at 3c gives +10c', () => {
  const db = openDb(':memory:');
  recordTrade(db, trade('buy', 10, 2));
  recordTrade(db, trade('sell', 10, 3));
  const [p] = positions(db, 'L');
  near(p.realized_div * RATE, 10);
  assert.equal(p.stock, 0);
});

test('average cost weighs each buy by quantity; selling keeps the average', () => {
  const db = openDb(':memory:');
  recordTrade(db, trade('buy', 10, 2));
  recordTrade(db, trade('buy', 30, 4)); // avg = (20 + 120) / 40 = 3.5c
  recordTrade(db, trade('sell', 20, 5)); // +1.5c each = +30c
  const [p] = positions(db, 'L');
  near(p.avg_cost_div * RATE, 3.5);
  near(p.realized_div * RATE, 30);
  assert.equal(p.stock, 20);
});

test('prices in divine and chaos mix through the rate', () => {
  const db = openDb(':memory:');
  recordTrade(db, trade('buy', 1, 1, 'divine'));
  recordTrade(db, trade('sell', 1, 150, 'chaos'));
  near(positions(db, 'L')[0].realized_div, 0.5);
});

test('selling more than the stock is refused and nothing is saved', () => {
  const db = openDb(':memory:');
  recordTrade(db, trade('buy', 5, 2));
  assert.throws(() => recordTrade(db, trade('sell', 6, 3)), /estoque/i);
  assert.equal(positions(db, 'L')[0].stock, 5);
});

test('invalid quantity or price is refused', () => {
  const db = openDb(':memory:');
  assert.throws(() => recordTrade(db, trade('buy', 0, 2)));
  assert.throws(() => recordTrade(db, trade('buy', 1, -1)));
  assert.throws(() => recordTrade(db, trade('buy', 1.5, 2)));
});

test('positions are per item and per league', () => {
  const db = openDb(':memory:');
  recordTrade(db, trade('buy', 1, 2, 'chaos', 'a'));
  recordTrade(db, trade('buy', 1, 2, 'chaos', 'b'));
  recordTrade(db, { ...trade('buy', 1, 2), league: 'Other' });
  assert.deepEqual(positions(db, 'L').map(p => p.item_id).sort(), ['a', 'b']);
});

test('currentRate is the latest known chaos/divine rate of the league', async () => {
  const { currentRate, insertPrices } = await import('../src/db.js');
  const db = openDb(':memory:');
  const p = (ts, chaos_per_div) => ({ ts, league: 'L', type: 'Currency', item_id: 'x', price_div: 1, volume_div: 1, chaos_per_div });
  insertPrices(db, [p('2026-12-01T00:00:00Z', 90), p('2026-12-02T00:00:00Z', 110), p('2026-12-03T00:00:00Z', null)]);
  assert.equal(currentRate(db, 'L'), 110);
  assert.equal(currentRate(db, 'Other'), null);
});
