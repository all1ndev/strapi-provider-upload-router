import type { Core } from '@strapi/types';

import { isRecord } from './child.ts';
import { routerError } from './errors.ts';
import { checkResult } from './test-result.ts';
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
  return async (file, context) => {
    const { folderPath } = file;
    if (typeof folderPath !== 'string' || folderPath === '/') return false;
    const path = await folderPathFor(file, key, () => lookup(context));
    if (path === null) {
      throw new Error(
        `inFolder(${JSON.stringify(pattern)}): the Media Library has no folder "/${key}" (names from the top). Create it, or change the pattern.`,
      );
    }
    return inScope(folderPath, path, scope);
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
 * Matches files whose name matches any of the regular expressions: the name the uploader gave the
 * file, which is the original file name unless they renamed it while uploading. `g` and `y` flags
 * are ignored (they'd make the same expression alternate between matching and not).
 */
export function byName(...patterns: readonly RegExp[]): RouteTest {
  if (patterns.length === 0) throw routerError('byName() needs at least one regular expression.');
  const expressions = patterns.map((pattern) => {
    if (!(pattern instanceof RegExp)) {
      throw routerError(
        `byName(): ${describeValue(pattern)} is not a regular expression such as /^invoice-/i.`,
      );
    }
    return new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
  });
  return (file) => {
    const name =
      typeof file.name === 'string'
        ? file.name
        : typeof file.originalFilename === 'string'
          ? file.originalFilename
          : undefined;
    return name !== undefined && expressions.some((expression) => expression.test(name));
  };
}

/** A file's size in bytes: Strapi's `sizeInBytes`, or `size` (kilobytes) when that is missing. */
function sizeInBytes(file: Readonly<RouterFile>): number | undefined {
  if (typeof file.sizeInBytes === 'number') return file.sizeInBytes;
  if (typeof file.size === 'number') return file.size * 1000;
  return undefined;
}

function checkBytes(name: string, bytes: number): void {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    throw routerError(`${name}() needs a size in bytes (a non-negative number).`);
  }
}

/**
 * Matches files larger than `bytes`. Uses Strapi's `sizeInBytes`, or `size` (kilobytes) when that
 * is missing. Files with no size don't match.
 */
export function largerThan(bytes: number): RouteTest {
  checkBytes('largerThan', bytes);
  return (file) => {
    const size = sizeInBytes(file);
    return size !== undefined && size > bytes;
  };
}

/**
 * Matches files smaller than `bytes`. Uses Strapi's `sizeInBytes`, or `size` (kilobytes) when that
 * is missing. Files with no size don't match (unlike `not(largerThan(…))`, which matches them).
 */
export function smallerThan(bytes: number): RouteTest {
  checkBytes('smallerThan', bytes);
  return (file) => {
    const size = sizeInBytes(file);
    return size !== undefined && size < bytes;
  };
}

export type ImageSize = {
  /** Match images wider than this many pixels. */
  readonly width?: number;
  /** Match images taller than this many pixels. */
  readonly height?: number;
};

/**
 * Matches images wider than `width` or taller than `height` (either is enough), using the
 * dimensions Strapi reads from the image. Files without dimensions (anything but images) don't
 * match.
 */
export function imageLargerThan(size: ImageSize): RouteTest {
  const { width, height } = isRecord(size) ? size : {};
  const valid = (value: unknown): boolean =>
    value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
  if ((width === undefined && height === undefined) || !valid(width) || !valid(height)) {
    throw routerError(
      'imageLargerThan() needs a width and/or height in pixels, such as { width: 4000 }.',
    );
  }
  return (file) =>
    (width !== undefined && typeof file.width === 'number' && file.width > width) ||
    (height !== undefined && typeof file.height === 'number' && file.height > height);
}

/**
 * Matches files the upload attaches to an entry: a Content API upload with `ref` (the content
 * type, e.g. `'api::invoice.invoice'`), `refId` and `field`, or server code passing the same to
 * Strapi's upload service. With `field`, only uploads into that field match. Files attached to an
 * entry later, by picking them in the Content Manager, don't: they were uploaded unattached.
 */
export function forRelation(uid: string, field?: string): RouteTest {
  if (typeof uid !== 'string' || !/^([\w-]+::)?[\w-]+\.[\w-]+$/.test(uid)) {
    throw routerError(
      `forRelation(): ${describeValue(uid)} is not a content type uid such as 'api::invoice.invoice'.`,
    );
  }
  if (field !== undefined && (typeof field !== 'string' || field.trim() === '')) {
    throw routerError(
      `forRelation(${JSON.stringify(uid)}): the field must be a field name such as 'attachments'.`,
    );
  }
  return (file) => {
    const related = file['related'];
    return (
      Array.isArray(related) &&
      related.some(
        (entry: unknown) =>
          isRecord(entry) &&
          entry['__type'] === uid &&
          (field === undefined ||
            (isRecord(entry['__pivot']) && entry['__pivot']['field'] === field)),
      )
    );
  };
}

function describeValue(value: unknown): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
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
      if (!checkResult(await test(file, context), 'a test inside and()')) return false;
    }
    return true;
  };
}

/** Matches when any test matches. Runs them in order and stops at the first that does. */
export function or(...tests: readonly RouteTest[]): RouteTest {
  checkTests('or', tests);
  return async (file, context) => {
    for (const test of tests) {
      if (checkResult(await test(file, context), 'a test inside or()')) return true;
    }
    return false;
  };
}

/** Matches when the test doesn't. */
export function not(test: RouteTest): RouteTest {
  checkTests('not', [test]);
  return async (file, context) => !checkResult(await test(file, context), 'the test inside not()');
}

/** Who uploaded a file, read from the HTTP request that triggered the upload. */
export type Uploader = {
  /** The API that handled the upload: the admin panel's, or the Content API (`/api/upload`). */
  readonly api: 'admin' | 'content-api';
  /**
   * The auth strategy that authenticated the request, as Strapi names it: `'admin'` (admin panel
   * login), `'admin-token'` (admin API tokens), `'users-permissions'` (end users and the Public
   * role), `'content-api-token'` (API tokens), or a custom strategy's name. `undefined` for routes
   * without authentication.
   */
  readonly strategy: string | undefined;
  /**
   * The signed-in user, when there is one: an admin user (with `roles`) or a Users & Permissions
   * user (with `role`). Content API tokens and the Public role have none.
   */
  readonly user: Readonly<Record<string, unknown>> | undefined;
};

/** The uploader of the request in progress, or undefined outside an admin/Content API request. */
export function uploaderOf(strapi: Core.Strapi): Uploader | undefined {
  const request: unknown = strapi.requestContext.get();
  if (!isRecord(request) || !isRecord(request['state'])) return undefined;
  const state = request['state'];
  const route = state['route'];
  const info = isRecord(route) ? route['info'] : undefined;
  const api = isRecord(info) ? info['type'] : undefined;
  if (api !== 'admin' && api !== 'content-api') return undefined;
  const auth = state['auth'];
  const strategy =
    isRecord(auth) && isRecord(auth['strategy']) ? auth['strategy']['name'] : undefined;
  const user = state['user'];
  return Object.freeze({
    api,
    strategy: typeof strategy === 'string' ? strategy : undefined,
    user: isRecord(user) ? user : undefined,
  });
}

/** Catches `test: fromAdmin` (the factory itself), which would silently never match. */
function checkNoArguments(name: string, args: readonly unknown[]): void {
  if (args.length > 0) {
    throw routerError(`${name}() takes no arguments; write test: ${name}(), with the parentheses.`);
  }
}

/**
 * Matches files uploaded through the admin panel (the Media Library, or the Content Manager's
 * media fields). Uploads outside an HTTP request (`strapi import`/`transfer`, scripts, cron jobs)
 * match neither `fromAdmin()` nor `fromContentApi()`.
 */
export function fromAdmin(...args: readonly never[]): RouteTest {
  checkNoArguments('fromAdmin', args);
  return (_file, { strapi }) => uploaderOf(strapi)?.api === 'admin';
}

/**
 * Matches files uploaded through the Content API (`POST /api/upload`): your frontend's users, API
 * tokens, or the Public role. Uploads outside an HTTP request match neither this nor
 * `fromAdmin()`.
 */
export function fromContentApi(...args: readonly never[]): RouteTest {
  checkNoArguments('fromContentApi', args);
  return (_file, { strapi }) => uploaderOf(strapi)?.api === 'content-api';
}

/** The roles `byRole()` matches, per kind of user. */
export type ByRoleOptions = {
  /**
   * Admin panel users' roles, by code (`'strapi-super-admin'`, `'strapi-editor'`,
   * `'strapi-author'`) or name (`'Editor'`). Only uploads signed in through the admin panel match.
   */
  readonly admin?: readonly string[];
  /**
   * Users & Permissions roles, by type (`'authenticated'`) or name. Only uploads by a signed-in
   * Users & Permissions user match.
   */
  readonly usersPermissions?: readonly string[];
};

/** A role's identifiers: `fields` of each role object, as strings. */
function roleIds(roles: readonly unknown[], fields: readonly string[]): string[] {
  return roles.flatMap((role: unknown) =>
    isRecord(role)
      ? fields
          .map((field) => role[field])
          .filter((value): value is string => typeof value === 'string')
      : [],
  );
}

function readRoleList(key: keyof ByRoleOptions, value: unknown): ReadonlySet<string> {
  if (value === undefined) return new Set();
  if (
    !Array.isArray(value) ||
    value.some((role: unknown) => typeof role !== 'string' || role.trim() === '')
  ) {
    throw routerError(`byRole(): "${key}" must be an array of role names such as ['Editor'].`);
  }
  return new Set(value as readonly string[]);
}

/**
 * Matches files uploaded by a signed-in user with one of these roles. Admin roles and Users &
 * Permissions roles are listed apart, so a Users & Permissions role can never pass for an admin
 * role of the same name. Uploads without a signed-in user (API tokens, the Public role, no
 * request) don't match.
 *
 * @example byRole({ admin: ['strapi-editor'], usersPermissions: ['authenticated'] })
 */
export function byRole(roles: ByRoleOptions): RouteTest {
  if (!isRecord(roles) || Array.isArray(roles)) {
    throw routerError(
      `byRole(): pass { admin: [...], usersPermissions: [...] }, such as byRole({ admin: ['strapi-editor'] }); got ${describeValue(roles)}.`,
    );
  }
  const unknown = Object.keys(roles).find((key) => key !== 'admin' && key !== 'usersPermissions');
  if (unknown !== undefined) {
    throw routerError(`byRole(): unknown key "${unknown}"; expected admin, usersPermissions.`);
  }
  const admin = readRoleList('admin', roles.admin);
  const usersPermissions = readRoleList('usersPermissions', roles.usersPermissions);
  if (admin.size === 0 && usersPermissions.size === 0) {
    throw routerError('byRole() needs at least one role.');
  }
  return (_file, { strapi }) => {
    const uploader = uploaderOf(strapi);
    const user = uploader?.user;
    if (user === undefined) return false;
    if (uploader?.strategy === 'admin') {
      const userRoles: unknown = user['roles'];
      return roleIds(Array.isArray(userRoles) ? (userRoles as unknown[]) : [], [
        'code',
        'name',
      ]).some((role) => admin.has(role));
    }
    if (uploader?.strategy === 'users-permissions') {
      return roleIds([user['role']], ['type', 'name']).some((role) => usersPermissions.has(role));
    }
    return false;
  };
}

/**
 * Matches when `test` returns `true` for the file's uploader (see `Uploader`): the API, the auth
 * strategy and the signed-in user. Not called for uploads outside an admin or Content API request,
 * which don't match.
 *
 * @example byUploader(({ strategy }) => strategy === 'content-api-token')
 */
export function byUploader(
  test: (uploader: Uploader, file: Readonly<RouterFile>) => boolean | Promise<boolean>,
): RouteTest {
  if (typeof test !== 'function') {
    throw routerError('byUploader() needs a function (uploader, file) => boolean.');
  }
  return async (file, { strapi }) => {
    const uploader = uploaderOf(strapi);
    return (
      uploader !== undefined && checkResult(await test(uploader, file), "byUploader()'s function")
    );
  };
}
