// Readable names for the GGG Currency Exchange ids. The API only gives metadata ids
// ("Currency/CurrencyRerollRare"); RePoE publishes the game's base item list with names.
// Checked 05/12/2026: it named 100% of the traded ids in both games.
const URLS = {
  poe2: 'https://repoe-fork.github.io/poe2/base_items.min.json',
  poe1: 'https://repoe-fork.github.io/base_items.min.json',
};
const HEADERS = { 'User-Agent': 'PoeMarket/0.1 (personal read-only price tool)' };
const PREFIX = 'Metadata/Items/';

// "Currency/CurrencyRerollRare" -> "Currency Reroll Rare": used until a real name is known.
export const fallbackName = id => id.split('/').pop().replace(/([a-z])([A-Z0-9])/g, '$1 $2');

export async function fetchNames(game) {
  const res = await fetch(URLS[game], { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`RePoE ${game}: HTTP ${res.status}`);
  return baseItemsToNames(await res.json());
}

export function baseItemsToNames(json) {
  return new Map(Object.entries(json)
    .filter(([id, item]) => id.startsWith(PREFIX) && item.name)
    .map(([id, item]) => [id.slice(PREFIX.length), item.name]));
}

export function saveNames(db, game, names) {
  const stmt = db.prepare('INSERT OR REPLACE INTO cx_names (game, gid, name) VALUES (?, ?, ?)');
  db.exec('BEGIN');
  try {
    for (const [gid, name] of names) stmt.run(game, gid, name);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Ids traded since `since` (ISO) that have no name yet.
export function missingNames(db, game, since) {
  return db.prepare(`
    SELECT COUNT(*) AS n FROM (
      SELECT item_a AS id FROM cx_markets WHERE game = :game AND hour_ts >= :since
      UNION SELECT item_b FROM cx_markets WHERE game = :game AND hour_ts >= :since
    ) WHERE id NOT IN (SELECT gid FROM cx_names WHERE game = :game)
  `).get({ game, since }).n;
}

export function namesOf(db, game) {
  return new Map(db.prepare('SELECT gid, name FROM cx_names WHERE game = ?').all(game).map(r => [r.gid, r.name]));
}
