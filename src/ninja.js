// poe.ninja PoE2 API (undocumented stability; keep to 1 call per type per cycle).
// leagues -> [{ id, name }]  (no start date is provided)
// exchange overview -> {
//   core:  { rates: { chaos: <chaos per divine>, exalted: ... }, primary: 'divine' },
//   items: [{ id, name, category }],
//   lines: [{ id, primaryValue: <price in divine>, volumePrimaryValue: <volume in divine>,
//             sparkline: { totalChange: <% over ~7d>, data: [...] } }]
// }
const BASE = 'https://poe.ninja/poe2/api/economy';
const HEADERS = { 'User-Agent': 'PoeMarket/0.1 (personal price collector)' };

async function get(path) {
  const res = await fetch(BASE + path, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`poe.ninja ${path}: HTTP ${res.status}`);
  return res.json();
}

export const fetchLeagues = () => get('/leagues');

export const fetchOverview = (league, type = 'Currency') =>
  get(`/exchange/current/overview?league=${encodeURIComponent(league)}&type=${encodeURIComponent(type)}`);
