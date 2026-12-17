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

// Ids traded since `since` (ISO) that have no name in `lang` yet.
export function missingAliases(db, game, since, lang) {
  return db.prepare(`
    SELECT COUNT(*) AS n FROM (
      SELECT item_a AS id FROM cx_markets WHERE game = :game AND hour_ts >= :since
      UNION SELECT item_b FROM cx_markets WHERE game = :game AND hour_ts >= :since
    ) WHERE id NOT IN (SELECT gid FROM cx_aliases WHERE game = :game AND lang = :lang)
  `).get({ game, since, lang }).n;
}

export function namesOf(db, game) {
  return new Map(db.prepare('SELECT gid, name FROM cx_names WHERE game = ?').all(game).map(r => [r.gid, r.name]));
}

// Names in other game languages. RePoE is English only, but GGG's trade site lists the exchange's
// items in every language under the same short ids ("omen-of-bartering"): the English list ties a
// short id to the English name RePoE gave, the translated one to its name there.
const TRADE_STATIC = {
  poe2: host => `https://${host}/api/trade2/data/static`,
  poe1: host => `https://${host}/api/trade/data/static`,
};
const LANG_HOSTS = { en: 'www.pathofexile.com', pt: 'br.pathofexile.com' };

async function fetchStatic(game, lang) {
  const res = await fetch(TRADE_STATIC[game](LANG_HOSTS[lang]), { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`trade ${lang} ${game}: HTTP ${res.status}`);
  return res.json();
}

// { result: [{ entries: [{ id, text }] }] } in English and in `lang` -> Map gid -> translated name.
export function staticToAliases(en, other, names) {
  const entries = json => new Map(json.result.flatMap(g => g.entries).filter(e => e.text).map(e => [e.id, e.text]));
  // Several ids can share an English name ("Expedition Logbook", one per tier): all get the translation.
  const gidsOf = Map.groupBy([...names], ([, name]) => name.toLowerCase());
  const out = new Map();
  const translated = entries(other);
  for (const [id, text] of entries(en)) {
    if (!translated.has(id)) continue;
    for (const [gid] of gidsOf.get(text.toLowerCase()) ?? []) out.set(gid, translated.get(id));
  }
  return out;
}

// The trade item list (gems, idols, keys... that /data/static leaves out): { result: [{ id, entries: [{ type, text? }] }] }.
// It has no ids, but each language lists the entries in the same order. A category of the same length
// in both is joined by position; otherwise only lineage gems are, by their owner's name ("Zarokh's
// Refrain" / "Lamento de Zarokh"), when that owner has as many entries in both. Map gid -> translated name.
export function itemsToAliases(en, other, names) {
  const gidsOf = Map.groupBy([...names], ([, name]) => name.toLowerCase());
  const label = e => e.text ?? e.type;
  const words = s => s.split(/[\s:,]+/);
  const owner = s => s.match(/^(\S+?)'s? /)?.[1];
  const pairs = [];
  for (const group of en.result) {
    const a = group.entries.map(label), b = other.result.find(g => g.id === group.id)?.entries.map(label) ?? [];
    if (a.length === b.length) {
      a.forEach((name, i) => pairs.push([name, b[i]]));
      continue;
    }
    for (const [who, mine] of Map.groupBy(a.filter(owner), owner)) {
      const theirs = b.filter(s => words(s).includes(who));
      if (theirs.length === mine.length) mine.forEach((name, i) => pairs.push([name, theirs[i]]));
    }
  }
  const out = new Map();
  for (const [name, translated] of pairs) {
    for (const [gid] of gidsOf.get(name.toLowerCase()) ?? []) out.set(gid, translated);
  }
  return out;
}

const TRADE_ITEMS = {
  poe2: host => `https://${host}/api/trade2/data/items`,
  poe1: host => `https://${host}/api/trade/data/items`,
};
async function fetchItems(game, lang) {
  const res = await fetch(TRADE_ITEMS[game](LANG_HOSTS[lang]), { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`trade items ${lang} ${game}: HTTP ${res.status}`);
  return res.json();
}

// Translations from the static list, then the item list for what it lacks (the static list wins).
export async function fetchAliases(game, lang, names) {
  const [en, other, enItems, otherItems] = await Promise.all([
    fetchStatic(game, 'en'), fetchStatic(game, lang), fetchItems(game, 'en'), fetchItems(game, lang)]);
  return new Map([...itemsToAliases(enItems, otherItems, names), ...staticToAliases(en, other, names)]);
}

export function saveAliases(db, game, lang, aliases) {
  const stmt = db.prepare('INSERT OR REPLACE INTO cx_aliases (game, gid, lang, name) VALUES (?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    for (const [gid, name] of aliases) stmt.run(game, gid, lang, name);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// [[gid, name], ...] in every saved language: one id may appear more than once.
export const aliasesOf = (db, game) =>
  db.prepare('SELECT gid, name FROM cx_aliases WHERE game = ?').all(game).map(r => [r.gid, r.name]);

// Names to show: the `lang` name where one is known, else the English one. Map gid -> name.
export function displayNames(db, game, lang = 'pt') {
  const out = namesOf(db, game);
  for (const r of db.prepare('SELECT gid, name FROM cx_aliases WHERE game = ? AND lang = ?').all(game, lang)) out.set(r.gid, r.name);
  return out;
}

// English name -> `lang` name, for lists that only carry English names (poe.ninja's drops).
export function translateEnglish(db, game, lang = 'pt') {
  return new Map(db.prepare(`
    SELECT n.name AS en, a.name AS local FROM cx_names n JOIN cx_aliases a ON a.game = n.game AND a.gid = n.gid
    WHERE n.game = ? AND a.lang = ?`).all(game, lang).map(r => [r.en.toLowerCase(), r.local]));
}
