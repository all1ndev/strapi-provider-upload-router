import type { Core, Data } from '@strapi/types';

import { routerError } from './errors.ts';
import { readBatchSize, readDryRun, scanFiles, updateFile } from './file-scan.ts';
import { isRecord } from './guards.ts';
import { storedRoute } from './metadata.ts';
import { readUploadConfig } from './strapi/upload-config.ts';
import type { RouteName } from './types.ts';

const CALLER = 'renameRoute()';

export type RenameRouteOptions = {
  /**
   * Only count what would change; write nothing. **Default `true`**: pass `dryRun: false` to
   * rename.
   */
  readonly dryRun?: boolean;
  /** Rows read and written per batch. Default 100. */
  readonly batchSize?: number;
};

export type RenameRouteReport = {
  readonly dryRun: boolean;
  readonly from: string;
  readonly to: string;
  /** Files (rows) whose own metadata names the old route, and were (or would be) rewritten. */
  readonly files: number;
  /** Image formats whose metadata names the old route, and were (or would be) rewritten. */
  readonly formats: number;
  /**
   * Ids of rows left alone because their metadata already has a target under the new name next to
   * the old one: renaming would lose one of them.
   */
  readonly conflicts: readonly Data.ID[];
};

type Rewrite =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'renamed'; readonly value: Record<string, unknown> };

/** A file's or format's `provider_metadata` with `from` renamed to `to` in its router metadata. */
function rewrite(providerMetadata: unknown, from: string, to: string): Rewrite {
  if (storedRoute(providerMetadata) === undefined || !isRecord(providerMetadata)) {
    return { kind: 'unchanged' };
  }
  const router = providerMetadata['router'];
  if (!isRecord(router) || !isRecord(router['targets'])) return { kind: 'unchanged' };
  const targets = router['targets'];
  const primary = router['primary'];
  if (primary !== from && !Object.hasOwn(targets, from)) return { kind: 'unchanged' };
  if (Object.hasOwn(targets, from) && Object.hasOwn(targets, to)) return { kind: 'conflict' };
  const renamedTargets = Object.fromEntries(
    Object.entries(targets).map(([name, target]) => [name === from ? to : name, target]),
  );
  return {
    kind: 'renamed',
    value: {
      ...providerMetadata,
      router: { ...router, primary: primary === from ? to : primary, targets: renamedTargets },
    },
  };
}

function checkName(key: 'from' | 'to', value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw routerError(`${CALLER}: "${key}" must be a route name.`);
  }
  return value;
}

/**
 * Renames a route in the stored files: rewrites the router metadata (`primary` and the `targets`
 * key) of every file and format that names `from`, so they belong to `to`. Rename the route in
 * the config first, keeping its provider and storage the same, then run this once: the child
 * provider's own metadata is kept as it is, so `to`'s provider must find the files where `from`'s
 * put them. Only database rows change.
 *
 * It's a **dry run by default**. `to` must be a configured route and `from` must not be. Pages
 * through the files table in batches, so a failed run can simply be run again.
 *
 * @example
 * await renameRoute(strapi, 'secret', 'private', { dryRun: false });
 */
export async function renameRoute(
  strapi: Core.Strapi,
  from: string,
  to: RouteName,
  options: RenameRouteOptions = {},
): Promise<RenameRouteReport> {
  const oldName = checkName('from', from);
  const newName = checkName('to', to);
  const dryRun = readDryRun(CALLER, options.dryRun);
  const batchSize = readBatchSize(CALLER, options.batchSize);
  if (oldName === newName) throw routerError(`${CALLER}: "from" and "to" are the same route.`);
  const { provider: router, routes } = readUploadConfig(strapi, CALLER);
  if (!routes.has(newName)) {
    throw routerError(
      `${CALLER}: "${newName}" is not a configured route (${[...routes].join(', ')}). Rename the route in the config first, then run this.`,
    );
  }
  if (routes.has(oldName)) {
    throw routerError(
      `${CALLER}: "${oldName}" is still a configured route. Rename it in the config first; files can't be moved between two configured routes this way, since only metadata changes.`,
    );
  }

  let files = 0;
  let formats = 0;
  const conflicts: Data.ID[] = [];
  await scanFiles(
    strapi,
    {
      caller: CALLER,
      select: ['provider_metadata', 'formats'],
      where: { provider: router },
      batchSize,
    },
    async (row) => {
      const file = rewrite(row['provider_metadata'], oldName, newName);
      const rawFormats = row['formats'];
      const formatRewrites = isRecord(rawFormats)
        ? Object.entries(rawFormats).map(([key, format]) => ({
            key,
            format,
            result: isRecord(format)
              ? rewrite(format['provider_metadata'], oldName, newName)
              : ({ kind: 'unchanged' } as const),
          }))
        : [];
      if (
        file.kind === 'conflict' ||
        formatRewrites.some(({ result }) => result.kind === 'conflict')
      ) {
        conflicts.push(row.id);
        return;
      }
      const renamedFormats = formatRewrites.filter(({ result }) => result.kind === 'renamed');
      if (file.kind === 'unchanged' && renamedFormats.length === 0) return;
      if (file.kind === 'renamed') files += 1;
      formats += renamedFormats.length;
      if (dryRun) return;
      const data: Record<string, unknown> = {};
      if (file.kind === 'renamed') data['provider_metadata'] = file.value;
      if (renamedFormats.length > 0) {
        data['formats'] = Object.fromEntries(
          formatRewrites.map(({ key, format, result }) => [
            key,
            result.kind === 'renamed' && isRecord(format)
              ? { ...format, provider_metadata: result.value }
              : format,
          ]),
        );
      }
      await updateFile(strapi, row.id, data);
    },
  );

  strapi.log.info(
    `Upload router: renameRoute ${dryRun ? 'dry run: would rename' : 'renamed'} "${oldName}" to "${newName}" in ${String(files)} files and ${String(formats)} formats${
      conflicts.length === 0
        ? ''
        : `; left alone, since they already have a "${newName}" target: rows ${conflicts.join(', ')}`
    }.`,
  );
  return { dryRun, from: oldName, to: newName, files, formats, conflicts };
}
