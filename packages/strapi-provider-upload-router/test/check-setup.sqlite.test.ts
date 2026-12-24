// checkRouterSetup against a real SQLite files table (see sqlite.ts); folder lookups are answered
// by a stand-in, since the table holds files only.
import type { Core } from '@strapi/types';
import { describe, expect, test, vi } from 'vitest';

import {
  and,
  byExt,
  checkRouterSetup,
  inFolder,
  inUserFolder,
  not,
  or,
  type RouteTest,
} from '../src/index.ts';
import { ROUTER, seed, storedBy, strapiWith, useFilesDatabase, withFolders } from './sqlite.ts';

const database = useFilesDatabase();

/** Strapi over the SQLite files table, with these top-level folders (names) in the Media Library. */
function strapiWithFolders(
  folders: readonly string[],
  providerOptions: Readonly<Record<string, unknown>>,
): Core.Strapi {
  return strapiWith(withFolders(database(), folders), providerOptions);
}

const route = (name: string, test: RouteTest) => ({ name, test });

describe('checkRouterSetup', () => {
  test('a working setup has no problems and logs nothing', async () => {
    await seed(database(), [{ provider: ROUTER, provider_metadata: storedBy('private') }]);
    const strapi = strapiWithFolders(['private'], {
      routes: [
        route('private', inFolder('/private/**')),
        route('public', not(inFolder('/private/**'))),
      ],
    });
    expect(await checkRouterSetup(strapi)).toEqual({ ok: true, problems: [] });
    expect(vi.mocked(strapi.log.warn)).not.toHaveBeenCalled();
  });

  test('finds missing folders inside and(), or() and not(), once per folder', async () => {
    const strapi = strapiWithFolders(['private'], {
      routes: [
        route('private', or(inFolder('/private/**'), and(byExt('pdf'), inFolder('/invoices')))),
        route('public', not(or(inFolder('/private/**'), inFolder('/invoices')))),
        route('archive', inFolder('/archive/2026/*')),
        route('custom', () => false),
      ],
    });
    const { ok, problems } = await checkRouterSetup(strapi);
    expect(ok).toBe(false);
    expect(problems.map((problem) => problem.kind === 'missing-folder' && problem)).toEqual([
      {
        kind: 'missing-folder',
        folder: '/invoices',
        routes: ['private', 'public'],
        message: `the Media Library has no folder "/invoices" (inFolder() in routes "private", "public"): uploads into folders fail until it exists. Create it, for example with ensureFolder(strapi, '/invoices').`,
      },
      {
        kind: 'missing-folder',
        folder: '/archive/2026',
        routes: ['archive'],
        message: expect.stringContaining('no folder "/archive/2026"') as unknown,
      },
    ]);
    expect(vi.mocked(strapi.log.warn)).toHaveBeenCalledTimes(2);
  });

  test("skips inUserFolder()'s folders and says which routes use it", async () => {
    const perUser = inUserFolder({ usersPermissions: (user) => `/users/${String(user['id'])}/**` });
    const strapi = strapiWithFolders(['private'], {
      routes: [
        route('private', or(inFolder('/private/**'), perUser)),
        route('public', not(or(inFolder('/private/**'), perUser))),
        route('other', () => false),
      ],
    });
    expect(await checkRouterSetup(strapi)).toEqual({ ok: true, problems: [] });
    expect(vi.mocked(strapi.log.info)).toHaveBeenCalledWith(
      `Upload router: checkRouterSetup() doesn't check the folders inUserFolder() names in routes "private", "public": they depend on who uploads.`,
    );
    expect(vi.mocked(strapi.log.warn)).not.toHaveBeenCalled();
  });

  test('finds files no configured route can delete or sign', async () => {
    await seed(database(), [
      { provider: ROUTER },
      {
        provider: ROUTER,
        provider_metadata: storedBy('old'),
        formats: { thumbnail: { provider_metadata: storedBy('old') } },
      },
      { provider: ROUTER, provider_metadata: storedBy('public') },
    ]);
    const { problems } = await checkRouterSetup(
      strapiWithFolders([], { routes: [route('public', () => true)] }),
    );
    expect(problems).toEqual([
      {
        kind: 'files-without-route',
        files: 1,
        formats: 0,
        message: expect.stringContaining('Set "legacyRoute"') as unknown,
      },
      {
        kind: 'unconfigured-route',
        route: 'old',
        files: 1,
        formats: 1,
        message:
          '1 files and 1 formats were stored by route "old", which is no longer configured: deleting or signing them fails. Put the route back in the config, or if you renamed it, run renameRoute().',
      },
    ]);

    const withLegacyRoute = await checkRouterSetup(
      strapiWithFolders([], { routes: [route('public', () => true)], legacyRoute: 'public' }),
    );
    expect(withLegacyRoute.problems.map((problem) => problem.kind)).toEqual(['unconfigured-route']);
  });

  test('checkFiles: false skips the files table', async () => {
    await seed(database(), [{ provider: ROUTER, provider_metadata: storedBy('old') }]);
    const strapi = strapiWithFolders([], { routes: [route('public', () => true)] });
    expect(await checkRouterSetup(strapi, { checkFiles: false })).toEqual({
      ok: true,
      problems: [],
    });
  });

  test('throwOnProblems: true throws one error listing every problem', async () => {
    await seed(database(), [{ provider: ROUTER, provider_metadata: storedBy('old') }]);
    const strapi = strapiWithFolders([], { routes: [route('private', inFolder('/private'))] });
    await expect(checkRouterSetup(strapi, { throwOnProblems: true })).rejects.toThrow(
      /^Upload router: checkRouterSetup\(\) found 2 problem\(s\):\n- the Media Library has no folder "\/private".*\n- 1 files and 0 formats were stored by route "old"/s,
    );
    await expect(checkRouterSetup(strapi, { throwOnProblems: 'yes' as never })).rejects.toThrow(
      '"throwOnProblems" must be true or false.',
    );
  });
});
