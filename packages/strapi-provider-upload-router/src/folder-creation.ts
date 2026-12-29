import type { Core, Data } from '@strapi/types';

import type { EnsureFolderReport } from './ensure-folder.ts';
import { describeError, routerError } from './errors.ts';
import { parseFolderPath } from './patterns.ts';
import { createFolder, findFolder } from './strapi/folders.ts';

/** `ensureFolder()` for `caller`, whose name its errors and log line give. */
export async function ensureFolderAt(
  strapi: Core.Strapi,
  path: unknown,
  caller: string,
): Promise<EnsureFolderReport> {
  if (typeof path !== 'string') {
    throw routerError(`${caller}(): the folder must be a string such as '/private'.`);
  }
  const names = parseFolderPath(
    path,
    (problem) => routerError(`${caller}(${JSON.stringify(path)}): ${problem}`),
    caller,
  );
  const created: string[] = [];
  let parent: Data.ID | null = null;
  let folderId: Data.ID = 0;
  let folderPath = '';
  let namePath = '';
  for (const name of names) {
    namePath = `${namePath}/${name}`;
    let folder = await findFolder(strapi, name, parent);
    if (folder === null) {
      try {
        folder = await createFolder(strapi, name, parent);
      } catch (error) {
        throw routerError(
          `${caller}(${JSON.stringify(path)}): could not create the folder "${namePath}": ${describeError(error)}`,
        );
      }
      created.push(namePath);
    }
    parent = folder.id;
    folderId = folder.id;
    folderPath = folder.path;
  }
  if (created.length > 0) {
    strapi.log.info(`Upload router: ${caller} created ${created.join(', ')}.`);
  }
  return { id: folderId, path: folderPath, created };
}
