// The prints of the last book reads (F2), kept so a read that went wrong can be read again and
// become a test: the screen capture itself is overwritten by the next F2.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const pad = (n, w = 2) => String(n).padStart(w, '0');

// "2026-12-18_16-00-47-120.png": local time, so it sorts and matches the clock in the game.
export const shotName = d =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}.png`;

// Copies `file` into `dir` and removes all but the newest `keep` prints. Returns the new name.
export function keepShot(file, dir, keep, now = new Date()) {
  mkdirSync(dir, { recursive: true });
  const name = shotName(now);
  copyFileSync(file, path.join(dir, name));
  const old = readdirSync(dir).filter(f => /^\d{4}-\d\d-\d\d_[\d-]+\.png$/.test(f)).sort().slice(0, -keep);
  for (const f of old) rmSync(path.join(dir, f));
  return name;
}
