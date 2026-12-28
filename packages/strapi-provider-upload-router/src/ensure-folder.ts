import type { Core, Data } from '@strapi/types';

import { describeError, routerError } from './errors.ts';
import { createFolder, findFolder } from './strapi/folders.ts';

export type EnsureFolderReport = {
  /** The folder's database id, which an upload's `folder` field takes. */
  readonly id: Data.ID;
  /** The folder's Strapi `path` of path ids (e.g. `'/1/4'`), as files in it have in `folderPath`. */
  readonly path: string;
  /** The folders that were missing and were created, from the top: `['/private', '/private/reports']`. */
  readonly created: readonly string[];
};

/**
 * The folder names in `path`, checked the way `inFolder()` checks a pattern without a wildcard,
 * so any path that `ensureFolder()` accepts can be given to `inFolder()` as well.
 */
function folderNames(path: string): readonly string[] {
  const fail = (problem: string): never => {
    throw routerError(`ensureFolder(${JSON.stringify(path)}): ${problem}`);
  };
  if (typeof path !== 'string') {
    throw routerError(`ensureFolder(): the folder must be a string such as '/private'.`);
  }
  if (path === '' || path === '/') {
    fail(`name a folder, such as '/private'. The root of the Media Library always exists.`);
  }
  if (!path.startsWith('/')) {
    fail(
      `start the path with "/" (the top of the Media Library): ensureFolder(strapi, '/${path}').`,
    );
  }
  if (path.endsWith('/')) {
    fail(`remove the trailing "/": ensureFolder(strapi, '${path.replace(/\/+$/, '')}').`);
  }
  const names = path.slice(1).split('/');
  if (names.includes('')) fail(`empty folder name between slashes ("//").`);
  if (names.some((name) => name.includes('*'))) {
    fail(
      `name the folder itself, without "*" or "**": those are inFolder() wildcards, and inFolder() can't target a folder whose name contains "*".`,
    );
  }
  const spaced = names.find((name) => name.trim() !== name);
  if (spaced !== undefined) {
    fail(
      `folder ${JSON.stringify(spaced)} starts or ends with a space, which Strapi doesn't allow in folder names.`,
    );
  }
  return names;
}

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
 * @example
 * // src/index.ts
 * async bootstrap({ strapi }) { await ensureFolder(strapi, '/private'); }
 */
export async function ensureFolder(strapi: Core.Strapi, path: string): Promise<EnsureFolderReport> {
  const names = folderNames(path);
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
          `ensureFolder(${JSON.stringify(path)}): could not create the folder "${namePath}": ${describeError(error)}`,
        );
      }
      created.push(namePath);
    }
    parent = folder.id;
    folderId = folder.id;
    folderPath = folder.path;
  }
  if (created.length > 0) {
    strapi.log.info(`Upload router: ensureFolder created ${created.join(', ')}.`);
  }
  return { id: folderId, path: folderPath, created };
}
