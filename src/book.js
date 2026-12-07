// Reads the Currency Exchange order book from a screenshot's OCR words (src/ocr.ps1).
//
// The game's panel: "I want W / I have H", then two tables of "ratio : stock" rows.
// - A ratio "a : b" means a units of W for b units of H; one side is always 1. The price used here
//   is H per W (b / a).
// - Available Trades: orders you can take, cheapest first. Their stock is in W, the currency their
//   owner offers.
// - Competing Trades: orders like yours, best first. Their stock is in H.
// - A last row marked < or > adds up everything further down the book ("rest").
// Checked against three in-game screenshots on 07/12: the W→H and H→W screens of the same pair mirror
// each other row by row.
//
// OCR on the game's font misses words more often than it misreads them, so every value comes from
// two passes (2x and 3x). Values the passes disagree on, or that break the book's order, become null:
// a "?" on screen, never a guessed number.

// Where the panel is, from a 1x pass over the whole screen: the two "Ratio" headers, each with a
// "Stock" header on its right. Returns the regions to read closer, or null when there is no panel.
// Sizes scale with the distance between the two headers (195 px at 1920x1080).
export function locatePanel(words) {
  const stock = words.filter(w => /^stock$/i.test(w.t));
  const heads = words
    .filter(w => /^ratio$/i.test(w.t))
    .map(r => ({ r, s: stock.find(s => Math.abs(s.y - r.y) < 12 && s.x > r.x && s.x - r.x < 200) }))
    .filter(h => h.s)
    .sort((a, b) => a.r.y - b.r.y);
  if (heads.length < 2) return null;
  const [a, b] = heads;
  const k = (b.r.y - a.r.y) / 195;
  if (!(k > 0.3 && k < 4)) return null;
  const R = (x, y, w, h, scale) => [Math.round(x), Math.round(y), Math.round(w), Math.round(h), scale];
  const table = [a.r.x - 60 * k, a.r.y - 10 * k, a.s.x - a.r.x + 170 * k, b.r.y - a.r.y + 175 * k];
  return {
    k,
    passes: [R(...table, 2), R(...table, 3), R(a.r.x - 290 * k, a.r.y - 150 * k, 746 * k, 105 * k, 2)],
  };
}

// OCR look-alikes in numbers. "S" for 5 came up in a stock ("iS8" = 158).
const DIGIT = { i: '1', l: '1', I: '1', '|': '1', o: '0', O: '0', S: '5' };

// "1 : 99", "1: 99", "1 • 110", "i: 76", "1,10", "> 1 • 53", "11.60" (the "1 :" half lost)...
// Returns { want, have } or null. A lone number is completed with the side that is 1 in this panel.
export function parseRatio(text, oneSide) {
  const s = text
    .replace(/[<>‹›«»]/g, ' ')
    .replace(/(^|[\s:])[iIl|](?=\s*[:•·',;])/g, '$11') // "i:" -> "1:"
    .replace(/(\d)\s*[•·',;]\s*(?=\d)/g, '$1 : ') // "1 • 110", "1,10" -> "1 : 110" ("." is the decimal point)
    .replace(/[•·',;]/g, ':');
  const nums = s.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (nums.length === 2) {
    const [a, b] = nums;
    return a === 1 || b === 1 ? { want: a, have: b } : null;
  }
  if (nums.length === 1 && oneSide && nums[0] !== 1 && !s.includes(':')) {
    return oneSide === 'want' ? { want: 1, have: nums[0] } : { want: nums[0], have: 1 };
  }
  return null;
}

// "1.140" = 1140 (the game groups thousands with dots). Null unless it looks exactly like that.
export function parseStock(text) {
  const s = [...text.replace(/\s/g, '')].map(c => DIGIT[c] ?? c).join('');
  return /^\d{1,3}(\.\d{3})*$/.test(s) ? Number(s.replace(/\./g, '')) : null;
}

const byX = ws => [...ws].sort((a, b) => a.x - b.x);
const textOf = ws => byX(ws).map(w => w.t).join(' ');

// The two tables of one pass, as rows of raw text: [{ table, row, ratioText, stockText, rest }].
function tableRows(words) {
  const stock = words.filter(w => /^stock$/i.test(w.t));
  const heads = words
    .filter(w => /^ratio$/i.test(w.t))
    .map(r => ({ r, s: stock.find(s => Math.abs(s.y - r.y) < 12 && s.x > r.x) }))
    .filter(h => h.s)
    .sort((a, b) => a.r.y - b.r.y);
  if (heads.length < 2) return [];
  const k = (heads[1].r.y - heads[0].r.y) / 195;
  const pitch = 23 * k; // one row
  const out = [];
  heads.slice(0, 2).forEach(({ r, s }, t) => {
    const table = t === 0 ? 'available' : 'competing';
    const splitX = s.x - 15 * k; // ratio column on the left, stock on the right
    for (let row = 1; row <= 6; row++) {
      const y = r.y + row * pitch;
      const ws = words.filter(w => Math.abs(w.y - y) < pitch * 0.45 && w.x > r.x - 30 * k && w.x < s.x + 120 * k && !/^(ratio|stock)$/i.test(w.t));
      if (!ws.length) continue;
      const left = ws.filter(w => w.x < splitX), right = ws.filter(w => w.x >= splitX);
      out.push({ table, row, ratioText: textOf(left), stockText: textOf(right), rest: left.some(w => /^[<>‹›«»]/.test(w.t)) });
    }
  });
  return out;
}

// The panel's top: item names on both sides and the market ratio in the middle.
function topOf(words) {
  const want = words.find(w => /^w\/?ant$/i.test(w.t));
  const have = words.find(w => /^have$/i.test(w.t));
  if (!want || !have) return {};
  const mid = (want.x + have.x) / 2;
  const rowH = (have.x - want.x) / 20; // ~25 px at 1080p
  const nameRow = words.filter(w => w.y > want.y + rowH && w.y < want.y + rowH * 3.5);
  const name = ws => ws.filter(w => /^[A-Za-z'’-]{2,}$/.test(w.t)).map(w => w.t).join(' ') || null;
  const ratioRow = words.filter(w => Math.abs(w.y - want.y) < rowH / 2 && Math.abs(w.x - mid) < rowH * 4 && /\d/.test(w.t));
  return {
    wantName: name(byX(nameRow.filter(w => w.x < mid))),
    haveName: name(byX(nameRow.filter(w => w.x > mid))),
    marketText: textOf(ratioRow),
  };
}

const price = r => r.have / r.want;
const same = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

// Merges the passes into one book. Returns { wantName, haveName, market, available, competing, issues }
// with rows { price (H per W), ratio: {want, have}, stock, rest }; unreadable values are null.
export function parseBook(passes) {
  const top = passes.map(p => topOf(p.words)).find(t => t.wantName && t.haveName) ?? {};
  const rows = passes.flatMap(p => tableRows(p.words));
  // Which side of the ratio is 1, from the rows that show both numbers (or the market ratio).
  const sides = rows.map(r => parseRatio(r.ratioText)).filter(Boolean).map(r => (r.want === 1 ? 'want' : 'have'));
  const market = top.marketText ? parseRatio(top.marketText) : null;
  const oneSide = sides.length
    ? (sides.filter(s => s === 'want').length >= sides.length / 2 ? 'want' : 'have')
    : market && (market.want === 1 ? 'want' : 'have');
  const issues = [];
  const tables = { available: [], competing: [] };
  for (const table of ['available', 'competing']) {
    for (let row = 1; row <= 6; row++) {
      const seen = rows.filter(r => r.table === table && r.row === row);
      if (!seen.length) continue;
      const ratios = seen.map(r => parseRatio(r.ratioText, oneSide)).filter(Boolean);
      const stocks = seen.map(r => parseStock(r.stockText)).filter(s => s != null);
      const ratio = ratios.length && ratios.every(r => same(price(r), price(ratios[0]))) ? ratios[0] : null;
      const stock = stocks.length && stocks.every(s => s === stocks[0]) ? stocks[0] : null;
      if (ratios.length > 1 && !ratio) issues.push(`${table} linha ${row}: leituras diferentes do ratio`);
      if (stocks.length > 1 && stock == null) issues.push(`${table} linha ${row}: leituras diferentes do estoque`);
      tables[table].push({ row, ratio, price: ratio && price(ratio), stock, rest: seen.some(r => r.rest) });
    }
  }
  // The book's order: available gets more expensive going down, competing cheaper. A price that
  // breaks it was misread; drop it rather than trust it.
  for (const [table, dir] of [['available', 1], ['competing', -1]]) {
    let last = null;
    for (const r of tables[table]) {
      if (r.price == null) continue;
      if (last != null && dir * (r.price - last) < -1e-9) {
        issues.push(`${table} linha ${r.row}: fora de ordem, descartada`);
        Object.assign(r, { ratio: null, price: null });
        continue;
      }
      last = r.price;
    }
  }
  const ask = tables.available.find(r => r.price != null), bid = tables.competing.find(r => r.price != null);
  if (ask && bid && ask.price < bid.price - 1e-9) issues.push('o melhor disponível está abaixo do melhor concorrente');
  return { wantName: top.wantName ?? null, haveName: top.haveName ?? null, market, ...tables, issues };
}

// OCR'd item name -> GGG id. names: Map(id -> name), ideally only traded items. Exact match first,
// then a name that starts with the text (OCR dropped "Orb"), then up to 2 wrong letters.
export function resolveName(text, names) {
  if (!text) return null;
  const want = text.toLowerCase().replace(/\s+/g, ' ').trim();
  const list = [...names].map(([id, name]) => [id, name.toLowerCase()]);
  const exact = list.find(([, n]) => n === want);
  if (exact) return exact[0];
  const prefix = list.filter(([, n]) => n.startsWith(want + ' ')).sort((a, b) => a[1].length - b[1].length)[0];
  if (prefix) return prefix[0];
  let best = null, bestD = 3;
  for (const [id, n] of list) {
    if (Math.abs(n.length - want.length) >= bestD) continue;
    const d = editDistance(n, want);
    if (d < bestD) [best, bestD] = [id, d];
  }
  return best;
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// Best prices of "item priced in currency" from a read of either direction:
// bid = the best order waiting to buy the item, ask = the cheapest one selling it.
// A read of (want item, have currency) shows them directly; the mirrored read shows them inverted.
export function quoteOf(read, item, currency) {
  const ask = read.available.find(r => r.price != null)?.price;
  const bid = read.competing.find(r => r.price != null)?.price;
  if (read.want === item && read.have === currency) return { bid: bid ?? null, ask: ask ?? null };
  if (read.want === currency && read.have === item) return { bid: ask ? 1 / ask : null, ask: bid ? 1 / bid : null };
  return null;
}
