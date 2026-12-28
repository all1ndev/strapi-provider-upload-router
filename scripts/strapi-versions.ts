/**
 * The Strapi releases the router has been verified against: Strapi's upload source read for the
 * behaviour NOTES.md describes, the pack check, and the end-to-end run. Add a release here only
 * after all three; `pnpm consistency` requires the catalog's Strapi to be on this list, and
 * `pnpm strapi:canary` fails when npm has a newer release than the newest one here.
 */
export const verifiedStrapi: readonly string[] = ['5.65.0', '5.66.0', '5.67.0', '5.68.0'];

export function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number));
  for (let index = 0; index < 3; index += 1) {
    const difference = (left?.[index] ?? 0) - (right?.[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function newestVerified(): string {
  const [newest] = verifiedStrapi.toSorted((a, b) => compareVersions(b, a));
  if (newest === undefined) throw new Error('verifiedStrapi is empty');
  return newest;
}
