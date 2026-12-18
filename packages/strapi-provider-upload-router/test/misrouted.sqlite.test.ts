// findMisroutedFiles against a real SQLite files table (see sqlite.ts), with the route tests the
// package ships re-run on the stored rows.
import { describe, expect, test } from 'vitest';

import {
  byExt,
  findMisroutedFiles,
  fromAdmin,
  inFolder,
  largerThan,
  not,
  or,
  type RouteTest,
} from '../src/index.ts';
import {
  ROUTER,
  readRows,
  seed,
  storedBy,
  strapiWith,
  useFilesDatabase,
  withFolders,
} from './sqlite.ts';

const database = useFilesDatabase();

/** A route with a provider module that is never initialised: the finder only runs tests. */
const route = (name: string, test: RouteTest) => ({
  name,
  test,
  provider: { init: () => ({}) },
});

const inPrivate = inFolder('/private/**');

describe('findMisroutedFiles on SQLite through @strapi/database', () => {
  test('finds files moved into (or out of) a private folder after upload', async () => {
    await seed(database(), [
      { provider: ROUTER, provider_metadata: storedBy('private'), folderPath: '/1' },
      {
        provider: ROUTER,
        provider_metadata: storedBy('public'),
        folderPath: '/1',
        name: 'moved-in.png',
      },
      { provider: ROUTER, provider_metadata: storedBy('public'), folderPath: '/' },
      {
        provider: ROUTER,
        provider_metadata: storedBy('private'),
        folderPath: '/2',
        name: 'moved-out.png',
      },
      { provider: ROUTER, folderPath: '/1' },
      { provider: 'local', folderPath: '/1' },
    ]);
    const before = await readRows(database());
    const strapi = strapiWith(withFolders(database(), ['private', 'docs']), {
      routes: [route('private', inPrivate), route('public', not(inPrivate))],
    });
    expect(await findMisroutedFiles(strapi, { batchSize: 2 })).toEqual({
      checked: 4,
      misrouted: [
        { id: 2, name: 'moved-in.png', folderPath: '/1', stored: 'public', current: 'private' },
        { id: 4, name: 'moved-out.png', folderPath: '/2', stored: 'private', current: 'public' },
      ],
      unknown: [],
      failed: [],
    });
    expect(await readRows(database())).toEqual(before);
  });

  test('tests on the stored size and extension, and rules that changed since upload', async () => {
    await seed(database(), [
      {
        provider: ROUTER,
        provider_metadata: storedBy('public'),
        name: 'big.mov',
        ext: '.mov',
        size: 2048.5,
      },
      {
        provider: ROUTER,
        provider_metadata: storedBy('public'),
        name: 'a.pdf',
        ext: '.pdf',
        size: 1,
      },
      { provider: ROUTER, provider_metadata: storedBy('public'), name: 'small.png', size: 1 },
    ]);
    const strapi = strapiWith(database(), {
      routes: [
        route('archive', or(largerThan(1024 * 1024), byExt('pdf'))),
        route('public', () => false),
      ],
      fallback: 'public',
    });
    const { misrouted } = await findMisroutedFiles(strapi);
    expect(misrouted.map((file) => [file.name, file.current])).toEqual([
      ['big.mov', 'archive'],
      ['a.pdf', 'archive'],
    ]);
  });

  test('files whose decision needs the upload request are unknown, not guessed', async () => {
    await seed(database(), [
      { provider: ROUTER, provider_metadata: storedBy('admin'), folderPath: '/' },
      { provider: ROUTER, provider_metadata: storedBy('public'), folderPath: '/1' },
    ]);
    const strapi = strapiWith(withFolders(database(), ['private']), {
      routes: [
        route('private', inPrivate),
        route('admin', fromAdmin()),
        route('public', () => false),
      ],
    });
    const report = await findMisroutedFiles(strapi);
    expect(report.unknown).toEqual([
      {
        id: 1,
        name: 'file-1.png',
        folderPath: '/',
        stored: 'admin',
        reason: 'fromAdmin() reads the upload request, which a stored file no longer has.',
      },
      expect.objectContaining({ id: 2, stored: 'public' }) as unknown,
    ]);
    expect(report.misrouted).toEqual([]);
  });

  test('files no current route takes are listed with the reason', async () => {
    await seed(database(), [
      { provider: ROUTER, provider_metadata: storedBy('public'), folderPath: '/' },
      { provider: ROUTER, provider_metadata: storedBy('public'), folderPath: '/5' },
    ]);
    const strapi = strapiWith(withFolders(database(), []), {
      routes: [route('private', inPrivate), route('public', () => false)],
    });
    const { failed } = await findMisroutedFiles(strapi);
    expect(failed.map(({ id, error }) => ({ id, error }))).toEqual([
      {
        id: 1,
        error:
          '"file-1.png" matched no route (private, public) and no "fallback" is configured; exactly one is required.',
      },
      {
        id: 2,
        error: expect.stringContaining('the Media Library has no folder "/private"') as unknown,
      },
    ]);
  });
});
