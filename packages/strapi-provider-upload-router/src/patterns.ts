import type {
  Brand,
  DotlessExtension,
  DottedExtension,
  MimeEssence,
  MimeRange,
} from '@branded-types/builtins';
import { guard } from '@branded-types/guards';

import { describeError } from './errors.ts';

/** A string one of the guards below checked, tagged with what it was checked as. */
type Checked<TTag extends string> = Brand<string, TTag>;

/** A folder pattern `inFolder()` accepts, such as `'/private'` or `'/private/**'`. */
export type FolderPattern = Checked<'FolderPattern'>;

/**
 * A folder path `ensureFolder()` accepts, such as `'/private/reports'`: a folder pattern without a
 * wildcard, so it fits `inFolder()` too.
 */
export type FolderPath = Checked<'FolderPath' | 'FolderPattern'>;

type Whitespace = ' ' | '\t' | '\n' | '\r' | '\f' | '\v';
type TrimStart<S extends string> = S extends `${Whitespace}${infer Rest}` ? TrimStart<Rest> : S;
type TrimEnd<S extends string> = S extends `${infer Rest}${Whitespace}` ? TrimEnd<Rest> : S;
type Trim<S extends string> = TrimStart<TrimEnd<S>>;
type HasWhitespace<S extends string> = S extends `${string}${Whitespace}${string}` ? true : false;
type HasWildcard<S extends string> = S extends `${string}*${string}` ? true : false;

/** What a string built at runtime has to go through first, as a type error. */
type NeedsGuard<
  TCall extends string,
  TGuard extends string,
> = `${TCall}: a string built at runtime has to be checked first, with ${TGuard}(value).`;

/** A character of a lowercase MIME token (RFC 9110's tchar, without uppercase letters). */
type LowercaseTokenChar =
  | '!'
  | '#'
  | '$'
  | '%'
  | '&'
  | "'"
  | '*'
  | '+'
  | '.'
  | '^'
  | '_'
  | '`'
  | '|'
  | '~'
  | '-'
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'a'
  | 'b'
  | 'c'
  | 'd'
  | 'e'
  | 'f'
  | 'g'
  | 'h'
  | 'i'
  | 'j'
  | 'k'
  | 'l'
  | 'm'
  | 'n'
  | 'o'
  | 'p'
  | 'q'
  | 'r'
  | 's'
  | 't'
  | 'u'
  | 'v'
  | 'w'
  | 'x'
  | 'y'
  | 'z';
type IsLowercaseToken<S extends string> = S extends ''
  ? false
  : S extends `${infer TChar}${infer TRest}`
    ? TChar extends LowercaseTokenChar
      ? TRest extends ''
        ? true
        : IsLowercaseToken<TRest>
      : false
    : true;

/**
 * What `MimeRange` or `MimeEssence` accepts: a lowercase type and subtype without parameters.
 * Together they accept the same strings as `MimeEssence`, since a range is an essence too.
 */
type MimeIsValid<P extends string> = P extends `${infer TType}/${infer TSubtype}`
  ? IsLowercaseToken<TType> extends true
    ? IsLowercaseToken<TSubtype>
    : false
  : false;

/** The problem `byMime()` reports for a pattern, or `never`. */
type MimeProblem<P extends string> =
  MimeIsValid<P> extends true
    ? never
    : `"${P}" is not a lowercase MIME type such as 'application/pdf', or a range such as 'image/*'.`;

/**
 * `P` if `byMime()` accepts it, otherwise the error `byMime()` would throw. A plain `string` has to
 * be checked first, with `MimeRange()` or `MimeEssence()`.
 */
export type CheckMime<P> = P extends MimeRange | MimeEssence
  ? P
  : P extends string
    ? string extends P
      ? `byMime(): a string built at runtime has to be checked first, with MimeRange(value) or MimeEssence(value).`
      : [MimeProblem<P>] extends [never]
        ? P
        : `byMime(): ${MimeProblem<P>}`
    : never;

type WithoutDot<S extends string> = S extends `.${infer Rest}` ? Rest : S;

/** `DotlessExtension`'s or `DottedExtension`'s rule, without whitespace: `pdf` or `.pdf`. */
type ExtensionIsValid<P extends string> =
  WithoutDot<P> extends infer TName extends string
    ? TName extends '' | `${string}.${string}` | `${string}/${string}`
      ? false
      : HasWhitespace<TName> extends true
        ? false
        : true
    : false;

/** The problem `byExt()` reports for an extension, or `never`. */
type ExtensionProblem<P extends string> =
  ExtensionIsValid<P> extends true ? never : `"${P}" is not an extension such as 'pdf' or '.pdf'.`;

/**
 * `P` if `byExt()` accepts it, otherwise the error `byExt()` would throw. A plain `string` has to
 * be checked first, with `DotlessExtension()` or `DottedExtension()`.
 */
export type CheckExtension<P> = P extends DotlessExtension | DottedExtension
  ? P
  : P extends string
    ? string extends P
      ? `byExt(): a string built at runtime has to be checked first, with DotlessExtension(value) or DottedExtension(value).`
      : [ExtensionProblem<P>] extends [never]
        ? P
        : `byExt(): ${ExtensionProblem<P>}`
    : never;

type Split<S extends string> = S extends `${infer THead}/${infer TRest}`
  ? [THead, ...Split<TRest>]
  : [S];
type Join<T extends readonly string[]> = T extends readonly [
  infer THead extends string,
  ...infer TRest extends string[],
]
  ? TRest extends []
    ? THead
    : `${THead}/${Join<TRest>}`
  : '';
type TrimSlashes<S extends string> = S extends `${infer Rest}/` ? TrimSlashes<Rest> : S;
type Initial<T extends readonly string[]> = T extends readonly [
  ...infer TInit extends string[],
  string,
]
  ? TInit
  : [];
type Final<T extends readonly string[]> = T extends readonly [
  ...string[],
  infer TLast extends string,
]
  ? TLast
  : '';
type WithoutWildcards<T extends readonly string[]> = T extends readonly [
  infer THead extends string,
  ...infer TRest extends string[],
]
  ? HasWildcard<THead> extends true
    ? WithoutWildcards<TRest>
    : [THead, ...WithoutWildcards<TRest>]
  : [];
type FirstWith<
  T extends readonly string[],
  TTest extends 'empty' | 'wildcard' | 'space',
> = T extends readonly [infer THead extends string, ...infer TRest extends string[]]
  ? (
      TTest extends 'empty'
        ? THead extends ''
          ? true
          : false
        : TTest extends 'wildcard'
          ? HasWildcard<THead>
          : Trim<THead> extends THead
            ? false
            : true
    ) extends true
    ? THead
    : FirstWith<TRest, TTest>
  : never;

/** The folder names of a pattern's segments: without the last one when it is a wildcard. */
type NamesOf<TSegments extends readonly string[]> =
  Final<TSegments> extends '*' | '**' ? Initial<TSegments> : TSegments;

/** The problem `inFolder()` reports for a pattern, mirroring its runtime check, or `never`. */
type FolderPatternProblem<P extends string> = P extends '' | '/' | '/*' | '/**'
  ? `name a folder, such as '/private/**'. The root of the Media Library can't be routed by folder.`
  : P extends `/${infer TRest}`
    ? P extends `${string}/`
      ? `remove the trailing "/": inFolder('${TrimSlashes<P>}').`
      : [FirstWith<Split<TRest>, 'empty'>] extends [never]
        ? [FirstWith<NamesOf<Split<TRest>>, 'wildcard'>] extends [never]
          ? [FirstWith<NamesOf<Split<TRest>>, 'space'>] extends [never]
            ? never
            : `folder "${FirstWith<NamesOf<Split<TRest>>, 'space'>}" starts or ends with a space, which Strapi doesn't allow in folder names.`
          : WildcardProblem<WithoutWildcards<NamesOf<Split<TRest>>>>
        : `empty folder name between slashes ("//").`
    : `start the path with "/" (the top of the Media Library): inFolder('/${P}').`;

type WildcardProblem<TPlain extends readonly string[]> = TPlain extends []
  ? WildcardMessage<'/private'>
  : WildcardMessage<`/${Join<TPlain>}`>;
type WildcardMessage<TBase extends string> =
  `"*" and "**" are only allowed as the last segment: inFolder('${TBase}/*') for the folders directly inside, inFolder('${TBase}/**') for the folder and everything below.`;

/**
 * `P` if `inFolder()` accepts it, otherwise the error `inFolder()` would throw. A plain `string`
 * has to be checked with `FolderPattern()` first. A template literal type such as
 * `` `/users/${string}/**` `` is checked as far as its fixed parts go.
 */
export type CheckFolderPattern<P> = P extends FolderPattern
  ? P
  : P extends string
    ? string extends P
      ? NeedsGuard<'inFolder()', 'FolderPattern'>
      : [FolderPatternProblem<P>] extends [never]
        ? P
        : `inFolder("${P}"): ${FolderPatternProblem<P>}`
    : never;

/** The problem `ensureFolder()` reports for a path, mirroring its runtime check, or `never`. */
type FolderPathProblem<P extends string> = P extends '' | '/'
  ? `name a folder, such as '/private'. The root of the Media Library always exists.`
  : P extends `/${infer TRest}`
    ? P extends `${string}/`
      ? `remove the trailing "/": ensureFolder(strapi, '${TrimSlashes<P>}').`
      : [FirstWith<Split<TRest>, 'empty'>] extends [never]
        ? HasWildcard<TRest> extends true
          ? `name the folder itself, without "*" or "**": those are inFolder() wildcards, and inFolder() can't target a folder whose name contains "*".`
          : [FirstWith<Split<TRest>, 'space'>] extends [never]
            ? never
            : `folder "${FirstWith<Split<TRest>, 'space'>}" starts or ends with a space, which Strapi doesn't allow in folder names.`
        : `empty folder name between slashes ("//").`
    : `start the path with "/" (the top of the Media Library): ensureFolder(strapi, '/${P}').`;

/**
 * `P` if `ensureFolder()` accepts it, otherwise the error `ensureFolder()` would throw. A plain
 * `string` has to be checked with `FolderPath()` first.
 */
export type CheckFolderPath<P> = P extends FolderPath
  ? P
  : P extends string
    ? string extends P
      ? NeedsGuard<'ensureFolder()', 'FolderPath'>
      : [FolderPathProblem<P>] extends [never]
        ? P
        : `ensureFolder("${P}"): ${FolderPathProblem<P>}`
    : never;

/** Makes the error for a problem a check found in a value. */
export type ProblemError = (problem: string) => Error;

/**
 * `byExt()`'s check: what `DotlessExtension` or `DottedExtension` accepts, without whitespace.
 * Returns the extension as `file.ext` has it, lowercased (`'.pdf'`), or the error `fail` makes.
 */
export function normalizeExtension(extension: string, fail: ProblemError): string {
  if (!/^\.?[^./\s]+$/.test(extension)) {
    throw fail(`${JSON.stringify(extension)} is not an extension such as 'pdf' or '.pdf'.`);
  }
  return `.${extension.replace(/^\./, '').toLowerCase()}`;
}

/** Which files under the named folder match: the folder, its direct subfolders, or everything. */
export type FolderScope = 'folder' | 'children' | 'tree';

/** A parsed `inFolder()` pattern. */
export type ParsedFolderPattern = {
  readonly names: readonly string[];
  readonly scope: FolderScope;
};

/**
 * Parses `inFolder()`'s pattern: the shape of Strapi's `folderPath` (`'/3/7'`) with folder names
 * in place of path ids (`'/clients/acme'`), each a name Strapi would accept for a folder, plus an
 * optional last segment `*` (folders directly inside) or `**` (the folder and everything below).
 * Anything else throws at startup instead of silently matching nothing. Strapi allows `*` in
 * folder names, but here it's a glob attempt that would look for a folder literally named `*`, and
 * like Strapi, a name may not start or end with a space.
 */
export function parseFolderPattern(pattern: string, fail: ProblemError): ParsedFolderPattern {
  if (pattern === '' || pattern === '/' || pattern === '/*' || pattern === '/**') {
    throw fail(
      `name a folder, such as '/private/**'. The root of the Media Library can't be routed by folder.`,
    );
  }
  if (!pattern.startsWith('/')) {
    throw fail(`start the path with "/" (the top of the Media Library): inFolder('/${pattern}').`);
  }
  if (pattern.endsWith('/')) {
    throw fail(`remove the trailing "/": inFolder('${pattern.replace(/\/+$/, '')}').`);
  }
  const segments = pattern.slice(1).split('/');
  if (segments.includes('')) throw fail(`empty folder name between slashes ("//").`);
  const last = segments.at(-1);
  const scope: FolderScope = last === '**' ? 'tree' : last === '*' ? 'children' : 'folder';
  const names = scope === 'folder' ? segments : segments.slice(0, -1);
  if (names.some((name) => name.includes('*'))) {
    const plain = names.filter((name) => !name.includes('*'));
    const base = plain.length === 0 ? '/private' : `/${plain.join('/')}`;
    throw fail(
      `"*" and "**" are only allowed as the last segment: inFolder('${base}/*') for the folders directly inside, inFolder('${base}/**') for the folder and everything below.`,
    );
  }
  const spaced = names.find((name) => name.trim() !== name);
  if (spaced !== undefined) {
    throw fail(
      `folder ${JSON.stringify(spaced)} starts or ends with a space, which Strapi doesn't allow in folder names.`,
    );
  }
  return { names, scope };
}

/**
 * The folder names in `path`, checked the way `inFolder()` checks a pattern without a wildcard,
 * so any path that `ensureFolder()` accepts can be given to `inFolder()` as well.
 */
export function parseFolderPath(path: string, fail: ProblemError): readonly string[] {
  if (path === '' || path === '/') {
    throw fail(`name a folder, such as '/private'. The root of the Media Library always exists.`);
  }
  if (!path.startsWith('/')) {
    throw fail(
      `start the path with "/" (the top of the Media Library): ensureFolder(strapi, '/${path}').`,
    );
  }
  if (path.endsWith('/')) {
    throw fail(`remove the trailing "/": ensureFolder(strapi, '${path.replace(/\/+$/, '')}').`);
  }
  const names = path.slice(1).split('/');
  if (names.includes('')) throw fail(`empty folder name between slashes ("//").`);
  if (names.some((name) => name.includes('*'))) {
    throw fail(
      `name the folder itself, without "*" or "**": those are inFolder() wildcards, and inFolder() can't target a folder whose name contains "*".`,
    );
  }
  const spaced = names.find((name) => name.trim() !== name);
  if (spaced !== undefined) {
    throw fail(
      `folder ${JSON.stringify(spaced)} starts or ends with a space, which Strapi doesn't allow in folder names.`,
    );
  }
  return names;
}

/** Each guard's check, as the problem it reports for a literal `P`, or `never`. */
type GuardProblems<P extends string> = {
  readonly FolderPattern: FolderPatternProblem<P>;
  readonly FolderPath: FolderPathProblem<P>;
};

/**
 * What a guard takes: any `string` (checked when the guard runs), a value already checked as `T`,
 * or a literal its check accepts. A literal it rejects is a type error with the guard's message.
 */
export type GuardArgument<TName extends keyof GuardProblems<string>, T, P> = P extends T
  ? P
  : P extends string
    ? string extends P
      ? P
      : [GuardProblems<P>[TName]] extends [never]
        ? P
        : `Expected ${TName}, received "${P}": ${GuardProblems<P>[TName]}`
    : never;

/**
 * A guard in the shape of `@branded-types/guards`: `Name(value)` returns the value as the checked
 * type or throws, `Name.is(value)` narrows, and `Name.assert(value)` throws or narrows. Called
 * with a literal, `Name(value)` checks it at compile time as well.
 */
export type PatternGuard<TName extends keyof GuardProblems<string>, T extends string> = {
  <const P extends string>(value: GuardArgument<TName, T, P>): T;
  is(value: unknown): value is T;
  assert(value: unknown): asserts value is T;
};

/**
 * Builds a {@link PatternGuard} with `@branded-types/guards`' `guard()`. A value it refuses throws a
 * `BrandError` whose reason is the problem the helper taking the value reports.
 */
function checkedGuard<TName extends keyof GuardProblems<string>, T extends string>(
  name: TName,
  check: (value: string, fail: ProblemError) => unknown,
): PatternGuard<TName, T> {
  return guard<string, T>(name, 'string', (value) => {
    try {
      check(value, (problem) => new Error(problem));
      return true;
    } catch (error) {
      return describeError(error);
    }
  });
}

/**
 * Checks a folder pattern built at runtime, for `inFolder()`: `inFolder(FolderPattern(path))`.
 * `FolderPattern.is(value)` and `FolderPattern.assert(value)` narrow instead.
 */
export const FolderPattern: PatternGuard<'FolderPattern', FolderPattern> = checkedGuard(
  'FolderPattern',
  parseFolderPattern,
);

/**
 * Checks a folder path built at runtime, for `ensureFolder()` and `inFolder()`:
 * `ensureFolder(strapi, FolderPath(path))`. `FolderPath.is(value)` and `FolderPath.assert(value)`
 * narrow instead.
 */
export const FolderPath: PatternGuard<'FolderPath', FolderPath> = checkedGuard(
  'FolderPath',
  parseFolderPath,
);
