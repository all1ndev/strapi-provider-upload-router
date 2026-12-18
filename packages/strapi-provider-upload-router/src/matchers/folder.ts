import { routerError } from '../errors.ts';
import { lookupFolderPath } from '../strapi/folders.ts';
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
function parseFolderPattern(pattern: string): FolderPattern {
  const fail = (problem: string): never => {
    throw routerError(`inFolder(${JSON.stringify(pattern)}): ${problem}`);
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
 * A folder lookup that reuses its answer for `cacheMs` across uploads (0: never). Concurrent
 * uploads share one query. A failed query isn't kept, and neither is a missing folder, so creating
 * it takes effect on the next upload.
 */
function cachedLookup(
  names: readonly string[],
  cacheMs: number,
): (context: RouteTestContext) => Promise<string | null> {
  let cached: { readonly path: Promise<string | null>; readonly expires: number } | undefined;
  return (context) => {
    if (cacheMs === 0) return lookupFolderPath(context.strapi, names);
    const now = Date.now();
    if (cached !== undefined && now < cached.expires) return cached.path;
    const entry = { path: lookupFolderPath(context.strapi, names), expires: now + cacheMs };
    cached = entry;
    const forget = (): void => {
      if (cached === entry) cached = undefined;
    };
    entry.path.then((path) => {
      if (path === null) forget();
    }, forget);
    return entry.path;
  };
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
  const cacheMs = options.cacheMs ?? 0;
  if (typeof cacheMs !== 'number' || !Number.isFinite(cacheMs) || cacheMs < 0) {
    throw routerError(
      `inFolder(${JSON.stringify(pattern)}): "cacheMs" must be a non-negative number of milliseconds.`,
    );
  }
  const lookup = cachedLookup(names, cacheMs);
  const key = names.join('/');
  return describeTest(
    async (file, context) => {
      const { folderPath } = file;
      if (typeof folderPath !== 'string' || folderPath === '/') return false;
      const path = await folderPathFor(file, key, () => lookup(context));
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
