// reportStoredRoutes against a real SQLite database through Strapi's own query engine (see
// sqlite.ts).
import { describe, expect, test } from 'vitest';

import { reportStoredRoutes } from '../src/index.ts';
import { ROUTER, readRows, seed, storedBy, strapiWith, useFilesDatabase } from './sqlite.ts';

const database = useFilesDatabase();

describe('reportStoredRoutes on SQLite through @strapi/database', () => {
  test('counts files and formats per stored route, metadata-less rows and other providers', async () => {
    await seed(database(), [
      {
        provider: ROUTER,
        provider_metadata: storedBy('public', { key: 'a.png' }),
        formats: {
          thumbnail: { url: 't.png', provider_metadata: storedBy('public') },
          small: { url: 's.png', provider_metadata: storedBy('public') },
        },
      },
      { provider: ROUTER, provider_metadata: storedBy('public') },
      {
        provider: ROUTER,
        provider_metadata: storedBy('old-private'),
        formats: { thumbnail: { url: 't.png', provider_metadata: storedBy('old-private') } },
      },
      {
        provider: ROUTER,
        provider_metadata: { key: 'handed-over-by-hand.png' },
        formats: { thumbnail: { url: 't.png', provider_metadata: null }, broken: 'x' },
      },
      { provider: ROUTER },
      { provider: 'aws-s3', provider_metadata: storedBy('public') },
      { provider: null },
    ]);
    const before = await readRows(database());
    const strapi = strapiWith(database(), {
      routes: [{ name: 'public' }, { name: 'private' }],
      fallback: 'public',
    });

    expect(await reportStoredRoutes(strapi, { batchSize: 2 })).toEqual({
      routes: {
        public: { configured: true, files: 2, formats: 2 },
        private: { configured: true, files: 0, formats: 0 },
        'old-private': { configured: false, files: 1, formats: 1 },
      },
      withoutMetadata: { files: 2, formats: 1, route: 'public' },
      otherProviders: { 'aws-s3': 1, null: 1 },
    });
    expect(await readRows(database())).toEqual(before);
  });

  test('legacyRoute wins over fallback; with neither, metadata-less files go nowhere', async () => {
    await seed(database(), [{ provider: ROUTER }]);
    const report = (options: Record<string, unknown>) =>
      reportStoredRoutes(
        strapiWith(database(), { routes: [{ name: 'a' }, { name: 'b' }], ...options }),
      );
    expect((await report({ fallback: 'a', legacyRoute: 'b' })).withoutMetadata.route).toBe('b');
    expect((await report({})).withoutMetadata).toEqual({ files: 1, formats: 0, route: undefined });
  });

  test('an empty table reports every configured route with nothing in it', async () => {
    expect(await reportStoredRoutes(strapiWith(database()))).toEqual({
      routes: {
        archive: { configured: true, files: 0, formats: 0 },
        public: { configured: true, files: 0, formats: 0 },
      },
      withoutMetadata: { files: 0, formats: 0, route: undefined },
      otherProviders: {},
    });
  });

  test('checks its options and the upload config', async () => {
    await expect(reportStoredRoutes(strapiWith(database()), { batchSize: 0 })).rejects.toThrow(
      'Upload router: reportStoredRoutes(): "batchSize" must be a positive integer.',
    );
    const notRouter = { config: { get: () => ({ provider: 'local' }) } } as never;
    await expect(reportStoredRoutes(notRouter)).rejects.toThrow(
      'Upload router: reportStoredRoutes(): the upload plugin is not configured with the router',
    );
  });
});
