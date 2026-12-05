// Which poe.ninja overview types have data in a league. Run at each new season:
//   npm run probe-types -- poe2 "Conquerors of Wraeclast" [ExtraType ...]
// poe.ninja has no type index, so new mechanics are found by name: look at the
// categories on the poe.ninja economy page and pass their names as extra types.
import { fetchOverview } from '../src/ninja.js';
import { CONFIG } from '../src/collector.js';

const [game = 'poe2', league, ...extra] = process.argv.slice(2);
if (!league || !CONFIG.types[game]) {
  console.error('uso: npm run probe-types -- <poe1|poe2> "<liga>" [TipoExtra ...]');
  process.exit(1);
}

const rows = [];
for (const type of [...new Set([...CONFIG.types[game], ...extra])]) {
  try {
    const o = await fetchOverview(league, type, game);
    rows.push({ type, linhas: o.lines?.length ?? 0, noConfig: CONFIG.types[game].includes(type) ? 'sim' : 'NÃO' });
  } catch (e) {
    rows.push({ type, linhas: `erro: ${e.message}`, noConfig: CONFIG.types[game].includes(type) ? 'sim' : 'NÃO' });
  }
  await new Promise(r => setTimeout(r, 500)); // stay gentle with poe.ninja
}
console.table(rows);
