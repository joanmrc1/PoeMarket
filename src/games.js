// Which game is running, from the executable paths of the running processes.
// The process name is not enough: PoE2 on Steam runs as PathOfExileSteam.exe, a name PoE1 also uses.
export function detectGame(paths) {
  const exes = paths.filter(Boolean).map(p => p.replaceAll('/', '\\').toLowerCase());
  if (exes.some(p => p.includes('\\path of exile 2\\'))) return 'poe2';
  if (exes.some(p => p.includes('\\path of exile\\') && /\\pathofexile[^\\]*\.exe$/.test(p))) return 'poe1';
  return null;
}
