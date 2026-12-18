// migrateLegacyFiles against a real SQLite database through Strapi's own query engine (see
// sqlite.ts).
import type { Database } from '@strapi/database';
import { describe, expect, test, vi } from 'vitest';

import { migrateLegacyFiles, readRouterMetadata } from '../src/index.ts';
import {
  FILE_UID,
  ROUTER,
  type Seed,
  readRows as readRowsOf,
  seed as seedInto,
  strapiWith,
  useFilesDatabase,
} from './sqlite.ts';

const database = useFilesDatabase();
const seed = (files: readonly Seed[]) => seedInto(database(), files);
const readRows = () => readRowsOf(database());

const routerMetadata = (metadata: unknown) =>
  readRouterMetadata({ hash: '', provider_metadata: metadata as never });

describe('migrateLegacyFiles on SQLite through @strapi/database', () => {
  const mapping = { 'aws-s3': 'archive', local: 'public' };

  const legacyFiles = (): Seed[] => [
    {
      provider: 'aws-s3',
      provider_metadata: { key: 'a.png' },
      formats: {
        thumbnail: { url: 'thumbnail_a.png', provider_metadata: { key: 'thumbnail_a.png' } },
        small: { url: 'small_a.png', provider_metadata: null },
      },
    },
    { provider: 'local' },
    {
      provider: ROUTER,
      provider_metadata: {
        router: { v: 1, primary: 'public', targets: { public: { provider_metadata: null } } },
      },
    },
    { provider: 'cloudinary', provider_metadata: { public_id: 'c' } },
    { provider: 'aws-s3', provider_metadata: { key: 'e.pdf' } },
    { provider: 'cloudinary' },
    { provider: 'local' },
  ];

  test('a dry run counts through the real query engine and writes nothing', async () => {
    await seed(legacyFiles());
    const before = await readRows();
    const report = await migrateLegacyFiles(strapiWith(database()), mapping, { batchSize: 2 });
    expect(report).toEqual({
      dryRun: true,
      migrated: { 'aws-s3': { route: 'archive', files: 2 }, local: { route: 'public', files: 2 } },
      unmapped: { cloudinary: 2 },
    });
    expect(await readRows()).toEqual(before);
  });

  test('migrates rows and their formats in batches, and JSON columns round-trip', async () => {
    await seed(legacyFiles());
    const before = await readRows();
    const report = await migrateLegacyFiles(strapiWith(database()), mapping, {
      dryRun: false,
      batchSize: 2,
    });
    expect(report).toEqual({
      dryRun: false,
      migrated: { 'aws-s3': { route: 'archive', files: 2 }, local: { route: 'public', files: 2 } },
      unmapped: { cloudinary: 2 },
    });

    const rows = await readRows();
    expect(rows.map((row) => row.provider)).toEqual([
      ROUTER,
      ROUTER,
      ROUTER,
      'cloudinary',
      ROUTER,
      'cloudinary',
      ROUTER,
    ]);
    expect(routerMetadata(rows[0]?.provider_metadata)).toEqual({
      v: 1,
      primary: 'archive',
      targets: { archive: { provider_metadata: { key: 'a.png' } } },
    });
    const formats = rows[0]?.formats as Record<string, { url: string; provider_metadata: unknown }>;
    expect(formats['thumbnail']?.url).toBe('thumbnail_a.png');
    expect(routerMetadata(formats['thumbnail']?.provider_metadata)?.targets).toEqual({
      archive: { provider_metadata: { key: 'thumbnail_a.png' } },
    });
    expect(routerMetadata(formats['small']?.provider_metadata)?.targets).toEqual({
      archive: { provider_metadata: null },
    });
    expect(routerMetadata(rows[1]?.provider_metadata)?.primary).toBe('public');
    expect(rows[1]?.formats).toBeNull();
    expect(routerMetadata(rows[4]?.provider_metadata)?.targets).toEqual({
      archive: { provider_metadata: { key: 'e.pdf' } },
    });
    // Rows that aren't mapped (the router's own, other providers) are not touched.
    for (const index of [2, 3, 5]) expect(rows[index]).toEqual(before[index]);
  });

  test('after a failure partway through a batch, a re-run finishes the job', async () => {
    await seed(legacyFiles());
    // Mapped ids are 1, 2, 5 and 7; with batchSize 3 the update of id 2 fails mid-batch.
    let fail = true;
    const failing: Pick<Database, 'query'> = {
      query: (uid) => {
        const repository = database().query(uid);
        return {
          ...repository,
          update: async (params) => {
            if (fail && (params.where as { id: number }).id === 2) {
              throw new Error('SQLITE_BUSY: database is locked');
            }
            const updated: unknown = await repository.update(params);
            return updated;
          },
        };
      },
    };
    await expect(
      migrateLegacyFiles(strapiWith(failing), mapping, { dryRun: false, batchSize: 3 }),
    ).rejects.toThrow('SQLITE_BUSY');
    expect((await readRows()).map((row) => row.provider)).toEqual([
      ROUTER,
      'local',
      ROUTER,
      'cloudinary',
      'aws-s3',
      'cloudinary',
      'local',
    ]);

    fail = false;
    const rerun = await migrateLegacyFiles(strapiWith(failing), mapping, {
      dryRun: false,
      batchSize: 3,
    });
    expect(rerun.migrated).toEqual({
      'aws-s3': { route: 'archive', files: 1 },
      local: { route: 'public', files: 2 },
    });
    const resumed = await readRows();

    // The same rows as one clean run on a fresh database.
    await database().query(FILE_UID).deleteMany({});
    await database().connection.raw(`DELETE FROM sqlite_sequence WHERE name = 'files'`);
    await seed(legacyFiles());
    await migrateLegacyFiles(strapiWith(database()), mapping, { dryRun: false });
    expect(resumed).toEqual(await readRows());

    // Once done, another run finds nothing to migrate and changes nothing.
    const again = await migrateLegacyFiles(strapiWith(database()), mapping, { dryRun: false });
    expect(again.migrated).toEqual({
      'aws-s3': { route: 'archive', files: 0 },
      local: { route: 'public', files: 0 },
    });
    expect(await readRows()).toEqual(resumed);
  });

  test('a row with a NULL provider is reported as not mapped, and left alone', async () => {
    await seed([
      { provider: null },
      { provider: 'local' },
      { provider: 'cloudinary' },
      { provider: null },
    ]);
    const strapi = strapiWith(database());
    const report = await migrateLegacyFiles(strapi, mapping, { dryRun: false, batchSize: 1 });
    expect(report).toEqual({
      dryRun: false,
      migrated: { 'aws-s3': { route: 'archive', files: 0 }, local: { route: 'public', files: 1 } },
      unmapped: { null: 2, cloudinary: 1 },
    });
    expect((await readRows()).map((row) => row.provider)).toEqual([
      null,
      ROUTER,
      'cloudinary',
      null,
    ]);
    expect(vi.mocked(strapi.log.info)).toHaveBeenCalledWith(
      'Upload router: migrateLegacyFiles migrated 1 files (aws-s3 -> archive: 0, local -> public: 1); not mapped: null: 2, cloudinary: 1.',
    );
  });
});
