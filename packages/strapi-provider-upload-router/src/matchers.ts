import type { Core } from '@strapi/types';

import { isRecord } from './child.ts';
import { routerError } from './errors.ts';
import type { RouterFile, RouteTest, RouteTestContext } from './types.ts';

const FOLDER_UID = 'plugin::upload.folder';

/**
 * Folder lookups per uploaded file. The router hands every route's test the same frozen file
 * object, so `inFolder('private')` and `not(inFolder('private'))` on one upload share one lookup.
 */
const folderLookups = new WeakMap<object, Map<string, Promise<string | null>>>();

function parseFolderPath(path: string): readonly string[] {
  if (typeof path !== 'string') {
    throw routerError(
      `inFolder(): the folder must be a string such as 'private' or 'docs/private'.`,
    );
  }
  const names = path.replace(/^\/+|\/+$/g, '').split('/');
  if (names.some((name) => name.trim() === '')) {
    throw routerError(
      `inFolder(${JSON.stringify(path)}): give folder names from the top of the Media Library, such as 'private' or 'docs/private'.`,
    );
  }
  return names;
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
  /** Also match files in folders inside it, at any depth. Default `true`. */
  readonly subfolders?: boolean;
  /**
   * Reuse the folder lookup for this many milliseconds across uploads, instead of querying the
   * database on every upload. Folder renames, moves, deletions and creations then take up to this
   * long to affect routing. Default `0` (no cache).
   */
  readonly cacheMs?: number;
};

/**
 * Matches files uploaded into a Media Library folder, named from the top of the library:
 * `'private'` is the top-level folder "private", `'docs/private'` the folder "private" inside
 * "docs". Includes its subfolders unless `subfolders: false`.
 *
 * The folder is looked up when a file is uploaded (or at most every `cacheMs`), so renaming or
 * moving folders takes effect without a restart. If the folder doesn't exist, nothing matches. Moving a stored file into the
 * folder later doesn't move it between providers: routing happens only at upload.
 */
export function inFolder(folder: string, options: InFolderOptions = {}): RouteTest {
  const names = parseFolderPath(folder);
  const subfolders = options.subfolders ?? true;
  const cacheMs = options.cacheMs ?? 0;
  if (typeof cacheMs !== 'number' || !Number.isFinite(cacheMs) || cacheMs < 0) {
    throw routerError(
      `inFolder(${JSON.stringify(folder)}): "cacheMs" must be a non-negative number of milliseconds.`,
    );
  }
  const lookup = cachedLookup(names, cacheMs);
  const key = names.join('/');
  return async (file, context) => {
    const { folderPath } = file;
    if (typeof folderPath !== 'string' || folderPath === '/') return false;
    const path = await folderPathFor(file, key, () => lookup(context));
    if (path === null) return false;
    return folderPath === path || (subfolders && folderPath.startsWith(`${path}/`));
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
