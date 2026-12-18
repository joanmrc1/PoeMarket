// Giro: buy a cheap currency below the price and sell it above, in the same pair, for a small
// fixed gain per round (1 c, 5 ex). Spec: docs/superpowers/specs/2026-12-17-giro-design.md.
// The GGG hourly digests only pick the pairs (volume, how the hour's average moves): their lowest
// and highest ratios are coarse whole ratios ("1:2" and "1:1" for Alchemy every hour), not the
// spread of the book. The spread comes from a book read with F2 (bookQuote).
import { BASES, hourRates, median, quantile } from './candidates.js';

const BASE_OF = new Map(Object.entries(BASES).map(([k, v]) => [v, k]));

// rows: cx_markets rows (24h). Pairs of a currency (`Currency/*`) against a base, worth up to
// maxChaos each in the last hour, plus the pairs of two bases (the dearer one is the item: orders
// are whole, so priced in div the smallest gain would be 1 div; priced in chaos it is 1 c).
// price/low/high: median, 1st and 3rd quartile of the hourly averages (base per item).
export function giroPairs(rows, { bases = Object.keys(BASES), maxChaos = 1, limit = 30 } = {}) {
  const rates = latestRates(rows);
  const pairs = new Map(); // "item|base" -> { item, base, prices: [], vol }
  for (const r of rows) {
    const side = giroSide(r, rates);
    if (!side || !bases.includes(side.base) || (BASE_OF.has(side.item) && !bases.includes(BASE_OF.get(side.item)))) continue;
    const { item, base, volItem, volBase } = side;
    if (!(volItem > 0 && volBase > 0)) continue;
    const key = `${item}|${base}`;
    if (!pairs.has(key)) pairs.set(key, { item, base, prices: [], vol: 0 });
    const p = pairs.get(key);
    p.prices.push(volBase / volItem);
    p.vol += volItem;
  }
  return [...pairs.values()]
    .map(({ item, base, prices, vol }) => {
      const price = median(prices), volHour = vol / prices.length;
      return { item, base, price, low: quantile(prices, 0.25), high: quantile(prices, 0.75), volHour, volDivHour: volHour * price / rates[base], hours: prices.length };
    })
    .filter(p => rates[p.base] && rates.chaos && (BASE_OF.has(p.item) || p.price * rates.chaos / rates[p.base] <= maxChaos + 1e-9))
    .sort((a, b) => b.volDivHour - a.volDivHour)
    .slice(0, limit);
}

// Base units per divine from the newest hour that traded the base pairs (the very last hour may
// not have them yet).
export function latestRates(rows) {
  const byHour = Map.groupBy(rows, r => r.hour_ts);
  return [...byHour.keys()].sort().reverse().map(h => hourRates(byHour.get(h)))
    .find(r => Object.keys(r).length > 1) ?? { divine: 1 };
}

// Which side of a row is the item and which the base, with their volumes. Null when no side is a
// base, or the other side is not a currency.
function giroSide(r, rates) {
  const a = BASE_OF.get(r.item_a), b = BASE_OF.get(r.item_b);
  if (a && b) {
    if (!(rates[a] && rates[b])) return null;
    // Fewer units per divine = dearer: that one is the item.
    return rates[a] < rates[b]
      ? { item: r.item_a, base: b, volItem: r.vol_a, volBase: r.vol_b }
      : { item: r.item_b, base: a, volItem: r.vol_b, volBase: r.vol_a };
  }
  if (a && r.item_b.startsWith('Currency/')) return { item: r.item_b, base: a, volItem: r.vol_b, volBase: r.vol_a };
  if (b && r.item_a.startsWith('Currency/')) return { item: r.item_a, base: b, volItem: r.vol_a, volBase: r.vol_b };
  return null;
}

// The orders to type: the smallest lot (1..maxUnits) whose whole amounts make `target` (in base
// units), paying rounded up and receiving rounded down. With qty > 0, exactly that lot.
// Prices in base per item. 35 Alchemy at 1.40 / 1.55 ex for +5 ex: pay 49, get 54.
export function giroOrder({ buy, sell, target, maxUnits, qty = 0 }) {
  if (!(buy > 0 && sell > buy)) return { error: 'sem-diferenca' };
  const at = units => {
    const pay = Math.ceil(units * buy - 1e-9), get = Math.floor(units * sell + 1e-9);
    return { units, pay, get, profit: get - pay, margin: get / pay - 1, capital: pay };
  };
  if (qty > 0) return at(qty);
  // Rounding only takes away (get <= n*sell, pay >= n*buy), so no lot below target / spread can
  // make it: start there, and give up at once when even the cap falls short.
  const start = Math.max(1, Math.floor(target / (sell - buy)));
  if (maxUnits * (sell - buy) < target - 1e-9) return { error: 'acima-do-teto' };
  for (let n = start; n <= maxUnits; n++) {
    const o = at(n);
    if (o.profit >= target - 1e-9) return o;
  }
  return { error: 'acima-do-teto' };
}

// An amount in one currency in units of another, at `rates` (units per divine).
export const toBase = (amount, from, base, rates) => amount * rates[base] / rates[from];

// Buy and sell prices of `item` in `base` (key: 'exalted') from a book read in either direction:
// buy at the top of the competing orders, sell at the top of the offers. Only the first row is the
// top: when the OCR missed it (short ratios like "4 : 1" often are), that side stays null to be
// typed, as a deeper row would show a spread that is not there (10:1 for 4:1 on 18/12).
export function bookQuote(read, item, base) {
  const B = BASES[base];
  const top = rows => rows?.[0]?.price ?? null;
  const offer = top(read.available), order = top(read.competing);
  if (read.want === item && read.have === B) return { buy: order, sell: offer };
  if (read.want === B && read.have === item) return { buy: offer ? 1 / offer : null, sell: order ? 1 / order : null };
  return null;
}
