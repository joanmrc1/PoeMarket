// Candidate flip markets from the GGG hourly digests (cx_markets).
// The digests are trades that happened, not the live order book, so the signal used here is the
// cross-currency gap: the same item trading at different prices in different base currencies
// (e.g. bought for exalts, sold for chaos). Prices are the hour's average (volume B / volume A),
// which is far steadier than the hour's lowest/highest ratios.

// GGG ids (without "Metadata/Items/") of the currencies items are priced in.
export const BASES = {
  chaos: 'Currency/CurrencyRerollRare',
  exalted: 'Currency/CurrencyAddModToRare',
  divine: 'Currency/CurrencyModValues',
};
const BASE_OF = new Map(Object.entries(BASES).map(([k, v]) => [v, k]));

// Value at fraction q of the sorted list, picked (not interpolated): q = 0.25 is the worst quarter.
export const quantile = (xs, q) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) * q)];
export const median = xs => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Base currency units per divine for one hour, from that hour's base pairs.
export function hourRates(rows) {
  const rates = { divine: 1 };
  for (const r of rows) {
    const a = BASE_OF.get(r.item_a), b = BASE_OF.get(r.item_b);
    if (!a || !b || !(r.vol_a > 0 && r.vol_b > 0)) continue;
    if (b === 'divine' && a !== 'divine') rates[a] = r.vol_a / r.vol_b;
    if (a === 'divine' && b !== 'divine') rates[b] = r.vol_b / r.vol_a;
  }
  return rates;
}

// Expected profit per hour of play: margin × what one cycle turns over ÷ cycle time.
// One cycle turns over your capital, but at most MAX_SHARE of what the market trades in that
// time, so your orders don't move the price. Only whole units are bought: with 5 div you can't
// flip a 25 div item. Cycle time measured in game 05/12: 3 steps × 30 min.
// returnBy 'book': the last step (converting back to the buy currency) takes the order book
// instead of waiting for an order. That pays the pair's whole hourly range (in game 05/12:
// 10.59 c/div in the book vs 12.5 average, about the 18% range) and skips one of the 3 steps.
// qty: a lot of that many units. It takes as many cycles as needed at the per-cycle turnover
// above, so profit per hour is the lot's profit over that time. The margin itself doesn't change
// with the lot: the data has no order book depth, so size only shows up as time and share.
// shortcut: 10% is a guess, not measured; lower it if big orders stop filling.
export const MAX_SHARE = 0.1;
// holdings: what you have of each currency ({ chaos: 22, exalted: 0 }), in place of capitalDiv.
// A market then turns over only your stock of the currency it buys in, at its unit price, so a
// market bought in a currency you lack (or dearer than all you have of it) drops out.
export function byProfitPerHour(list, { capitalDiv, holdings = null, cycleHours, returnBy = 'order', spreads = {}, qty = 0 }) {
  const book = returnBy === 'book';
  const hours = book ? cycleHours * 2 / 3 : cycleHours;
  return list
    .map(m => {
      // By the book every margin (median, worst quarter, last hour) loses the spread; orderMargin keeps the original.
      const spread = spreads[[m.buy, m.sell].sort().join('-')];
      const adj = x => (!book || x == null ? x : spread == null ? NaN : (1 + x) / (1 + spread) - 1);
      // A market re-priced from books read on screen (withBook) uses that margin instead.
      const margin = !m.live ? adj(m.margin) : !book ? m.live.order : m.live.book ?? adj(m.live.order);
      const marketDiv = MAX_SHARE * (m.volDiv / m.of) * hours;
      const budget = holdings ? Number(holdings[m.buy]) || 0 : Infinity; // in the buy currency
      const bp = m.live?.buy ?? m.buyPrice;
      const capitalUnits = holdings ? (bp > 0 ? Math.floor(budget / bp + 1e-9) : 0) : Math.floor(capitalDiv / m.unitDiv + 1e-9);
      const marketUnits = Math.floor(marketDiv / m.unitDiv);
      const units = Math.min(capitalUnits, marketUnits);
      const capitalLimit = capitalUnits <= marketUnits ? 'capital' : 'market';
      const turnoverDiv = units * m.unitDiv;
      const out = {
        ...m, orderMargin: m.margin, margin, lowMargin: adj(m.lowMargin), lastMargin: adj(m.lastMargin),
        units, turnoverDiv, capitalLimit, profitHourDiv: margin * turnoverDiv / hours,
      };
      if (qty > 0 && units > 0) {
        const cycles = Math.ceil(qty / units);
        const profitDiv = margin * qty * m.unitDiv;
        out.lot = {
          qty, cycles, hours: cycles * hours, profitDiv, costDiv: Math.min(qty, units) * m.unitDiv,
          limit: capitalLimit,
          marketShare: qty / ((m.volDiv / m.of) / m.unitDiv), // of the units traded per hour
        };
        out.profitHourDiv = profitDiv / out.lot.hours;
      }
      // The orders you can actually type. Without a lot, profit per hour is theirs: a market whose
      // cycle is too small for whole amounts on both sides earns nothing and sinks.
      out.order = wholeOrder(out, Math.min(qty || units, units), budget);
      const priced = (m.live?.buy ?? m.buyPrice) > 0 && (m.live?.sell ?? m.sellPrice) > 0;
      if (!out.lot && units > 0 && priced) out.profitHourDiv = out.order ? out.order.profitDiv / hours : 0;
      return out;
    })
    // A market with a fresh book read stays even when it no longer pays: that is the news.
    .filter(m => m.units > 0 && (m.margin > 0 || m.live))
    .sort((a, b) => b.profitHourDiv - a.profitHourDiv);
}

// The orders to place in game for one cycle: the game takes whole amounts on both sides
// ("pay 10 c for 74", not "0.135 c each"). Tries lots from `max` units (what capital and market
// allow per cycle) down to 80% of it and keeps the one whose rounding leaves the most profit.
// Returns { units, pay (buy currency), get (sell currency), margin after rounding, profitDiv } or null.
// budget: the most the buy side may cost (what you hold of the buy currency).
export function wholeOrder(m, max, budget = Infinity) {
  const bp = m.live?.buy ?? m.buyPrice, sp = m.live?.sell ?? m.sellPrice;
  if (!(bp > 0 && sp > 0 && max >= 1)) return null;
  let best = null;
  for (let n = max; n >= Math.max(1, Math.floor(max * 0.8)); n--) {
    // Rounded so the orders fill: pay at least the market price, ask at most the market price.
    const pay = Math.ceil(n * bp - 1e-9), get = Math.floor(n * sp + 1e-9);
    if (pay < 1 || get < 1 || pay > budget) continue;
    // Paying more per unit or getting less moves the margin by that much.
    const margin = (1 + m.margin) * (get / (n * sp)) / (pay / (n * bp)) - 1;
    const profitDiv = margin * (pay / bp) * m.unitDiv; // pay / bp = what was paid, in item units at the market price
    if (!best || profitDiv > best.profitDiv + 1e-12) best = { units: n, pay, get, margin, profitDiv };
  }
  return best;
}

// Median price of `want` in `have` units (have per want), from the hour averages in rows.
export function pairMedian(rows, want, have) {
  const ps = [];
  for (const r of rows) {
    if (!(r.vol_a > 0 && r.vol_b > 0)) continue;
    if (r.item_a === want && r.item_b === have) ps.push(r.vol_b / r.vol_a);
    else if (r.item_a === have && r.item_b === want) ps.push(r.vol_a / r.vol_b);
  }
  return ps.length ? median(ps) : null;
}

// Re-prices markets with order books read on screen (F2, src/book.js).
// quote(itemId, currencyId) -> { bid, ask, ts } or null, with GGG ids; rates: base units per divine (hourRates).
// With orders, each step joins the best order on its side of the book:
//   buy the item with B at the best bid · sell it for S at the best ask · turn S back into B at the
//   best ask of S in B. Converting by the book takes the best bid of S in B instead.
// A step without a read keeps the GGG median (the conversion: the hour's average rate).
export function withBook(list, quote, rates) {
  return list.map(m => {
    const B = BASES[m.buy], S = BASES[m.sell];
    const q1 = quote(m.item, B), q2 = quote(m.item, S), q3 = quote(S, B);
    const legs = { buy: q1?.bid ?? null, sell: q2?.ask ?? null, convOrder: q3?.ask ?? null, convBook: q3?.bid ?? null };
    // Only a read of the item's own book re-prices it. A conversion read alone would swap the
    // median of hourly margins for a ratio of medians from different hours, moving every market.
    if (legs.buy == null && legs.sell == null) return m;
    // A step not read is priced over the last day, not the whole window: with 7 days, the week's
    // median sale against today's buy mixed two markets (Domínio de Dominus 17/12: +160%, dropped).
    const buy = legs.buy ?? m.recentBuyPrice ?? m.buyPrice, sell = legs.sell ?? m.recentSellPrice ?? m.sellPrice;
    const conv = legs.convOrder ?? rates[m.buy] / rates[m.sell];
    const ts = [q1, q2, q3].filter(Boolean).map(q => q.ts).sort()[0];
    // Same sanity bound as the GGG margins: above it, a read went wrong; keep the GGG numbers.
    if ((sell * conv) / buy - 1 > MAX_MARGIN) return m;
    return {
      ...m,
      live: {
        order: (sell * conv) / buy - 1,
        book: legs.convBook != null ? (sell * legs.convBook) / buy - 1 : null, // null: GGG spread applies
        legs, buy, sell, conv, ts,
      },
    };
  });
}

// How far apart the hour's lowest and highest ratios are in each base pair ("chaos-divine": 0.18).
// The averages used for the margin sit inside this range; taking the order book pays it on every
// conversion (checked in game 05/12: 10.59 c per div in the book vs 12.5 average).
export function baseSpreads(rows) {
  const perPair = new Map();
  for (const r of rows) {
    const a = BASE_OF.get(r.item_a), b = BASE_OF.get(r.item_b);
    if (!a || !b || !(r.lo_a > 0 && r.lo_b > 0 && r.hi_a > 0 && r.hi_b > 0)) continue;
    const lo = r.lo_b / r.lo_a, hi = r.hi_b / r.hi_a;
    const key = [a, b].sort().join('-');
    if (!perPair.has(key)) perPair.set(key, []);
    perPair.get(key).push(Math.max(lo, hi) / Math.min(lo, hi) - 1);
  }
  return Object.fromEntries([...perPair].map(([k, xs]) => [k, median(xs)]));
}

// rows: cx_markets rows of one game and league. Returns directed opportunities
// (buy the item in one base, sell it in another), best first.
// Filters: the gap must show in at least a quarter of the hours (recurring, not a one-off), and
// margins above MAX_MARGIN are dropped: in the data they are typos or near-empty markets.
export const MAX_MARGIN = 1;
const RECENT_HOURS = 24;
export function candidates(rows, { minMargin = 0.05, minShare = 0.25, limit = 20 } = {}) {
  const byHour = Map.groupBy(rows, r => r.hour_ts);
  const hours = byHour.size;
  const lastHour = [...byHour.keys()].sort().at(-1);
  const minHours = Math.max(3, Math.ceil(hours * minShare));
  // The last day of the window: the prices a book read (now) is set against, see withBook.
  const recentFrom = lastHour && new Date(Date.parse(lastHour) - RECENT_HOURS * 3600_000).toISOString();
  // item -> base -> hour -> { price: base units per item, volDiv }
  const markets = new Map();
  for (const [hour, hr] of byHour) {
    const rates = hourRates(hr);
    for (const r of hr) {
      const ba = BASE_OF.get(r.item_a), bb = BASE_OF.get(r.item_b);
      if (!!ba === !!bb || !(r.vol_a > 0 && r.vol_b > 0)) continue; // exactly one side is a base
      const [item, base, volItem, volBase] = ba ? [r.item_b, ba, r.vol_b, r.vol_a] : [r.item_a, bb, r.vol_a, r.vol_b];
      if (!rates[base]) continue;
      if (!markets.has(item)) markets.set(item, new Map());
      const m = markets.get(item);
      if (!m.has(base)) m.set(base, new Map());
      m.get(base).set(hour, { price: volBase / volItem, volDiv: volBase / rates[base], rate: rates[base] });
    }
  }
  const out = [];
  for (const [item, m] of markets) {
    for (const [buy, buyHours] of m) for (const [sell, sellHours] of m) {
      if (buy === sell) continue;
      const margins = [], buyPrices = [], sellPrices = [], unitDivs = [], recentBuy = [], recentSell = [];
      let volDiv = 0, lastMargin = null;
      for (const [hour, b] of buyHours) {
        const s = sellHours.get(hour);
        if (!s) continue;
        margins.push((s.price / s.rate) / (b.price / b.rate) - 1);
        if (hour === lastHour) lastMargin = margins.at(-1);
        buyPrices.push(b.price);
        unitDivs.push(b.price / b.rate);
        sellPrices.push(s.price);
        if (hour > recentFrom) { recentBuy.push(b.price); recentSell.push(s.price); }
        volDiv += Math.min(b.volDiv, s.volDiv); // the thinner side limits how much can be flipped
      }
      if (margins.length < minHours) continue;
      const margin = median(margins);
      if (margin < minMargin || margin > MAX_MARGIN) continue;
      out.push({
        item, buy, sell, margin, lastMargin, lowMargin: quantile(margins, 0.25),
        hours: margins.length, of: hours,
        hitHours: margins.filter(x => x >= minMargin).length,
        buyPrice: median(buyPrices), sellPrice: median(sellPrices), unitDiv: median(unitDivs),
        recentBuyPrice: recentBuy.length ? median(recentBuy) : null, recentSellPrice: recentSell.length ? median(recentSell) : null,
        volDiv, score: margin * volDiv,
      });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
