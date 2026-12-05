import { test } from 'node:test';
import assert from 'node:assert/strict';
import { perDivine, flipResult } from '../src/flip.js';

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

test('a missing rate is a clear error', () => {
  assert.throws(() => flipResult({ amount: 1, currency: 'exalted', qty: 1 }, { amount: 1, currency: 'chaos', qty: 1 }, { divine: 1 }),
    /sem cotação de exalted/);
});

test('empty or zero inputs give no result instead of Infinity', () => {
  assert.equal(flipResult({ amount: 0, currency: 'chaos', qty: 1 }, { amount: 1, currency: 'chaos', qty: 1 }, rates), null);
  assert.equal(flipResult({ amount: 1, currency: 'chaos', qty: 1 }, { amount: 1, currency: 'chaos', qty: 0 }, rates), null);
});
