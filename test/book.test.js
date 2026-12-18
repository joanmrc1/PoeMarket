import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { locatePanel, parseBook, parseRatio, parseStock, resolveName, quoteOf, usableRead, staleByMedian, tableHeads, tableRows } from '../src/book.js';

// OCR output (src/ocr.ps1) of two in-game screenshots at 1920x1080, 07/12: the whole screen at 1x,
// then the panel's tables at 2x and 3x and its top at 2x. PowerShell writes a BOM.
const fixture = name => JSON.parse(readFileSync(new URL(`fixtures/book-${name}.json`, import.meta.url), 'utf8').replace(/^﻿/, ''));
const frac = fixture('frac'), div = fixture('div');
const prices = rows => rows.map(r => r.price && +r.price.toFixed(4));
const stocks = rows => rows.map(r => r.stock);

test('the panel is found from the whole-screen pass, with the regions to read closer', () => {
  const p = locatePanel(frac.passes[0].words);
  assert.ok(Math.abs(p.k - 1) < 0.02);
  const [table, , , top] = p.passes;
  // The table region holds both tables; the top region holds the item names.
  assert.ok(table[0] < 530 && table[0] + table[2] > 720 && table[1] < 300 && table[1] + table[3] > 660, `table ${table}`);
  assert.ok(top[0] < 300 && top[0] + top[2] > 900 && top[1] < 170 && top[1] + top[3] > 250, `top ${top}`);
  assert.equal(locatePanel([{ t: 'Ratio', x: 10, y: 10 }]), null);
});

test('ratio text as the OCR gives it', () => {
  assert.deepEqual(parseRatio('1: 99'), { want: 1, have: 99 });
  assert.deepEqual(parseRatio('1 • 110'), { want: 1, have: 110 });
  assert.deepEqual(parseRatio("1' : 79"), { want: 1, have: 79 });
  assert.deepEqual(parseRatio('i: 76'), { want: 1, have: 76 });
  assert.deepEqual(parseRatio('1,10'), { want: 1, have: 10 });
  assert.deepEqual(parseRatio('> 1 • 9.98'), { want: 1, have: 9.98 });
  assert.deepEqual(parseRatio('11 : 1'), { want: 11, have: 1 });
  assert.deepEqual(parseRatio('11.60', 'want'), { want: 1, have: 11.6 }); // "1 :" lost
  assert.equal(parseRatio('11.60'), null); // which side is 1 unknown
  assert.deepEqual(parseRatio(': 10.i4', 'want'), { want: 1, have: 10.14 }); // "1" lost, "1" read as "i"
  assert.equal(parseRatio('11 :', 'want'), null); // the number is on the 1 side: something else was lost
  assert.equal(parseRatio('1: 99 00'), null); // a stray number
  assert.equal(parseRatio('3 : 2'), null);
});

test('stock text: thousands with dots, look-alike letters, anything else unreadable', () => {
  assert.equal(parseStock('1.140'), 1140);
  assert.equal(parseStock('184.607'), 184607);
  assert.equal(parseStock('iS8'), 158);
  assert.equal(parseStock('2.63)'), null);
  assert.equal(parseStock('58hoo'), null);
  assert.equal(parseStock('1.40'), null);
});

test('Fracturing Orb for chaos: every price read is right, the missed ones are null', () => {
  const b = parseBook(frac.passes.slice(1));
  assert.equal(b.wantName, 'Fracturing Orb');
  assert.equal(b.haveName, 'Chaos');
  assert.deepEqual(b.market, { want: 1, have: 99 });
  // In game: 1:99 95 · 1:100 3 · 1:108 63 · 1:109 15 · 1:110 1
  assert.deepEqual(prices(b.available), [99, 100, 108, 109, 110]);
  assert.deepEqual(stocks(b.available), [95, null, 63, 15, null]); // "3" and "1" not read
  // In game: 1:95 950 · 1:79 158 · 1:76 1.140 · 1:73 7.300 · 1:53 53 · > 1:53 574
  assert.deepEqual(prices(b.competing), [95, 79, 76, null, 53, 53]); // 1:73 not read
  assert.deepEqual(stocks(b.competing), [950, 158, 1140, 7300, 53, 574]);
  assert.deepEqual(b.competing.map(r => r.rest), [false, false, false, false, false, true]);
});

test('Divine Orb for chaos: decimals and the lone "11.60" completed from the other rows', () => {
  const b = parseBook(div.passes.slice(1));
  assert.equal(b.wantName, 'Divine Orb');
  assert.deepEqual(b.market, { want: 1, have: 11.6 });
  // In game: 11.60 104 · 11.67 1.412 · 11.80 285 · 11.90 1.640 · 11.94 16 · < 11.94 37.177
  assert.deepEqual(prices(b.available), [11.6, 11.67, 11.8, 11.9, 11.94, 11.94]);
  assert.deepEqual(stocks(b.available), [104, 1412, 285, 1640, 16, 37177]);
  // In game: 11 1.397 · 10.42 4.344 · 10.01 2.632 · 10 58.100 · 9.98 449 · > 9.98 184.607
  assert.deepEqual(prices(b.competing), [11, 10.42, 10.01, 10, 9.98, 9.98]);
  // 2.632 read as 2.635 by one pass and unreadable in the other: the one misread left (0.1%).
  assert.deepEqual(stocks(b.competing), [1397, 4344, 2635, 58100, 449, 184607]);
});

test('two passes that disagree, or a price out of the book order, give null and an issue', () => {
  const words = (ratio, y = 329) => ({
    words: [
      { t: 'Ratio', x: 544, y: 306 }, { t: 'Stock', x: 630, y: 304 },
      { t: 'Ratio', x: 544, y: 501 }, { t: 'Stock', x: 630, y: 500 },
      { t: '1:', x: 548, y }, { t: ratio, x: 572, y },
      { t: '1:', x: 548, y: y + 23 }, { t: '90', x: 572, y: y + 23 }, // cheaper than row 1: misread
    ],
  });
  const b = parseBook([words('99'), words('98')]);
  assert.deepEqual(prices(b.available), [null, 90]);
  assert.ok(b.issues.some(i => /linha 1/.test(i)));
  const c = parseBook([words('99'), words('99')]);
  assert.deepEqual(prices(c.available), [99, null]); // 90 after 99 breaks the order
  assert.ok(c.issues.some(i => /fora de ordem/.test(i)));
});

test('names: exact, missing words, a couple of wrong letters', () => {
  const names = new Map([['c', 'Chaos Orb'], ['d', 'Divine Orb'], ['f', 'Fracturing Orb'], ['cs', 'Chaos Shard']]);
  assert.equal(resolveName('Divine Orb', names), 'd');
  assert.equal(resolveName('Chaos', names), 'c'); // the shortest name starting with it
  assert.equal(resolveName('Fracturlng 0rb', names), 'f');
  assert.equal(resolveName('Something Else', names), null);
});

test('quotes of "item in currency" from a read in either direction', () => {
  // Want divine, have chaos: buy div at 11.60 now, the best waiting buyer pays 11.
  const read = parseBook(div.passes.slice(1));
  const q = quoteOf({ ...read, want: 'div', have: 'c' }, 'div', 'c');
  assert.deepEqual([q.bid, q.ask], [11, 11.6]);
  // The mirror screen (want chaos, have divine) gives the same quote inverted.
  const mirror = {
    want: 'c', have: 'div',
    available: [{ price: 1 / 11 }, { price: 1 / 10 }], // "11 : 1": sellers of chaos = buyers of div at 11
    competing: [{ price: 1 / 11.6 }], // "11.60 : 1": others selling div at 11.60
  };
  const m = quoteOf(mirror, 'div', 'c');
  assert.ok(Math.abs(m.bid - 11) < 1e-9 && Math.abs(m.ask - 11.6) < 1e-9);
  assert.equal(quoteOf(mirror, 'div', 'ex'), null);
});

// 18/12 16:00: the bids 4:1, 5:1, 7:1 were missed and 10:1 (row 4) was read. A deeper row is not
// the best order: that side is null, and the Markets tab prices it from the GGG instead.
test('quoteOf: an unread first row is no quote for that side', () => {
  const read = { want: 'jaw', have: 'c', available: [{ price: null }, { price: 0.3704 }], competing: [{ price: null }, { price: 0.1 }] };
  assert.deepEqual(quoteOf(read, 'jaw', 'c'), { bid: null, ask: null });
  assert.deepEqual(quoteOf({ ...read, want: 'c', have: 'jaw' }, 'jaw', 'c'), { bid: null, ask: null });
});

// Same Divine/chaos panel later on (07/12, 13:41): the order popup sits ~50 px higher and its
// "AVAILABLE TRADES" title overlaps the names row. Read with the table at 2x, 3x and 4x.
test('popup higher on the panel: names still found, 2 of 3 passes decide a disputed value', () => {
  const high = fixture('div-high');
  const p = locatePanel(high.passes[0].words);
  const top = p.passes[3];
  assert.ok(top[1] < 225 && top[1] + top[3] > 250, `top ${top}`); // the names row, y ~234
  const b = parseBook(high.passes.slice(1));
  assert.equal(b.wantName, 'Divine Orb');
  assert.equal(b.haveName, 'Chaos Orb');
  assert.deepEqual(prices(b.available), [11.5, 11.6, 11.67, 11.8, 11.9, 11.9]);
  assert.deepEqual(stocks(b.available), [90, 1184, 1412, 315, 1640, 36201]);
  assert.deepEqual(prices(b.competing), [10.14, 10.14, 10.01, 10, 9.98, 9.98]);
  assert.deepEqual(stocks(b.competing), [3763, 375, 2632, 55930, 449, 184806]); // "379" at 2x outvoted
});

// Preserved Cranium for chaos (07/12, 14:14): the names and market ratio (1 : 230) already
// changed, the order list still showed the reversed pair (151 : 1 ...).
test('an order list left over from the previous pair is flagged, and such reads are not used', () => {
  const b = parseBook(fixture('stale').passes.slice(1));
  assert.equal(b.wantName, 'Preserved Cranium');
  assert.deepEqual(b.market, { want: 1, have: 230 });
  assert.equal(b.stale, true);
  assert.equal(usableRead(b), false);
  // A read saved before the flag existed is checked again from its numbers.
  const { stale, ...old } = b;
  assert.equal(usableRead(old), false);
  assert.equal(usableRead(parseBook(fixture('div-high').passes.slice(1))), true);
});

// Maraketh Key for chaos (17/12), market ratio covered: available "1 : 8", "1 : 52", competing
// "1 : 49", "1 : 48". The 8 crosses the competing side while the row under it does not: misread.
test('a first row that crosses the other table, when the row under it does not, is dropped', () => {
  const book = (av, cp) => [{
    words: [
      { t: 'Ratio', x: 544, y: 306 }, { t: 'Stock', x: 630, y: 304 },
      { t: 'Ratio', x: 544, y: 501 }, { t: 'Stock', x: 630, y: 500 },
      ...av.flatMap((p, i) => [{ t: '1:', x: 548, y: 329 + 23 * i }, { t: p, x: 572, y: 329 + 23 * i }]),
      ...cp.flatMap((p, i) => [{ t: '1:', x: 548, y: 524 + 23 * i }, { t: p, x: 572, y: 524 + 23 * i }]),
    ],
  }];
  const a = parseBook(book(['8', '52'], ['49', '48']));
  assert.deepEqual(prices(a.available), [null, 52]);
  assert.deepEqual(prices(a.competing), [49, 48]);
  assert.ok(a.issues.some(i => /available linha 1/.test(i)));
  assert.equal(usableRead({ ...a, forced: true }), true);
  const c = parseBook(book(['50', '52'], ['90', '48'])); // competing side's turn
  assert.deepEqual(prices(c.available), [50, 52]);
  assert.deepEqual(prices(c.competing), [null, 48]);
  const both = parseBook(book(['8', '9'], ['49', '48'])); // no row to tell which side is wrong
  assert.deepEqual(prices(both.available), [8, 9]);
  assert.equal(usableRead(both), false);
});

test('a read the player confirmed is not the previous pair is used, flag or no flag', () => {
  const { stale, ...b } = parseBook(fixture('stale').passes.slice(1));
  assert.equal(usableRead({ ...b, forced: true }), true);
});

test('a read whose best bid is above its best ask is not used', () => {

  const b = parseBook(div.passes.slice(1));
  // Same book with the first competing row read as "1 : 1030" (the ".", lost).
  const bad = { market: b.market, available: b.available, competing: [{ price: 1030 }, ...b.competing.slice(1)] };
  assert.equal(usableRead(bad), false); // best bid above best ask
});

// Portuguese client (15/12, Presságio da Exaltação Maior / Orbe do Caos): "Taxa" / "Estoque" headers,
// "EU QUERO" read as one word ("EWQUER"), a want name on two lines, and the order popup so high it
// covers the market ratio, with the names ~30 px below its title.
test('Portuguese panel: headers, labels and a wrapped name, market ratio covered', () => {
  const pt = fixture('pt');
  const p = locatePanel(pt.passes[0].words);
  assert.ok(p, 'panel found by Taxa / Estoque');
  const top = p.passes[3];
  assert.ok(top[1] < 190 && top[1] + top[3] > 255, `top ${top}`); // labels y ~190, names y 224-244
  const b = parseBook(pt.passes.slice(1));
  assert.equal(b.wantName, 'Presságio da Exaltação Maior');
  assert.equal(b.haveName, 'Orbe do Caos');
  assert.equal(b.market, null);
  assert.deepEqual(prices(b.available), [1.18, 1.2, 1.5, 1.54, 1.67, 1.67]);
  assert.deepEqual(stocks(b.available), [17, 15, 66, 26, 30, 827]);
  // "1 : 1.10", "1 : 1" (unread), then the other side: "1.25 : 1" (OCR "i.25 • 1")... Row 1 was read
  // only as "1.10", right where the table crosses 1: 1 : 1.10 and 1.10 : 1 both fit the book's
  // order, so it stays unread (one side for the whole book got it right by luck). Row 6 "> 1.33 :"
  // has its ":" after the number: 1.33 : 1.
  assert.deepEqual(b.competing.map(r => r.price && +r.price.toFixed(3)), [null, null, 0.8, 0.787, 0.752, 0.752]);
  assert.deepEqual(b.issues, []);
});

test('without the market ratio, a list far from the GGG median is another pair\'s', () => {
  const book = { available: [{ price: 1.18 }] };
  assert.equal(staleByMedian(book, 0.89), false); // +32%: early-league prices move
  assert.equal(staleByMedian(book, 8.3), true); // Omen of Bartering's price in ex: not this pair
  assert.equal(staleByMedian(book, null), false);
});

test('ratio with the leading 1 read as "i" before the decimal point', () => {
  assert.deepEqual(parseRatio('i.25 • 1'), { want: 1.25, have: 1 });
});

// The same pair flipped (15/12, 23:39): "Orbe Exaltado" wanted, the Omen's name cut off by its box
// ("Presságio da Exaltaç… / Maior") and read "Presságio da Maior". Short ratios ("7 : 1") unread.
test('a name cut off by its box is found from the words read, if only one item has them', () => {
  const b = parseBook(fixture('pt-flipped').passes.slice(1));
  assert.equal(b.wantName, 'Orbe Exaltado');
  assert.equal(b.haveName, 'Presságio da Maior');
  const names = [['omen', 'Omen of Greater Exaltation'], ['omen', 'Presságio da Exaltação Maior'],
    ['omen2', 'Presságio da Exaltação'], ['ex', 'Orbe Exaltado']];
  assert.equal(resolveName(b.haveName, names), 'omen');
  assert.equal(resolveName('da Exaltação', names), null, 'more than one item has these words');
  // "7 : 1" and "8 : 1": only the black-on-white pass reads them. "6 : 1", "10 : 1", "12 : 1" stay unread.
  assert.deepEqual(prices(b.available), [0.1429, 0.1538, 0.1639, null, 0.1818, 0.1818]);
  assert.deepEqual(prices(b.competing), [0.125, 0.1111, null, 0.0883, null, 0.0833]);
});

test('the median check uses the first price read, not an unread first row', () => {
  // Read 02:39:59 on 15/12: names already the Omen's, the list still the flipped pair's (~0.15).
  const book = { available: [{ price: null }, { price: 1 / 6.5 }] };
  assert.equal(staleByMedian(book, 8.3), true);
});

// Short ratios (15/12, 23:38: Presságio da Exaltação Maior / Orbe Exaltado): "1 : 8", "1 : 9", "1 : 6"
// are skipped by the plain passes; the black-on-white one (mode inv2, the last pass) reads them.
test('short ratios are read by the black-on-white pass', () => {
  const short = fixture('pt-short');
  const p = locatePanel(short.passes[0].words);
  assert.deepEqual(p.passes[4].slice(4), [2, 'inv2']);
  const plain = parseBook(short.passes.slice(1, 5));
  assert.equal(plain.available[0].price, null, 'plain passes miss "1 : 8"');
  const b = parseBook(short.passes.slice(1));
  assert.deepEqual(prices(b.available), [8, 9, 10, 11.33, 12, 12]);
  assert.deepEqual(prices(b.competing), [7.5, 6.5, 6.1, 6, 5.5, 5.5]);
  assert.deepEqual(stocks(b.competing), [60, 39, 61, 1074, 55, 421]);
  assert.deepEqual(b.issues, []);
});

// A lone digit ("4 : 1"): on 18/12 the bids 4:1, 5:1, 7:1 of Mandíbula Conservada were missed and a
// 10:1 deeper down stood in for them. That print was lost, so this one is the 16:03 print (Verísio /
// Orbe do Caos) with its first three bids rewritten as "4 : 1", "5 : 1", "7 : 1" from the game's own
// glyphs (only the ratio cells changed). Passes: screen, then 2x, 3x, 4x, top, inv2, inv3, inv2.5x4.
test('one-digit ratios: the harder black-on-white passes read them', () => {
  const f = fixture('short-bids');
  const p = locatePanel(f.passes[0].words);
  assert.deepEqual(p.passes.slice(4).map(q => q.slice(4)), [[2, 'inv2'], [2, 'inv3'], [2.5, 'inv4']]);
  // Without them, "7 : 1" is not read.
  assert.equal(parseBook(f.passes.slice(1, 6)).competing[2].price, null);
  const b = parseBook(f.passes.slice(1));
  assert.deepEqual(prices(b.competing), [0.25, 0.2, 0.1429, 0.0019, 0.0018, 0.0018]);
  assert.deepEqual(stocks(b.competing), [6, 10, 6, 12, 50, 1568]);
  assert.deepEqual(prices(b.available), [0.0022, 0.0023, 0.0023, 0.0023, 0.0023, 0.0023]);
});

// Real print, 18/12 16:25 (Orbe Real / Orbe Exaltado): the offers are "1 : 1.22" (above 1 ex) and
// the bids "1.20 : 1" (below it), so a lone "1.25" in the offers is 1 : 1.25. With one side for the
// whole book, the bids outvoted the offers, the lone reads became 1.25 : 1 and tied row 3 out.
// Row 1 ("1 : 1") is read by no pass.
test('the side that is 1 is decided per table', () => {
  const b = parseBook(fixture('regal').passes.slice(1));
  assert.deepEqual(prices(b.available).slice(1), [1.22, 1.25, 1.3, 1.32, 1.32]);
  assert.deepEqual(prices(b.competing), [0.8333, 0.8, 0.7519, 0.7143, 0.6993, 0.6993]);
  assert.ok(!b.issues.some(i => /linha 3/.test(i)), b.issues.join('; '));
});

// The black-on-white passes often lose a header ("Estoque" read as "SCO tte"): their rows still
// count, placed by the headers of a pass over the same region.
test('a pass that missed a header uses the headers of another pass of the same region', () => {
  const f = fixture('short-bids');
  const inv = f.passes.slice(5).filter(q => !tableHeads(q.words));
  assert.ok(inv.length > 0, 'some black-on-white pass lost a header');
  assert.deepEqual(tableRows(inv[0].words), []);
  const heads = tableHeads(f.passes[1].words);
  assert.ok(tableRows(inv[0].words, heads).some(r => r.table === 'competing' && parseRatio(r.ratioText, 'have')));
});

// Uncut gems carry their level in the name, on a second line: "Gema Espiritual Bruta / (Nível 14)" (17/12).
const topWords = wantWords => [{
  words: [
    { t: 'QUERO', x: 125, y: 120 }, { t: 'TENHO', x: 625, y: 120 },
    ...wantWords, { t: '1', x: 293, y: 156 }, // the amount box next to the name
    { t: 'Orbe', x: 598, y: 156 }, { t: 'Exaltado', x: 640, y: 156 },
  ],
}];

test('a gem name keeps its level, read on the line under the name', () => {
  const b = parseBook(topWords([
    { t: 'Gema', x: 76, y: 148 }, { t: 'Espiritual', x: 122, y: 146 }, { t: 'Bruta', x: 198, y: 148 },
    { t: '(Nível', x: 76, y: 166 }, { t: '14)', x: 124, y: 166 },
  ]));
  assert.equal(b.wantName, 'Gema Espiritual Bruta (Nível 14)');
  assert.equal(b.haveName, 'Orbe Exaltado');
});

test('a gem name without its level matches no level at all, rather than the shortest one', () => {
  const names = [['g4', 'Gema Espiritual Bruta (Nível 4)'], ['g14', 'Gema Espiritual Bruta (Nível 14)']];
  assert.equal(resolveName('Gema Espiritual Bruta (Nível 14)', names), 'g14');
  assert.equal(resolveName('Gema Espiritual Bruta (Nivel 14', names), 'g14', 'closing parenthesis lost');
  assert.equal(resolveName('Gema Espiritual Bruta', names), null);
});

// The Perfect Chaos Orb's icon has "III" on it, read as a word, and the words came out of order (17/12).
test('a name with a stray word from the icon, words out of order, still matches the item with all its words', () => {
  const names = [['c', 'Orbe do Caos'], ['pc', 'Orbe do Caos Perfeito'], ['ex', 'Orbe Exaltado'], ['pex', 'Orbe Exaltado Perfeito']];
  assert.equal(resolveName('Orbe do Perfeito Alii Caos', names), 'pc');
  assert.equal(resolveName('Alii Orbe do Caos Perfeito', names), 'pc');
  assert.equal(resolveName('Ill Orbe do Caos', names), 'c');
});
