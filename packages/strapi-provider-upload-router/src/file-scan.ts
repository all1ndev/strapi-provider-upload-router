import type { Core, Data } from '@strapi/types';

import { routerError } from './errors.ts';
import { isRecord } from './guards.ts';

const FILE_UID = 'plugin::upload.file';

/** A row of the files table, with the selected columns (any of them may be missing or null). */
export type FileRow = { readonly id: Data.ID } & Readonly<Record<string, unknown>>;

/**
 * A filter for rows whose provider is none of `providers`. SQL's `NOT IN` never matches `NULL`, so
 * rows without a provider need their own condition.
 */
export function providerNotIn(providers: readonly string[]): {
  $or: readonly Record<string, unknown>[];
} {
  return { $or: [{ provider: { $notIn: [...providers] } }, { provider: { $null: true } }] };
}

/** The `batchSize` option the scanning helpers share, checked. Default 100. */
export function readBatchSize(caller: string, value: unknown): number {
  const batchSize = value ?? 100;
  if (typeof batchSize !== 'number' || !Number.isInteger(batchSize) || batchSize < 1) {
    throw routerError(`${caller}: "batchSize" must be a positive integer.`);
  }
  return batchSize;
}

/** The `dryRun` option the writing helpers share, checked. Default `true`. */
export function readDryRun(caller: string, value: unknown): boolean {
  const dryRun = value ?? true;
  if (typeof dryRun !== 'boolean') throw routerError(`${caller}: "dryRun" must be true or false.`);
  return dryRun;
}

/**
 * The rows a query returned. Strapi types query results loosely, and `id` drives the pagination
 * cursor, so a row without a numeric id stops the scan instead of looping or skipping rows.
 */
function fileRows(caller: string, value: unknown): readonly FileRow[] {
  if (!Array.isArray(value)) {
    throw routerError(`${caller}: the files query did not return a list of rows.`);
  }
  return value.map((row: unknown): FileRow => {
    if (!isRecord(row) || typeof row['id'] !== 'number') {
      throw routerError(`${caller}: the files query returned a row without a numeric id.`);
    }
    return { ...row, id: row['id'] };
  });
}

/**
 * Pages through the upload plugin's files table in id order, `batchSize` rows at a time, and calls
 * `visit` for each row matching `where`. Paging by id rather than offset keeps the scan correct
 * when `visit` updates the rows it gets.
 */
export async function scanFiles(
  strapi: Core.Strapi,
  options: {
    readonly caller: string;
    readonly select: readonly string[];
    readonly where?: Readonly<Record<string, unknown>>;
    readonly batchSize: number;
  },
  visit: (row: FileRow) => Promise<void> | void,
): Promise<void> {
  const files = strapi.db.query(FILE_UID);
  let lastId: Data.ID = 0;
  for (;;) {
    const rows = fileRows(
      options.caller,
      await files.findMany({
        select: ['id', ...options.select],
        where: { ...options.where, id: { $gt: lastId } },
        orderBy: { id: 'asc' },
        limit: options.batchSize,
      }),
    );
    if (rows.length === 0) return;
    for (const row of rows) {
      lastId = row.id;
      await visit(row);
    }
  }
}

/** Updates one row of the files table. */
export async function updateFile(
  strapi: Core.Strapi,
  id: Data.ID,
  data: Readonly<Record<string, unknown>>,
): Promise<void> {
  await strapi.db.query(FILE_UID).update({ where: { id }, data });
}
