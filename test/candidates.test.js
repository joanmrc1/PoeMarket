import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidates, hourRates, baseSpreads, byProfitPerHour, pairMedian, withBook, wholeOrder, BASES } from '../src/candidates.js';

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

test('profit per hour: capital limits small players, market volume limits big ones', () => {
  // 30% margin, 1 div per unit; the thinner side trades 100 div/h, so 10% of it = 10 div/h.
  const m = { margin: 0.3, volDiv: 2400, of: 24, unitDiv: 1 };
  const [small] = byProfitPerHour([m], { capitalDiv: 5, cycleHours: 1.5 });
  assert.equal(small.turnoverDiv, 5);
  assert.ok(Math.abs(small.profitHourDiv - 0.3 * 5 / 1.5) < 1e-9); // 1 div/h
  const [big] = byProfitPerHour([m], { capitalDiv: 100, cycleHours: 1.5 });
  assert.equal(big.units, 15); // 10% of 100 div/h over 1.5 h
});

test('profit per hour counts whole units only: 5 div cannot flip a 25 div item', () => {
  const m = { margin: 0.3, volDiv: 24000, of: 24 };
  assert.equal(byProfitPerHour([{ ...m, unitDiv: 25 }], { capitalDiv: 5, cycleHours: 1.5 }).length, 0);
  const [r] = byProfitPerHour([{ ...m, unitDiv: 8 }], { capitalDiv: 20, cycleHours: 1.5 });
  assert.deepEqual([r.units, r.turnoverDiv], [2, 16]);
});

test('profit per hour ranks a deep market above a thin one with a bigger margin', () => {
  const deep = { item: 'deep', margin: 0.2, volDiv: 24000, of: 24, unitDiv: 1 };
  const thin = { item: 'thin', margin: 0.8, volDiv: 240, of: 24, unitDiv: 1 }; // room for 1 unit per cycle
  assert.deepEqual(byProfitPerHour([thin, deep], { capitalDiv: 20, cycleHours: 1.5 }).map(m => m.item), ['deep', 'thin']);
});

test('stability: the worst quarter of the hours and the margin in the last hour of the window', () => {
  // Hours 0-2 at 80 c (+27.5%), last hour at 70 c (+45.7%).
  const rows = [...[0, 1, 2].flatMap(h => hour(h)), ...hour(3, { chaos: 70 })];
  const [c] = candidates(rows);
  assert.ok(Math.abs(c.lastMargin - (8.5 / (70 / 12) - 1)) < 1e-9);
  assert.ok(Math.abs(c.lowMargin - (8.5 / (80 / 12) - 1)) < 1e-9);
});

test('no last-hour margin when the item did not trade in both currencies in the last hour', () => {
  const rows = [...[0, 1, 2].flatMap(h => hour(h)), ...hour(3).slice(0, 3)];
  assert.equal(candidates(rows)[0].lastMargin, null);
});

test('converting back by taking the book pays the pair spread and saves one of the three steps', () => {
  const m = { buy: 'chaos', sell: 'divine', margin: 0.3, volDiv: 24000, of: 24, unitDiv: 1 };
  const [r] = byProfitPerHour([m], { capitalDiv: 5, cycleHours: 1.5, returnBy: 'book', spreads: { 'chaos-divine': 0.18 } });
  assert.ok(Math.abs(r.margin - (1.3 / 1.18 - 1)) < 1e-9); // +10.2%
  assert.ok(Math.abs(r.profitHourDiv - r.margin * 5 / 1) < 1e-9); // 1h30 -> 1h
  const [o] = byProfitPerHour([m], { capitalDiv: 5, cycleHours: 1.5 });
  assert.equal(o.margin, 0.3);
  assert.equal(r.orderMargin, 0.3);
});

test('by the book, a market that loses money or has no known spread is dropped', () => {
  const m = { buy: 'chaos', sell: 'divine', margin: 0.1, volDiv: 24000, of: 24, unitDiv: 1 };
  assert.equal(byProfitPerHour([m], { capitalDiv: 5, cycleHours: 1.5, returnBy: 'book', spreads: { 'chaos-divine': 0.18 } }).length, 0);
  assert.equal(byProfitPerHour([{ ...m, margin: 0.5 }], { capitalDiv: 5, cycleHours: 1.5, returnBy: 'book', spreads: {} }).length, 0);
});

test('a lot of N units: cycles needed, total profit, profit per hour and share of the market', () => {
  // 1 div per unit, 100 div (= 100 units) traded per hour; 10% of it in 1h30 = 15 units per cycle.
  const m = { buy: 'chaos', sell: 'divine', margin: 0.3, volDiv: 2400, of: 24, unitDiv: 1 };
  const [r] = byProfitPerHour([m], { capitalDiv: 100, cycleHours: 1.5, qty: 40 });
  assert.equal(r.units, 15);
  assert.equal(r.lot.cycles, 3); // 15 + 15 + 10
  assert.equal(r.lot.hours, 4.5);
  assert.equal(r.lot.limit, 'market');
  assert.ok(Math.abs(r.lot.profitDiv - 0.3 * 40) < 1e-9);
  assert.ok(Math.abs(r.profitHourDiv - 12 / 4.5) < 1e-9);
  assert.ok(Math.abs(r.lot.marketShare - 0.4) < 1e-9); // 40 of the 100 units traded per hour
});

test('a lot that fits one cycle takes one cycle; capital can be the limit too', () => {
  const m = { buy: 'chaos', sell: 'divine', margin: 0.3, volDiv: 24000, of: 24, unitDiv: 1 };
  const [one] = byProfitPerHour([m], { capitalDiv: 20, cycleHours: 1.5, qty: 5 });
  assert.deepEqual([one.lot.cycles, one.lot.hours], [1, 1.5]);
  assert.ok(Math.abs(one.profitHourDiv - 0.3 * 5 / 1.5) < 1e-9);
  const [cap] = byProfitPerHour([m], { capitalDiv: 20, cycleHours: 1.5, qty: 50 });
  assert.deepEqual([cap.lot.cycles, cap.lot.limit], [3, 'capital']); // 20 + 20 + 10
});

test('pair median: either column order, hour averages', () => {
  const rows = [row(0, C, FRAC, 800, 10), row(1, FRAC, C, 10, 900), row(2, C, FRAC, 850, 10)];
  assert.equal(pairMedian(rows, FRAC, C), 85); // 80, 90, 85 c per Fracturing
  assert.ok(Math.abs(pairMedian(rows, C, FRAC) - 10 / 850) < 1e-12); // median of 1/80, 1/90, 1/85
  assert.equal(pairMedian(rows, FRAC, DIV), null);
});

test('books read on screen re-price a market; steps without a read keep the GGG numbers', () => {
  // The 07/12 screens: Fracturing for chaos 95 bid / 99 ask, divine in chaos 11 bid / 11.60 ask.
  const m = { item: FRAC, buy: 'chaos', sell: 'divine', margin: 0.31, buyPrice: 81.4, sellPrice: 8.56 };
  const books = { [`${FRAC}|${C}`]: { bid: 95, ask: 99, ts: 't1' }, [`${DIV}|${C}`]: { bid: 11, ask: 11.6, ts: 't0' } }; // GGG ids
  const [r] = withBook([m], (i, c) => books[`${i}|${c}`] ?? null, { divine: 1, chaos: 11.7 });
  assert.ok(Math.abs(r.live.order - (8.56 * 11.6 / 95 - 1)) < 1e-9); // +4.5%: sell price still GGG's
  assert.ok(Math.abs(r.live.book - (8.56 * 11 / 95 - 1)) < 1e-9);
  assert.equal(r.live.ts, 't0'); // the oldest read used
  assert.equal(r.live.legs.sell, null);
  // No read of the item's own book (none at all, or only the conversion): untouched.
  assert.equal(withBook([m], () => null, {})[0], m);
  assert.equal(withBook([m], (i, c) => (i === DIV ? books[`${i}|${c}`] : null), {})[0], m);
  // A read that would give more than +100% went wrong (07/12: a reversed list, 0.0043 c per item).
  const wild = { ...books, [`${FRAC}|${C}`]: { bid: 0.0043, ask: 0.0066, ts: 't1' } };
  assert.equal(withBook([m], (i, c) => wild[`${i}|${c}`] ?? null, { divine: 1, chaos: 11.7 })[0], m);
});

// Domínio de Dominus (17/12, 7-day window): F2 read 8.5 c to buy; GGG sold it for 1 div at the
// start of the week and 0.5 div in the last day. The week's median sale (1 div) against today's buy
// gave +160%, over the bound, and the read was dropped. The unread step uses the last day's price.
test('with a 7-day window, a read step is set against the last 24h price of the step not read', () => {
  const rows = Array.from({ length: 168 }, (_, h) => {
    const sold = h < 144 ? 1 : 0.5; // div per item: 1 for six days, 0.5 in the last 24 hours
    return [row(h, C, DIV, 2200, 100), row(h, C, FRAC, 120, 10), row(h, DIV, FRAC, sold * 10, 10)];
  }).flat();
  const m = candidates(rows, { limit: Infinity }).find(c => c.buy === 'chaos' && c.sell === 'divine');
  assert.equal(m.sellPrice, 1);
  assert.equal(m.recentSellPrice, 0.5);
  assert.equal(m.recentBuyPrice, 12);
  const [r] = withBook([m], (i, c) => (i === FRAC && c === C ? { bid: 8.5, ask: 11, ts: 't' } : null), { divine: 1, chaos: 22 });
  assert.ok(r.live, 'the read is used');
  assert.equal(r.live.sell, 0.5);
  assert.ok(Math.abs(r.live.order - (0.5 * 22 / 8.5 - 1)) < 1e-9); // +29%
});

test('a re-priced market that lost its margin stays in the list, at the bottom', () => {
  const base = { buy: 'chaos', sell: 'divine', volDiv: 24000, of: 24, unitDiv: 1 };
  const list = byProfitPerHour([
    { ...base, item: 'gone', margin: 0.3, live: { order: -0.05, book: null } },
    { ...base, item: 'ok', margin: 0.1 },
    { ...base, item: 'dropped', margin: -0.01 },
  ], { capitalDiv: 5, cycleHours: 1.5 });
  assert.deepEqual(list.map(m => [m.item, m.margin]), [['ok', 0.1], ['gone', -0.05]]);
});

test('whole-number orders: the biggest lot whose rounding keeps the most profit', () => {
  // Vaal Orb at 0.135 c, sold at 0.0219 ex: "0.135 c" cannot be typed in game.
  const m = { buy: 'chaos', sell: 'exalted', margin: 0.1, buyPrice: 0.135, sellPrice: 0.0219, unitDiv: 0.135 / 345 };
  const o = wholeOrder(m, 500);
  assert.ok(o.units <= 500 && o.units >= 400);
  assert.ok(Number.isInteger(o.pay) && Number.isInteger(o.get));
  assert.ok(Math.abs(o.pay / o.units / 0.135 - 1) < 0.02 && Math.abs(o.get / o.units / 0.0219 - 1) < 0.02);
  assert.ok(o.margin > 0.08); // rounding costs little on a lot this size
  // Too small to be whole on both sides: 3 Vaal for 0.4 c.
  assert.equal(wholeOrder(m, 3), null);
  // One unit of an expensive item: 8.6 ex can only be asked as 8 (9 would sit above the market).
  assert.deepEqual(wholeOrder({ ...m, buyPrice: 95, sellPrice: 8.6, unitDiv: 95 / 345 }, 1), { units: 1, pay: 95, get: 8, margin: 1.1 * (8 / 8.6) - 1, profitDiv: (1.1 * (8 / 8.6) - 1) * (95 / 345) });
});

test('ranked markets carry the orders for one cycle (or for the lot, if smaller)', () => {
  const base = { item: 'x', buy: 'chaos', sell: 'exalted', margin: 0.2, buyPrice: 2, sellPrice: 1, unitDiv: 0.1, volDiv: 2400, of: 24 };
  const [a] = byProfitPerHour([base], { capitalDiv: 5, cycleHours: 1 }); // capital: 50 units
  assert.deepEqual([a.order.units, a.order.pay, a.order.get], [50, 100, 50]);
  const [b] = byProfitPerHour([base], { capitalDiv: 5, cycleHours: 1, qty: 7 });
  assert.deepEqual([b.order.units, b.order.pay, b.order.get], [7, 14, 7]);
});

test('profit per hour is the whole-number orders; a cycle too small for them earns nothing', () => {
  const base = { buy: 'exalted', sell: 'chaos', margin: 0.5, volDiv: 2400, of: 24, unitDiv: 0.034 };
  // 11.7 ex -> 0.308 c each, but only 2 units fit a cycle: 0.6 c cannot be asked, so no order.
  const [tiny] = byProfitPerHour([{ ...base, item: 'tiny', buyPrice: 11.7, sellPrice: 0.308 }], { capitalDiv: 0.07, cycleHours: 1 });
  assert.equal(tiny.order, null);
  assert.equal(tiny.profitHourDiv, 0);
  const [ok] = byProfitPerHour([{ ...base, item: 'ok', buyPrice: 11.7, sellPrice: 0.308 }], { capitalDiv: 20, cycleHours: 1 });
  assert.ok(Math.abs(ok.profitHourDiv - ok.order.profitDiv) < 1e-12);
});

test('with what you hold, a market is sized by your stock of its buy currency, and the order fits it', () => {
  // 2.1 c each: 22 c buy 10 units (21 c), never 11 (23.1 c, more than you have).
  const base = { item: 'x', buy: 'chaos', sell: 'exalted', margin: 0.2, buyPrice: 2.1, sellPrice: 1, unitDiv: 0.01, volDiv: 24000, of: 24 };
  const [r] = byProfitPerHour([base], { holdings: { chaos: 22 }, cycleHours: 1 });
  assert.equal(r.units, 10);
  assert.ok(r.order.pay <= 22);
  assert.equal(r.capitalLimit, 'capital');
});

test('with what you hold, markets bought in a currency you lack, or too dear for it, drop', () => {
  const base = { buy: 'exalted', sell: 'chaos', margin: 0.3, buyPrice: 50, sellPrice: 1, unitDiv: 0.1, volDiv: 24000, of: 24 };
  const list = byProfitPerHour([
    { ...base, item: 'in-ex' },
    { ...base, item: 'dear', buyPrice: 300 }, // 300 ex each, you hold 200
    { ...base, item: 'in-c', buy: 'chaos', sell: 'exalted' }, // no chaos held
  ], { holdings: { exalted: 200 }, cycleHours: 1 });
  assert.deepEqual(list.map(m => m.item), ['in-ex']);
});

test('with what you hold, the order stays within it even when rounding up would pass it', () => {
  // 3.3 c each with 10 c: 3 units cost 9.9 -> pays 10, fits; the order never asks 11.
  const base = { item: 'x', buy: 'chaos', sell: 'exalted', margin: 0.5, buyPrice: 3.3, sellPrice: 1, unitDiv: 0.02, volDiv: 24000, of: 24 };
  const [r] = byProfitPerHour([base], { holdings: { chaos: 10 }, cycleHours: 1 });
  assert.equal(r.units, 3);
  assert.equal(r.order.pay, 10);
});
