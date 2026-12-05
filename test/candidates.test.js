import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidates, hourRates, baseSpreads, BASES } from '../src/candidates.js';

const C = BASES.chaos, EX = BASES.exalted, DIV = BASES.divine;
const FRAC = 'Currency/CurrencyFractureRare';
const hourTs = h => new Date(Date.UTC(2026, 11, 5, h)).toISOString();
const row = (h, item_a, item_b, vol_a, vol_b) => ({ hour_ts: hourTs(h), item_a, item_b, vol_a, vol_b });

// One hour with 12 c/div and 400 ex/div; Fracturing at 80 c (= 6.67 div) and 8.5 div.
function hour(h, { chaos = 80, div = 8.5 } = {}) {
  return [
    row(h, C, DIV, 1200, 100),
    row(h, DIV, EX, 10, 4000),
    row(h, C, FRAC, chaos * 10, 10),
    row(h, DIV, FRAC, div * 20, 20),
  ];
}

test('base rates come from the hour average of the base pairs, either side order', () => {
  assert.deepEqual(hourRates(hour(0)), { divine: 1, chaos: 12, exalted: 400 });
});

test('the same item cheaper in chaos than in divine is a candidate: buy in chaos, sell in divine', () => {
  const rows = [0, 1, 2, 3].flatMap(h => hour(h));
  const [c, ...rest] = candidates(rows);
  assert.equal(rest.length, 0, 'only the profitable direction is listed');
  assert.equal(c.item, FRAC);
  assert.equal(c.buy, 'chaos');
  assert.equal(c.sell, 'divine');
  assert.ok(Math.abs(c.margin - (8.5 / (80 / 12) - 1)) < 1e-9); // +27.5%
  assert.equal(c.buyPrice, 80);
  assert.equal(c.sellPrice, 8.5);
  assert.deepEqual([c.hours, c.of, c.hitHours], [4, 4, 4]);
  // The thinner side limits the volume: 800 c = 66.7 div per hour vs 170 div.
  assert.ok(Math.abs(c.volDiv - 4 * 800 / 12) < 1e-9);
});

test('a gap seen in too few hours is a one-off, not a candidate', () => {
  const rows = [...hour(0), ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].flatMap(h => hour(h).slice(0, 2))];
  assert.equal(candidates(rows).length, 0); // 1 of 12 hours < 25%
});

test('absurd margins (typos, empty markets) are dropped', () => {
  const rows = [0, 1, 2].flatMap(h => hour(h, { chaos: 1, div: 8.5 })); // 1 c for an 8.5 div item
  assert.equal(candidates(rows).length, 0);
});

test('margins under the minimum and items traded in one currency only are not listed', () => {
  const small = [0, 1, 2].flatMap(h => hour(h, { chaos: 100, div: 8.5 })); // 8.33 -> 8.5 div = +2%
  assert.equal(candidates(small).length, 0);
  const oneSided = [0, 1, 2].flatMap(h => hour(h).filter(r => r.item_a !== C || r.item_b !== FRAC));
  assert.equal(candidates(oneSided).length, 0);
});

test('base spreads: lowest vs highest ratio of each base pair, median over the hours', () => {
  const pair = (h, lo, hi) => ({ ...row(h, C, DIV, 1, 1), lo_a: lo, lo_b: 1, hi_a: hi, hi_b: 1 });
  const s = baseSpreads([pair(0, 11, 13), pair(1, 10, 12), pair(2, 12, 12), { ...pair(3, 1, 1), item_a: FRAC }]);
  assert.deepEqual(Object.keys(s), ['chaos-divine']);
  assert.ok(Math.abs(s['chaos-divine'] - (13 / 11 - 1)) < 1e-9); // median of 18.2%, 20%, 0%
});

test('the median ignores a single crazy hour', () => {
  const rows = [...hour(0, { chaos: 2 }), ...[1, 2, 3].flatMap(h => hour(h))];
  assert.equal(candidates(rows)[0].buyPrice, 80);
});
