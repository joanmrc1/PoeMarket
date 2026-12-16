import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { insertCxRows } from '../src/ggg.js';
import { baseItemsToNames, fallbackName, saveNames, missingNames, namesOf, staticToAliases, saveAliases, aliasesOf, displayNames, translateEnglish } from '../src/names.js';
import { resolveName } from '../src/book.js';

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

test('Portuguese names come from the trade lists joined on their short id', () => {
  const en = { result: [{ entries: [{ id: 'omen-of-bartering', text: 'Omen of Bartering' }, { id: 'exalted', text: 'Exalted Orb' }, { id: 'other', text: 'Not Traded' }] }] };
  const pt = { result: [{ entries: [{ id: 'omen-of-bartering', text: 'Presságio da Negociação' }, { id: 'exalted', text: 'Orbe Exaltado' }] }] };
  const names = new Map([['Currency/OmenSellVendorRandomise', 'Omen of Bartering'], ['Currency/CurrencyAddModToRare', 'Exalted Orb']]);
  const aliases = staticToAliases(en, pt, names);
  assert.deepEqual([...aliases], [['Currency/OmenSellVendorRandomise', 'Presságio da Negociação'], ['Currency/CurrencyAddModToRare', 'Orbe Exaltado']]);
  const db = openDb(':memory:');
  saveAliases(db, 'poe2', 'pt', aliases);
  const match = [...names, ...aliasesOf(db, 'poe2')];
  assert.equal(resolveName('Presságio da Negociação', match), 'Currency/OmenSellVendorRandomise');
  assert.equal(resolveName('Pressagio da Negociacao', match), 'Currency/OmenSellVendorRandomise', 'accents lost by the OCR');
  assert.equal(resolveName('Exalted Orb', match), 'Currency/CurrencyAddModToRare', 'English still works');
});

test('names are shown in Portuguese where known, English otherwise', () => {
  const db = openDb(':memory:');
  saveNames(db, 'poe2', new Map([['omen', 'Omen of Bartering'], ['gem', "Styrn's Ferocity"]]));
  saveAliases(db, 'poe2', 'pt', new Map([['omen', 'Presságio da Negociação']]));
  const shown = displayNames(db, 'poe2');
  assert.equal(shown.get('omen'), 'Presságio da Negociação');
  assert.equal(shown.get('gem'), "Styrn's Ferocity");
  assert.equal(translateEnglish(db, 'poe2').get('omen of bartering'), 'Presságio da Negociação');
  assert.equal(translateEnglish(db, 'poe1').size, 0, 'other game');
});

test('ids sharing an English name all get its translation', () => {
  const en = { result: [{ entries: [{ id: 'expedition-logbook', text: 'Expedition Logbook' }] }] };
  const pt = { result: [{ entries: [{ id: 'expedition-logbook', text: 'Diário de Expedição' }] }] };
  const names = new Map([['Logbook1', 'Expedition Logbook'], ['Logbook5', 'Expedition Logbook']]);
  assert.deepEqual([...staticToAliases(en, pt, names).keys()], ['Logbook1', 'Logbook5']);
});
