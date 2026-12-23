/**
 * Conventional Commits (https://www.conventionalcommits.org/en/v1.0.0/) as this repo uses them.
 *
 * Pull requests are squash-merged, so each PR lands on `main` as one commit whose subject is the PR
 * title: `type(scope)!: description (#123)`. `scripts/pr-title.ts` checks titles in CI, and
 * `scripts/release.ts` reads the commits since the last tag to pick the next version and write the
 * changelog.
 */

/** Allowed types, in the order the changelog shows them; `null` sections are left out. */
export const types = {
  feat: 'Features',
  fix: 'Bug fixes',
  perf: 'Performance',
  revert: 'Reverts',
  docs: 'Documentation',
  refactor: null,
  test: null,
  build: null,
  ci: null,
  chore: null,
  style: null,
} as const satisfies Record<string, string | null>;

export type CommitType = keyof typeof types;

export type ParsedCommit = {
  readonly type: CommitType;
  readonly scope: string | undefined;
  readonly breaking: boolean;
  readonly description: string;
  /** From a `(#123)` suffix, which GitHub adds to squash-merge subjects. */
  readonly pr: number | undefined;
  /** The text of a `BREAKING CHANGE:` footer: what an app has to change. */
  readonly breakingNote: string | undefined;
};

const header =
  /^(?<type>[a-z]+)(?:\((?<scope>[a-z0-9][a-z0-9-]*)\))?(?<bang>!)?: (?<description>\S.*)$/;
const prSuffix = /\s+\(#(\d+)\)$/;
const breakingFooter = /^BREAKING[ -]CHANGE:\s*([\s\S]+)$/m;

function isType(value: string): value is CommitType {
  return Object.hasOwn(types, value);
}

/** Why `title` is not a valid header, or `undefined` when it is. */
export function headerProblem(title: string): string | undefined {
  const match = header.exec(title.trim());
  if (match?.groups === undefined) {
    return 'expected "type(scope)!: description", where "(scope)" and "!" are optional';
  }
  const { type = '', description = '' } = match.groups;
  if (!isType(type)) return `unknown type "${type}"; use one of: ${Object.keys(types).join(', ')}`;
  if (/^[A-Z][a-z]/.test(description)) return 'start the description with a lowercase letter';
  if (description.endsWith('.')) return 'end the description without a period';
  return undefined;
}

/** Parses a full commit message; `undefined` when its subject isn't a Conventional Commit. */
export function parseCommit(message: string): ParsedCommit | undefined {
  const [subject = '', ...rest] = message.trim().split('\n');
  const prMatch = prSuffix.exec(subject);
  const title = prMatch === null ? subject : subject.slice(0, prMatch.index);
  if (headerProblem(title) !== undefined) return undefined;
  const groups = header.exec(title.trim())?.groups ?? {};
  const body = rest.join('\n');
  const breakingNote = breakingFooter.exec(body)?.[1]?.trim();
  return {
    type: groups['type'] as CommitType,
    scope: groups['scope'],
    breaking: groups['bang'] === '!' || breakingNote !== undefined,
    description: groups['description'] ?? '',
    pr: prMatch === null ? undefined : Number(prMatch[1]),
    breakingNote,
  };
}

export type Bump = 'major' | 'minor' | 'patch';

/**
 * The bump the commits call for, or `undefined` when none of them changes the package. While the
 * version is 0.x a breaking change bumps the minor (see the package README's "Versioning while
 * 0.x").
 */
export function bumpFor(commits: readonly ParsedCommit[], current: string): Bump | undefined {
  const preOne = current.startsWith('0.');
  if (commits.some((commit) => commit.breaking)) return preOne ? 'minor' : 'major';
  if (commits.some((commit) => commit.type === 'feat')) return 'minor';
  if (commits.some((commit) => ['fix', 'perf', 'revert'].includes(commit.type))) return 'patch';
  return undefined;
}

export function applyBump(version: string, bump: Bump): string {
  const [major = 0, minor = 0, patch = 0] = (version.split('-')[0] ?? '').split('.').map(Number);
  if (bump === 'major') return `${String(major + 1)}.0.0`;
  if (bump === 'minor') return `${String(major)}.${String(minor + 1)}.0`;
  return `${String(major)}.${String(minor)}.${String(patch + 1)}`;
}

export type ChangelogInput = {
  readonly version: string;
  readonly previousTag: string | undefined;
  readonly date: string;
  readonly repoUrl: string;
  readonly commits: readonly ParsedCommit[];
  /** Subjects of commits that aren't Conventional Commits (from before the convention). */
  readonly other: readonly string[];
};

function line(commit: ParsedCommit, repoUrl: string): string {
  const scope = commit.scope === undefined ? '' : `**${commit.scope}:** `;
  const pr =
    commit.pr === undefined
      ? ''
      : ` ([#${String(commit.pr)}](${repoUrl}/pull/${String(commit.pr)}))`;
  const note =
    commit.breakingNote === undefined
      ? ''
      : `\n\n  ${commit.breakingNote.split('\n').join('\n  ')}`;
  return `- ${scope}${commit.description}${pr}${note}`;
}

/** The changelog section for one release, starting with its `## ` heading. */
export function changelogSection(input: ChangelogInput): string {
  const { version, previousTag, date, repoUrl, commits, other } = input;
  const compare =
    previousTag === undefined
      ? `${repoUrl}/commits/v${version}`
      : `${repoUrl}/compare/${previousTag}...v${version}`;
  const parts = [`## [${version}](${compare}) (${date})`];
  const add = (title: string, lines: readonly string[]): void => {
    if (lines.length > 0) parts.push(`### ${title}\n\n${lines.join('\n')}`);
  };
  add(
    'Breaking changes',
    commits.filter((commit) => commit.breaking).map((commit) => line(commit, repoUrl)),
  );
  for (const [type, title] of Object.entries(types)) {
    if (title === null) continue;
    add(
      title,
      commits
        .filter((commit) => commit.type === type && !commit.breaking)
        .map((commit) => line(commit, repoUrl)),
    );
  }
  add(
    'Other changes',
    other.map((subject) =>
      `- ${subject}`.replace(prSuffix, (_m, pr: string) => ` ([#${pr}](${repoUrl}/pull/${pr}))`),
    ),
  );
  if (parts.length === 1) parts.push('No user-facing changes.');
  return parts.join('\n\n');
}

/** Inserts `section` above the newest release in CHANGELOG.md's text. */
export function prependSection(changelog: string, section: string): string {
  const index = changelog.search(/^## /m);
  if (index === -1) return `${changelog.trimEnd()}\n\n${section}\n`;
  return `${changelog.slice(0, index)}${section}\n\n${changelog.slice(index)}`;
}
