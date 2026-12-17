import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { insertCxRows } from '../src/ggg.js';
import { baseItemsToNames, fallbackName, saveNames, missingNames, missingAliases, namesOf, staticToAliases, itemsToAliases, saveAliases, aliasesOf, displayNames, translateEnglish } from '../src/names.js';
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

// /data/items has no ids: entries line up by position, but the Portuguese gem list lacks a few.
const items = (...groups) => ({ result: groups.map(([id, types]) => ({ id, entries: types.map(type => ({ type })) })) });

test('item lists of the same length are joined by position', () => {
  const names = new Map([['SoulCores/IdolHawk', 'Hawk Idol'], ['Expedition/Key', 'The Triskelion Reforged']]);
  const en = items(['currency', ['Hawk Idol', 'The Triskelion Reforged', 'Other']]);
  const pt = items(['currency', ['Ídolo do Falcão', 'O Triskelion Reforjado', 'Outro']]);
  assert.deepEqual([...itemsToAliases(en, pt, names)], [['SoulCores/IdolHawk', 'Ídolo do Falcão'], ['Expedition/Key', 'O Triskelion Reforjado']]);
});

test('lists of different length join only the lineage gems whose owner has as many names in both', () => {
  const names = new Map([['G/Zarokh1', "Zarokh's Refrain"], ['G/Zarokh2', "Zarokh's Revolt"], ['G/Uhtred1', "Uhtred's Augury"], ['G/Plain', 'Archmage'],
    ['G/Brutus', "Brutus' Brain"], ['G/Morrigan', "Mórrigan's Insight"]]);
  const en = items(['gem', ['Archmage', "Brutus' Brain", "Mórrigan's Insight", "Uhtred's Augury", "Uhtred's Omen", "Zarokh's Refrain", "Zarokh's Revolt"]]);
  // One Uhtred gem missing in Portuguese: which one is unknown, so neither is named.
  const pt = items(['gem', ['Arquimago', 'Cérebro de Brutus', 'Percepção de Mórrigan', 'Rito de Uhtred', 'Lamento de Zarokh', 'Revolta de Zarokh']]);
  assert.deepEqual(Object.fromEntries(itemsToAliases(en, pt, names)),
    { 'G/Brutus': 'Cérebro de Brutus', 'G/Morrigan': 'Percepção de Mórrigan', 'G/Zarokh1': 'Lamento de Zarokh', 'G/Zarokh2': 'Revolta de Zarokh' });
});

test('missing aliases counts traded ids without a name in that language', () => {
  const db = openDb(':memory:');
  const ts = '2026-12-05T10:00:00.000Z';
  insertCxRows(db, [{ game: 'poe2', hour_ts: ts, league: 'L', item_a: 'A', item_b: 'B', vol_a: 1, vol_b: 1,
    lo_a: 1, lo_b: 1, hi_a: 1, hi_b: 1, lo_stock_a: 1, lo_stock_b: 1, hi_stock_a: 1, hi_stock_b: 1 }]);
  assert.equal(missingAliases(db, 'poe2', ts, 'pt'), 2);
  saveAliases(db, 'poe2', 'pt', new Map([['A', 'Orbe A']]));
  assert.equal(missingAliases(db, 'poe2', ts, 'pt'), 1);
});
