import type { Core, Data } from '@strapi/types';

import { isRecord } from '../guards.ts';

const FOLDER_UID = 'plugin::upload.folder';

/** A Media Library folder: its database id and its `path` of path ids (e.g. '/1/4'). */
export type FolderRow = { readonly id: Data.ID; readonly path: string };

function folderRow(value: unknown): FolderRow | null {
  if (!isRecord(value) || typeof value['path'] !== 'string' || typeof value['id'] !== 'number') {
    return null;
  }
  return { id: value['id'], path: value['path'] };
}

/** The folder named `name` directly inside `parent` (null: the top level), or null if missing. */
export async function findFolder(
  strapi: Core.Strapi,
  name: string,
  parent: Data.ID | null,
): Promise<FolderRow | null> {
  return folderRow(
    await strapi.db.query(FOLDER_UID).findOne({ select: ['id', 'path'], where: { name, parent } }),
  );
}

/** The Media Library folder's `path` (e.g. '/1/4') for names from the top, or null if missing. */
export async function lookupFolderPath(
  strapi: Core.Strapi,
  names: readonly string[],
): Promise<string | null> {
  let parent: Data.ID | null = null;
  let path: string | null = null;
  for (const name of names) {
    const folder = await findFolder(strapi, name, parent);
    if (folder === null) return null;
    parent = folder.id;
    path = folder.path;
  }
  return path;
}

/**
 * Creates the folder `name` directly inside `parent` (null: the top level) through the upload
 * plugin's folder service, as the Media Library does: the service assigns the path id and path
 * and emits `media-folder.create`. It doesn't check that the name is free among its siblings; the
 * admin API's validation does that, so look the folder up first.
 */
export async function createFolder(
  strapi: Core.Strapi,
  name: string,
  parent: Data.ID | null,
): Promise<FolderRow> {
  const service: unknown = strapi.plugin('upload').service('folder');
  const create: unknown = isRecord(service) ? service['create'] : undefined;
  if (typeof create !== 'function') {
    throw new Error("Strapi's upload plugin has no folder service with a create() method.");
  }
  const created: unknown = await Reflect.apply(create, service, [{ name, parent }]);
  const folder = folderRow(created);
  if (folder === null) {
    throw new Error(`Strapi's folder service did not return the folder "${name}" it created.`);
  }
  return folder;
}
