// poe.ninja API, same shape for both games (undocumented stability; keep to 1 call per type per cycle).
// PoE2 prices come in divine; PoE1 prices come in chaos (core.primary = 'chaos', rates.divine = divine per chaos).
// leagues -> [{ id, name }]  (no start date is provided)
// exchange overview -> {
//   core:  { rates: { chaos: <chaos per divine>, exalted: ... }, primary: 'divine' },
//   items: [{ id, name, category }],
//   lines: [{ id, primaryValue: <price in divine>, volumePrimaryValue: <volume in divine>,
//             sparkline: { totalChange: <% over ~7d>, data: [...] } }]
// }
const BASE = 'https://poe.ninja';
const HEADERS = { 'User-Agent': 'PoeMarket/0.1 (personal price collector)' };

async function get(game, path) {
  const res = await fetch(`${BASE}/${game}/api/economy${path}`, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`poe.ninja ${game}${path}: HTTP ${res.status}`);
  return res.json();
}

export const fetchLeagues = (game = 'poe2') => get(game, '/leagues');

export const fetchOverview = (league, type = 'Currency', game = 'poe2') =>
  get(game, `/exchange/current/overview?league=${encodeURIComponent(league)}&type=${encodeURIComponent(type)}`);
