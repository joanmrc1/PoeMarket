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
// back (optional): { give, get } = the sell currency traded back into the buy currency, as traded
// ("gave 175 ex, got 6.5 c"). With it the profit is counted at that rate instead of poe.ninja's.
// Returns null while an input is still empty or zero.
export function flipResult(buy, sell, rates, back = null) {
  if (![buy.amount, buy.qty, sell.amount, sell.qty].every(n => n > 0)) return null;
  for (const c of [buy.currency, sell.currency]) if (!rates[c]) throw new Error(`sem cotação de ${c}`);
  const same = buy.currency === sell.currency;
  // Buy currency per 1 sell currency: as traded back, or from poe.ninja.
  const traded = !same && back?.give > 0 && back?.get > 0;
  const backRate = same ? 1 : traded ? back.get / back.give : rates[buy.currency] / rates[sell.currency];
  // One round = the lot that was bought, sold and its money brought back to the buy currency.
  const returned = sell.amount / sell.qty * buy.qty * backRate;
  const profitBuyCurrency = returned - buy.amount;
  return {
    margin: returned / buy.amount - 1,
    costUnitDiv: buy.amount / buy.qty / rates[buy.currency],
    sellUnitDiv: sell.amount / sell.qty / rates[sell.currency],
    profitDiv: profitBuyCurrency / rates[buy.currency],
    profitBuyCurrency,
    // Units left after selling just enough of the lot to get the money back (negative = short).
    profitUnits: buy.qty * (1 - buy.amount / returned),
    // The most of the sell currency 1 unit of the buy currency may cost on the way back and still
    // break even (Catalyst for 6.25 c sold for 175 ex: 1 c must cost at most 28 ex).
    breakEvenRate: same ? null : (sell.amount / sell.qty) / (buy.amount / buy.qty),
    traded,
  };
}

// Buy currency per 1 sell currency: as traded back (when typed), or from poe.ninja.
function rateBack(buy, sell, rates, back) {
  if (buy.currency === sell.currency) return 1;
  if (back?.give > 0 && back?.get > 0) return back.get / back.give;
  return rates[buy.currency] && rates[sell.currency] ? rates[buy.currency] / rates[sell.currency] : null;
}

// Rounded up, so the price asked never falls short of the meta: whole from 100 up (the game
// takes whole amounts; 1 in 100 moves the margin by at most 1%), else to the hundredth.
const ceilPrice = x => (x >= 100 ? Math.ceil(x - 1e-9) : Math.ceil(x * 100 - 1e-9) / 100);

// What to ask for sell.qty units so the round (lot sold, money brought back to the buy currency)
// makes `margin` (0.25 = +25%). Item bought for 5 c, sold in ex with 1 c = 28 ex: 175 ex.
// Null while the buy, the lot or the meta is missing.
export function targetSell(buy, sell, rates, margin, back = null) {
  if (!(buy.amount > 0 && buy.qty > 0 && sell.qty > 0 && Number.isFinite(margin) && margin > -1)) return null;
  const r = rateBack(buy, sell, rates, back);
  if (!r) return null;
  return ceilPrice(buy.amount * (1 + margin) / buy.qty * sell.qty / r);
}

// The trade back of a cross-currency flip at poe.ninja's rate: the sale money of the lot bought
// (give, sell currency) and what it buys back (get, buy currency). Null for same currency.
export function backAt(buy, sell, rates) {
  if (buy.currency === sell.currency || !(buy.qty > 0 && sell.amount > 0 && sell.qty > 0)) return null;
  const r = rateBack(buy, sell, rates);
  if (!r) return null;
  const give = sell.amount / sell.qty * buy.qty;
  return { give: +give.toFixed(2), get: +(give * r).toFixed(2) };
}
