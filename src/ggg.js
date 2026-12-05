// Official GGG Currency Exchange API (public, no token): hourly digests per currency pair.
// GET https://web.poecdn.com/api/currency-exchange[/poe2]/<unix hour>  (no realm = PoE1 PC)
// -> { next_change_id: <hour + 3600>, markets: [{ league, market_id: "A|B", market_pair: [A, B],
//      volume_traded: {A, B}, lowest_stock, highest_stock, lowest_ratio, highest_ratio }] }
// A ratio {A: 168, B: 1} = 168 of A for 1 of B. The open hour answers 404, and GGG warns that
// repeated 4xx can get access restricted, so an hour is only asked once it has closed.
import { isSeasonLeague } from './games.js';

export const HOUR = 3600;
export const READY_DELAY = 300; // ask an hour 5 min after it closes
const BASE = 'https://web.poecdn.com/api/currency-exchange';
const HEADERS = { 'User-Agent': 'PoeMarket/0.1 (personal read-only price tool)' };

export const hourUrl = (game, id) => `${BASE}${game === 'poe2' ? '/poe2' : ''}/${id}`;

export async function fetchHour(game, id) {
  const res = await fetch(hourUrl(game, id), { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`GGG ${game} ${id}: HTTP ${res.status}`);
  return res.json();
}

const short = id => id.replace(/^Metadata\/Items\//, '');

// Season leagues only, and only pairs that traded in the hour (~1000 per game per hour).
export function marketsToRows(json, game, id) {
  const hour_ts = new Date(id * 1000).toISOString();
  return json.markets
    .filter(m => isSeasonLeague(m.league) && Object.values(m.volume_traded).some(v => v > 0))
    .map(m => {
      const [a, b] = m.market_pair;
      return {
        game, hour_ts, league: m.league, item_a: short(a), item_b: short(b),
        vol_a: m.volume_traded[a], vol_b: m.volume_traded[b],
        lo_a: m.lowest_ratio[a], lo_b: m.lowest_ratio[b],
        hi_a: m.highest_ratio[a], hi_b: m.highest_ratio[b],
        lo_stock_a: m.lowest_stock[a], lo_stock_b: m.lowest_stock[b],
        hi_stock_a: m.highest_stock[a], hi_stock_b: m.highest_stock[b],
      };
    });
}

export function insertCxRows(db, rows) {
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO cx_markets (game, hour_ts, league, item_a, item_b, vol_a, vol_b, lo_a, lo_b, hi_a, hi_b,
      lo_stock_a, lo_stock_b, hi_stock_a, hi_stock_b)
    VALUES (:game, :hour_ts, :league, :item_a, :item_b, :vol_a, :vol_b, :lo_a, :lo_b, :hi_a, :hi_b,
      :lo_stock_a, :lo_stock_b, :hi_stock_a, :hi_stock_b)
  `);
  db.exec('BEGIN');
  try {
    let saved = 0;
    for (const r of rows) saved += Number(stmt.run(r).changes);
    db.exec('COMMIT');
    return saved;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Fetches and saves the next closed hour of one game, then moves its cursor.
// First run starts at the last closed hour; older hours come from scripts/cx-backfill.js.
export async function collectCxHour({ db, game, now = Date.now() / 1000, fetch = fetchHour }) {
  const id = db.prepare('SELECT next_id FROM cx_cursor WHERE game = ?').get(game)?.next_id
    ?? Math.floor(now / HOUR) * HOUR - HOUR;
  if (now < id + HOUR + READY_DELAY) return { skipped: true, id };
  const json = await fetch(game, id);
  const saved = insertCxRows(db, marketsToRows(json, game, id));
  if (json.next_change_id > id) {
    db.prepare('INSERT INTO cx_cursor (game, next_id) VALUES (?, ?) ON CONFLICT (game) DO UPDATE SET next_id = excluded.next_id')
      .run(game, json.next_change_id);
  }
  return { id, saved };
}
