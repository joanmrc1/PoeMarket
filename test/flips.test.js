import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { saveFlip, listFlips, deleteFlip, dayTotalDiv } from '../src/flips.js';

const rates = { divine: 1, exalted: 466, chaos: 466 / 28 };
const catalyst = {
  game: 'poe2', league: 'Dawn', item: { id: 'Currency/Catalyst', name: 'Catalisador' },
  buy: { amount: 140, currency: 'exalted', qty: 1 }, sell: { amount: 6.25, currency: 'chaos', qty: 1 },
};

test('saveFlip stores the flip on screen with its margin and profit', () => {
  const db = openDb(':memory:');
  const row = saveFlip(db, catalyst, rates, new Date('2026-12-16T14:32:00Z'));
  assert.equal(row.item_name, 'Catalisador');
  assert.equal(row.buy_amount, 140);
  assert.equal(row.sell_currency, 'chaos');
  assert.ok(Math.abs(row.margin - 0.25) < 1e-9);
  assert.ok(Math.abs(row.profit_buy - 35) < 1e-9); // 25% of 140 ex
  const [listed] = listFlips(db, 'poe2', 'Dawn');
  assert.deepEqual(listed, row);
});

test('saveFlip without an item keeps the item empty', () => {
  const db = openDb(':memory:');
  const row = saveFlip(db, { ...catalyst, item: null }, rates);
  assert.equal(row.item_id, null);
  assert.equal(row.item_name, null);
});

test('saveFlip refuses an incomplete flip', () => {
  const db = openDb(':memory:');
  assert.throws(() => saveFlip(db, { ...catalyst, sell: { amount: 0, currency: 'chaos', qty: 1 } }, rates), /preencha/i);
});

test('listFlips is newest first and only for that game and league', () => {
  const db = openDb(':memory:');
  saveFlip(db, catalyst, rates, new Date('2026-12-16T10:00:00Z'));
  saveFlip(db, catalyst, rates, new Date('2026-12-16T12:00:00Z'));
  saveFlip(db, { ...catalyst, league: 'Standard' }, rates);
  const list = listFlips(db, 'poe2', 'Dawn');
  assert.equal(list.length, 2);
  assert.equal(list[0].ts, '2026-12-16T12:00:00.000Z');
});

test('deleteFlip removes one record', () => {
  const db = openDb(':memory:');
  const a = saveFlip(db, catalyst, rates);
  saveFlip(db, catalyst, rates);
  deleteFlip(db, a.id);
  assert.equal(listFlips(db, 'poe2', 'Dawn').length, 1);
});

test('dayTotalDiv sums the profit since the start of the day', () => {
  const db = openDb(':memory:');
  saveFlip(db, catalyst, rates, new Date('2026-12-15T23:00:00Z'));
  const b = saveFlip(db, catalyst, rates, new Date('2026-12-16T09:00:00Z'));
  const c = saveFlip(db, catalyst, rates, new Date('2026-12-16T11:00:00Z'));
  const total = dayTotalDiv(db, 'poe2', 'Dawn', new Date('2026-12-16T00:00:00Z'));
  assert.ok(Math.abs(total - (b.profit_div + c.profit_div)) < 1e-12);
});

test('saveFlip keeps the conversion back and counts it in the profit', () => {
  const db = openDb(':memory:');
  const row = saveFlip(db, { ...catalyst, buy: { amount: 6.25, currency: 'chaos', qty: 1 }, sell: { amount: 175, currency: 'exalted', qty: 1 },
    back: { give: 175, get: 6.5 } }, rates);
  assert.equal(row.back_give, 175);
  assert.equal(row.back_get, 6.5);
  assert.ok(Math.abs(row.profit_buy - 0.25) < 1e-9);
  assert.equal(saveFlip(db, catalyst, rates).back_give, null);
});

test('an existing flip_log gets the conversion-back columns', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'poemarket-')), 'old.db');
  const old = openDb(file);
  old.exec('ALTER TABLE flip_log DROP COLUMN back_give; ALTER TABLE flip_log DROP COLUMN back_get');
  old.close();
  const db = openDb(file);
  const cols = db.prepare('PRAGMA table_info(flip_log)').all().map(c => c.name);
  db.close();
  assert.ok(cols.includes('back_give') && cols.includes('back_get'));
});
