import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { insertCxRows } from '../src/ggg.js';
import { baseItemsToNames, fallbackName, saveNames, missingNames, namesOf } from '../src/names.js';

test('RePoE base items become short id -> name, skipping nameless entries', () => {
  const names = baseItemsToNames({
    'Metadata/Items/Currency/CurrencyRerollRare': { name: 'Chaos Orb' },
    'Metadata/Items/Currency/StackableCurrency': { name: '' },
  });
  assert.deepEqual([...names], [['Currency/CurrencyRerollRare', 'Chaos Orb']]);
});

test('an unknown id still reads as words', () => {
  assert.equal(fallbackName('Currency/CurrencyRerollRare2'), 'Currency Reroll Rare 2');
});

test('missing names counts traded ids without a name, and saving fills them', () => {
  const db = openDb(':memory:');
  const ts = '2026-12-05T10:00:00.000Z';
  insertCxRows(db, [{ game: 'poe2', hour_ts: ts, league: 'L', item_a: 'A', item_b: 'B', vol_a: 1, vol_b: 1,
    lo_a: 1, lo_b: 1, hi_a: 1, hi_b: 1, lo_stock_a: 1, lo_stock_b: 1, hi_stock_a: 1, hi_stock_b: 1 }]);
  assert.equal(missingNames(db, 'poe2', ts), 2);
  saveNames(db, 'poe2', new Map([['A', 'Orb A']]));
  assert.equal(missingNames(db, 'poe2', ts), 1);
  assert.equal(missingNames(db, 'poe1', ts), 0, 'other game');
  assert.deepEqual([...namesOf(db, 'poe2')], [['A', 'Orb A']]);
});
