import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { collectOnce } from '../src/collector.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/currency-forbidden-rites.json', import.meta.url)));
const count = db => db.prepare('SELECT COUNT(*) AS n FROM prices').get().n;

test('first collection saves every line, second identical one saves nothing', async () => {
  const db = openDb(':memory:');
  const fetch = async () => structuredClone(fixture);
  const first = await collectOnce({ db, league: 'L', types: ['Currency'], fetch });
  assert.equal(first.saved, fixture.lines.length);
  const second = await collectOnce({ db, league: 'L', types: ['Currency'], fetch });
  assert.equal(second.saved, 0);
  assert.equal(count(db), fixture.lines.length);
});

test('only the item whose price changed is saved again', async () => {
  const db = openDb(':memory:');
  await collectOnce({ db, league: 'L', types: ['Currency'], fetch: async () => structuredClone(fixture) });
  const changed = structuredClone(fixture);
  changed.lines[0].primaryValue *= 0.5;
  const r = await collectOnce({ db, league: 'L', types: ['Currency'], fetch: async () => changed });
  assert.equal(r.saved, 1);
});

test('a failing type is reported and does not block the others', async () => {
  const db = openDb(':memory:');
  const fetch = async (_l, type) => {
    if (type === 'Runes') throw new Error('HTTP 500');
    return structuredClone(fixture);
  };
  const r = await collectOnce({ db, league: 'L', types: ['Currency', 'Runes'], fetch });
  assert.equal(r.saved, fixture.lines.length);
  assert.deepEqual(r.errors, ['Runes: HTTP 500']);
});

test('a type with no lines is reported as empty (poe.ninja answers 200 for unknown types)', async () => {
  const db = openDb(':memory:');
  const fetch = async (_l, type) => type === 'Renamed' ? { ...structuredClone(fixture), lines: [] } : structuredClone(fixture);
  const r = await collectOnce({ db, league: 'L', types: ['Currency', 'Renamed'], fetch });
  assert.deepEqual(r.empty, ['Renamed']);
  assert.deepEqual(r.errors, []);
});

test('chaos rate from Currency is stored on rows', async () => {
  const db = openDb(':memory:');
  await collectOnce({ db, league: 'L', types: ['Currency'], fetch: async () => structuredClone(fixture) });
  const row = db.prepare("SELECT chaos_per_div FROM prices LIMIT 1").get();
  assert.equal(row.chaos_per_div, fixture.core.rates.chaos);
});
