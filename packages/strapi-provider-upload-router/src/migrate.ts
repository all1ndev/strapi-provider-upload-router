import type { Core } from '@strapi/types';

import { isRecord } from './child.ts';
import { routerError } from './errors.ts';
import { readRouterMetadata, routerProviderMetadata } from './metadata.ts';

const FILE_UID = 'plugin::upload.file';

export type MigrateLegacyFilesOptions = {
  /**
   * Only count what would change; write nothing. **Default `true`**: pass `dryRun: false` to
   * migrate.
   */
  readonly dryRun?: boolean;
  /** Rows read and written per batch. Default 100. */
  readonly batchSize?: number;
};

export type MigrateLegacyFilesReport = {
  readonly dryRun: boolean;
  /** Per old provider: the route its files go to and how many files (rows) were (or would be) migrated. */
  readonly migrated: Readonly<Record<string, { readonly route: string; readonly files: number }>>;
  /**
   * Files of providers that are neither mapped nor the router, per provider. Strapi doesn't hand
   * them to the router: map them too, or they stay with a provider that isn't configured. Rows with
   * no provider (`NULL`, only possible if the table was edited by hand) are counted under `"null"`.
   */
  readonly unmapped: Readonly<Record<string, number>>;
};

type FileRow = {
  readonly id: number;
  readonly provider: unknown;
  readonly provider_metadata: unknown;
  readonly formats: unknown;
};

/**
 * The rows a query returned. Strapi types query results loosely, and `id` drives the pagination
 * cursor, so a row without a numeric id stops the migration instead of looping or skipping rows.
 */
function fileRows(value: unknown): readonly FileRow[] {
  if (!Array.isArray(value)) {
    throw routerError('migrateLegacyFiles(): the files query did not return a list of rows.');
  }
  return value.map((row: unknown): FileRow => {
    if (!isRecord(row) || typeof row['id'] !== 'number') {
      throw routerError(
        'migrateLegacyFiles(): the files query returned a row without a numeric id.',
      );
    }
    return {
      id: row['id'],
      provider: row['provider'],
      provider_metadata: row['provider_metadata'],
      formats: row['formats'],
    };
  });
}

/** The upload plugin's configured provider name and the router's route names. */
function readUploadConfig(strapi: Core.Strapi): { provider: string; routes: Set<string> } {
  const config: unknown = strapi.config.get('plugin::upload');
  const provider = isRecord(config) ? config['provider'] : undefined;
  const providerOptions = isRecord(config) ? config['providerOptions'] : undefined;
  const routes = isRecord(providerOptions) ? providerOptions['routes'] : undefined;
  if (typeof provider !== 'string' || !Array.isArray(routes)) {
    throw routerError(
      'migrateLegacyFiles(): the upload plugin is not configured with the router (config/plugins: upload.config.provider and providerOptions.routes).',
    );
  }
  const names = new Set<string>();
  for (const route of routes) {
    if (isRecord(route) && typeof route['name'] === 'string') names.add(route['name']);
  }
  return { provider, routes: names };
}

/** The router metadata for a stored file or format that `route` holds, keeping any it has. */
function wrap(route: string, providerMetadata: unknown): unknown {
  const existing = readRouterMetadata({
    hash: '',
    provider_metadata: isRecord(providerMetadata) ? providerMetadata : null,
  });
  return existing === undefined
    ? routerProviderMetadata(route, providerMetadata)
    : providerMetadata;
}

function wrapFormats(route: string, formats: unknown): unknown {
  if (!isRecord(formats)) return formats;
  const result: Record<string, unknown> = {};
  for (const [key, format] of Object.entries(formats)) {
    result[key] = isRecord(format)
      ? { ...format, provider_metadata: wrap(route, format['provider_metadata']) }
      : format;
  }
  return result;
}

/**
 * Hands files stored by other providers to the router, once: for every file whose `provider` is a
 * key of `providers`, sets `provider` to the router and wraps the file's (and its formats')
 * `provider_metadata` in router metadata for the mapped route. The child provider's own metadata
 * is kept inside, so the route's provider finds the file as before. Files and their storage are
 * not touched; only database rows change.
 *
 * Map each old provider to the route whose provider has the same storage (same bucket, folder…).
 * Run it from a script or `bootstrap`, with `dryRun: false` once the dry run's report looks right.
 *
 * @example
 * await migrateLegacyFiles(strapi, { 'aws-s3': 'archive', local: 'public' }, { dryRun: false });
 */
export async function migrateLegacyFiles(
  strapi: Core.Strapi,
  providers: Readonly<Record<string, string>>,
  options: MigrateLegacyFilesOptions = {},
): Promise<MigrateLegacyFilesReport> {
  const dryRun = options.dryRun ?? true;
  const batchSize = options.batchSize ?? 100;
  if (typeof dryRun !== 'boolean') {
    throw routerError('migrateLegacyFiles(): "dryRun" must be true or false.');
  }
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw routerError('migrateLegacyFiles(): "batchSize" must be a positive integer.');
  }
  const { provider: router, routes } = readUploadConfig(strapi);
  const mapping = isRecord(providers) ? Object.entries(providers) : [];
  if (mapping.length === 0) {
    throw routerError(
      `migrateLegacyFiles(): map each old provider to a route, such as { 'aws-s3': 'archive' }.`,
    );
  }
  for (const [old, route] of mapping) {
    if (old === router) {
      throw routerError(
        `migrateLegacyFiles(): "${old}" is the router itself; map old providers only.`,
      );
    }
    if (typeof route !== 'string' || !routes.has(route)) {
      throw routerError(
        `migrateLegacyFiles(): "${old}" maps to ${JSON.stringify(route)}, which is not a configured route (${[...routes].join(', ')}).`,
      );
    }
  }

  const files = strapi.db.query(FILE_UID);
  const routeOf = new Map(mapping);
  const migrated: Record<string, { route: string; files: number }> = {};
  for (const [old, route] of mapping) migrated[old] = { route, files: 0 };

  let lastId = 0;
  for (;;) {
    const rows = fileRows(
      await files.findMany({
        select: ['id', 'provider', 'provider_metadata', 'formats'],
        where: { provider: { $in: [...routeOf.keys()] }, id: { $gt: lastId } },
        orderBy: { id: 'asc' },
        limit: batchSize,
      }),
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      lastId = row.id;
      const old = typeof row.provider === 'string' ? row.provider : '';
      const route = routeOf.get(old);
      const counter = migrated[old];
      if (route === undefined || counter === undefined) continue;
      counter.files += 1;
      if (dryRun) continue;
      await files.update({
        where: { id: row.id },
        data: {
          provider: router,
          provider_metadata: wrap(route, row.provider_metadata),
          formats: wrapFormats(route, row.formats),
        },
      });
    }
  }

  const unmapped: Record<string, number> = {};
  lastId = 0;
  for (;;) {
    const rows = fileRows(
      await files.findMany({
        select: ['id', 'provider'],
        // SQL's NOT IN never matches NULL, so rows without a provider need their own condition.
        where: {
          $or: [
            { provider: { $notIn: [router, ...routeOf.keys()] } },
            { provider: { $null: true } },
          ],
          id: { $gt: lastId },
        },
        orderBy: { id: 'asc' },
        limit: batchSize,
      }),
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      lastId = row.id;
      const name = typeof row.provider === 'string' ? row.provider : String(row.provider);
      unmapped[name] = (unmapped[name] ?? 0) + 1;
    }
  }

  const total = Object.values(migrated).reduce((sum, { files: count }) => sum + count, 0);
  strapi.log.info(
    `Upload router: migrateLegacyFiles ${dryRun ? 'dry run: would migrate' : 'migrated'} ${String(total)} files (${Object.entries(
      migrated,
    )
      .map(([old, { route, files: count }]) => `${old} -> ${route}: ${String(count)}`)
      .join(', ')})${
      Object.keys(unmapped).length === 0
        ? ''
        : `; not mapped: ${Object.entries(unmapped)
            .map(([name, count]) => `${name}: ${String(count)}`)
            .join(', ')}`
    }.`,
  );
  return { dryRun, migrated, unmapped };
}
