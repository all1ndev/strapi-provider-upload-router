import type { Core } from '@strapi/types';
import { describe, expect, test, vi } from 'vitest';

import { ensureFolder, type FolderPath, inFolder, type RouteTestContext } from '../src/index.ts';
import { original, pretend } from './helpers.ts';

type Folder = { id: number; name: string; parent: number | null; pathId: number; path: string };

/**
 * A Strapi stand-in with an in-memory folders table and a folder service whose `create()` works
 * like Strapi's (@strapi/upload 5.67.0, server/src/services/folder.ts): the path id is the
 * largest one + 1, and the path is the parent's path plus that id. Ids and path ids differ, as
 * they do once folders have been deleted.
 */
function fakeStrapi(seed: readonly Omit<Folder, 'pathId' | 'path'>[] = []) {
  const folders: Folder[] = [];
  const insert = (name: string, parent: number | null, id?: number): Folder => {
    const pathId = Math.max(0, ...folders.map((folder) => folder.pathId)) + 1;
    const parentPath = folders.find((folder) => folder.id === parent)?.path ?? '';
    const folder = {
      id: id ?? Math.max(100, ...folders.map((row) => row.id)) + 1,
      name,
      parent,
      pathId,
      path: `${parentPath}/${String(pathId)}`,
    };
    folders.push(folder);
    return folder;
  };
  for (const folder of seed) insert(folder.name, folder.parent, folder.id);

  const findOne = vi.fn((params: { where: { name: string; parent: number | null } }) =>
    Promise.resolve(
      folders.find(
        (folder) => folder.name === params.where.name && folder.parent === params.where.parent,
      ) ?? null,
    ),
  );
  const create = vi.fn((data: { name: string; parent: number | null }) =>
    Promise.resolve(insert(data.name, data.parent)),
  );
  const info = vi.fn();
  const strapi = {
    db: {
      query: (uid: string) => {
        expect(uid).toBe('plugin::upload.folder');
        return { findOne };
      },
    },
    plugin: (name: string) => {
      expect(name).toBe('upload');
      return { service: (service: string) => (service === 'folder' ? { create } : undefined) };
    },
    log: { info },
  } as unknown as Core.Strapi;
  return { strapi, folders, create, info };
}

describe('ensureFolder', () => {
  test('creates every missing level from the top, through the folder service', async () => {
    const { strapi, folders, create, info } = fakeStrapi();
    const report = await ensureFolder(strapi, '/private/reports');
    expect(create.mock.calls).toEqual([
      [{ name: 'private', parent: null }],
      [{ name: 'reports', parent: 101 }],
    ]);
    expect(folders.map(({ name, parent, path }) => ({ name, parent, path }))).toEqual([
      { name: 'private', parent: null, path: '/1' },
      { name: 'reports', parent: 101, path: '/1/2' },
    ]);
    expect(report).toEqual({ id: 102, path: '/1/2', created: ['/private', '/private/reports'] });
    expect(info).toHaveBeenCalledWith(
      'Upload router: ensureFolder created /private, /private/reports.',
    );
  });

  test('does nothing when the folder exists, and only creates the missing levels below one that does', async () => {
    const { strapi, create, info } = fakeStrapi([
      { id: 7, name: 'private', parent: null },
      { id: 8, name: 'reports', parent: 7 },
    ]);
    expect(await ensureFolder(strapi, '/private/reports')).toEqual({
      id: 8,
      path: '/1/2',
      created: [],
    });
    expect(create).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();

    expect(await ensureFolder(strapi, '/private/reports/2026')).toEqual({
      id: 101,
      path: '/1/2/3',
      created: ['/private/reports/2026'],
    });
    expect(create.mock.calls).toEqual([[{ name: '2026', parent: 8 }]]);
  });

  test('names start at the top: a same-named folder deeper down is not reused', async () => {
    const { strapi, create } = fakeStrapi([
      { id: 1, name: 'docs', parent: null },
      { id: 2, name: 'private', parent: 1 },
    ]);
    expect(await ensureFolder(strapi, '/private')).toEqual({
      id: 101,
      path: '/3',
      created: ['/private'],
    });
    expect(create.mock.calls).toEqual([[{ name: 'private', parent: null }]]);
  });

  test('running it twice creates nothing the second time', async () => {
    const { strapi, folders } = fakeStrapi();
    const first = await ensureFolder(strapi, '/private/reports');
    const second = await ensureFolder(strapi, '/private/reports');
    expect(second).toEqual({ id: first.id, path: first.path, created: [] });
    expect(folders).toHaveLength(2);
  });

  test('the folder it creates is the one inFolder() then finds', async () => {
    const { strapi } = fakeStrapi();
    const inPrivate = inFolder('/private/**');
    const context: RouteTestContext = { strapi };
    const upload = (folderPath: string) =>
      inPrivate(Object.freeze(original({ folder: 1, folderPath })), context);

    await expect(upload('/9')).rejects.toThrow(/no folder "\/private"/);
    const { path } = await ensureFolder(strapi, '/private/reports');
    expect(await upload(path)).toBe(true);
    expect(await upload('/1')).toBe(true);
  });

  test('a failing create names the level it was creating', async () => {
    const { strapi, create } = fakeStrapi([{ id: 1, name: 'private', parent: null }]);
    create.mockRejectedValueOnce(new Error('database is locked'));
    await expect(ensureFolder(strapi, '/private/reports/2026')).rejects.toThrow(
      'Upload router: ensureFolder("/private/reports/2026"): could not create the folder "/private/reports": database is locked',
    );
  });

  test('fails clearly without a folder service, or when it returns no folder', async () => {
    const { strapi, create } = fakeStrapi();
    create.mockResolvedValueOnce(null as never);
    await expect(ensureFolder(strapi, '/private')).rejects.toThrow(
      `could not create the folder "/private": Strapi's folder service did not return the folder "private" it created.`,
    );

    const noService = {
      ...strapi,
      db: strapi.db,
      plugin: () => ({ service: () => undefined }),
    } as unknown as Core.Strapi;
    await expect(ensureFolder(noService, '/private')).rejects.toThrow(
      "Strapi's upload plugin has no folder service with a create() method.",
    );
  });

  test('checks the path like inFolder() does, before touching the database', async () => {
    const { strapi, create } = fakeStrapi();
    const message = async (path: string): Promise<string> => {
      try {
        await ensureFolder(strapi, pretend<FolderPath>(path));
      } catch (error) {
        return (error as Error).message;
      }
      throw new Error(`ensureFolder(${JSON.stringify(path)}) did not throw`);
    };
    const prefix = (path: string) => `Upload router: ensureFolder(${JSON.stringify(path)}): `;
    expect(await message('/')).toBe(
      `${prefix('/')}name a folder, such as '/private'. The root of the Media Library always exists.`,
    );
    expect(await message('')).toMatch(/name a folder/);
    expect(await message('private')).toBe(
      `${prefix('private')}start the path with "/" (the top of the Media Library): ensureFolder(strapi, '/private').`,
    );
    expect(await message('/private/')).toBe(
      `${prefix('/private/')}remove the trailing "/": ensureFolder(strapi, '/private').`,
    );
    expect(await message('/a//b')).toBe(
      `${prefix('/a//b')}empty folder name between slashes ("//").`,
    );
    expect(await message('/private/**')).toMatch(/without "\*" or "\*\*"/);
    expect(await message('/private/ reports')).toBe(
      `${prefix('/private/ reports')}folder " reports" starts or ends with a space, which Strapi doesn't allow in folder names.`,
    );
    expect(await message(pretend<string>(7))).toBe(
      "Upload router: ensureFolder(): the folder must be a string such as '/private'.",
    );
    expect(create).not.toHaveBeenCalled();
  });
});
