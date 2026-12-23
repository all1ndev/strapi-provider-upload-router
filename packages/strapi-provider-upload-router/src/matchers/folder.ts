import { routerError } from '../errors.ts';
import { describeArgument, isRecord } from '../guards.ts';
import { failOnReplay } from '../replay.ts';
import { lookupFolderPath } from '../strapi/folders.ts';
import { uploaderOf } from '../strapi/request.ts';
import { describeTest } from '../test-info.ts';
import type { RouterFile, RouteTest, RouteTestContext } from '../types.ts';

/**
 * Folder lookups per uploaded file. The router hands every route's test the same frozen file
 * object, so `inFolder('/private/**')` and `not(inFolder('/private/**'))` on one upload share one
 * lookup (patterns on the same folder share it too).
 */
const folderLookups = new WeakMap<object, Map<string, Promise<string | null>>>();

/** Which files under the named folder match: the folder, its direct subfolders, or everything. */
type FolderScope = 'folder' | 'children' | 'tree';

type FolderPattern = { readonly names: readonly string[]; readonly scope: FolderScope };

/**
 * Parses `inFolder()`'s pattern: the shape of Strapi's `folderPath` (`'/3/7'`) with folder names
 * in place of path ids (`'/clients/acme'`), each a name Strapi would accept for a folder, plus an
 * optional last segment `*` (folders directly inside) or `**` (the folder and everything below).
 * Anything else throws at startup instead of silently matching nothing. Strapi allows `*` in
 * folder names, but here it's a glob attempt that would look for a folder literally named `*`, and
 * like Strapi, a name may not start or end with a space.
 */
function parseFolderPattern(
  pattern: string,
  error: (problem: string) => Error = (problem) =>
    routerError(`inFolder(${JSON.stringify(pattern)}): ${problem}`),
): FolderPattern {
  const fail = (problem: string): never => {
    throw error(problem);
  };
  if (typeof pattern !== 'string') {
    throw routerError(
      `inFolder(): the folder must be a string such as '/private' or '/private/**'.`,
    );
  }
  if (pattern === '' || pattern === '/' || pattern === '/*' || pattern === '/**') {
    fail(
      `name a folder, such as '/private/**'. The root of the Media Library can't be routed by folder.`,
    );
  }
  if (!pattern.startsWith('/')) {
    fail(`start the path with "/" (the top of the Media Library): inFolder('/${pattern}').`);
  }
  if (pattern.endsWith('/')) {
    fail(`remove the trailing "/": inFolder('${pattern.replace(/\/+$/, '')}').`);
  }
  const segments = pattern.slice(1).split('/');
  if (segments.includes('')) {
    fail(`empty folder name between slashes ("//").`);
  }
  const last = segments.at(-1);
  const scope: FolderScope = last === '**' ? 'tree' : last === '*' ? 'children' : 'folder';
  const names = scope === 'folder' ? segments : segments.slice(0, -1);
  if (names.some((name) => name.includes('*'))) {
    const plain = names.filter((name) => !name.includes('*'));
    const base = plain.length === 0 ? '/private' : `/${plain.join('/')}`;
    fail(
      `"*" and "**" are only allowed as the last segment: inFolder('${base}/*') for the folders directly inside, inFolder('${base}/**') for the folder and everything below.`,
    );
  }
  const spaced = names.find((name) => name.trim() !== name);
  if (spaced !== undefined) {
    fail(
      `folder ${JSON.stringify(spaced)} starts or ends with a space, which Strapi doesn't allow in folder names.`,
    );
  }
  return { names, scope };
}

/** Whether a file's `folderPath` falls within the folder at `path`, for the pattern's scope. */
function inScope(folderPath: string, path: string, scope: FolderScope): boolean {
  if (folderPath === path) return scope !== 'children';
  if (scope === 'folder' || !folderPath.startsWith(`${path}/`)) return false;
  return scope === 'tree' || !folderPath.slice(path.length + 1).includes('/');
}

function folderPathFor(
  file: Readonly<RouterFile>,
  key: string,
  lookup: () => Promise<string | null>,
): Promise<string | null> {
  let lookups = folderLookups.get(file);
  if (lookups === undefined) {
    lookups = new Map();
    folderLookups.set(file, lookups);
  }
  let path = lookups.get(key);
  if (path === undefined) {
    path = lookup();
    lookups.set(key, path);
  }
  return path;
}

/**
 * Folder lookups that reuse their answer for `cacheMs` across uploads (0: never), one entry per
 * folder. Concurrent uploads share one query. A failed query isn't kept, and neither is a missing
 * folder, so creating it takes effect on the next upload. Expired entries are dropped as new ones
 * come in, so one entry per user doesn't pile up.
 */
function cachedLookup(
  cacheMs: number,
): (context: RouteTestContext, names: readonly string[]) => Promise<string | null> {
  type Entry = { readonly path: Promise<string | null>; readonly expires: number };
  const cache = new Map<string, Entry>();
  let nextSweep = 0;
  return (context, names) => {
    if (cacheMs === 0) return lookupFolderPath(context.strapi, names);
    const key = names.join('/');
    const now = Date.now();
    const cached = cache.get(key);
    if (cached !== undefined && now < cached.expires) return cached.path;
    if (now >= nextSweep) {
      for (const [other, entry] of cache) if (now >= entry.expires) cache.delete(other);
      nextSweep = now + cacheMs;
    }
    const entry = { path: lookupFolderPath(context.strapi, names), expires: now + cacheMs };
    cache.set(key, entry);
    const forget = (): void => {
      if (cache.get(key) === entry) cache.delete(key);
    };
    entry.path.then((path) => {
      if (path === null) forget();
    }, forget);
    return entry.path;
  };
}

/** `cacheMs` from a helper's options, checked. */
function readCacheMs(caller: string, options: unknown): number {
  const cacheMs: unknown = isRecord(options) ? options['cacheMs'] : undefined;
  if (cacheMs === undefined) return 0;
  if (typeof cacheMs !== 'number' || !Number.isFinite(cacheMs) || cacheMs < 0) {
    throw routerError(`${caller}: "cacheMs" must be a non-negative number of milliseconds.`);
  }
  return cacheMs;
}

export type InFolderOptions = {
  /**
   * Reuse the folder lookup for this many milliseconds across uploads, instead of querying the
   * database on every upload. Folder renames, moves, deletions and creations then take up to this
   * long to affect routing. Default `0` (no cache).
   */
  readonly cacheMs?: number;
};

/**
 * Matches files uploaded into a Media Library folder. The pattern is Strapi's `folderPath` with
 * names instead of path ids, optionally ending in a wildcard:
 *
 * - `'/private'`: files in the top-level folder "private" only.
 * - `'/private/*'`: files in the folders directly inside it (not in "private" itself).
 * - `'/private/**'`: files in "private" and every folder below it. Use this for a private area,
 *   so files in subfolders created later still match.
 *
 * The folder is looked up when a file is uploaded (or at most every `cacheMs`), so renaming or
 * moving folders takes effect without a restart. If the folder doesn't exist, the test throws for
 * every file uploaded into a folder, which fails those uploads: a renamed or deleted private folder
 * must not quietly send files to the other route. Uploads at the root never look the folder up
 * (Content API uploads land in Strapi's "API Uploads" folder, so they do).
 * Moving a stored file into the folder later doesn't move it between providers: routing happens
 * only at upload.
 */
export function inFolder(pattern: string, options: InFolderOptions = {}): RouteTest {
  const { names, scope } = parseFolderPattern(pattern);
  const lookup = cachedLookup(readCacheMs(`inFolder(${JSON.stringify(pattern)})`, options));
  const key = names.join('/');
  return describeTest(
    async (file, context) => {
      const { folderPath } = file;
      if (typeof folderPath !== 'string' || folderPath === '/') return false;
      const path = await folderPathFor(file, key, () => lookup(context, names));
      if (path === null) {
        throw new Error(
          `inFolder(${JSON.stringify(pattern)}): the Media Library has no folder "/${key}" (names from the top). Create it, or change the pattern.`,
        );
      }
      return inScope(folderPath, path, scope);
    },
    { kind: 'inFolder', pattern, names },
  );
}

/** A function from the signed-in user to the folder pattern their uploads match. */
export type UserFolderPattern = (
  user: Readonly<Record<string, unknown>>,
) => string | Promise<string>;

/** `inUserFolder()`'s folder patterns, per kind of user. */
export type UserFolderPatterns = {
  /** For admin panel users (auth strategy `'admin'`): the user has `id`, `email`, `roles`, … */
  readonly admin?: UserFolderPattern;
  /**
   * For signed-in Users & Permissions users (auth strategy `'users-permissions'`): the user has
   * `id`, `documentId`, `username`, `email`, `role`, …
   */
  readonly usersPermissions?: UserFolderPattern;
};

const USER_KINDS = { admin: 'admin', usersPermissions: 'users-permissions' } as const;

/** How a value a pattern function returned reads in an error message. */
function describePattern(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'object' && value !== null) return 'an object';
  return String(value);
}

/**
 * Matches files uploaded into the uploader's own Media Library folder, for example each user's
 * uploads under `/users/<id>`, without a route per user. Each function gets the signed-in user and
 * returns an `inFolder()` pattern: `inUserFolder({ usersPermissions: (user) => \`/users/${user.id}/**\` })`.
 *
 * Admin panel users and Users & Permissions users are separate tables whose ids overlap, so each
 * kind has its own function, as in `byRole()`. An upload by a kind without a function, or without
 * a signed-in user (API tokens, the Public role, no request), doesn't match. Neither does an upload
 * at the root, or one whose user has no such folder yet (unlike `inFolder()`, which throws).
 * A function that returns anything but a valid pattern fails the upload.
 */
export function inUserFolder(
  patterns: UserFolderPatterns,
  options: InFolderOptions = {},
): RouteTest {
  if (!isRecord(patterns) || Array.isArray(patterns)) {
    throw routerError(
      `inUserFolder(): pass { admin, usersPermissions }, such as inUserFolder({ usersPermissions: (user) => \`/users/\${user.id}/**\` }); got ${describeArgument(patterns)}.`,
    );
  }
  const unknown = Object.keys(patterns).find((key) => !Object.hasOwn(USER_KINDS, key));
  if (unknown !== undefined) {
    throw routerError(
      `inUserFolder(): unknown key "${unknown}"; expected admin, usersPermissions.`,
    );
  }
  const given: Readonly<Record<string, unknown>> = patterns;
  const byStrategy = new Map<
    string,
    { key: string; pattern: (user: Readonly<Record<string, unknown>>) => Promise<unknown> }
  >();
  for (const [key, strategy] of Object.entries(USER_KINDS)) {
    const pattern = given[key];
    if (pattern === undefined) continue;
    if (typeof pattern !== 'function') {
      throw routerError(
        `inUserFolder(): "${key}" must be a function (user) => folder pattern, such as (user) => \`/users/\${user.id}/**\`.`,
      );
    }
    byStrategy.set(strategy, {
      key,
      pattern: async (user) => {
        const result: unknown = await Reflect.apply(pattern, undefined, [user]);
        return result;
      },
    });
  }
  if (byStrategy.size === 0) {
    throw routerError('inUserFolder() needs a pattern function for admin or usersPermissions.');
  }
  const lookup = cachedLookup(readCacheMs('inUserFolder()', options));
  return describeTest(
    async (file, context) => {
      failOnReplay(context, 'inUserFolder()');
      const { folderPath } = file;
      if (typeof folderPath !== 'string' || folderPath === '/') return false;
      const uploader = uploaderOf(context.strapi);
      const user = uploader?.user;
      const kind = uploader?.strategy === undefined ? undefined : byStrategy.get(uploader.strategy);
      if (user === undefined || kind === undefined) return false;
      const subject = `inUserFolder()'s ${kind.key} function`;
      const pattern: unknown = await kind.pattern(user);
      if (typeof pattern !== 'string' || pattern === '') {
        throw new TypeError(
          `${subject} must return a folder pattern such as '/users/1/**', not ${describePattern(pattern)}.`,
        );
      }
      const { names, scope } = parseFolderPattern(
        pattern,
        (problem) => new Error(`${subject} returned ${JSON.stringify(pattern)}: ${problem}`),
      );
      const path = await folderPathFor(file, names.join('/'), () => lookup(context, names));
      return path !== null && inScope(folderPath, path, scope);
    },
    { kind: 'inUserFolder' },
  );
}
