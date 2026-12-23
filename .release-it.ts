/**
 * release-it (https://github.com/release-it/release-it) for `pnpm release`, which runs it in
 * packages/strapi-provider-upload-router. See NOTES.md "Releasing".
 *
 * Order: checks (branch, clean tree, upstream, then `pnpm check`) → next version from the
 * Conventional Commits since the last tag → package.json and CHANGELOG.md → `pnpm publish` in this
 * terminal (npm's browser/passkey login needs one) → commit, tag, push → GitHub release. If the
 * publish fails, release-it resets the version change and nothing is committed, tagged or pushed.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Parsed commit as conventional-recommended-bump passes it to `whatBump`. */
type BumpCommit = { readonly type?: string | null; readonly notes: readonly unknown[] };

/** Levels as conventional-recommended-bump reads them: 0 major, 1 minor, 2 patch. */
type Bump = { level: 0 | 1 | 2; reason: string } | null;

const changelogHeader = `# Changelog

All notable changes to \`@all1ndev/strapi-provider-upload-router\`. While the version is 0.x, a minor
release may break things and a patch release must not. \`pnpm release\` writes each section from the
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) since the previous release.`;

export default {
  hooks: {
    // After release-it's own checks, before anything changes.
    'after:init': [
      // pnpm keeps the token from its last browser login (in its own auth.ini, not ~/.npmrc). Once
      // that expires, `pnpm publish` sends it, npm answers 404 and pnpm never offers the browser
      // login. Removing a token that `pnpm whoami` rejects makes pnpm ask again. `|| true`: with no
      // token at all, `pnpm logout` fails with ERR_PNPM_NOT_LOGGED_IN.
      'pnpm whoami > /dev/null 2>&1 || pnpm logout > /dev/null 2>&1 || true',
      'cd ../.. && pnpm check',
    ],
    // conventional-changelog's Markdown isn't Prettier's; format it before git stages it.
    'after:@release-it/conventional-changelog:beforeRelease':
      '../../node_modules/.bin/prettier --write CHANGELOG.md',
  },
  git: {
    requireBranch: 'main',
    requireCleanWorkingDir: true,
    requireUpstream: true,
    requireCommits: true,
    commitMessage: 'chore(release): ${version}',
    tagName: 'v${version}',
    tagAnnotation: 'v${version}',
    pushArgs: ['--follow-tags', '--atomic'],
  },
  npm: {
    publish: true,
    // pnpm replaces `catalog:` and `workspace:*` in the published package.json; npm wouldn't.
    publishPackageManager: 'pnpm',
    // release-it checked the branch and tree; pnpm's checks would see the uncommitted bump.
    publishArgs: ['--no-git-checks'],
    // `npm whoami` fails until you log in; pnpm publish offers the browser login itself.
    skipChecks: true,
  },
  github: {
    release: true,
    releaseName: 'v${version}',
    // `pnpm release` sets GITHUB_TOKEN from `gh auth token`.
    tokenRef: 'GITHUB_TOKEN',
  },
  plugins: {
    '@release-it/conventional-changelog': {
      infile: 'CHANGELOG.md',
      header: changelogHeader,
      preset: {
        // An absolute path: the preset loader imports a bare name from its own directory, which
        // pnpm's isolated store keeps apart from this package.
        name: fileURLToPath(import.meta.resolve('conventional-changelog-conventionalcommits')),
        types: [
          { type: 'feat', section: 'Features' },
          { type: 'fix', section: 'Bug fixes' },
          { type: 'perf', section: 'Performance' },
          { type: 'revert', section: 'Reverts' },
          { type: 'docs', section: 'Documentation', effect: 'changelog' },
          { type: 'refactor', effect: 'hidden' },
          { type: 'test', effect: 'hidden' },
          { type: 'build', effect: 'hidden' },
          { type: 'ci', effect: 'hidden' },
          { type: 'chore', effect: 'hidden' },
          { type: 'style', effect: 'hidden' },
        ],
      },
      /**
       * Breaking → major (minor while 0.x, see the package README's "Versioning while 0.x"),
       * `feat` → minor, `fix`/`perf`/`revert` → patch, nothing else releases.
       */
      whatBump(commits: readonly BumpCommit[]): Bump {
        // release-it runs in the package directory.
        const version = /"version":\s*"([^"]+)"/.exec(readFileSync('package.json', 'utf8'))?.[1];
        if (version === undefined) throw new Error('no "version" in package.json');
        if (commits.some((commit) => commit.notes.length > 0)) {
          return version.startsWith('0.')
            ? { level: 1, reason: 'breaking change while 0.x' }
            : { level: 0, reason: 'breaking change' };
        }
        if (commits.some((commit) => commit.type === 'feat')) return { level: 1, reason: 'feat' };
        if (commits.some((commit) => ['fix', 'perf', 'revert'].includes(commit.type ?? ''))) {
          return { level: 2, reason: 'fix, perf or revert' };
        }
        return null;
      },
    },
  },
};
