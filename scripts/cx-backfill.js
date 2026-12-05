// Fills past hours of the GGG Currency Exchange digest:  npm run cx-backfill -- [days=7]
// Gentle with GGG: one request every 2 s, closed hours only, hours already saved are skipped.
import { openDb, GAMES } from '../src/db.js';
import { fetchHour, marketsToRows, insertCxRows, HOUR, READY_DELAY } from '../src/ggg.js';

const days = Number(process.argv[2] ?? 7);
const db = openDb();
const now = Date.now() / 1000;
const last = Math.floor((now - READY_DELAY) / HOUR) * HOUR - HOUR; // last closed hour
const first = last - days * 24 * HOUR + HOUR;
const have = db.prepare('SELECT 1 FROM cx_markets WHERE game = ? AND hour_ts = ? LIMIT 1');
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (const game of GAMES) {
  let saved = 0, skipped = 0, failed = 0;
  for (let id = first; id <= last; id += HOUR) {
    if (have.get(game, new Date(id * 1000).toISOString())) { skipped++; continue; }
    try {
      saved += insertCxRows(db, marketsToRows(await fetchHour(game, id), game, id));
    } catch (e) {
      failed++;
      console.error(`${game} ${new Date(id * 1000).toISOString()}: ${e.message}`);
      if (failed >= 3) { console.error(`${game}: 3 falhas, parando este jogo.`); break; }
    }
    await sleep(2000);
  }
  console.log(`${game}: ${saved} linhas novas, ${skipped} horas já tinham dados, ${failed} falhas`);
}
