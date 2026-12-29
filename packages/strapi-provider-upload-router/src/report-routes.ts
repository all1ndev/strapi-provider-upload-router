import type { Core } from '@strapi/types';

import { providerNotIn, readBatchSize, scanFiles } from './file-scan.ts';
import { isRecord } from './guards.ts';
import { storedRoute } from './metadata.ts';
import { readUploadConfig } from './strapi/upload-config.ts';
import type { RouteName, StoredRouteName } from './types.ts';

const CALLER = 'reportStoredRoutes()';

export type ReportStoredRoutesOptions = {
  /** Rows read per batch. Default 100. */
  readonly batchSize?: number;
};

/** How many stored files (rows) and image formats one route holds. */
export type StoredRouteCount = {
  /** Whether the route is in the current config. Files of a route that isn't can't be deleted or signed. */
  readonly configured: boolean;
  /** Files (rows) whose original the route stores. */
  readonly files: number;
  /** Image formats (thumbnail, small…) the route stores, across all files. */
  readonly formats: number;
};

export type StoredRoutesReport = {
  /**
   * Per route name, every configured route (even with no files) and every route that stored
   * metadata names. A route with `configured: false` and files in it was renamed or removed.
   */
  readonly routes: Readonly<Record<StoredRouteName, StoredRouteCount>>;
  /**
   * Router files (and formats) with no router metadata, such as rows handed over by hand. They go
   * to `route`: `legacyRoute`, else `fallback`, or nowhere when neither is set.
   */
  readonly withoutMetadata: {
    readonly files: number;
    readonly formats: number;
    readonly route: RouteName | undefined;
  };
  /**
   * Files of other providers, per provider, which Strapi doesn't hand to the router. Rows with no
   * provider are counted under `"null"`. `migrateLegacyFiles()` hands them over.
   */
  readonly otherProviders: Readonly<Record<string, number>>;
};

/**
 * Counts the files the router stored, per route, read-only. Run it before renaming or removing a
 * route: a route with files can't be dropped from the config without breaking deletes and signed
 * URLs for those files. Pages through the files table in batches.
 *
 * @example
 * const { routes } = await reportStoredRoutes(strapi);
 * // { public: { configured: true, files: 1200, formats: 3400 }, old: { configured: false, files: 3, formats: 0 } }
 */
export async function reportStoredRoutes(
  strapi: Core.Strapi,
  options: ReportStoredRoutesOptions = {},
): Promise<StoredRoutesReport> {
  const batchSize = readBatchSize(CALLER, options.batchSize);
  const { provider: router, routes: configured, legacyRoute } = readUploadConfig(strapi, CALLER);

  const routes = new Map<string, { configured: boolean; files: number; formats: number }>();
  for (const name of configured) routes.set(name, { configured: true, files: 0, formats: 0 });
  const countFor = (name: string): { files: number; formats: number } => {
    let count = routes.get(name);
    if (count === undefined) {
      count = { configured: false, files: 0, formats: 0 };
      routes.set(name, count);
    }
    return count;
  };
  const withoutMetadata = { files: 0, formats: 0, route: legacyRoute };

  await scanFiles(
    strapi,
    {
      caller: CALLER,
      select: ['provider_metadata', 'formats'],
      where: { provider: router },
      batchSize,
    },
    (row) => {
      const route = storedRoute(row['provider_metadata']);
      if (route === undefined) withoutMetadata.files += 1;
      else countFor(route).files += 1;
      const formats = row['formats'];
      if (!isRecord(formats)) return;
      for (const format of Object.values(formats)) {
        if (!isRecord(format)) continue;
        const formatRoute = storedRoute(format['provider_metadata']);
        if (formatRoute === undefined) withoutMetadata.formats += 1;
        else countFor(formatRoute).formats += 1;
      }
    },
  );

  const otherProviders: Record<string, number> = {};
  await scanFiles(
    strapi,
    { caller: CALLER, select: ['provider'], where: providerNotIn([router]), batchSize },
    (row) => {
      const provider = row['provider'];
      const name = typeof provider === 'string' ? provider : String(provider);
      otherProviders[name] = (otherProviders[name] ?? 0) + 1;
    },
  );

  return { routes: Object.fromEntries(routes), withoutMetadata, otherProviders };
}
