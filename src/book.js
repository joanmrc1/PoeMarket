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

// The panel's words in English and in Portuguese ("Taxa" / "Estoque", "EU QUERO" / "EU TENHO").
// Loose, as high-contrast passes cut them up: "Estoquem", "Esco", "Esto", "scoque", "s,4Taxa".
const RATIO = /(ratio|taxa)$/i;
const STOCK = /^(stock|es[ct]o)|oque$/i;

// Where the panel is, from a 1x pass over the whole screen: the two "Ratio" headers, each with a
// "Stock" header on its right. Returns the regions to read closer, or null when there is no panel.
// Sizes scale with the distance between the two headers (195 px at 1920x1080).
export function locatePanel(words) {
  const stock = words.filter(w => STOCK.test(w.t));
  const heads = words
    .filter(w => RATIO.test(w.t))
    .map(r => ({ r, s: stock.find(s => Math.abs(s.y - r.y) < 12 && s.x > r.x && s.x - r.x < 200) }))
    .filter(h => h.s)
    .sort((a, b) => a.r.y - b.r.y);
  if (heads.length < 2) return null;
  const [a, b] = heads;
  const k = (b.r.y - a.r.y) / 195;
  if (!(k > 0.3 && k < 4)) return null;
  const R = (x, y, w, h, scale) => [Math.round(x), Math.round(y), Math.round(w), Math.round(h), scale];
  const table = [a.r.x - 60 * k, a.r.y - 10 * k, a.s.x - a.r.x + 170 * k, b.r.y - a.r.y + 175 * k];
  // The item names are fixed on the panel, but the order popup over it moves up and down, so the
  // top is anchored on the "MARKET RATIO" header (a "Ratio" above the tables with no Stock beside it).
  const market = words
    .filter(w => RATIO.test(w.t) && w.y < a.r.y - 40 * k && Math.abs(w.x - a.r.x) < 250 * k)
    .sort((m, n) => n.y - m.y)[0];
  // No market header: either it was misread with the popup in its usual place (names ~70 px above
  // the first header), or the popup sits high and covers it (names ~40 px below the header, seen
  // 15/12 on a Portuguese client). The region is tall enough for both.
  const top = market
    ? [market.x - 390 * k, market.y - 12 * k, 750 * k, 105 * k]
    : [a.r.x - 290 * k, Math.max(0, a.r.y - 150 * k), 746 * k, 215 * k];
  return {
    k,
    // The last passes read the table black on white (src/ocr.ps1 mode inv<c>): they get the short
    // ratios ("1 : 8") the plain passes skip, they get some it misses. On 3 screenshots (15/12) the
    // five first passes read 32 of 36 ratios, the plain ones 28, none wrong. The two harder ones
    // (inv3, inv4) read a lone digit ("4 : 1") that inv2 still skips: 7 of 8 on a test print (18/12).
    passes: [R(...table, 2), R(...table, 3), R(...table, 4), R(...top, 2), [...R(...table, 2), 'inv2'],
      [...R(...table, 2), 'inv3'], [...R(...table, 2.5), 'inv4']],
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
    .replace(/(?<=\d\.?)[iIl](?=\d)/g, '1') // "10.i4" -> "10.14"
    .replace(/(^|\s)[iIl](?=\.\d)/g, '$11') // "i.25" -> "1.25"
    .replace(/(\d)\s*[•·',;]\s*(?=\d)/g, '$1 : ') // "1 • 110", "1,10" -> "1 : 110" ("." is the decimal point)
    .replace(/[•·',;]/g, ':');
  const nums = s.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (nums.length === 2) {
    const [a, b] = nums;
    return a === 1 || b === 1 ? { want: a, have: b } : null;
  }
  // A lone number, or one on the right side of a ":" whose "1" was lost (": 10.14" when the 1 is the want side).
  // A number on the 1 side of the ":" stays unread: one table can mix both sides ("1 : 1.10" then
  // "1.25 : 1", seen 15/12), but "11 :" is as likely a "1 : 11.60" that lost its end.
  const colon = s.indexOf(':'), at = s.search(/\d/);
  const sideOk = colon < 0 || (oneSide === 'want' ? colon < at : colon > at);
  if (nums.length === 1 && oneSide && nums[0] !== 1 && sideOk) {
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

// The "Ratio" and "Stock" headers of the two tables, top first, or null when a pass missed one.
export function tableHeads(words) {
  const stock = words.filter(w => STOCK.test(w.t));
  const heads = words
    .filter(w => RATIO.test(w.t))
    .map(r => ({ r, s: stock.find(s => Math.abs(s.y - r.y) < 12 && s.x > r.x) }))
    .filter(h => h.s)
    .sort((a, b) => a.r.y - b.r.y);
  return heads.length < 2 ? null : heads.slice(0, 2);
}

// The two tables of one pass, as rows of raw text: [{ table, row, ratioText, stockText, rest }].
// heads: the headers from another pass over the same region, when this one missed them (the
// high-contrast passes read "Estoque" as "SCO tte" but get the short ratios).
export function tableRows(words, heads = tableHeads(words)) {
  if (!heads) return [];
  const k = (heads[1].r.y - heads[0].r.y) / 195;
  const pitch = 23 * k; // one row
  const out = [];
  heads.slice(0, 2).forEach(({ r, s }, t) => {
    const table = t === 0 ? 'available' : 'competing';
    const splitX = s.x - 15 * k; // ratio column on the left, stock on the right
    for (let row = 1; row <= 6; row++) {
      const y = r.y + row * pitch;
      const ws = words.filter(w => Math.abs(w.y - y) < pitch * 0.45 && w.x > r.x - 30 * k && w.x < s.x + 120 * k && !RATIO.test(w.t) && !STOCK.test(w.t));
      if (!ws.length) continue;
      const left = ws.filter(w => w.x < splitX), right = ws.filter(w => w.x >= splitX);
      out.push({ table, row, ratioText: textOf(left), stockText: textOf(right), rest: left.some(w => /^[<>‹›«»]/.test(w.t)) });
    }
  });
  return out;
}

// A label read with at most one wrong letter ("QúÉko" for "QUERO"), accents ignored.
const near = (t, label) => Math.abs(t.length - label.length) <= 1 && editDistance(plain(t), label) <= 1;
// "EU QUERO" was also read as one word, "EWQUER".
const isWant = w => /^w\/?[aâáàã]nt$/i.test(w.t) || near(w.t, 'quero') || /quer/.test(plain(w.t));
const isHave = w => /^have$/i.test(w.t) || near(w.t, 'tenho');

// Words top line first, then left to right: a long name wraps ("Presságio da Exaltação / Maior").
function readingOrder(ws, lineH) {
  const lines = [];
  for (const w of [...ws].sort((a, b) => a.y - b.y)) {
    const line = lines.find(l => Math.abs(l[0].y - w.y) < lineH / 2);
    line ? line.push(w) : lines.push([w]);
  }
  return lines.flatMap(byX);
}

// The panel's top: item names on both sides and the market ratio in the middle.
function topOf(words) {
  const want = words.find(isWant);
  const have = words.find(w => isHave(w) && want && w.x > want.x);
  if (!want || !have) return {};
  const mid = (want.x + have.x) / 2;
  const rowH = (have.x - want.x) / 20; // ~25 px at 1080p
  const nameRow = words.filter(w => w.y > want.y + rowH && w.y < want.y + rowH * 3.5);
  // All-caps words are the order popup's title ("AVAILABLE TRADES") when it overlaps the names row.
  // Letters with accents too: a Portuguese client shows "Presságio da Negociação".
  // Gems carry their level in parentheses, on the line under the name: "(Nível" and "14)" are kept,
  // but no other number (the amount box sits on the same row).
  const name = ws => {
    const out = [];
    for (const w of ws) {
      const word = /^\(?[\p{L}'’-]{2,}\)?$/u.test(w.t) && !/^\p{Lu}{3,}$/u.test(w.t);
      const level = /^\(?\d{1,2}\)?$/.test(w.t) && /^\(?(n[ií]vel|level)$/i.test(out.at(-1) ?? '');
      if (word || level) out.push(w.t);
    }
    return out.join(' ') || null;
  };
  const ratioRow = words.filter(w => Math.abs(w.y - want.y) < rowH / 2 && Math.abs(w.x - mid) < rowH * 4 && /\d/.test(w.t));
  return {
    wantName: name(readingOrder(nameRow.filter(w => w.x < mid), rowH)),
    haveName: name(readingOrder(nameRow.filter(w => w.x > mid), rowH)),
    marketText: textOf(ratioRow),
  };
}

const price = r => r.have / r.want;
// The reading more than half of the passes agree on, or null (no reading, or no majority).
const majority = (reads, eq) => reads.find(v => reads.filter(q => eq(v, q)).length * 2 > reads.length) ?? null;
const same = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

// Merges the passes into one book. Returns { wantName, haveName, market, available, competing, issues }
// with rows { price (H per W), ratio: {want, have}, stock, rest }; unreadable values are null.
export function parseBook(passes) {
  const top = passes.map(p => topOf(p.words)).find(t => t.wantName && t.haveName) ?? {};
  // A pass that missed a header borrows them from a pass over the same region.
  const sameCrop = (p, q) => String(p.crop) === String(q.crop);
  const found = passes.map(p => ({ p, heads: tableHeads(p.words) })).filter(f => f.heads);
  const rows = passes.flatMap(p => tableRows(p.words, tableHeads(p.words) ?? found.find(f => p.crop && sameCrop(f.p, p))?.heads));
  // Which side of the ratio is 1, for a number read alone ("1.25"). The game shows the bigger number,
  // so the side follows the price: "1 : 1.22" above 1, "1.20 : 1" below it, and one table can cross
  // from one to the other (15/12, 18/12). A read settles it by itself when it shows both numbers or
  // a ":" on one side of the number (": 1.54"). Otherwise, in order: the row's own settled reads;
  // the book's order (offers get dearer going down, bids cheaper, so the side changes once); the
  // one of x and 1/x within 10% of the nearest settled row; for a number far from 1 (1/x cannot be
  // this table's price), the table's side, the book's, the market ratio's. Else it stays unread.
  const settledRead = text => {
    const both = parseRatio(text);
    if (both) return both;
    const w = parseRatio(text, 'want'), h = parseRatio(text, 'have');
    return w && !h ? w : h && !w ? h : null;
  };
  const sidesOf = rs => rs.map(r => settledRead(r.ratioText)).filter(r => r && !(r.want === 1 && r.have === 1)).map(r => (r.want === 1 ? 'want' : 'have'));
  const sideOf = rs => {
    const sides = sidesOf(rs);
    return sides.length ? (sides.filter(s => s === 'want').length >= sides.length / 2 ? 'want' : 'have') : null;
  };
  const market = top.marketText ? parseRatio(top.marketText) : null;
  const bookSide = sideOf(rows) ?? (market && (market.want === 1 ? 'want' : 'have'));
  const issues = [];
  const tables = { available: [], competing: [] };
  for (const table of ['available', 'competing']) {
    const inTable = rows.filter(r => r.table === table);
    const looseSide = sideOf(inTable) ?? bookSide;
    // Going down: offers get dearer, so after a "1 : x" (above 1) every row is one; bids get cheaper.
    const [upper, lower] = table === 'available' ? ['want', 'have'] : ['have', 'want'];
    const rowSide = row => {
      const own = sideOf(inTable.filter(r => r.row === row));
      if (own) return own;
      const above = sidesOf(inTable.filter(r => r.row < row)).includes(upper);
      const below = sidesOf(inTable.filter(r => r.row > row)).includes(lower);
      return above === below ? null : above ? upper : lower;
    };
    const settledPrice = row => {
      const reads = inTable.filter(r => r.row === row).map(r => settledRead(r.ratioText)).filter(Boolean);
      const m = majority(reads, (r, q) => same(price(r), price(q)));
      return m && price(m);
    };
    const nearestPrice = row => [1, 2, 3, 4, 5].flatMap(d => [row - d, row + d]).map(settledPrice).find(p => p != null) ?? null;
    const lone = (text, row) => {
      const side = rowSide(row);
      if (side) return parseRatio(text, side);
      const options = ['want', 'have'].map(s => parseRatio(text, s)).filter(Boolean);
      const near = nearestPrice(row);
      const close = near ? options.filter(o => Math.abs(price(o) / near - 1) <= 0.1) : [];
      if (close.length === 1) return close[0];
      const r = looseSide && parseRatio(text, looseSide);
      return r && Math.max(r.want, r.have) >= 2 ? r : null;
    };
    for (let row = 1; row <= 6; row++) {
      const seen = rows.filter(r => r.table === table && r.row === row);
      if (!seen.length) continue;
      const ratios = seen.map(r => settledRead(r.ratioText) ?? lone(r.ratioText, row)).filter(Boolean);
      const stocks = seen.map(r => parseStock(r.stockText)).filter(s => s != null);
      const ratio = majority(ratios, (r, q) => same(price(r), price(q)));
      const stock = majority(stocks, (s, q) => s === q);
      if (ratios.length > 1 && !ratio) issues.push(`${table} linha ${row}: leituras diferentes do ratio`);
      if (stocks.length > 1 && stock == null) issues.push(`${table} linha ${row}: leituras diferentes do estoque`);
      tables[table].push({ row, ratio, price: ratio && price(ratio), stock, rest: seen.some(r => r.rest) });
    }
  }
  // The market ratio is the best available order. When the item changes, the game shows the new
  // names (and market ratio) at once but the order list a moment later: a first row far from the
  // market ratio is the previous pair's list.
  const mk = market && price(market);
  const first = tables.available[0]?.price;
  const stale = !!(mk && first && Math.abs(first / mk - 1) > 0.25);
  // Otherwise a price 4x away from the market is a misread ("1 : 10.30" read as "1030").
  if (mk && !stale) {
    for (const r of [...tables.available, ...tables.competing]) {
      if (r.price != null && (r.price > mk * 4 || r.price < mk / 4)) {
        issues.push(`${tables.available.includes(r) ? 'available' : 'competing'} linha ${r.row}: longe do market ratio, descartada`);
        Object.assign(r, { ratio: null, price: null });
      }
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
  // The best ask is never below the best bid. When it is, and the next row of one side sits right
  // again, that side's first row was misread ("1 : 58" read as "1 : 8"): drop it.
  const priced = table => tables[table].filter(r => r.price != null);
  const [a1, a2] = priced('available'), [b1, b2] = priced('competing');
  if (a1 && b1 && a1.price < b1.price - 1e-9) {
    const wrong = a2 && a2.price >= b1.price - 1e-9 ? ['available', a1] : b2 && b2.price <= a1.price + 1e-9 ? ['competing', b1] : null;
    if (wrong) {
      issues.push(`${wrong[0]} linha ${wrong[1].row}: cruza o outro lado do livro, descartada`);
      Object.assign(wrong[1], { ratio: null, price: null });
    }
  }
  const ask = tables.available.find(r => r.price != null), bid = tables.competing.find(r => r.price != null);
  if (ask && bid && ask.price < bid.price - 1e-9) issues.push('o melhor disponível está abaixo do melhor concorrente');
  return { wantName: top.wantName ?? null, haveName: top.haveName ?? null, market, ...tables, issues, stale };
}

// A stored read is usable when its order list belongs to its pair (reads saved before the check
// existed carry no flag, so it is worked out again), and whose best bid is not above its best ask.
// forced: the player said the list is not the previous pair's (the button under the warning).
export function usableRead(book) {
  const mk = book.market && price(book.market);
  const first = book.available?.[0]?.price;
  const ask = book.available?.find(r => r.price != null)?.price, bid = book.competing?.find(r => r.price != null)?.price;
  const ownList = book.forced || (!book.stale && !(mk && first && Math.abs(first / mk - 1) > 0.25));
  return ownList && !(ask && bid && ask < bid);
}

// OCR'd item name -> GGG id. names: Map(id -> name) or [id, name] pairs (one id may have names in
// several languages), ideally only traded items. Exact match first, then a name that starts with
// the text (OCR dropped "Orb"), then up to 2 wrong letters. Accents are ignored: the OCR loses them.
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
export function resolveName(text, names) {
  if (!text) return null;
  const want = plain(text);
  const list = [...names].map(([id, name]) => [id, plain(name)]);
  const exact = list.find(([, n]) => n === want);
  if (exact) return exact[0];
  const prefixes = list.filter(([, n]) => n.startsWith(want + ' ')).sort((a, b) => a[1].length - b[1].length);
  // Names that differ only by a level ("Gema Espiritual Bruta (Nível 4)" / "(Nível 14)"): without
  // the level read, any pick would be a guess.
  if (prefixes.length > 1 && prefixes.every(([, n]) => LEVEL.test(n.slice(want.length + 1)))) return null;
  if (prefixes[0]) return prefixes[0][0];
  let best = null, bestD = 3;
  for (const [id, n] of list) {
    if (Math.abs(n.length - want.length) >= bestD) continue;
    const d = editDistance(n, want);
    if (d < bestD) [best, bestD] = [id, d];
  }
  if (best) return best;
  // A name cut off by its box ("Presságio da Exaltaç… / Maior") loses the cut word: the words read,
  // in order, inside exactly one item's name.
  const words = want.split(' ');
  if (words.length < 2) return null;
  const ids = new Set(list.filter(([, n]) => inOrder(words, n.split(' '))).map(([id]) => id));
  if (ids.size === 1) return [...ids][0];
  // A stray word from the item's icon ("III" on the Perfect orbs, read as "Alii"), and words out of
  // order: the item with the most words, all of them read, and at most 2 words read that are not its own.
  const read = new Set(words);
  let top = [], most = 2; // names of one word are left to the steps above
  for (const [id, n] of list) {
    const nw = n.split(' ');
    if (nw.length < most || words.length - nw.length > 2 || !nw.every(w => read.has(w))) continue;
    if (nw.length > most) [top, most] = [[], nw.length];
    top.push(id);
  }
  return new Set(top).size === 1 ? top[0] : null;
}

const LEVEL = /^\((nivel|level) \d+\)$/;

const inOrder = (words, name) => {
  let i = 0;
  for (const w of name) if (w === words[i]) i++;
  return i === words.length;
};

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
// Only the first row is the best order: when the OCR missed it, that side is null, never a deeper
// row (18/12: 10:1 read in row 4 stood in for the 4:1 on top).
export function quoteOf(read, item, currency) {
  const ask = read.available[0]?.price;
  const bid = read.competing[0]?.price;
  if (read.want === item && read.have === currency) return { bid: bid ?? null, ask: ask ?? null };
  if (read.want === currency && read.have === item) return { bid: ask ? 1 / ask : null, ask: bid ? 1 / bid : null };
  return null;
}

// With the market ratio covered (the order popup can sit over it), the GGG 24h median of the pair
// stands in: a first available price more than 2x away from it is another pair's list. Looser than
// the market check, as early-league prices move far in a day (Omen: book 1.18, median 0.89 on 15/12).
export const MEDIAN_SPREAD = 2;
export function staleByMedian(book, median) {
  // The first price read: short ratios ("7 : 1") are often missed, and an unread first row must
  // not wave the list through.
  const first = (book.available ?? []).find(r => r.price != null)?.price ?? (book.competing ?? []).find(r => r.price != null)?.price;
  return !!(median && first && (first > median * MEDIAN_SPREAD || first < median / MEDIAN_SPREAD));
}
