// Flip calculator: buy in one currency, sell in the same or another, both converted to divine.
// Example from the videos: Catalyst bought for 140 ex, sold for 6.25 c with 1 c = 28 ex -> +25%.

export const CURRENCIES = ['chaos', 'exalted', 'divine'];

// Units of each trade currency per 1 divine, from the latest poe.ninja prices of the league.
export function perDivine(lastPrices) {
  const out = { divine: 1 };
  for (const c of CURRENCIES) {
    const div = lastPrices.get(c)?.price_div;
    if (c !== 'divine' && div > 0) out[c] = 1 / div;
  }
  return out;
}

// buy/sell: { amount, currency, qty } = "amount of currency for qty units".
// Returns null while an input is still empty or zero.
export function flipResult(buy, sell, rates) {
  if (![buy.amount, buy.qty, sell.amount, sell.qty].every(n => n > 0)) return null;
  for (const c of [buy.currency, sell.currency]) if (!rates[c]) throw new Error(`sem cotação de ${c}`);
  const costUnitDiv = buy.amount / buy.qty / rates[buy.currency];
  const sellUnitDiv = sell.amount / sell.qty / rates[sell.currency];
  const profitDiv = (sellUnitDiv - costUnitDiv) * buy.qty; // one round = the lot that was bought
  return {
    margin: sellUnitDiv / costUnitDiv - 1,
    costUnitDiv,
    sellUnitDiv,
    profitDiv,
    profitBuyCurrency: profitDiv * rates[buy.currency],
  };
}
