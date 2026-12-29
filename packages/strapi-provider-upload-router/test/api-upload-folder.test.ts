import type { Core } from '@strapi/types';
import { describe, expect, expectTypeOf, test, vi } from 'vitest';

import { type FolderPath, setApiUploadFolder } from '../src/index.ts';
import { pretend } from './helpers.ts';

type Folder = { id: number; name: string; parent: number | null; path: string };

/**
 * A Strapi stand-in with an in-memory folders table, a folder service, and the core store, whose
 * `strapi.store(defaults)` merges its defaults into each call like Strapi's
 * (@strapi/core 5.68.0, src/services/core-store.ts).
 */
function fakeStrapi(seed: readonly Folder[] = [], stored?: unknown) {
  const folders: Folder[] = [...seed];
  const store = new Map<string, unknown>();
  const storeKey = (params: Record<string, unknown>): string =>
    JSON.stringify([params['type'], params['name'], params['key']]);
  if (stored !== undefined) {
    store.set(storeKey({ type: 'plugin', name: 'upload', key: 'api-folder' }), stored);
  }
  const findOne = vi.fn((params: { where: { name: string; parent: number | null } }) =>
    Promise.resolve(
      folders.find(
        (folder) => folder.name === params.where.name && folder.parent === params.where.parent,
      ) ?? null,
    ),
  );
  const create = vi.fn((data: { name: string; parent: number | null }) => {
    const id = Math.max(100, ...folders.map((folder) => folder.id)) + 1;
    const parentPath = folders.find((folder) => folder.id === data.parent)?.path ?? '';
    const folder = { id, ...data, path: `${parentPath}/${String(id)}` };
    folders.push(folder);
    return Promise.resolve(folder);
  });
  const set = vi.fn((params: Record<string, unknown>) => {
    store.set(storeKey(params), params['value']);
    return Promise.resolve();
  });
  const info = vi.fn();
  const strapi = {
    db: { query: () => ({ findOne }) },
    plugin: () => ({ service: (name: string) => (name === 'folder' ? { create } : undefined) }),
    store: (defaults: Record<string, unknown>) => ({
      get: (params: Record<string, unknown> = {}) =>
        Promise.resolve(store.get(storeKey({ ...defaults, ...params })) ?? null),
      set: (params: Record<string, unknown>) => set({ ...defaults, ...params }),
    }),
    log: { info },
  } as unknown as Core.Strapi;
  const apiFolder = (): unknown =>
    store.get(storeKey({ type: 'plugin', name: 'upload', key: 'api-folder' }));
  return { strapi, folders, create, set, info, apiFolder };
}

describe('setApiUploadFolder', () => {
  test("creates the folder and saves it as the upload plugin's API upload folder", async () => {
    const { strapi, apiFolder, info } = fakeStrapi();
    expect(await setApiUploadFolder(strapi, '/private/api')).toEqual({
      id: 102,
      path: '/101/102',
      created: ['/private', '/private/api'],
      previous: undefined,
    });
    expect(apiFolder()).toEqual({ id: 102 });
    expect(info.mock.calls).toEqual([
      ['Upload router: setApiUploadFolder created /private, /private/api.'],
      ['Upload router: Content API uploads without a folder now go to /private/api.'],
    ]);
  });

  test('replaces the folder Strapi created, and writes nothing when it is already set', async () => {
    const { strapi, set, info, apiFolder } = fakeStrapi(
      [
        { id: 3, name: 'API Uploads', parent: null, path: '/3' },
        { id: 7, name: 'private', parent: null, path: '/7' },
      ],
      { id: 3 },
    );
    expect(await setApiUploadFolder(strapi, '/private')).toEqual({
      id: 7,
      path: '/7',
      created: [],
      previous: 3,
    });
    expect(apiFolder()).toEqual({ id: 7 });

    set.mockClear();
    info.mockClear();
    expect(await setApiUploadFolder(strapi, '/private')).toMatchObject({ id: 7, previous: 7 });
    expect(set).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  test('a stored value without an id counts as none', async () => {
    const { strapi } = fakeStrapi([{ id: 7, name: 'private', parent: null, path: '/7' }], {
      folder: 3,
    });
    expect(await setApiUploadFolder(strapi, '/private')).toMatchObject({ previous: undefined });
  });

  test('a failing read says so, and writes nothing', async () => {
    const { strapi, set } = fakeStrapi([{ id: 7, name: 'private', parent: null, path: '/7' }]);
    const broken = {
      ...strapi,
      store: () => ({ get: () => Promise.reject(new Error('no such table')), set }),
    } as unknown as Core.Strapi;
    await expect(setApiUploadFolder(broken, '/private')).rejects.toThrow(
      `Upload router: setApiUploadFolder("/private"): could not read the upload plugin's API upload folder: no such table`,
    );
    expect(set).not.toHaveBeenCalled();
  });

  test('a failing store names the helper', async () => {
    const { strapi, set } = fakeStrapi([{ id: 7, name: 'private', parent: null, path: '/7' }]);
    set.mockRejectedValueOnce(new Error('database is locked'));
    await expect(setApiUploadFolder(strapi, '/private')).rejects.toThrow(
      `Upload router: setApiUploadFolder("/private"): could not save the upload plugin's API upload folder: database is locked`,
    );
  });

  test('checks the path like ensureFolder(), naming itself, before touching the database', async () => {
    const { strapi, create, set } = fakeStrapi();
    await expect(setApiUploadFolder(strapi, pretend<FolderPath>('private'))).rejects.toThrow(
      `Upload router: setApiUploadFolder("private"): start the path with "/" (the top of the Media Library): setApiUploadFolder(strapi, '/private').`,
    );
    await expect(setApiUploadFolder(strapi, pretend<FolderPath>('/private/'))).rejects.toThrow(
      `remove the trailing "/": setApiUploadFolder(strapi, '/private').`,
    );
    await expect(setApiUploadFolder(strapi, pretend<FolderPath>(7))).rejects.toThrow(
      "Upload router: setApiUploadFolder(): the folder must be a string such as '/private'.",
    );
    expect(create).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  test('rejects a bad literal at compile time, naming itself', () => {
    type PathParameter<P extends string> = Parameters<typeof setApiUploadFolder<P>>[1];
    expectTypeOf<PathParameter<'/private'>>().toEqualTypeOf<'/private'>();
    expectTypeOf<
      PathParameter<'private'>
    >().toEqualTypeOf<`setApiUploadFolder("private"): start the path with "/" (the top of the Media Library): setApiUploadFolder(strapi, '/private').`>();
    expectTypeOf<
      PathParameter<string>
    >().toEqualTypeOf<'setApiUploadFolder(): a string built at runtime has to be checked first, with FolderPath(value).'>();
  });
});
