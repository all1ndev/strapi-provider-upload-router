/**
 * Fails when npm's latest Strapi is newer than the newest release in scripts/strapi-versions.ts.
 * Run weekly in CI (`pnpm strapi:canary`): a failure means "verify the router against this
 * release", not "the router is broken".
 */
import { compareVersions, newestVerified } from './strapi-versions.ts';

const response = await fetch('https://registry.npmjs.org/@strapi/strapi/latest');
if (!response.ok) throw new Error(`npm registry answered ${String(response.status)}`);
const { version: latest } = (await response.json()) as { version: string };
const verified = newestVerified();

if (compareVersions(latest, verified) > 0) {
  console.error(
    [
      `Strapi ${latest} is published; the router is verified up to ${verified}.`,
      'To verify it:',
      `  1. Set the @strapi/* catalog entries (and the @strapi/core extension peers) in pnpm-workspace.yaml to ${latest}; pnpm install.`,
      '  2. Compare packages/core/upload/server between the two tags and update NOTES.md ("Strapi internals", "Upstream changes").',
      '  3. pnpm types:generate (commit any change to packages/playground/types), then pnpm check && pnpm e2e',
      `  4. Add '${latest}' to scripts/strapi-versions.ts and to the README's requirements.`,
    ].join('\n'),
  );
  process.exit(1);
}
console.log(`Strapi ${latest} is the latest on npm; verified up to ${verified}.`);
