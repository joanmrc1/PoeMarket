import { test } from 'node:test';
import assert from 'node:assert/strict';
import { giroPairs, giroOrder, toBase, bookQuote, latestRates } from '../src/giro.js';
import { BASES } from '../src/candidates.js';

const C = BASES.chaos, EX = BASES.exalted, DIV = BASES.divine;
const ALCH = 'Currency/CurrencyUpgradeToRare';
const FRAC = 'Currency/CurrencyFractureRare';
const hourTs = h => new Date(Date.UTC(2026, 11, 17, h)).toISOString();
// Price of item_b in item_a = vol_a / vol_b.
const row = (h, item_a, item_b, vol_a, vol_b) => ({ hour_ts: hourTs(h), item_a, item_b, vol_a, vol_b });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// 12 c and 400 ex per div (1 c = 33.3 ex); Alchemy at 1.32 / 1.45 / 1.6 / 1.68 ex; Fracturing at 80 c.
const ALCH_EX = [1.32, 1.45, 1.6, 1.68];
const rows = ALCH_EX.flatMap((p, h) => [
  row(h, C, DIV, 1200, 100),
  row(h, DIV, EX, 10, 4000),
  row(h, EX, ALCH, p * 1000, 1000),
  row(h, C, FRAC, 800, 10),
]);

test('giroPairs: a cheap currency against a base, priced by the median of the hourly averages', () => {
  const alch = giroPairs(rows).find(p => p.item === ALCH);
  assert.equal(alch.base, 'exalted');
  near(alch.price, 1.525);
  assert.equal(alch.low, 1.32);
  assert.equal(alch.high, 1.6);
  assert.equal(alch.hours, 4);
  assert.equal(alch.volHour, 1000);
  near(alch.volDivHour, 1000 * 1.525 / 400);
});

test('giroPairs: an item worth more than 1 chaos is left out', () => {
  assert.equal(giroPairs(rows).some(p => p.item === FRAC), false);
});

// Orders are whole on both sides: with div as the base, the smallest gain is 1 div. The dearer
// currency is the item, so the gain comes in the cheaper one (a Divine for 12 c, sold for 13 c).
test('giroPairs: in a pair of base currencies the dearer one is the item, priced in the cheaper', () => {
  const list = giroPairs(rows);
  const div = list.find(p => p.item === DIV && p.base === 'chaos');
  assert.ok(div, 'divine priced in chaos');
  assert.equal(div.price, 12);
  assert.ok(list.some(p => p.item === DIV && p.base === 'exalted'));
  assert.equal(list.some(p => p.base === 'divine'), false);
});

test('giroPairs: only the currencies picked in Mercados', () => {
  const list = giroPairs(rows, { bases: ['chaos', 'divine'] });
  assert.equal(list.some(p => p.item === ALCH), false, 'Alchemy is traded against ex');
  assert.equal(list.some(p => p.item === EX), false, 'ex is not picked');
  assert.ok(list.some(p => p.item === DIV && p.base === 'chaos'));
});

test('giroPairs: an hour with nothing traded on one side is not an average', () => {
  const alch = giroPairs([...rows, row(4, EX, ALCH, 0, 1000)]).find(p => p.item === ALCH);
  near(alch.price, 1.525);
  assert.equal(alch.hours, 4);
});

test('giroPairs: ranked by volume in div per hour', () => {
  const list = giroPairs(rows);
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].volDivHour >= list[i].volDivHour);
});

test('giroOrder: the smallest whole lot that makes the target, rounded against you', () => {
  // 35 x 1.40 = 49.000000001 in floating point: still 49 to pay, not 50.
  assert.deepEqual(giroOrder({ buy: 1.40, sell: 1.55, target: 5, maxUnits: 1000 }),
    { units: 35, pay: 49, get: 54, profit: 5, margin: 54 / 49 - 1, capital: 49 });
});

test('giroOrder: no spread, no order', () => {
  assert.deepEqual(giroOrder({ buy: 1.55, sell: 1.40, target: 5, maxUnits: 1000 }), { error: 'sem-diferenca' });
  assert.deepEqual(giroOrder({ buy: 1.40, sell: 1.40, target: 5, maxUnits: 1000 }), { error: 'sem-diferenca' });
});

test('giroOrder: a target the cap cannot reach', () => {
  assert.deepEqual(giroOrder({ buy: 1.40, sell: 1.41, target: 50, maxUnits: 100 }), { error: 'acima-do-teto' });
});

test('giroOrder: a currency far below 1 per unit (Wisdom) still gives whole amounts', () => {
  const o = giroOrder({ buy: 0.0070, sell: 0.0100, target: 5, maxUnits: 100000 });
  assert.equal(o.units, 1700);
  assert.equal(o.pay, 12);
  assert.equal(o.get, 17);
});

test('giroOrder: a fixed quantity is used as is, even below the target', () => {
  const o = giroOrder({ buy: 1.40, sell: 1.55, target: 5, maxUnits: 1000, qty: 10 });
  assert.equal(o.units, 10);
  assert.equal(o.pay, 14);
  assert.equal(o.get, 15);
  assert.equal(o.profit, 1);
});

test('toBase: the target converted to the base of the pair', () => {
  near(toBase(1, 'chaos', 'exalted', { divine: 1, chaos: 12, exalted: 400 }), 400 / 12);
  near(toBase(5, 'exalted', 'exalted', { divine: 1, chaos: 12, exalted: 400 }), 5);
});

const read = (want, have, competing, available) => ({
  want, have, competing: [{ price: competing }], available: [{ price: available }],
});

test('bookQuote: buy at the top of the orders, sell at the top of the offers', () => {
  assert.deepEqual(bookQuote(read(ALCH, EX, 1.40, 1.55), ALCH, 'exalted'), { buy: 1.40, sell: 1.55 });
});

test('bookQuote: the same book read from the other side', () => {
  const q = bookQuote(read(EX, ALCH, 1 / 1.55, 1 / 1.40), ALCH, 'exalted');
  near(q.buy, 1.40);
  near(q.sell, 1.55);
});

// The read of 18/12 16:00: the bids 4:1, 5:1 and 7:1 were missed and only 10:1 (row 4) was read.
// A deeper row is not the top of the book: 0.1 c stood in for 0.25 c.
test('bookQuote: an unread top row leaves that side empty, not a deeper row', () => {
  const r = { want: ALCH, have: EX,
    competing: [{ price: null }, { price: null }, { price: 0.1 }],
    available: [{ price: null }, { price: 0.3704 }] };
  assert.deepEqual(bookQuote(r, ALCH, 'exalted'), { buy: null, sell: null });
  const flipped = { want: EX, have: ALCH, competing: [{ price: null }, { price: 2.7 }], available: [{ price: null }, { price: 10 }] };
  assert.deepEqual(bookQuote(flipped, ALCH, 'exalted'), { buy: null, sell: null });
});

test('bookQuote: a read of another pair is not this one', () => {
  assert.equal(bookQuote(read(FRAC, EX, 1, 2), ALCH, 'exalted'), null);
});

test('latestRates: the newest hour that traded the base pairs', () => {
  near(latestRates(rows).exalted, 400);
  near(latestRates([...rows, row(9, EX, ALCH, 1500, 1000)]).chaos, 12);
});

test('giroOrder: an unreachable target over a huge cap answers at once', () => {
  const t = performance.now();
  assert.deepEqual(giroOrder({ buy: 1.40, sell: 1.41, target: 1e6, maxUnits: 5e7 }), { error: 'acima-do-teto' });
  assert.deepEqual(giroOrder({ buy: 1.40, sell: 1.55, target: 5, maxUnits: 1e9 }).units, 35);
  assert.ok(performance.now() - t < 50, 'no unit-by-unit search');
});
