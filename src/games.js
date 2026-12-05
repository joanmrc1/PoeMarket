// Softcore trade leagues of the current season: no permanent, hardcore, SSF, Ruthless or private "(PL123)" leagues.
export const isSeasonLeague = name => !/^(Standard|Hardcore)$|^(HC|Hardcore) |SSF|Ruthless|\(PL\d+\)/i.test(name);

// Which game is running, from the executable paths of the running processes.
// The process name is not enough: PoE2 on Steam runs as PathOfExileSteam.exe, a name PoE1 also uses.
export function detectGame(paths) {
  const exes = paths.filter(Boolean).map(p => p.replaceAll('/', '\\').toLowerCase());
  if (exes.some(p => p.includes('\\path of exile 2\\'))) return 'poe2';
  if (exes.some(p => p.includes('\\path of exile\\') && /\\pathofexile[^\\]*\.exe$/.test(p))) return 'poe1';
  return null;
}
