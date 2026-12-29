import type { Core, Data } from '@strapi/types';

import { ensureFolderAt } from './folder-creation.ts';
import type { CheckFolderPath } from './patterns.ts';

export type EnsureFolderReport = {
  /** The folder's database id, which an upload's `folder` field takes. */
  readonly id: Data.ID;
  /** The folder's Strapi `path` of path ids (e.g. `'/1/4'`), as files in it have in `folderPath`. */
  readonly path: string;
  /** The folders that were missing and were created, from the top: `['/private', '/private/reports']`. */
  readonly created: readonly string[];
};

/**
 * Creates the Media Library folder at `path` (names from the top, as in `inFolder()`), with any
 * missing folders above it, and does nothing for the levels that exist. Folders are created
 * through Strapi's folder service, like the Media Library creates them. Call it from `bootstrap()`
 * so a fresh install has the folder an `inFolder()` route needs before anyone creates it by hand.
 *
 * Unlike `migrateLegacyFiles()`, it writes by default: it only adds folders, and running it again
 * changes nothing. It doesn't rename or move folders, so it doesn't undo a rename: if `private`
 * was renamed, it creates a new, empty `private` and new uploads into it are private again, while
 * the renamed folder's files stay where they are.
 *
 * Instances that start at the same moment can each create a missing folder, leaving two
 * siblings with one name. Strapi's Media Library has the same race; on a cluster, run it from one
 * instance or create the folder once in a deploy script.
 *
 * A path the check rejects (as `inFolder()` checks a pattern without a wildcard) is a type error,
 * with the same message; check a string built at runtime with `FolderPath()` first.
 *
 * @example
 * // src/index.ts
 * async bootstrap({ strapi }) { await ensureFolder(strapi, '/private'); }
 */
export async function ensureFolder<const TPath extends string>(
  strapi: Core.Strapi,
  path: CheckFolderPath<TPath>,
): Promise<EnsureFolderReport> {
  return ensureFolderAt(strapi, path, 'ensureFolder');
}
