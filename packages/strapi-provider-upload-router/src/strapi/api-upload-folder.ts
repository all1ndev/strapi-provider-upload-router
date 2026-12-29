import type { Core, Data } from '@strapi/types';

import { isRecord } from '../guards.ts';

/**
 * The upload plugin's setting for the folder of Content API uploads that name none, `{ id }`
 * under `plugin` / `upload` / `api-folder` in the core store, as `getAPIUploadFolder()` reads it:
 * https://github.com/strapi/strapi/blob/v5.68.0/packages/core/upload/server/src/services/api-upload-folder.ts
 */
function apiFolderStore(strapi: Core.Strapi): ReturnType<Core.Strapi['store']> {
  return strapi.store({ type: 'plugin', name: 'upload', key: 'api-folder' });
}

/** The id of the folder Content API uploads without one go to, or `undefined` when none is set. */
export async function readApiUploadFolderId(strapi: Core.Strapi): Promise<Data.ID | undefined> {
  const stored: unknown = await apiFolderStore(strapi).get();
  const id = isRecord(stored) ? stored['id'] : undefined;
  return typeof id === 'number' || typeof id === 'string' ? id : undefined;
}

/** Points Content API uploads without a folder at the folder with this id. */
export async function writeApiUploadFolderId(strapi: Core.Strapi, id: Data.ID): Promise<void> {
  await apiFolderStore(strapi).set({ value: { id } });
}
