/**
 * Releases the router: `pnpm release <version> [--dry-run]`.
 *
 * 1. Checks: on `main`, clean, same commit as `origin/main`; the version is valid, new on npm and
 *    has no tag yet; then `pnpm check:release`.
 * 2. Commits the version bump.
 * 3. `pnpm publish` in this terminal. pnpm only offers npm's browser login ("Authenticate your
 *    account at: …") when it runs in an interactive terminal, so it inherits this one.
 * 4. Only after a successful publish: tags `v<version>`, pushes `main` and the tag, and creates the
 *    GitHub release. If publishing fails, the version commit is undone and nothing was pushed.
 *
 * `--dry-run` runs everything up to `pnpm publish --dry-run`, then undoes the version commit.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const packageDir = path.join(root, 'packages/strapi-provider-upload-router');
const manifestPath = path.join(packageDir, 'package.json');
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
const version = args.find((arg) => !arg.startsWith('--'));
const unknown = args.filter((arg) => arg.startsWith('--') && arg !== '--dry-run');
if (version === undefined || unknown.length > 0) {
  fail('usage: pnpm release <version> [--dry-run]   (for example: pnpm release 0.1.0)');
}
if (!semver.test(version)) fail(`"${version}" is not a valid version (x.y.z or x.y.z-pre.n).`);
const prerelease = version.includes('-');
const tag = `v${version}`;

const manifestText = readFileSync(manifestPath, 'utf8');
const manifest = JSON.parse(manifestText) as { name: string; version: string };
if (manifest.version === version) fail(`package.json is already at ${version}.`);

// 1. Checks.
const branch = capture('git', ['branch', '--show-current']);
if (branch !== 'main') fail(`releases are made from main, not "${branch}".`);
if (capture('git', ['status', '--porcelain']) !== '') fail('the working tree is not clean.');
capture('git', ['fetch', '--quiet', '--tags', 'origin', 'main']);
const start = capture('git', ['rev-parse', 'HEAD']);
if (start !== capture('git', ['rev-parse', 'origin/main'])) {
  fail('main is not at the same commit as origin/main: pull or push first.');
}
if (capture('git', ['tag', '--list', tag]) !== '') fail(`tag ${tag} already exists.`);

const published = spawnSync('pnpm', ['view', `${manifest.name}@${version}`, 'version'], {
  cwd: root,
  encoding: 'utf8',
});
if (published.status === 0 && published.stdout.trim() === version) {
  fail(`${manifest.name}@${version} is already on npm.`);
}

if (!attached('pnpm', ['check:release'])) fail('pnpm check:release failed; nothing was changed.');

// 2. Version commit. Only the `version` value changes, so the file keeps its formatting.
const bumped = manifestText.replace(
  /("version":\s*")[^"]*(")/,
  (_match, before: string, after: string) => `${before}${version}${after}`,
);
writeFileSync(manifestPath, bumped);
try {
  capture('git', ['commit', '--quiet', '-m', version, '--', manifestPath]);
} catch (error) {
  writeFileSync(manifestPath, manifestText);
  const stderr = (error as { stderr?: unknown }).stderr;
  fail(`git commit failed; package.json was restored.\n${String(stderr ?? error)}`);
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
const releaseArgs = ['release', 'create', tag, '--verify-tag', '--generate-notes', '--title', tag];
if (prerelease) releaseArgs.push('--prerelease');
if (!attached('gh', releaseArgs)) {
  fail(
    `published and pushed ${version}, but creating the GitHub release failed. Run: gh ${releaseArgs.join(' ')}`,
  );
}
console.log(`\nReleased ${manifest.name}@${version}.`);
