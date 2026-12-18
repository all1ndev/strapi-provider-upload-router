// renameRoute against a real SQLite database through Strapi's own query engine (see sqlite.ts).
import type { Database } from '@strapi/database';
import { describe, expect, test, vi } from 'vitest';

import { renameRoute, reportStoredRoutes } from '../src/index.ts';
import {
  ROUTER,
  readRows,
  seed,
  type Seed,
  storedBy,
  strapiWith,
  useFilesDatabase,
} from './sqlite.ts';

const database = useFilesDatabase();
const config = { routes: [{ name: 'public' }, { name: 'private' }] };

const files = (): Seed[] => [
  {
    provider: ROUTER,
    provider_metadata: { ...(storedBy('secret', { key: 'a.png' }) as object), extra: 1 },
    formats: {
      thumbnail: { url: 't.png', provider_metadata: storedBy('secret', { key: 't.png' }) },
      small: { url: 's.png', provider_metadata: null },
    },
  },
  { provider: ROUTER, provider_metadata: storedBy('public') },
  {
    provider: ROUTER,
    provider_metadata: storedBy('public'),
    formats: { thumbnail: { url: 't.png', provider_metadata: storedBy('secret') } },
  },
  { provider: ROUTER },
  { provider: 'aws-s3', provider_metadata: storedBy('secret') },
];

describe('renameRoute on SQLite through @strapi/database', () => {
  test('a dry run counts what would change and writes nothing', async () => {
    await seed(database(), files());
    const before = await readRows(database());
    const strapi = strapiWith(database(), config);
    expect(await renameRoute(strapi, 'secret', 'private', { batchSize: 2 })).toEqual({
      dryRun: true,
      from: 'secret',
      to: 'private',
      files: 1,
      formats: 2,
      conflicts: [],
    });
    expect(await readRows(database())).toEqual(before);
    expect(vi.mocked(strapi.log.info)).toHaveBeenCalledWith(
      'Upload router: renameRoute dry run: would rename "secret" to "private" in 1 files and 2 formats.',
    );
  });

  test('renames primary and target keys on rows and formats, keeping everything else', async () => {
    await seed(database(), files());
    const before = await readRows(database());
    const strapi = strapiWith(database(), config);
    await renameRoute(strapi, 'secret', 'private', { dryRun: false, batchSize: 2 });
    const rows = await readRows(database());

    expect(rows[0]?.provider_metadata).toEqual({
      ...(storedBy('private', { key: 'a.png' }) as object),
      extra: 1,
    });
    expect(rows[0]?.formats).toEqual({
      thumbnail: { url: 't.png', provider_metadata: storedBy('private', { key: 't.png' }) },
      small: { url: 's.png', provider_metadata: null },
    });
    expect(rows[1]).toEqual(before[1]);
    expect(rows[2]?.provider_metadata).toEqual(storedBy('public'));
    expect(rows[2]?.formats).toEqual({
      thumbnail: { url: 't.png', provider_metadata: storedBy('private') },
    });
    expect(rows[3]).toEqual(before[3]);
    // Other providers' rows aren't the router's, whatever their metadata says.
    expect(rows[4]).toEqual(before[4]);

    expect((await reportStoredRoutes(strapi)).routes).toEqual({
      public: { configured: true, files: 2, formats: 0 },
      private: { configured: true, files: 1, formats: 2 },
    });
    const again = await renameRoute(strapi, 'secret', 'private', { dryRun: false });
    expect([again.files, again.formats]).toEqual([0, 0]);
  });

  test('leaves rows alone that already have a target under the new name', async () => {
    const both = {
      router: {
        v: 1,
        primary: 'secret',
        targets: { secret: { provider_metadata: null }, private: { provider_metadata: null } },
      },
    };
    await seed(database(), [
      { provider: ROUTER, provider_metadata: both },
      {
        provider: ROUTER,
        provider_metadata: storedBy('secret'),
        formats: { thumbnail: { provider_metadata: both } },
      },
      { provider: ROUTER, provider_metadata: storedBy('secret') },
    ]);
    const before = await readRows(database());
    const report = await renameRoute(strapiWith(database(), config), 'secret', 'private', {
      dryRun: false,
    });
    expect(report).toMatchObject({ files: 1, formats: 0, conflicts: [1, 2] });
    const rows = await readRows(database());
    expect(rows.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(rows[2]?.provider_metadata).toEqual(storedBy('private'));
  });

  test('a failed run can be run again', async () => {
    await seed(database(), files());
    let fail = true;
    const failing: Pick<Database, 'query'> = {
      query: (uid) => {
        const repository = database().query(uid);
        return {
          ...repository,
          update: async (params) => {
            if (fail && (params.where as { id: number }).id === 3) throw new Error('SQLITE_BUSY');
            const updated: unknown = await repository.update(params);
            return updated;
          },
        };
      },
    };
    const strapi = strapiWith(failing, config);
    await expect(renameRoute(strapi, 'secret', 'private', { dryRun: false })).rejects.toThrow(
      'SQLITE_BUSY',
    );
    fail = false;
    const rerun = await renameRoute(strapi, 'secret', 'private', { dryRun: false });
    expect([rerun.files, rerun.formats]).toEqual([0, 1]);
    expect((await reportStoredRoutes(strapi)).routes['secret']).toBeUndefined();
  });

  test('refuses names that would move files between configured routes, or rename nothing', async () => {
    const strapi = strapiWith(database(), config);
    await expect(renameRoute(strapi, 'secret', 'nope')).rejects.toThrow(
      'Upload router: renameRoute(): "nope" is not a configured route (public, private). Rename the route in the config first, then run this.',
    );
    await expect(renameRoute(strapi, 'public', 'private')).rejects.toThrow(
      '"public" is still a configured route. Rename it in the config first',
    );
    await expect(renameRoute(strapi, 'private', 'private')).rejects.toThrow(
      '"from" and "to" are the same route.',
    );
    await expect(renameRoute(strapi, '', 'private')).rejects.toThrow(
      '"from" must be a route name.',
    );
    await expect(renameRoute(strapi, 'secret', 'private', { dryRun: 0 as never })).rejects.toThrow(
      '"dryRun" must be true or false.',
    );
  });
});
