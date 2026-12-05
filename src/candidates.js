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

const median = xs => {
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

// rows: cx_markets rows of one game and league. Returns directed opportunities
// (buy the item in one base, sell it in another), best first.
// Filters: the gap must show in at least a quarter of the hours (recurring, not a one-off), and
// margins above MAX_MARGIN are dropped: in the data they are typos or near-empty markets.
export const MAX_MARGIN = 1;
export function candidates(rows, { minMargin = 0.05, minShare = 0.25, limit = 20 } = {}) {
  const byHour = Map.groupBy(rows, r => r.hour_ts);
  const hours = byHour.size;
  const minHours = Math.max(3, Math.ceil(hours * minShare));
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
      const margins = [], buyPrices = [], sellPrices = [];
      let volDiv = 0;
      for (const [hour, b] of buyHours) {
        const s = sellHours.get(hour);
        if (!s) continue;
        margins.push((s.price / s.rate) / (b.price / b.rate) - 1);
        buyPrices.push(b.price);
        sellPrices.push(s.price);
        volDiv += Math.min(b.volDiv, s.volDiv); // the thinner side limits how much can be flipped
      }
      if (margins.length < minHours) continue;
      const margin = median(margins);
      if (margin < minMargin || margin > MAX_MARGIN) continue;
      out.push({
        item, buy, sell, margin,
        hours: margins.length, of: hours,
        hitHours: margins.filter(x => x >= minMargin).length,
        buyPrice: median(buyPrices), sellPrice: median(sellPrices),
        volDiv, score: margin * volDiv,
      });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
