import { appendFileSync, mkdirSync } from 'node:fs';
import { fetchOverview, fetchLeagues } from './ninja.js';
import { openDb, lastPrices, insertPrices, firstSeen, GAMES } from './db.js';
import { isSeasonLeague } from './games.js';
import { collectCxHour } from './ggg.js';
import { fetchNames, saveNames, missingNames, missingAliases, namesOf, fetchAliases, saveAliases } from './names.js';

export const CONFIG = {
  intervalMs: 5 * 60 * 1000,
  // shortcut: poe.ninja has no type index; lists found by probing (PoE2 01/12/2026, PoE1 02/12/2026),
  // re-probe each season. Currency must stay first: its chaos/divine rate is used for every type.
  types: {
    poe2: ['Currency', 'Fragments', 'Runes', 'Essences', 'SoulCores', 'Idols', 'Ritual',
      'Expedition', 'Delirium', 'Breach', 'Abyss', 'UncutGems', 'LineageSupportGems', 'Verisium'],
    poe1: ['Currency', 'Fragment', 'Fossil', 'Resonator', 'Oil', 'Essence', 'DeliriumOrb', 'Omen',
      'Tattoo', 'Artifact', 'DivinationCard', 'Runegraft', 'AllflameEmber', 'Astrolabe'],
  },
};

// Every softcore trade league except the permanent one. All are collected, so a new
// season is captured from its first minute instead of waiting to win on volume.
export function seasonLeagues(leagues) {
  return leagues.map(l => l.id).filter(isSeasonLeague);
}

// Day 1 is the first day the league was collected (poe.ninja gives no start date).
export function seasonDay(firstTs, nowTs) {
  if (!firstTs) return 1;
  return Math.floor((Date.parse(nowTs) - Date.parse(firstTs)) / 86_400_000) + 1;
}

// PoE2 prices come in divine. PoE1 prices come in chaos, with rates.divine = divine per chaos.
export function divineFactor(overview) {
  const core = overview.core ?? {};
  if ((core.primary ?? 'divine') === 'divine') return { factor: 1, chaosPerDiv: core.rates?.chaos ?? null };
  const divPerChaos = core.rates?.divine;
  if (!(divPerChaos > 0)) throw new Error('sem cotação divine na resposta');
  return { factor: divPerChaos, chaosPerDiv: 1 / divPerChaos };
}

// Turns one overview response into rows that changed since the last saved reading.
export function changedRows(overview, { game = 'poe2', ts, league, type, chaosPerDiv, last, day = null }) {
  const { factor } = divineFactor(overview);
  const names = new Map(overview.items.map(i => [i.id, i.name]));
  return overview.lines
    .filter(l => typeof l.primaryValue === 'number')
    .map(l => ({ l, price_div: l.primaryValue * factor, volume_div: l.volumePrimaryValue == null ? null : l.volumePrimaryValue * factor }))
    .filter(({ l, price_div, volume_div }) => {
      const prev = last.get(l.id);
      return !prev || prev.price_div !== price_div || prev.volume_div !== volume_div;
    })
    .map(({ l, price_div, volume_div }) => ({
      game, ts, league, type,
      item_id: l.id,
      item_name: names.get(l.id) ?? l.id,
      price_div,
      volume_div,
      chaos_per_div: chaosPerDiv,
      season_day: day,
    }));
}

// One collection cycle. Returns { saved, errors, empty }; a failing type does not stop the others.
// An unknown type answers 200 with no lines, so empty types are reported: a renamed type shows up there.
export async function collectOnce({ db, game = 'poe2', league, types = CONFIG.types[game], fetch = fetchOverview }) {
  const ts = new Date().toISOString();
  const last = lastPrices(db, league, game);
  const day = seasonDay(firstSeen(db, league, game), ts);
  const rows = [];
  const errors = [];
  const empty = [];
  let chaosPerDiv = null;
  for (const type of types) {
    try {
      const overview = await fetch(league, type, game);
      // Currency comes first in CONFIG.types, so its chaos rate is used for every type.
      chaosPerDiv ??= divineFactor(overview).chaosPerDiv;
      if (!overview.lines?.length) empty.push(type);
      rows.push(...changedRows(overview, { game, ts, league, type, chaosPerDiv, last, day }));
    } catch (e) {
      errors.push(`${type}: ${e.message}`);
    }
  }
  insertPrices(db, rows);
  return { saved: rows.length, errors, empty };
}

function log(line) {
  const msg = `${new Date().toISOString()} ${line}`;
  console.log(msg);
  try {
    mkdirSync('logs', { recursive: true });
    appendFileSync('logs/collector.log', msg + '\n');
  } catch {} // a log write failure must never stop collection
}

const knownLeagues = Object.fromEntries(GAMES.map(g => [g, []])); // reused when the leagues call fails

// Log tag read by the overlay to show the last run: "[poe2:Forbidden Rites]".
export const logTag = (game, league) => `[${game}:${league}]`;

// GGG hourly digest: at most one closed hour per game per cycle. After an error, wait
// 30 min: GGG may restrict clients that keep getting 4xx.
const CX_RETRY_MS = 30 * 60 * 1000;
const cxRetryAt = {};
async function cxStep(db, game) {
  if (Date.now() < (cxRetryAt[game] ?? 0)) return;
  try {
    const r = await collectCxHour({ db, game });
    if (r.skipped) return;
    log(`CX [${game}] hour=${new Date(r.id * 1000).toISOString().slice(0, 13)}h saved=${r.saved}`);
    await namesStep(db, game, new Date((r.id - 24 * 3600) * 1000).toISOString());
  } catch (e) {
    cxRetryAt[game] = Date.now() + CX_RETRY_MS;
    log(`ERROR CX [${game}] ${e.message} (retry in 30 min)`);
  }
}

// Names for new ids (a new league brings new items): fetched only when some are missing, at most
// once a day per game. A failure is logged and never stops the price collection.
const NAMES_EVERY_MS = 24 * 3600 * 1000;
const namesTriedAt = {};
async function namesStep(db, game, since) {
  if (Date.now() - (namesTriedAt[game] ?? 0) < NAMES_EVERY_MS) return;
  const missing = missingNames(db, game, since);
  // Untranslated ids: a new item, or one the trade lists could not name yet (retried daily).
  const untranslated = missingAliases(db, game, since, 'pt');
  if (!missing && !untranslated) return;
  namesTriedAt[game] = Date.now();
  try {
    if (missing) {
      const names = await fetchNames(game);
      saveNames(db, game, names);
      log(`NAMES [${game}] ${names.size} names, ${missingNames(db, game, since)} of ${missing} ids still unnamed`);
    }
    // Portuguese names for F2 with the game in Portuguese, refreshed along with the English ones.
    const aliases = await fetchAliases(game, 'pt', namesOf(db, game));
    saveAliases(db, game, 'pt', aliases);
    log(`ALIASES [${game}] ${aliases.size} names in pt`);
  } catch (e) {
    log(`ERROR NAMES [${game}] ${e.message} (retry in 24h)`);
  }
}

async function cycle(db) {
  let ok = true;
  for (const game of GAMES) {
    try {
      const found = seasonLeagues(await fetchLeagues(game));
      if (found.join() !== knownLeagues[game].join()) log(`LEAGUES ${game}: ${found.join(', ')}`);
      knownLeagues[game] = found;
    } catch (e) {
      log(`ERROR leagues ${game}: ${e.message}${knownLeagues[game].length ? ' (using last known list)' : ''}`);
      ok = false;
    }
    await cxStep(db, game);
    for (const league of knownLeagues[game]) {
      const tag = logTag(game, league);
      try {
        const { saved, errors, empty } = await collectOnce({ db, game, league });
        log(`${errors.length ? 'PARTIAL' : 'OK'} ${tag} saved=${saved}${empty.length ? ` empty: ${empty.join(',')}` : ''}${errors.length ? ` errors: ${errors.join('; ')}` : ''}`);
        ok &&= errors.length === 0;
      } catch (e) {
        log(`ERROR ${tag} ${e.message}`);
        ok = false;
      }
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
