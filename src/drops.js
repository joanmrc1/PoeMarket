import { openDb, GAMES } from './db.js';
import { isSeasonLeague } from './games.js';

export const CONFIG = {
  windowHours: 6,
  minDropPct: 20,
  maxPriceDiv: 5,
  // shortcut: picked from the first ~5h of data (02/12/2026), revisit after a week
  minVolumeDiv: 1,
};

// Per-game overrides of CONFIG. PoE1 at 10%: asked by the user on 02/12/2026 for practical tests.
export const GAME_CONFIG = {
  poe1: { minDropPct: 10 },
};

export const configFor = game => ({ ...CONFIG, ...GAME_CONFIG[game] });

// Only price changes are stored, so a plain AVG would overweight short-lived values.
// Each reading counts for as long as it was the current price (time-weighted).
export function timeWeightedAvg(readings, startMs, nowMs) {
  let sum = 0;
  let span = 0;
  readings.forEach((r, i) => {
    const from = Math.max(Date.parse(r.ts), startMs);
    const to = i + 1 < readings.length ? Date.parse(readings[i + 1].ts) : nowMs;
    if (to > from) { sum += r.price_div * (to - from); span += to - from; }
  });
  return span ? sum / span : null;
}

// readings: rows of one league ordered by item_id, ts. Returns drops sorted by largest first.
export function findDrops(readings, now = new Date(), cfg = CONFIG) {
  const nowMs = now.getTime();
  const startMs = nowMs - cfg.windowHours * 3_600_000;
  const byItem = Map.groupBy(readings, r => r.item_id);
  const drops = [];
  for (const rows of byItem.values()) {
    const last = rows.at(-1);
    const avg = timeWeightedAvg(rows, startMs, nowMs);
    if (!avg || last.price_div > cfg.maxPriceDiv || !(last.volume_div >= cfg.minVolumeDiv)) continue;
    const dropPct = (1 - last.price_div / avg) * 100;
    if (dropPct >= cfg.minDropPct) drops.push({ ...last, avg_div: avg, drop_pct: dropPct });
  }
  return drops.sort((a, b) => b.drop_pct - a.drop_pct);
}

export function windowReadings(db, league, startIso, game = 'poe2') {
  // Rows inside the window, plus each item's last reading before it (its price at window start).
  return db.prepare(`
    SELECT * FROM prices p
    WHERE game = :game AND league = :league AND (ts >= :start OR ts = (
      SELECT MAX(ts) FROM prices WHERE game = p.game AND league = p.league AND item_id = p.item_id AND ts < :start))
    ORDER BY item_id, ts
  `).all({ game, league, start: startIso });
}

// Season leagues still being collected: last reading at most STALE_DAYS before the game's newest one.
// Measured against the newest reading, not the clock, so a stopped collector does not empty the list.
export const STALE_DAYS = 2;
export function leagues(db, game = 'poe2') {
  const rows = db.prepare('SELECT league, MAX(ts) AS last FROM prices WHERE game = ? GROUP BY league ORDER BY league').all(game);
  const newest = Math.max(...rows.map(r => Date.parse(r.last)));
  return rows.filter(r => isSeasonLeague(r.league) && newest - Date.parse(r.last) <= STALE_DAYS * 86_400_000).map(r => r.league);
}

// What `npm run drops` and the overlay show for one league.
export function currentDrops(db, league, now = new Date(), { game = 'poe2', cfg = configFor(game) } = {}) {
  const start = new Date(now - cfg.windowHours * 3_600_000).toISOString();
  const lastTs = db.prepare('SELECT MAX(ts) AS ts FROM prices WHERE game = ? AND league = ?').get(game, league).ts ?? null;
  return { game, league, lastTs, minDropPct: cfg.minDropPct, drops: findDrops(windowReadings(db, league, start, game), now, cfg) };
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/')}`) {
  const db = openDb();
  const now = new Date();
  for (const game of GAMES) for (const league of leagues(db, game)) {
    const { drops, minDropPct } = currentDrops(db, league, now, { game });
    console.log(`\n${game.toUpperCase()} ${league}: ${drops.length ? `${drops.length} queda(s) ≥${minDropPct}% vs média ${CONFIG.windowHours}h` : `nenhuma queda ≥${minDropPct}%`}`);
    if (drops.length) console.table(drops.map(d => ({
      item: d.item_name,
      tipo: d.type,
      'atual (div)': +d.price_div.toPrecision(3),
      'atual (chaos)': d.chaos_per_div ? +(d.price_div * d.chaos_per_div).toPrecision(3) : '-',
      'média 6h (div)': +d.avg_div.toPrecision(3),
      'queda %': +d.drop_pct.toFixed(1),
      'volume (div)': d.volume_div,
    })));
  }
}
