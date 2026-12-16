import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seasonLeagues, seasonDay, collectOnce } from '../src/collector.js';
import { openDb } from '../src/db.js';

const leagues = JSON.parse(readFileSync(new URL('./fixtures/leagues.json', import.meta.url)));
const fixture = JSON.parse(readFileSync(new URL('./fixtures/currency-forbidden-rites.json', import.meta.url)));

test('season leagues drop Standard, Hardcore and HC variants', () => {
  assert.deepEqual(seasonLeagues(leagues), ['Forbidden Rites', 'Runes of Aldur']);
});

test('a new season league shows up as soon as poe.ninja lists it', () => {
  const next = [{ id: 'Next Season', name: 'Next Season' }, ...leagues, { id: 'SSF Next Season', name: 'x' }];
  assert.deepEqual(seasonLeagues(next), ['Next Season', 'Forbidden Rites', 'Runes of Aldur']);
});

// PoE2 1.0 league announced for 11/12/2026; the HC name follows the current "HC <league>" pattern.
test('the 11/12 league "Conquerors of Wraeclast" is collected, its HC version and permanent Early Access are not', () => {
  const next = [{ id: 'Conquerors of Wraeclast' }, { id: 'HC Conquerors of Wraeclast' }, { id: 'Standard' }, { id: 'Hardcore' }, { id: 'Early Access' }, { id: 'HC Early Access' }];
  assert.deepEqual(seasonLeagues(next), ['Conquerors of Wraeclast']);
});

test('season day counts from the first collected reading', () => {
  assert.equal(seasonDay(null, '2026-12-11T10:00:00Z'), 1);
  assert.equal(seasonDay('2026-12-11T10:00:00Z', '2026-12-12T09:59:59Z'), 1);
  assert.equal(seasonDay('2026-12-11T10:00:00Z', '2026-12-12T10:00:00Z'), 2);
});

test('rows are stored with season_day', async () => {
  const db = openDb(':memory:');
  await collectOnce({ db, league: 'L', types: ['Currency'], fetch: async () => structuredClone(fixture) });
  assert.equal(db.prepare('SELECT DISTINCT season_day AS d FROM prices').get().d, 1);
});
