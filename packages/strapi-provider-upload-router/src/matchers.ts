import type { Core } from '@strapi/types';

import { isRecord } from './child.ts';
import { routerError } from './errors.ts';
import type { RouterFile, RouteTest, RouteTestContext } from './types.ts';

const FOLDER_UID = 'plugin::upload.folder';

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
 * Anything else throws at startup instead of silently matching nothing.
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
  // Strapi allows `*` in folder names, but here it's a glob attempt that would otherwise look for
  // a folder literally named "*" and silently match nothing.
  if (names.some((name) => name.includes('*'))) {
    const plain = names.filter((name) => !name.includes('*'));
    const base = plain.length === 0 ? '/private' : `/${plain.join('/')}`;
    fail(
      `"*" and "**" are only allowed as the last segment: inFolder('${base}/*') for the folders directly inside, inFolder('${base}/**') for the folder and everything below.`,
    );
  }
  // Strapi's own folder-name rule: no spaces at the start or end.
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

/** The Media Library folder's `path` (e.g. '/1/4') for names from the top, or null if missing. */
async function lookupFolderPath(
  strapi: Core.Strapi,
  names: readonly string[],
): Promise<string | null> {
  let parent: number | null = null;
  let path: string | null = null;
  for (const name of names) {
    const folder: unknown = await strapi.db
      .query(FOLDER_UID)
      .findOne({ select: ['id', 'path'], where: { name, parent } });
    if (
      !isRecord(folder) ||
      typeof folder['path'] !== 'string' ||
      typeof folder['id'] !== 'number'
    ) {
      return null;
    }
    parent = folder['id'];
    path = folder['path'];
  }
  return path;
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
 * uploads share one query; a failed query isn't kept.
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
    entry.path.catch(() => {
      if (cached === entry) cached = undefined;
    });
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
 * moving folders takes effect without a restart. If the folder doesn't exist, nothing matches.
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
  return async (file, context) => {
    const { folderPath } = file;
    if (typeof folderPath !== 'string' || folderPath === '/') return false;
    const path = await folderPathFor(file, key, () => lookup(context));
    return path !== null && inScope(folderPath, path, scope);
  };
}

/**
 * Matches files by MIME type. Patterns are exact (`'application/pdf'`) or end in `/*`
 * (`'image/*'`); case doesn't matter.
 */
export function byMime(...patterns: readonly string[]): RouteTest {
  if (patterns.length === 0) throw routerError('byMime() needs at least one MIME type.');
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const pattern of patterns) {
    const normalized = pattern.trim().toLowerCase();
    if (!/^[^/\s]+\/[^/\s]+$/.test(normalized)) {
      throw routerError(
        `byMime(): ${JSON.stringify(pattern)} is not a MIME type such as 'application/pdf' or 'image/*'.`,
      );
    }
    if (normalized.endsWith('/*')) prefixes.push(normalized.slice(0, -1));
    else exact.add(normalized);
  }
  return (file) => {
    if (typeof file.mime !== 'string') return false;
    const mime = file.mime.toLowerCase();
    return exact.has(mime) || prefixes.some((prefix) => mime.startsWith(prefix));
  };
}

/** Matches files by extension, with or without the dot (`'pdf'` or `'.pdf'`); case doesn't matter. */
export function byExt(...extensions: readonly string[]): RouteTest {
  if (extensions.length === 0) throw routerError('byExt() needs at least one extension.');
  const wanted = new Set(
    extensions.map((extension) => {
      const normalized = extension.trim().toLowerCase().replace(/^\./, '');
      if (normalized === '' || normalized.includes('.') || normalized.includes('/')) {
        throw routerError(
          `byExt(): ${JSON.stringify(extension)} is not an extension such as 'pdf'.`,
        );
      }
      return `.${normalized}`;
    }),
  );
  return (file) => typeof file.ext === 'string' && wanted.has(file.ext.toLowerCase());
}

/**
 * Matches files larger than `bytes`. Uses Strapi's `sizeInBytes`, or `size` (kilobytes) when that
 * is missing. Files with no size don't match.
 */
export function largerThan(bytes: number): RouteTest {
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw routerError('largerThan() needs a size in bytes (a non-negative number).');
  }
  return (file) => {
    const size =
      typeof file.sizeInBytes === 'number'
        ? file.sizeInBytes
        : typeof file.size === 'number'
          ? file.size * 1000
          : undefined;
    return size !== undefined && size > bytes;
  };
}

/** Only a literal `true` counts as a match, as in the router (JS tests may return anything). */
function matched(result: unknown): boolean {
  return result === true;
}

function checkTests(name: string, tests: readonly RouteTest[]): void {
  if (tests.length === 0) throw routerError(`${name}() needs at least one test.`);
  if (tests.some((test) => typeof test !== 'function')) {
    throw routerError(`${name}(): every test must be a function (file) => boolean.`);
  }
}

/** Matches when every test matches. Runs them in order and stops at the first that doesn't. */
export function and(...tests: readonly RouteTest[]): RouteTest {
  checkTests('and', tests);
  return async (file, context) => {
    for (const test of tests) {
      if (!matched(await test(file, context))) return false;
    }
    return true;
  };
}

/** Matches when any test matches. Runs them in order and stops at the first that does. */
export function or(...tests: readonly RouteTest[]): RouteTest {
  checkTests('or', tests);
  return async (file, context) => {
    for (const test of tests) {
      if (matched(await test(file, context))) return true;
    }
    return false;
  };
}

/** Matches when the test doesn't (anything but a literal `true`, like the router's own rule). */
export function not(test: RouteTest): RouteTest {
  checkTests('not', [test]);
  return async (file, context) => !matched(await test(file, context));
}
