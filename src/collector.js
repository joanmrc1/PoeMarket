import { appendFileSync, mkdirSync } from 'node:fs';
import { fetchOverview } from './ninja.js';
import { openDb, lastPrices, insertPrices } from './db.js';

export const CONFIG = {
  intervalMs: 5 * 60 * 1000,
  league: 'Forbidden Rites', // shortcut: fixed league, T4 picks it automatically
  // shortcut: poe.ninja has no type index; list found by probing on 01/12/2026, re-probe each season
  types: ['Currency', 'Fragments', 'Runes', 'Essences', 'SoulCores', 'Idols', 'Ritual',
    'Expedition', 'Delirium', 'Breach', 'Abyss', 'UncutGems', 'LineageSupportGems', 'Verisium'],
};

// Turns one overview response into rows that changed since the last saved reading.
export function changedRows(overview, { ts, league, type, chaosPerDiv, last }) {
  const names = new Map(overview.items.map(i => [i.id, i.name]));
  return overview.lines
    .filter(l => typeof l.primaryValue === 'number')
    .filter(l => {
      const prev = last.get(l.id);
      return !prev || prev.price_div !== l.primaryValue || prev.volume_div !== (l.volumePrimaryValue ?? null);
    })
    .map(l => ({
      ts, league, type,
      item_id: l.id,
      item_name: names.get(l.id) ?? l.id,
      price_div: l.primaryValue,
      volume_div: l.volumePrimaryValue ?? null,
      chaos_per_div: chaosPerDiv,
    }));
}

// One collection cycle. Returns { saved, errors }; a failing type does not stop the others.
export async function collectOnce({ db, league = CONFIG.league, types = CONFIG.types, fetch = fetchOverview }) {
  const ts = new Date().toISOString();
  const last = lastPrices(db, league);
  const rows = [];
  const errors = [];
  let chaosPerDiv = null;
  for (const type of types) {
    try {
      const overview = await fetch(league, type);
      // Currency comes first in CONFIG.types, so its chaos rate is used for every type.
      chaosPerDiv ??= overview.core?.rates?.chaos ?? null;
      rows.push(...changedRows(overview, { ts, league, type, chaosPerDiv, last }));
    } catch (e) {
      errors.push(`${type}: ${e.message}`);
    }
  }
  insertPrices(db, rows);
  return { saved: rows.length, errors };
}

function log(line) {
  const msg = `${new Date().toISOString()} ${line}`;
  console.log(msg);
  try {
    mkdirSync('logs', { recursive: true });
    appendFileSync('logs/collector.log', msg + '\n');
  } catch {} // a log write failure must never stop collection
}

async function cycle(db) {
  try {
    const { saved, errors } = await collectOnce({ db });
    log(`${errors.length ? 'PARTIAL' : 'OK'} saved=${saved}${errors.length ? ` errors: ${errors.join('; ')}` : ''}`);
    return errors.length === 0;
  } catch (e) {
    log(`ERROR ${e.message}`);
    return false;
  }
}

const mode = process.argv[2];
if (mode === 'once') {
  if (!(await cycle(openDb()))) process.exitCode = 1;
} else if (mode === 'loop') {
  const db = openDb();
  log(`START interval=${CONFIG.intervalMs / 1000}s league=${CONFIG.league}`);
  // setTimeout after each cycle (not setInterval) so a slow cycle never overlaps the next.
  const run = async () => { await cycle(db); setTimeout(run, CONFIG.intervalMs); };
  run();
}
