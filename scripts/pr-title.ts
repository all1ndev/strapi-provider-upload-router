/**
 * Checks that a pull request title is a Conventional Commit header, since the squash merge makes it
 * the commit subject on `main` (see scripts/conventional-commits.ts).
 *
 * `PR_TITLE='feat: add x' node scripts/pr-title.ts`, or `node scripts/pr-title.ts 'feat: add x'`.
 */
import { headerProblem, types } from './conventional-commits.ts';

const title = process.argv[2] ?? process.env['PR_TITLE'] ?? '';
const problem = headerProblem(title);
if (problem === undefined) {
  console.log(`PR title OK: ${title}`);
} else {
  console.error(`PR title "${title}" is not a Conventional Commit: ${problem}.

Examples:
  feat: add ensureFolder()
  fix(matchers): match uppercase extensions
  feat!: rename the "routes" option to "rules"

Types: ${Object.keys(types).join(', ')}. A "!" marks a breaking change.`);
  process.exit(1);
}
