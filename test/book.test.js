import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { locatePanel, parseBook, parseRatio, parseStock, resolveName, quoteOf, usableRead } from '../src/book.js';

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

test('a read whose best bid is above its best ask is not used', () => {

  const b = parseBook(div.passes.slice(1));
  // Same book with the first competing row read as "1 : 1030" (the ".", lost).
  const bad = { market: b.market, available: b.available, competing: [{ price: 1030 }, ...b.competing.slice(1)] };
  assert.equal(usableRead(bad), false); // best bid above best ask
});
