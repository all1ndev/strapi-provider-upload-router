import type { Core, Data } from '@strapi/types';

import type { EnsureFolderReport } from './ensure-folder.ts';
import { describeError, routerError } from './errors.ts';
import { ensureFolderAt } from './folder-creation.ts';
import type { CheckFolderPath } from './patterns.ts';
import { readApiUploadFolderId, writeApiUploadFolderId } from './strapi/api-upload-folder.ts';

const CALLER = 'setApiUploadFolder';

export type SetApiUploadFolderReport = EnsureFolderReport & {
  /**
   * The id of the folder Content API uploads went to before, or `undefined` when none was set
   * (Strapi then creates `API Uploads` on the first such upload). Equal to `id` when nothing
   * changed.
   */
  readonly previous: Data.ID | undefined;
};

/**
 * Makes Content API uploads (`POST /api/upload`) that name no folder go into the Media Library
 * folder at `path` (names from the top, as in `inFolder()`), instead of the `API Uploads` folder
 * Strapi creates. Creates the folder first, with `ensureFolder()`, if it is missing. It writes the
 * upload plugin's own setting, so it lasts across restarts; call it from `bootstrap()` so it
 * points at the folder again after someone renames or deletes it.
 *
 * Uploads that name a folder still go there: Strapi doesn't check that a Content API client may
 * upload into the folder it names.
 *
 * @example
 * // src/index.ts: end users' uploads without a folder land in /private, on the private route
 * async bootstrap({ strapi }) { await setApiUploadFolder(strapi, '/private'); }
 */
export async function setApiUploadFolder<const TPath extends string>(
  strapi: Core.Strapi,
  path: CheckFolderPath<TPath, 'setApiUploadFolder'>,
): Promise<SetApiUploadFolderReport> {
  const folder = await ensureFolderAt(strapi, path, CALLER);
  const fail = (doing: string, error: unknown): Error =>
    routerError(
      `${CALLER}(${JSON.stringify(path)}): could not ${doing} the upload plugin's API upload folder: ${describeError(error)}`,
    );
  let previous: Data.ID | undefined;
  try {
    previous = await readApiUploadFolderId(strapi);
  } catch (error) {
    throw fail('read', error);
  }
  if (previous !== folder.id) {
    try {
      await writeApiUploadFolderId(strapi, folder.id);
    } catch (error) {
      throw fail('save', error);
    }
  }
  if (previous !== folder.id) {
    strapi.log.info(`Upload router: Content API uploads without a folder now go to ${path}.`);
  }
  return { ...folder, previous };
}
