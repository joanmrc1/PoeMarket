import { appendFileSync, mkdirSync } from 'node:fs';
import { fetchOverview, fetchLeagues } from './ninja.js';
import { openDb, lastPrices, insertPrices, firstSeen } from './db.js';

export const CONFIG = {
  intervalMs: 5 * 60 * 1000,
  // shortcut: poe.ninja has no type index; list found by probing on 01/12/2026, re-probe each season
  types: ['Currency', 'Fragments', 'Runes', 'Essences', 'SoulCores', 'Idols', 'Ritual',
    'Expedition', 'Delirium', 'Breach', 'Abyss', 'UncutGems', 'LineageSupportGems', 'Verisium'],
};

// Every softcore trade league except the permanent one. All are collected, so a new
// season is captured from its first minute instead of waiting to win on volume.
export function seasonLeagues(leagues) {
  return leagues.map(l => l.id).filter(id => !/^(Standard|Hardcore)$|^HC |SSF|Ruthless/i.test(id));
}

// Day 1 is the first day the league was collected (poe.ninja gives no start date).
export function seasonDay(firstTs, nowTs) {
  if (!firstTs) return 1;
  return Math.floor((Date.parse(nowTs) - Date.parse(firstTs)) / 86_400_000) + 1;
}

// Turns one overview response into rows that changed since the last saved reading.
export function changedRows(overview, { ts, league, type, chaosPerDiv, last, day = null }) {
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
      season_day: day,
    }));
}

// One collection cycle. Returns { saved, errors }; a failing type does not stop the others.
export async function collectOnce({ db, league, types = CONFIG.types, fetch = fetchOverview }) {
  const ts = new Date().toISOString();
  const last = lastPrices(db, league);
  const day = seasonDay(firstSeen(db, league), ts);
  const rows = [];
  const errors = [];
  let chaosPerDiv = null;
  for (const type of types) {
    try {
      const overview = await fetch(league, type);
      // Currency comes first in CONFIG.types, so its chaos rate is used for every type.
      chaosPerDiv ??= overview.core?.rates?.chaos ?? null;
      rows.push(...changedRows(overview, { ts, league, type, chaosPerDiv, last, day }));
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

let leagues = []; // last known list, reused when the leagues call fails

async function cycle(db) {
  let ok = true;
  try {
    const found = seasonLeagues(await fetchLeagues());
    if (found.join() !== leagues.join()) log(`LEAGUES ${found.join(', ')}`);
    leagues = found;
  } catch (e) {
    log(`ERROR leagues: ${e.message}${leagues.length ? ' (using last known list)' : ''}`);
    ok = false;
  }
  for (const league of leagues) {
    try {
      const { saved, errors } = await collectOnce({ db, league });
      log(`${errors.length ? 'PARTIAL' : 'OK'} [${league}] saved=${saved}${errors.length ? ` errors: ${errors.join('; ')}` : ''}`);
      ok &&= errors.length === 0;
    } catch (e) {
      log(`ERROR [${league}] ${e.message}`);
      ok = false;
    }
  }
  return ok;
}

const mode = process.argv[2];
if (mode === 'once') {
  if (!(await cycle(openDb()))) process.exitCode = 1;
} else if (mode === 'loop') {
  const db = openDb();
  log(`START interval=${CONFIG.intervalMs / 1000}s`);
  // setTimeout after each cycle (not setInterval) so a slow cycle never overlaps the next.
  const run = async () => { await cycle(db); setTimeout(run, CONFIG.intervalMs); };
  run();
}
