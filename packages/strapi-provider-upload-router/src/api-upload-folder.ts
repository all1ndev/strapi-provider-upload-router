import type { Core, Data } from '@strapi/types';

import type { EnsureFolderReport } from './ensure-folder.ts';
import { describeError, routerError } from './errors.ts';
import { ensureFolderAt } from './folder-creation.ts';
import { isRecord } from './guards.ts';
import type { CheckFolderPath } from './patterns.ts';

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
 * The upload plugin's own setting for the folder of Content API uploads that name none:
 * https://github.com/strapi/strapi/blob/v5.68.0/packages/core/upload/server/src/services/api-upload-folder.ts
 */
function apiFolderStore(strapi: Core.Strapi): ReturnType<Core.Strapi['store']> {
  return strapi.store({ type: 'plugin', name: 'upload', key: 'api-folder' });
}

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
  const store = apiFolderStore(strapi);
  let previous: Data.ID | undefined;
  try {
    const stored: unknown = await store.get();
    const id = isRecord(stored) ? stored['id'] : undefined;
    previous = typeof id === 'number' || typeof id === 'string' ? id : undefined;
    if (previous !== folder.id) await store.set({ value: { id: folder.id } });
  } catch (error) {
    throw routerError(
      `${CALLER}(${JSON.stringify(path)}): could not save the upload plugin's API upload folder: ${describeError(error)}`,
    );
  }
  if (previous !== folder.id) {
    strapi.log.info(`Upload router: Content API uploads without a folder now go to ${path}.`);
  }
  return { ...folder, previous };
}
