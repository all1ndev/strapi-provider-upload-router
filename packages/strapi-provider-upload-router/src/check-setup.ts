import type { Core } from '@strapi/types';

import { routerError } from './errors.ts';
import { isRecord } from './guards.ts';
import { reportStoredRoutes } from './report-routes.ts';
import { lookupFolderPath } from './strapi/folders.ts';
import { readUploadConfig } from './strapi/upload-config.ts';
import { folderPatterns, hasUserFolders } from './test-info.ts';

const CALLER = 'checkRouterSetup()';

export type CheckRouterSetupOptions = {
  /** Throw one error listing every problem instead of returning them. Default `false`. */
  readonly throwOnProblems?: boolean;
  /**
   * Also scan the files table for files no configured route can delete or sign. Default `true`.
   * It pages through every file the router stored; turn it off to keep startup fast on a large
   * table and run `reportStoredRoutes()` from a script instead.
   */
  readonly checkFiles?: boolean;
  /** Rows read per batch when checking files. Default 100. */
  readonly batchSize?: number;
};

/** One thing `checkRouterSetup()` found wrong. `message` says what and how to fix it. */
export type RouterSetupProblem =
  | {
      /** An `inFolder()` pattern names a folder that doesn't exist, so uploads into folders fail. */
      readonly kind: 'missing-folder';
      /** The folder, names from the top (`'/private'`). */
      readonly folder: string;
      /** The routes whose test contains the pattern. */
      readonly routes: readonly string[];
      readonly message: string;
    }
  | {
      /** Router files without router metadata, and neither `legacyRoute` nor `fallback` is set. */
      readonly kind: 'files-without-route';
      readonly files: number;
      readonly formats: number;
      readonly message: string;
    }
  | {
      /** Files stored by a route that is no longer configured (renamed or removed). */
      readonly kind: 'unconfigured-route';
      readonly route: string;
      readonly files: number;
      readonly formats: number;
      readonly message: string;
    };

export type RouterSetupReport = {
  /** No problems found. */
  readonly ok: boolean;
  readonly problems: readonly RouterSetupProblem[];
};

/** The configured routes' names and tests. */
function configuredRoutes(
  providerOptions: Readonly<Record<string, unknown>>,
): { readonly name: string; readonly test: unknown }[] {
  const routes = providerOptions['routes'];
  return (Array.isArray(routes) ? (routes as unknown[]) : []).flatMap((route) =>
    isRecord(route) && typeof route['name'] === 'string'
      ? [{ name: route['name'], test: route['test'] }]
      : [],
  );
}

/** Every distinct folder named by `inFolder()` patterns in the routes' tests, with its routes. */
function namedFolders(
  providerOptions: Readonly<Record<string, unknown>>,
): Map<string, { names: readonly string[]; routes: string[] }> {
  const folders = new Map<string, { names: readonly string[]; routes: string[] }>();
  for (const route of configuredRoutes(providerOptions)) {
    for (const { names } of folderPatterns(route.test)) {
      const folder = `/${names.join('/')}`;
      const entry = folders.get(folder) ?? { names, routes: [] };
      if (!entry.routes.includes(route.name)) entry.routes.push(route.name);
      folders.set(folder, entry);
    }
  }
  return folders;
}

/**
 * Checks the router's setup against the database, for problems that otherwise show up as failed
 * uploads, deletes or signed URLs. Call it from `bootstrap()` or a script:
 *
 * - every folder an `inFolder()` pattern names exists (also inside `and()`, `or()` and `not()`;
 *   tests you write yourself aren't looked into). The folders `inUserFolder()` names depend on who
 *   uploads, so they aren't checked; it logs which routes use it;
 * - router files without router metadata have a route (`legacyRoute` or `fallback`);
 * - no files were stored by a route that is no longer configured.
 *
 * Problems are logged as warnings and returned; with `throwOnProblems: true` it throws instead,
 * which stops Strapi from starting when called from `bootstrap()`. It only reads.
 *
 * @example
 * async bootstrap({ strapi }) { await checkRouterSetup(strapi, { throwOnProblems: true }); }
 */
export async function checkRouterSetup(
  strapi: Core.Strapi,
  options: CheckRouterSetupOptions = {},
): Promise<RouterSetupReport> {
  const throwOnProblems = options.throwOnProblems ?? false;
  const checkFiles = options.checkFiles ?? true;
  if (typeof throwOnProblems !== 'boolean') {
    throw routerError(`${CALLER}: "throwOnProblems" must be true or false.`);
  }
  if (typeof checkFiles !== 'boolean') {
    throw routerError(`${CALLER}: "checkFiles" must be true or false.`);
  }
  const { providerOptions } = readUploadConfig(strapi, CALLER);
  const problems: RouterSetupProblem[] = [];

  for (const [folder, { names, routes }] of namedFolders(providerOptions)) {
    if ((await lookupFolderPath(strapi, names)) !== null) continue;
    problems.push({
      kind: 'missing-folder',
      folder,
      routes,
      message: `the Media Library has no folder "${folder}" (inFolder() in ${routes.length === 1 ? 'route' : 'routes'} ${routes.map((route) => `"${route}"`).join(', ')}): uploads into folders fail until it exists. Create it, for example with ensureFolder(strapi, '${folder}').`,
    });
  }

  const perUser = configuredRoutes(providerOptions)
    .filter((route) => hasUserFolders(route.test))
    .map((route) => `"${route.name}"`);
  if (perUser.length > 0) {
    strapi.log.info(
      `Upload router: ${CALLER} doesn't check the folders inUserFolder() names in ${perUser.length === 1 ? 'route' : 'routes'} ${perUser.join(', ')}: they depend on who uploads.`,
    );
  }

  if (checkFiles) {
    const report = await reportStoredRoutes(
      strapi,
      options.batchSize === undefined ? {} : { batchSize: options.batchSize },
    );
    const { files, formats, route } = report.withoutMetadata;
    if (route === undefined && files + formats > 0) {
      problems.push({
        kind: 'files-without-route',
        files,
        formats,
        message: `${String(files)} files and ${String(formats)} formats have no router metadata and neither "legacyRoute" nor "fallback" is set: deleting or signing them fails. Set "legacyRoute" to the route with their storage.`,
      });
    }
    for (const [name, count] of Object.entries(report.routes)) {
      if (count.configured || count.files + count.formats === 0) continue;
      problems.push({
        kind: 'unconfigured-route',
        route: name,
        files: count.files,
        formats: count.formats,
        message: `${String(count.files)} files and ${String(count.formats)} formats were stored by route "${name}", which is no longer configured: deleting or signing them fails. Put the route back in the config, or if you renamed it, run renameRoute().`,
      });
    }
  }

  if (problems.length > 0 && throwOnProblems) {
    throw routerError(
      `${CALLER} found ${String(problems.length)} problem(s):\n${problems.map((problem) => `- ${problem.message}`).join('\n')}`,
    );
  }
  for (const problem of problems) strapi.log.warn(`Upload router: ${problem.message}`);
  return { ok: problems.length === 0, problems };
}
