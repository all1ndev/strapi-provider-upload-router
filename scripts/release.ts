/**
 * Releases the router: `pnpm release [version] [--dry-run]`.
 *
 * Without a version, the next one comes from the Conventional Commits since the last tag (see
 * scripts/conventional-commits.ts): a breaking change bumps the major (the minor while 0.x), a
 * `feat` the minor, a `fix`, `perf` or `revert` the patch. Pass a version for a prerelease, or when
 * the commits call for no release.
 *
 * 1. Checks: on `main`, clean, same commit as `origin/main`; the version is valid, new on npm and
 *    has no tag yet; then `pnpm check`.
 * 2. Commits the version bump and the new CHANGELOG.md section (`chore(release): <version>`).
 * 3. `pnpm publish` in this terminal. pnpm only offers npm's browser login ("Authenticate your
 *    account at: …") when it runs in an interactive terminal, so it inherits this one.
 * 4. Only after a successful publish: tags `v<version>`, pushes `main` and the tag, and creates the
 *    GitHub release with the changelog section as its notes. If publishing fails, the version commit is undone and nothing was pushed.
 *
 * `--dry-run` runs everything up to `pnpm publish --dry-run`, then undoes the version commit.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  applyBump,
  bumpFor,
  changelogSection,
  type ParsedCommit,
  parseCommit,
  prependSection,
} from './conventional-commits.ts';

const root = path.resolve(import.meta.dirname, '..');
const packageDir = path.join(root, 'packages/strapi-provider-upload-router');
const manifestPath = path.join(packageDir, 'package.json');
const changelogPath = path.join(packageDir, 'CHANGELOG.md');
const repoUrl = 'https://github.com/all1ndev/strapi-provider-upload-router';
const semver =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** Runs a command and returns its trimmed stdout. */
function capture(command: string, args: readonly string[], cwd = root): string {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Runs a command attached to this terminal; returns whether it succeeded. */
function attached(command: string, args: readonly string[], cwd = root): boolean {
  console.log(`\n$ ${[command, ...args].join(' ')}`);
  return spawnSync(command, args, { cwd, stdio: 'inherit' }).status === 0;
}

function fail(message: string): never {
  console.error(`\nrelease: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const positional = args.filter((arg) => !arg.startsWith('--'));
const unknown = args.filter((arg) => arg.startsWith('--') && arg !== '--dry-run');
if (positional.length > 1 || unknown.length > 0) {
  fail(
    'usage: pnpm release [version] [--dry-run]   (for example: pnpm release, pnpm release 0.2.0)',
  );
}
const requested = positional[0];
if (requested !== undefined && !semver.test(requested)) {
  fail(`"${requested}" is not a valid version (x.y.z or x.y.z-pre.n).`);
}

const manifestText = readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(manifestText) as { name: string; version: string };

/** The newest `v*` tag reachable from HEAD, if any. */
function previousTag(): string | undefined {
  try {
    return capture('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*']);
  } catch {
    return undefined;
  }
}

/**
 * The first-parent commits since `since`, parsed. Before squash merges, PRs landed as merge commits
 * ("Merge pull request #N from …", then the PR title): those are read as "<PR title> (#N)".
 */
function commitsSince(since: string | undefined): {
  parsed: ParsedCommit[];
  other: string[];
} {
  const range = since === undefined ? 'HEAD' : `${since}..HEAD`;
  const log = capture('git', ['log', '--first-parent', '--reverse', '--format=%B%x1e', range]);
  const parsed: ParsedCommit[] = [];
  const other: string[] = [];
  for (const raw of log.split('\x1e')) {
    let message = raw.trim();
    if (message === '') continue;
    const merge = /^Merge pull request #(\d+) from \S+\n\n([\s\S]*)$/.exec(message);
    if (merge !== null) {
      const [title = '', ...body] = (merge[2] ?? '').trim().split('\n');
      message = [`${title} (#${merge[1] ?? ''})`, ...body].join('\n');
    }
    const commit = parseCommit(message);
    if (commit === undefined) other.push(message.split('\n')[0] ?? '');
    else parsed.push(commit);
  }
  return { parsed, other };
}

// 1. Checks.
const branch = capture('git', ['branch', '--show-current']);
if (branch !== 'main') fail(`releases are made from main, not "${branch}".`);
if (capture('git', ['status', '--porcelain']) !== '') fail('the working tree is not clean.');
capture('git', ['fetch', '--quiet', '--tags', 'origin', 'main']);
const start = capture('git', ['rev-parse', 'HEAD']);
if (start !== capture('git', ['rev-parse', 'origin/main'])) {
  fail('main is not at the same commit as origin/main: pull or push first.');
}

const since = previousTag();
const { parsed, other } = commitsSince(since);
if (other.length > 0) {
  console.log(
    `\n${String(other.length)} commit(s) since ${since ?? 'the start'} are not Conventional Commits; they go under "Other changes":`,
  );
  for (const subject of other) console.log(`  ${subject}`);
}
const bump = bumpFor(parsed, manifest.version);
const version = requested ?? (bump === undefined ? undefined : applyBump(manifest.version, bump));
if (version === undefined) {
  fail(
    `no feat, fix, perf, revert or breaking commits since ${since ?? 'the start'}: nothing calls for a release. Pass a version to release anyway.`,
  );
}
if (manifest.version === version) fail(`package.json is already at ${version}.`);
const prerelease = version.includes('-');
const tag = `v${version}`;
if (capture('git', ['tag', '--list', tag]) !== '') fail(`tag ${tag} already exists.`);

const section = changelogSection({
  version,
  previousTag: since,
  date: new Date().toISOString().slice(0, 10),
  repoUrl,
  commits: parsed,
  other,
});
console.log(
  `\nReleasing ${manifest.name}@${version}${bump === undefined || requested !== undefined ? '' : ` (${bump} bump)`}:\n\n${section}`,
);

const published = spawnSync('pnpm', ['view', `${manifest.name}@${version}`, 'version'], {
  cwd: root,
  encoding: 'utf8',
});
if (published.status === 0 && published.stdout.trim() === version) {
  fail(`${manifest.name}@${version} is already on npm.`);
}

if (!attached('pnpm', ['check'])) fail('pnpm check failed; nothing was changed.');

// 2. Version commit. Only the `version` value changes, so the file keeps its formatting.
const bumped = manifestText.replace(
  /("version":\s*")[^"]*(")/,
  (_match, before: string, after: string) => `${before}${version}${after}`,
);
const changelogText = readFileSync(changelogPath, 'utf8');
writeFileSync(manifestPath, bumped);
writeFileSync(changelogPath, prependSection(changelogText, section));
try {
  capture('pnpm', ['exec', 'prettier', '--write', changelogPath]);
  capture('git', [
    'commit',
    '--quiet',
    '-m',
    `chore(release): ${version}`,
    '--',
    manifestPath,
    changelogPath,
  ]);
} catch (error) {
  writeFileSync(manifestPath, manifestText);
  writeFileSync(changelogPath, changelogText);
  const stderr = (error as { stderr?: unknown }).stderr;
  fail(
    `git commit failed; package.json and CHANGELOG.md were restored.\n${String(stderr ?? error)}`,
  );
}

/** Undoes the version commit; nothing has been tagged or pushed at this point. */
function undoVersionCommit(): void {
  capture('git', ['reset', '--quiet', '--hard', start]);
}

// 3. Publish. Git checks are done above; pnpm's own would reject the unpushed version commit.
const publishArgs = ['publish', '--access', 'public', '--no-git-checks'];
if (prerelease) publishArgs.push('--tag', 'next');
if (dryRun) publishArgs.push('--dry-run');
const ok = attached('pnpm', publishArgs, packageDir);

if (dryRun || !ok) {
  undoVersionCommit();
  if (!ok) fail('pnpm publish failed. The version commit was undone; nothing was pushed.');
  console.log(`\nDry run passed for ${manifest.name}@${version}. The version commit was undone.`);
  process.exit(0);
}

// 4. Published: tag, push, GitHub release. From here on nothing is undone.
capture('git', ['tag', '--annotate', '--message', tag, tag]);
if (!attached('git', ['push', '--atomic', 'origin', 'main', tag])) {
  fail(`published ${version}, but pushing failed. Run: git push --atomic origin main ${tag}`);
}
// The notes are the section as prettier wrote it, without its `## ` heading.
const written = readFileSync(changelogPath, 'utf8');
const sectionStart = written.indexOf('\n', written.search(/^## /m)) + 1;
const nextSection = written.slice(sectionStart).search(/^## /m);
const notes = written.slice(
  sectionStart,
  nextSection === -1 ? undefined : sectionStart + nextSection,
);
const notesFile = path.join(mkdtempSync(path.join(tmpdir(), 'release-')), 'notes.md');
writeFileSync(notesFile, `${notes.trim()}\n`);
const releaseArgs = [
  'release',
  'create',
  tag,
  '--verify-tag',
  '--notes-file',
  notesFile,
  '--title',
  tag,
];
if (prerelease) releaseArgs.push('--prerelease');
if (!attached('gh', releaseArgs)) {
  fail(
    `published and pushed ${version}, but creating the GitHub release failed. Run: gh ${releaseArgs.join(' ')}`,
  );
}
console.log(`\nReleased ${manifest.name}@${version}.`);
