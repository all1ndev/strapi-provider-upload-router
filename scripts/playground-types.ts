/**
 * Regenerates the playground's Strapi types (packages/playground/types/generated) and fails when
 * they differ from the committed ones, so the playground's config, tests and e2e probes are
 * type-checked against its real content types. After changing a content type or upgrading
 * Strapi, run `pnpm types:generate` and commit the result.
 *
 * Run with `pnpm types:check` (after `tsc -b`: generating loads config/plugins.ts, which imports
 * the router's dist/). Run it before `strapi build`, which it would undo: generating empties the
 * playground's dist/.
 */
import { execFileSync } from 'node:child_process';

const TYPES = 'packages/playground/types';

execFileSync('pnpm', ['types:generate'], { stdio: ['ignore', 'ignore', 'inherit'] });
const changed = execFileSync('git', ['status', '--porcelain', '--', TYPES], { encoding: 'utf8' });
if (changed !== '') {
  console.error(
    `${TYPES} is out of date with the playground's content types:\n${changed}\nRun \`pnpm types:generate\` and commit the result.`,
  );
  process.exit(1);
}
console.log(`${TYPES} matches the playground's content types.`);
