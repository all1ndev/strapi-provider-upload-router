import type { Core } from '@strapi/types';

import { isRecord } from '../guards.ts';

const FOLDER_UID = 'plugin::upload.folder';

/** The Media Library folder's `path` (e.g. '/1/4') for names from the top, or null if missing. */
export async function lookupFolderPath(
  strapi: Core.Strapi,
  names: readonly string[],
): Promise<string | null> {
  let parent: number | null = null;
  let path: string | null = null;
  for (const name of names) {
    const folder: unknown = await strapi.db
      .query(FOLDER_UID)
      .findOne({ select: ['id', 'path'], where: { name, parent } });
    if (
      !isRecord(folder) ||
      typeof folder['path'] !== 'string' ||
      typeof folder['id'] !== 'number'
    ) {
      return null;
    }
    parent = folder['id'];
    path = folder['path'];
  }
  return path;
}
