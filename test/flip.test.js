import { test } from 'node:test';
import assert from 'node:assert/strict';
import { perDivine, flipResult, targetSell, backAt } from '../src/flip.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
// PoE2-like rates: 1 div = 466 ex = 16.64 c, so 1 c = 28 ex (as in the video).
const rates = { divine: 1, exalted: 466, chaos: 466 / 28 };

test('perDivine turns the last poe.ninja prices into units per divine', () => {
  const last = new Map([['chaos', { price_div: 0.08654 }], ['exalted', { price_div: 0.002317 }]]);
  const r = perDivine(last);
  near(r.divine, 1);
  near(r.chaos, 1 / 0.08654);
  near(r.exalted, 1 / 0.002317);
});

test('perDivine leaves out a currency with no price', () => {
  assert.deepEqual(perDivine(new Map()), { divine: 1 });
});

test('spread flip from the video: buy Wisdom 90 per ex, sell 63 per ex = +42.9%', () => {
  const r = flipResult({ amount: 1, currency: 'exalted', qty: 90 }, { amount: 1, currency: 'exalted', qty: 63 }, rates);
  near(r.margin, 90 / 63 - 1);
  // One round = the 90 scrolls bought for 1 ex, sold at 63 per ex.
  near(r.profitBuyCurrency, 90 / 63 - 1);
});

test('cross-currency flip from the video: Catalyst 140 ex, sold 6.25 c (1c = 28ex) = +25%', () => {
  const r = flipResult({ amount: 140, currency: 'exalted', qty: 1 }, { amount: 6.25, currency: 'chaos', qty: 1 }, rates);
  near(r.margin, 0.25);
  near(r.profitBuyCurrency, 35); // 175 ex - 140 ex
  near(r.profitDiv, 35 / 466);
});

test('a losing flip has a negative margin', () => {
  const r = flipResult({ amount: 1, currency: 'exalted', qty: 63 }, { amount: 1, currency: 'exalted', qty: 90 }, rates);
  assert.ok(r.margin < 0);
  assert.ok(r.profitDiv < 0);
});

test('profit in units: what is left after selling just enough to get the money back', () => {
  // Pay 7 ex for 60, sell 53 for 7 ex: 7 units left over.
  near(flipResult({ amount: 7, currency: 'exalted', qty: 60 }, { amount: 7, currency: 'exalted', qty: 53 }, rates).profitUnits, 7);
  // The other way round: 53 bought, 60 needed to get the 7 ex back, so 7 short.
  near(flipResult({ amount: 7, currency: 'exalted', qty: 53 }, { amount: 7, currency: 'exalted', qty: 60 }, rates).profitUnits, -7);
  // Catalyst: 140 ex buys 1, which sells for 175 ex; 0.8 of it gets the 140 back.
  near(flipResult({ amount: 140, currency: 'exalted', qty: 1 }, { amount: 6.25, currency: 'chaos', qty: 1 }, rates).profitUnits, 0.2);
});

test('a missing rate is a clear error', () => {
  assert.throws(() => flipResult({ amount: 1, currency: 'exalted', qty: 1 }, { amount: 1, currency: 'chaos', qty: 1 }, { divine: 1 }),
    /sem cotação de exalted/);
});

test('empty or zero inputs give no result instead of Infinity', () => {
  assert.equal(flipResult({ amount: 0, currency: 'chaos', qty: 1 }, { amount: 1, currency: 'chaos', qty: 1 }, rates), null);
  assert.equal(flipResult({ amount: 1, currency: 'chaos', qty: 1 }, { amount: 1, currency: 'chaos', qty: 0 }, rates), null);
});

test('break-even rate: the most of the sell currency one unit of the buy currency may cost', () => {
  // Catalyst bought for 6.25 c, sold for 175 ex: chaos must cost at most 28 ex for the flip to pay.
  const r = flipResult({ amount: 6.25, currency: 'chaos', qty: 1 }, { amount: 175, currency: 'exalted', qty: 1 }, rates);
  near(r.breakEvenRate, 28);
  near(r.profitBuyCurrency, 0); // 1 c = 28 ex in these rates, so this flip is break-even
  // Same currency on both sides: no conversion back, no break-even rate.
  assert.equal(flipResult({ amount: 1, currency: 'exalted', qty: 90 }, { amount: 1, currency: 'exalted', qty: 63 }, rates).breakEvenRate, null);
});

test('the conversion back as traded replaces the poe.ninja rate in the profit', () => {
  // Catalyst for 6.25 c sold for 175 ex; the 175 ex bought back 6.5 c (26.9 ex per c).
  const r = flipResult({ amount: 6.25, currency: 'chaos', qty: 1 }, { amount: 175, currency: 'exalted', qty: 1 }, rates,
    { give: 175, get: 6.5 });
  near(r.profitBuyCurrency, 0.25);
  near(r.margin, 0.04);
  near(r.profitDiv, 0.25 / (466 / 28));
  near(r.profitUnits, 1 - 6.25 / 6.5);
  // A different amount traded back counts at its own rate: 100 ex -> 4 c is 25 ex per c.
  near(flipResult({ amount: 6.25, currency: 'chaos', qty: 1 }, { amount: 175, currency: 'exalted', qty: 1 }, rates,
    { give: 100, get: 4 }).profitBuyCurrency, 175 / 25 - 6.25);
});

test('an empty conversion back, or one on a same-currency flip, is left out', () => {
  const plain = flipResult({ amount: 6.25, currency: 'chaos', qty: 1 }, { amount: 175, currency: 'exalted', qty: 1 }, rates);
  const empty = flipResult({ amount: 6.25, currency: 'chaos', qty: 1 }, { amount: 175, currency: 'exalted', qty: 1 }, rates, { give: 0, get: 6 });
  assert.deepEqual(empty, plain);
  const same = { amount: 1, currency: 'exalted', qty: 90 }, sold = { amount: 1, currency: 'exalted', qty: 63 };
  assert.deepEqual(flipResult(same, sold, rates, { give: 5, get: 1 }), flipResult(same, sold, rates));
});

// Target price: what to ask on the sale so the round (sold and brought back) makes the meta.
test('targetSell: chaos -> item -> ex, 25% over 5 c with 1 c = 28 ex asks 175 ex', () => {
  const s = targetSell({ amount: 5, currency: 'chaos', qty: 1 }, { currency: 'exalted', qty: 1 }, rates, 0.25);
  assert.equal(s, 175);
  const r = flipResult({ amount: 5, currency: 'chaos', qty: 1 }, { amount: s, currency: 'exalted', qty: 1 }, rates);
  near(r.margin, 0.25);
});

test('targetSell: chaos -> item -> div rounds up to the hundredth, so the meta is never missed', () => {
  // 1 div = 466/28 = 16.64 c: 10 c * 1.2 = 12 c = 0.7210 div -> 0.73 div
  const s = targetSell({ amount: 10, currency: 'chaos', qty: 1 }, { currency: 'divine', qty: 1 }, rates, 0.2);
  assert.equal(s, 0.73);
  const r = flipResult({ amount: 10, currency: 'chaos', qty: 1 }, { amount: s, currency: 'divine', qty: 1 }, rates);
  assert.ok(r.margin >= 0.2);
});

test('targetSell: lots on both sides, same currency, whole amounts from 100 up', () => {
  // 1 c for 58 bought, 58 sold: 1.1 c. 300 ex for 4 bought, 4 sold with 10%: 330 ex.
  assert.equal(targetSell({ amount: 1, currency: 'chaos', qty: 58 }, { currency: 'chaos', qty: 58 }, rates, 0.1), 1.1);
  assert.equal(targetSell({ amount: 301, currency: 'exalted', qty: 4 }, { currency: 'exalted', qty: 4 }, rates, 0.1), 332);
});

test('targetSell uses the trade back as typed when there is one', () => {
  // Gave 180 ex, got 6 c: 1 ex = 1/30 c. 5 c * 1.25 = 6.25 c = 187.5 ex, asked as 188 ex.
  const s = targetSell({ amount: 5, currency: 'chaos', qty: 1 }, { currency: 'exalted', qty: 1 }, rates, 0.25, { give: 180, get: 6 });
  assert.equal(s, 188);
});

test('targetSell is null while the buy or the meta is missing', () => {
  assert.equal(targetSell({ amount: 0, currency: 'chaos', qty: 1 }, { currency: 'exalted', qty: 1 }, rates, 0.25), null);
  assert.equal(targetSell({ amount: 5, currency: 'chaos', qty: 1 }, { currency: 'exalted', qty: 1 }, rates, null), null);
  assert.equal(targetSell({ amount: 5, currency: 'chaos', qty: 1 }, { currency: 'exalted', qty: 0 }, rates, 0.25), null);
});

test('backAt: the lot money of the sale traded back at the poe.ninja rate', () => {
  // 2 sold for 350 ex, bought 1 c for 2: the lot is 2 units = 350 ex = 12.5 c.
  assert.deepEqual(backAt({ amount: 1, currency: 'chaos', qty: 2 }, { amount: 350, currency: 'exalted', qty: 2 }, rates), { give: 350, get: 12.5 });
  assert.equal(backAt({ amount: 1, currency: 'chaos', qty: 2 }, { amount: 350, currency: 'chaos', qty: 2 }, rates), null);
  assert.equal(backAt({ amount: 1, currency: 'chaos', qty: 2 }, { amount: 0, currency: 'exalted', qty: 2 }, rates), null);
});
