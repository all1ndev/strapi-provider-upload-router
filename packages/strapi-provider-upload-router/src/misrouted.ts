import type { Core, Data } from '@strapi/types';

import { readRouterOptions } from './config.ts';
import { evaluateRoutes } from './decide.ts';
import { describeError } from './errors.ts';
import { type FileRow, readBatchSize, scanFiles } from './file-scan.ts';
import { storedRoute } from './metadata.ts';
import { isUnanswerable, replayContext } from './replay.ts';
import { readUploadConfig } from './strapi/upload-config.ts';
import type { RouteDecision, RouteName, RouterFile, RouteTest, StoredRouteName } from './types.ts';

const CALLER = 'findMisroutedFiles()';

/** The columns of a stored original that route tests can read, as Strapi had them at upload. */
const FILE_FIELDS = [
  'name',
  'hash',
  'ext',
  'mime',
  'size',
  'width',
  'height',
  'url',
  'folderPath',
  'provider_metadata',
] as const;

export type FindMisroutedFilesOptions = {
  /** Rows read per batch. Default 100. */
  readonly batchSize?: number;
};

/** A stored file, as the report names it. */
export type StoredFileRef = {
  readonly id: Data.ID;
  readonly name: string;
  /** Strapi's `folderPath` now (path ids, `'/'` for the root). */
  readonly folderPath: string | undefined;
  /** The route that stored it. */
  readonly stored: StoredRouteName;
};

export type MisroutedFilesReport = {
  /** Router files with router metadata that were checked. */
  readonly checked: number;
  /** Files the current routes would send to another route than the one that stored them. */
  readonly misrouted: readonly (StoredFileRef & { readonly current: RouteName })[];
  /**
   * Files whose route depends on a test that reads the upload request (`fromAdmin()`,
   * `fromContentApi()`, `fromServer()`, `byRole()`, `byUploader()`, `inUserFolder()`,
   * `forRelation()`), which a stored file no longer has. They're reported, not guessed.
   */
  readonly unknown: readonly (StoredFileRef & { readonly reason: string })[];
  /** Files no current route would take (no match, several matches, or a test that threw). */
  readonly failed: readonly (StoredFileRef & { readonly error: string })[];
};

function storedFile(row: FileRow): RouterFile {
  const file: Record<string, unknown> = {};
  for (const field of FILE_FIELDS) {
    const value = row[field];
    if (value !== null && value !== undefined) file[field] = value;
  }
  const size = file['size'];
  if (typeof size === 'string' && size.trim() !== '' && Number.isFinite(Number(size))) {
    file['size'] = Number(size);
  }
  return { ...file, hash: typeof row['hash'] === 'string' ? row['hash'] : String(row.id) };
}

/**
 * Re-runs the current route tests on every stored original, with its current folder, and lists
 * the files whose stored route differs from the one they'd get now: a file moved into a private
 * folder after upload (routing happens only at upload), or rules that changed since. Read-only;
 * pages through the files table in batches.
 *
 * Image formats aren't checked: they follow their original. Tests that read the upload request
 * can't answer for a stored file, so files whose decision needs one are listed in `unknown`.
 * Tests you write yourself that read the request see none, as in a script.
 *
 * @example
 * const { misrouted } = await findMisroutedFiles(strapi);
 * // [{ id: 42, name: 'payroll.pdf', folderPath: '/1', stored: 'public', current: 'private' }]
 */
export async function findMisroutedFiles(
  strapi: Core.Strapi,
  options: FindMisroutedFilesOptions = {},
): Promise<MisroutedFilesReport> {
  const batchSize = readBatchSize(CALLER, options.batchSize);
  const { provider: router, providerOptions } = readUploadConfig(strapi, CALLER);
  const { routes, fallback } = readRouterOptions(providerOptions);

  const context = replayContext(strapi);

  /** The current routes' decision for a stored file, and why it can't be made, if it can't. */
  const replay = async (
    file: RouterFile,
  ): Promise<{ decision: RouteDecision; unanswerable: string | undefined }> => {
    const unanswerable: string[] = [];
    const replayed = routes.map(({ name, test }) => ({
      name,
      test: (async (snapshot, testContext) => {
        try {
          return await test(snapshot, testContext);
        } catch (error) {
          if (isUnanswerable(error)) unanswerable.push(describeError(error));
          throw error;
        }
      }) satisfies RouteTest,
    }));
    const decision = await evaluateRoutes(replayed, fallback, Object.freeze(file), context);
    return { decision, unanswerable: unanswerable[0] };
  };

  let checked = 0;
  const misrouted: (StoredFileRef & { current: string })[] = [];
  const unknown: (StoredFileRef & { reason: string })[] = [];
  const failed: (StoredFileRef & { error: string })[] = [];
  await scanFiles(
    strapi,
    { caller: CALLER, select: FILE_FIELDS, where: { provider: router }, batchSize },
    async (row) => {
      const stored = storedRoute(row['provider_metadata']);
      if (stored === undefined) return;
      checked += 1;
      const file = storedFile(row);
      const ref: StoredFileRef = {
        id: row.id,
        name: typeof file.name === 'string' ? file.name : file.hash,
        folderPath: typeof file.folderPath === 'string' ? file.folderPath : undefined,
        stored,
      };
      const { decision, unanswerable } = await replay(file);
      if (unanswerable !== undefined) unknown.push({ ...ref, reason: unanswerable });
      else if (decision.route === undefined) failed.push({ ...ref, error: decision.error });
      else if (decision.route !== stored) misrouted.push({ ...ref, current: decision.route });
    },
  );
  return { checked, misrouted, unknown, failed };
}
