import type { Core } from '@strapi/types';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  explainRoute,
  init,
  migrateLegacyFiles,
  readRouterMetadata,
  type RouteEvent,
  type RouterErrorEvent,
  type RouterFile,
  type RouterProviderOptions,
  type RouteTest,
} from '../src/index.ts';
import { fakeModule, original, stored, strapiUpload, strapiUploadImage } from './helpers.ts';

const isPdf: RouteTest = (file) => file.ext === '.pdf';
const isPng: RouteTest = (file) => file.ext === '.png';

function options(overrides: Partial<RouterProviderOptions> = {}): RouterProviderOptions {
  const module = fakeModule();
  return {
    routes: [
      { name: 'private', test: isPdf, provider: module, providerOptions: { id: 'private' } },
      { name: 'public', test: isPng, provider: module, providerOptions: { id: 'public' } },
    ],
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('explainRoute', () => {
  test('reports the matching route and every test result', async () => {
    const decision = await explainRoute(options(), { name: 'a.pdf', ext: '.pdf' });
    expect(decision).toEqual({
      route: 'private',
      reason: 'match',
      matched: ['private'],
      tests: { private: { result: true }, public: { result: false } },
      error: undefined,
    });
  });

  test('reports the fallback, and the failures the router would throw', async () => {
    const txt = { name: 'a.txt', ext: '.txt' };
    expect(await explainRoute(options({ fallback: 'public' }), txt)).toMatchObject({
      route: 'public',
      reason: 'fallback',
      matched: [],
    });
    expect(await explainRoute(options(), txt)).toMatchObject({
      route: undefined,
      reason: 'no-match',
      error: expect.stringMatching(/"a.txt" matched no route \(private, public\)/) as unknown,
    });
    const both = options({
      routes: options().routes.map((route) => ({ ...route, test: () => true })),
    });
    expect(await explainRoute(both, txt)).toMatchObject({
      route: undefined,
      reason: 'several-matches',
      matched: ['private', 'public'],
    });
    const throwing = options({
      routes: options().routes.map((route, index) =>
        index === 1
          ? {
              ...route,
              test: () => {
                throw new Error('boom');
              },
            }
          : route,
      ),
    });
    expect(await explainRoute(throwing, txt)).toMatchObject({
      route: undefined,
      reason: 'test-threw',
      tests: { public: { threw: 'boom' } },
      error: 'route "public": test() threw for "a.txt": boom',
    });
  });

  test('a test that returns anything but true or false is reported as having thrown', async () => {
    const truthy = options({
      routes: options().routes.map((route) => ({
        ...route,
        test: (() => 'yes') as unknown as RouteTest,
      })),
      fallback: 'public',
    });
    expect(await explainRoute(truthy, {})).toMatchObject({
      reason: 'test-threw',
      route: undefined,
      tests: {
        private: { threw: 'test() must return true or false, not "yes" (a string).' },
      },
    });
  });

  test("never calls a provider's init(), but checks the options", async () => {
    const initSpy = vi.fn();
    const module = { init: initSpy };
    await explainRoute({ routes: [{ name: 'only', test: () => true, provider: module }] }, {});
    expect(initSpy).not.toHaveBeenCalled();
    await expect(
      explainRoute({ ...options(), unknownKey: 1 } as unknown as RouterProviderOptions, {}),
    ).rejects.toThrow(/unknown option "unknownKey"/);
    await expect(
      explainRoute({ routes: [{ name: 'x', test: () => true, provider: {} as never }] }, {}),
    ).rejects.toThrow(/"provider" must be an imported upload provider module/);
  });

  test('gives tests the Strapi instance passed in, and reports a test that needs one', async () => {
    const strapi = { marker: 1 } as unknown as Core.Strapi;
    const seen: unknown[] = [];
    const needsStrapi: RouteTest = (_file, context) => {
      seen.push(context.strapi);
      return true;
    };
    const config: RouterProviderOptions = {
      routes: [{ name: 'only', test: needsStrapi, provider: fakeModule() }],
    };
    expect((await explainRoute(config, {}, { strapi })).route).toBe('only');
    expect(seen).toEqual([strapi]);
    expect(await explainRoute(config, {})).toMatchObject({
      reason: 'test-threw',
      error: expect.stringMatching(/Strapi instance is not available/) as unknown,
    });
  });

  test('tests get a frozen file with a default hash', async () => {
    let received: Readonly<RouterFile> | undefined;
    await explainRoute(
      {
        routes: [
          {
            name: 'only',
            test: (file) => {
              received = file;
              return true;
            },
            provider: fakeModule(),
          },
        ],
      },
      { name: 'x' },
    );
    expect(received).toMatchObject({ name: 'x', hash: 'explain' });
    expect(Object.isFrozen(received)).toBe(true);
  });
});

describe('onRoute, onError and debug', () => {
  test('onRoute gets each original once, with its decision', async () => {
    const events: RouteEvent[] = [];
    const router = init(options({ onRoute: (event) => void events.push(event) }));
    const file = original({ ext: '.pdf', name: 'a.pdf' });
    await router.checkFileSize(file, {});
    await strapiUpload(router, file);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ route: 'private', reason: 'match', file: { name: 'a.pdf' } });
    expect(events[0]?.decision?.tests).toEqual({
      private: { result: true },
      public: { result: false },
    });
    expect(Object.isFrozen(events[0]?.file)).toBe(true);
  });

  test('onRoute reports the fallback, image formats and restored formats', async () => {
    const events: RouteEvent[] = [];
    const router = init(
      options({ fallback: 'public', onRoute: (event) => void events.push(event) }),
    );
    await strapiUpload(router, original({ ext: '.txt', name: 'a.txt' }));
    const image = original({ ext: '.pdf', name: 'scan.pdf' });
    await strapiUploadImage(router, image, ['thumbnail']);
    await strapiUpload(router, {
      ...original({ name: 'restored_small' }),
      folderPath: undefined,
      mainHash: image.hash,
    });
    await vi.waitFor(() => {
      expect(events.map((event) => [event.file.name, event.route, event.reason])).toEqual([
        ['a.txt', 'public', 'fallback'],
        ['scan.pdf', 'private', 'match'],
        ['thumbnail_scan.pdf', 'private', 'format'],
        ['restored_small', 'private', 'restore'],
      ]);
    });
  });

  test('hooks get the file without buffer, stream or getStream; route tests and uploads keep them', async () => {
    const content = new Set(['buffer', 'stream', 'getStream']);
    const hookFiles: Readonly<RouterFile>[] = [];
    const testedKeys: string[][] = [];
    const module = fakeModule();
    const router = init({
      routes: [
        {
          name: 'public',
          test: (file) => {
            testedKeys.push(Object.keys(file).filter((key) => content.has(key)));
            return file.ext === '.png';
          },
          provider: module,
          providerOptions: { id: 'public' },
        },
      ],
      onRoute: (event) => void hookFiles.push(event.file),
      onError: (event) => void hookFiles.push(event.file),
    });
    const image = original({ ext: '.png', name: 'pic.png', buffer: Buffer.from('raw') });
    await strapiUploadImage(router, image, ['thumbnail']);
    await expect(strapiUpload(router, original({ ext: '.txt', name: 'a.txt' }))).rejects.toThrow(
      /matched no route/,
    );
    await vi.waitFor(() => {
      expect(hookFiles.map((file) => file.name)).toEqual(['pic.png', 'thumbnail_pic.png', 'a.txt']);
    });
    for (const file of hookFiles) {
      expect(Object.keys(file).filter((key) => content.has(key))).toEqual([]);
      expect(file).toMatchObject({
        hash: expect.any(String) as unknown,
        ext: expect.any(String) as unknown,
      });
      expect(Object.isFrozen(file)).toBe(true);
    }
    // Route tests still see the content fields, and the upload still gets the content.
    expect(testedKeys[0]).toEqual(expect.arrayContaining(['buffer', 'stream', 'getStream']));
    const calls = module.instances[0]?.calls ?? [];
    expect(calls.map((call) => call.method)).toEqual(['uploadStream', 'uploadStream']);
    expect(calls[0]).toMatchObject({
      hash: image.hash,
      content: expect.stringMatching(/^content-/) as unknown,
    });
  });

  test('onError gets failed actions with the route reached, and the error is still thrown', async () => {
    const errors: RouterErrorEvent[] = [];
    const failing = {
      init: () => ({
        upload: () => Promise.reject(new Error('disk full')),
        delete: () => Promise.reject(new Error('gone')),
      }),
    };
    const router = init({
      routes: [{ name: 'broken', test: () => true, provider: failing }],
      onError: (event) => void errors.push(event),
    });
    const file = original({ name: 'a.png' });
    await expect(strapiUpload(router, file)).rejects.toThrow('disk full');
    await expect(router.delete(stored({ ...file, provider_metadata: null }))).rejects.toThrow(
      /no router metadata/,
    );
    const routed = stored(file);
    routed.provider_metadata = { router: { v: 1, primary: 'broken', targets: { broken: {} } } };
    await expect(router.delete(routed)).rejects.toThrow('gone');
    expect(
      errors.map((event) => [event.action, event.route, (event.error as Error).message]),
    ).toEqual([
      ['upload', 'broken', 'disk full'],
      ['delete', undefined, expect.stringMatching(/no router metadata/) as unknown],
      ['delete', 'broken', 'gone'],
    ]);
  });

  test('onError reports a file that matched no route, before the router decided', async () => {
    const errors: RouterErrorEvent[] = [];
    const router = init(options({ onError: (event) => void errors.push(event) }));
    await expect(strapiUpload(router, original({ ext: '.txt' }))).rejects.toThrow(
      /matched no route/,
    );
    expect(errors).toMatchObject([{ action: 'upload', route: undefined }]);
  });

  test('Content API clients get a generic message; the log, onError and the admin keep the details', async () => {
    const log = { info: vi.fn(), error: vi.fn() };
    let api = 'content-api';
    const requestContext = { get: () => ({ state: { route: { info: { type: api } } } }) };
    vi.stubGlobal('strapi', { log, requestContext });
    try {
      const errors: RouterErrorEvent[] = [];
      const router = init(options({ onError: (event) => void errors.push(event) }));
      const file = original({ ext: '.txt', name: 'a.txt' });
      const thrown = await strapiUpload(router, file).catch((error: unknown) => error);
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toBe(
        'Upload router: this file could not be uploaded. The server log has the details.',
      );
      expect((thrown as Error).message).not.toMatch(/private|public/);
      expect(log.error).toHaveBeenCalledWith(
        expect.stringMatching(/"a.txt" matched no route \(private, public\)/),
      );
      expect((errors[0]?.error as Error).message).toMatch(/matched no route \(private, public\)/);

      const unplaced = await router
        .getSignedUrl(
          stored({
            ...file,
            provider_metadata: { router: { v: 1, primary: 'gone', targets: {} } },
          }),
        )
        .catch((error: unknown) => error);
      expect((unplaced as Error).message).toBe(
        'Upload router: this file could not be processed. The server log has the details.',
      );

      // A child's own error is meant for the client and passes through.
      const big = original({ ext: '.png', size: 2000 });
      await expect(router.checkFileSize(big, { sizeLimit: 1000 })).rejects.toThrow(
        /exceeds size limit/,
      );

      api = 'admin';
      await expect(strapiUpload(router, original({ ext: '.txt' }))).rejects.toThrow(
        /matched no route \(private, public\)/,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('a hook that throws or rejects is logged and never fails the upload', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const throwing = init(
      options({
        onRoute: () => {
          throw new Error('hook broke');
        },
      }),
    );
    await strapiUpload(throwing, original({ ext: '.png' }));
    const rejecting = init(options({ onRoute: () => Promise.reject(new Error('async broke')) }));
    await strapiUpload(rejecting, original({ ext: '.png' }));
    await vi.waitFor(() => {
      expect(logged.mock.calls.map(([message]) => String(message))).toEqual([
        'Upload router: the onRoute hook threw: hook broke',
        'Upload router: the onRoute hook threw: async broke',
      ]);
    });
  });

  test('debug: a function receives each decision and error', async () => {
    const messages: string[] = [];
    const router = init(options({ debug: (message) => void messages.push(message) }));
    await strapiUploadImage(router, original({ ext: '.png', name: 'pic.png' }), ['thumbnail']);
    await expect(strapiUpload(router, original({ ext: '.txt', name: 'a.txt' }))).rejects.toThrow();
    await vi.waitFor(() => {
      expect(messages).toEqual([
        'Upload router: "pic.png" -> route "public" (test matched)',
        'Upload router: "thumbnail_pic.png" -> route "public" (image format, follows its original)',
        expect.stringMatching(
          /^Upload router: upload failed for "a.txt": "a.txt" matched no route/,
        ) as unknown,
      ]);
    });
  });

  test('debug: true logs with console.info outside Strapi, and false logs nothing', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    await strapiUpload(init(options({ debug: true })), original({ ext: '.png', name: 'p.png' }));
    expect(info).toHaveBeenCalledWith('Upload router: "p.png" -> route "public" (test matched)');
    info.mockClear();
    await strapiUpload(init(options({ debug: false })), original({ ext: '.png' }));
    expect(info).not.toHaveBeenCalled();
  });

  test('debug: true and hook errors use Strapi’s logger when Strapi runs', async () => {
    const log = { info: vi.fn(), error: vi.fn() };
    vi.stubGlobal('strapi', { log });
    try {
      const router = init(
        options({
          debug: true,
          onRoute: () => {
            throw new Error('hook broke');
          },
        }),
      );
      await strapiUpload(router, original({ ext: '.png', name: 'p.png' }));
      expect(log.info).toHaveBeenCalledWith(
        'Upload router: "p.png" -> route "public" (test matched)',
      );
      expect(log.error).toHaveBeenCalledWith('Upload router: the onRoute hook threw: hook broke');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('rejects hooks that are not functions and an invalid debug', () => {
    expect(() => init(options({ onRoute: 'x' as never }))).toThrow(/"onRoute" must be a function/);
    expect(() => init(options({ onError: 1 as never }))).toThrow(/"onError" must be a function/);
    expect(() => init(options({ debug: 'yes' as never }))).toThrow(/"debug" must be true, false/);
  });
});

describe('migrateLegacyFiles', () => {
  type Row = { id: number; provider: unknown; provider_metadata: unknown; formats: unknown };
  type FindManyParams = { select: string[]; where: Record<string, unknown>; limit: number };
  type FakeDb = {
    /** Ignore `provider: { $in }`, like a query engine that returns rows it shouldn't. */
    readonly ignoreInFilter?: boolean;
    /** Called before each update; throw to make that update fail. */
    readonly beforeUpdate?: (id: number) => void;
  };
  const ROUTER = '@all1ndev/strapi-provider-upload-router';

  /** A Strapi stand-in with an upload config and a files table. */
  function fakeStrapi(rows: Row[], uploadConfig?: unknown, db: FakeDb = {}) {
    const updates: { id: number; data: Partial<Row> }[] = [];
    const queries: FindManyParams[] = [];
    type ProviderFilter = { $in?: unknown[]; $notIn?: unknown[]; $null?: boolean };
    // Like SQL: IN and NOT IN never match NULL.
    const providerMatches = (row: Row, filter: ProviderFilter): boolean => {
      if (filter.$in !== undefined && db.ignoreInFilter === true) return true;
      if (filter.$null === true) return row.provider === null;
      if (row.provider === null) return false;
      if (filter.$in !== undefined) return filter.$in.includes(row.provider);
      return filter.$notIn?.includes(row.provider) !== true;
    };
    const matches = (row: Row, where: Record<string, unknown>): boolean => {
      const id = where['id'] as { $gt: number };
      const or = where['$or'] as { provider: ProviderFilter }[] | undefined;
      const provider = where['provider'] as ProviderFilter | undefined;
      const providerOk =
        or === undefined
          ? provider === undefined || providerMatches(row, provider)
          : or.some((branch) => providerMatches(row, branch.provider));
      return providerOk && row.id > id.$gt;
    };
    const strapi = {
      config: {
        get: (key: string) => {
          expect(key).toBe('plugin::upload');
          return (
            uploadConfig ?? {
              provider: ROUTER,
              providerOptions: { routes: [{ name: 'archive' }, { name: 'public' }] },
            }
          );
        },
      },
      log: { info: vi.fn() },
      db: {
        query: (uid: string) => {
          expect(uid).toBe('plugin::upload.file');
          return {
            findMany: (params: FindManyParams) => {
              queries.push(structuredClone(params));
              return Promise.resolve(
                rows
                  .filter((row) => matches(row, params.where))
                  .sort((a, b) => a.id - b.id)
                  .slice(0, params.limit)
                  .map((row) => structuredClone(row)),
              );
            },
            update: (params: { where: { id: number }; data: Partial<Row> }) => {
              db.beforeUpdate?.(params.where.id);
              updates.push({ id: params.where.id, data: params.data });
              const row = rows.find((candidate) => candidate.id === params.where.id);
              if (row !== undefined) Object.assign(row, params.data);
              return Promise.resolve(row);
            },
          };
        },
      },
    } as unknown as Core.Strapi;
    return { strapi, updates, queries, rows };
  }

  const legacyRows = (): Row[] => [
    {
      id: 1,
      provider: 'aws-s3',
      provider_metadata: { key: 'a.png' },
      formats: { thumbnail: { url: 't.png', provider_metadata: { key: 't.png' } } },
    },
    { id: 2, provider: 'local', provider_metadata: null, formats: null },
    { id: 3, provider: ROUTER, provider_metadata: { router: { v: 1 } }, formats: null },
    { id: 4, provider: 'cloudinary', provider_metadata: null, formats: null },
    { id: 5, provider: 'aws-s3', provider_metadata: null, formats: null },
  ];

  test('a dry run (the default) counts and writes nothing', async () => {
    const { strapi, updates } = fakeStrapi(legacyRows());
    const report = await migrateLegacyFiles(strapi, { 'aws-s3': 'archive', local: 'public' });
    expect(report).toEqual({
      dryRun: true,
      migrated: { 'aws-s3': { route: 'archive', files: 2 }, local: { route: 'public', files: 1 } },
      unmapped: { cloudinary: 1 },
    });
    expect(updates).toEqual([]);
    expect(vi.mocked(strapi.log.info)).toHaveBeenCalledWith(
      'Upload router: migrateLegacyFiles dry run: would migrate 3 files (aws-s3 -> archive: 2, local -> public: 1); not mapped: cloudinary: 1.',
    );
  });

  test('dryRun: false hands the files and their formats to the router', async () => {
    const { strapi, rows } = fakeStrapi(legacyRows());
    const report = await migrateLegacyFiles(
      strapi,
      { 'aws-s3': 'archive', local: 'public' },
      { dryRun: false, batchSize: 1 },
    );
    expect(report.dryRun).toBe(false);
    const [first, second, third, fourth] = rows;
    expect(first?.provider).toBe(ROUTER);
    expect(
      readRouterMetadata({ hash: '', provider_metadata: first?.provider_metadata as never }),
    ).toEqual({
      v: 1,
      primary: 'archive',
      targets: { archive: { provider_metadata: { key: 'a.png' } } },
    });
    const thumbnail = (first?.formats as Record<string, { url: string; provider_metadata: never }>)[
      'thumbnail'
    ];
    expect(thumbnail?.url).toBe('t.png');
    expect(
      readRouterMetadata({ hash: '', provider_metadata: thumbnail?.provider_metadata })?.targets,
    ).toEqual({
      archive: { provider_metadata: { key: 't.png' } },
    });
    expect(second).toMatchObject({ provider: ROUTER, formats: null });
    expect(
      readRouterMetadata({ hash: '', provider_metadata: second?.provider_metadata as never })
        ?.primary,
    ).toBe('public');
    expect(third?.provider_metadata).toEqual({ router: { v: 1 } });
    expect(fourth?.provider).toBe('cloudinary');
    expect(vi.mocked(strapi.log.info).mock.calls[0]?.[0]).toMatch(
      /^Upload router: migrateLegacyFiles migrated 3 files/,
    );
  });

  test('migrated files are then deleted by their route, with the old metadata', async () => {
    const module = fakeModule();
    const router = init({
      routes: [
        {
          name: 'archive',
          test: () => false,
          provider: module,
          providerOptions: { id: 'archive' },
        },
        { name: 'public', test: () => true, provider: module, providerOptions: { id: 'public' } },
      ],
    });
    const { strapi, rows } = fakeStrapi(legacyRows());
    await migrateLegacyFiles(strapi, { 'aws-s3': 'archive' }, { dryRun: false });
    const migrated = rows[0];
    await router.delete({ hash: 'a', ...migrated } as RouterFile);
    expect(module.instances.find((instance) => instance.id === 'archive')?.calls).toMatchObject([
      { method: 'delete', providerMetadata: { key: 'a.png' } },
    ]);
  });

  test('keeps router metadata a legacy row already has', async () => {
    const metadata = {
      router: { v: 1, primary: 'public', targets: { public: { provider_metadata: null } } },
    };
    const { strapi, rows } = fakeStrapi([
      { id: 1, provider: 'local', provider_metadata: metadata, formats: null },
    ]);
    await migrateLegacyFiles(strapi, { local: 'archive' }, { dryRun: false });
    expect(rows[0]).toMatchObject({ provider: ROUTER, provider_metadata: metadata });
  });

  test('rejects bad mappings and options before touching anything', async () => {
    const { strapi, updates } = fakeStrapi(legacyRows());
    await expect(migrateLegacyFiles(strapi, {})).rejects.toThrow(/map each old provider/);
    await expect(migrateLegacyFiles(strapi, { 'aws-s3': 'nope' })).rejects.toThrow(
      /"aws-s3" maps to "nope", which is not a configured route \(archive, public\)/,
    );
    await expect(migrateLegacyFiles(strapi, { [ROUTER]: 'public' })).rejects.toThrow(
      /is the router itself/,
    );
    await expect(migrateLegacyFiles(strapi, { local: 'public' }, { batchSize: 0 })).rejects.toThrow(
      /"batchSize" must be a positive integer/,
    );
    await expect(
      migrateLegacyFiles(strapi, { local: 'public' }, { dryRun: 'no' as unknown as boolean }),
    ).rejects.toThrow(/"dryRun" must be true or false/);
    expect(updates).toEqual([]);
  });

  test('refuses to run when the upload plugin is not using the router', async () => {
    const { strapi } = fakeStrapi(legacyRows(), { provider: 'local', providerOptions: {} });
    await expect(migrateLegacyFiles(strapi, { local: 'public' })).rejects.toThrow(
      /not configured with the router/,
    );
  });

  test('reads the upload config defensively', async () => {
    for (const config of [
      'router',
      { provider: ROUTER },
      { provider: ROUTER, providerOptions: 1 },
    ]) {
      const { strapi } = fakeStrapi(legacyRows(), config);
      await expect(migrateLegacyFiles(strapi, { local: 'public' })).rejects.toThrow(
        /not configured with the router/,
      );
    }
    // Route entries without a string name are not routes.
    const { strapi } = fakeStrapi(legacyRows(), {
      provider: ROUTER,
      providerOptions: { routes: [null, { name: 1 }, { name: 'public' }] },
    });
    await expect(migrateLegacyFiles(strapi, { local: '1' })).rejects.toThrow(
      /"local" maps to "1", which is not a configured route \(public\)/,
    );
    await expect(migrateLegacyFiles(strapi, { local: 'public' })).resolves.toMatchObject({
      migrated: { local: { route: 'public', files: 1 } },
    });
  });

  test('stops on rows it cannot page through, before writing anything', async () => {
    const { strapi, updates } = fakeStrapi([
      { id: '1' as unknown as number, provider: 'local', provider_metadata: null, formats: null },
    ]);
    await expect(
      migrateLegacyFiles(strapi, { local: 'public' }, { dryRun: false }),
    ).rejects.toThrow('migrateLegacyFiles(): the files query returned a row without a numeric id.');
    expect(updates).toEqual([]);

    const notAList = {
      config: strapi.config,
      log: strapi.log,
      db: { query: () => ({ findMany: () => Promise.resolve(null) }) },
    } as unknown as Core.Strapi;
    await expect(migrateLegacyFiles(notAList, { local: 'public' })).rejects.toThrow(
      'migrateLegacyFiles(): the files query did not return a list of rows.',
    );
  });

  test('rejects providers that are not an object', async () => {
    const { strapi, updates } = fakeStrapi(legacyRows());
    for (const providers of [null, undefined, 'aws-s3', 42]) {
      await expect(
        migrateLegacyFiles(strapi, providers as unknown as Record<string, string>),
      ).rejects.toThrow(/map each old provider to a route/);
    }
    expect(updates).toEqual([]);
  });

  test('skips rows whose provider is not a string and reports them as not mapped', async () => {
    // The query engine filters on `provider $in [...]`; this one returns every row anyway, so
    // migrateLegacyFiles must not trust it.
    const { strapi, rows, updates } = fakeStrapi(
      [
        { id: 1, provider: null, provider_metadata: { key: 'n' }, formats: null },
        { id: 2, provider: 42, provider_metadata: { key: 'f' }, formats: null },
        { id: 3, provider: 'local', provider_metadata: null, formats: null },
        { id: 4, provider: 'cloudinary', provider_metadata: null, formats: null },
      ],
      undefined,
      { ignoreInFilter: true },
    );
    const report = await migrateLegacyFiles(strapi, { local: 'public' }, { dryRun: false });
    expect(report).toEqual({
      dryRun: false,
      migrated: { local: { route: 'public', files: 1 } },
      unmapped: { null: 1, '42': 1, cloudinary: 1 },
    });
    expect(updates.map(({ id }) => id)).toEqual([3]);
    expect(rows.slice(0, 2)).toEqual([
      { id: 1, provider: null, provider_metadata: { key: 'n' }, formats: null },
      { id: 2, provider: 42, provider_metadata: { key: 'f' }, formats: null },
    ]);
  });

  test('keeps formats that are not an object, and format entries that are not objects', async () => {
    const { strapi, rows } = fakeStrapi([
      { id: 1, provider: 'local', provider_metadata: null, formats: 'not formats' },
      {
        id: 2,
        provider: 'local',
        provider_metadata: null,
        formats: {
          thumbnail: null,
          small: 'small.png',
          medium: { url: 'm.png', provider_metadata: { key: 'm.png' } },
        },
      },
    ]);
    await migrateLegacyFiles(strapi, { local: 'public' }, { dryRun: false });
    expect(rows[0]).toMatchObject({ provider: ROUTER, formats: 'not formats' });
    const formats = rows[1]?.formats as Record<string, { provider_metadata?: never }>;
    expect(formats['thumbnail']).toBeNull();
    expect(formats['small']).toBe('small.png');
    expect(formats['medium']).toMatchObject({ url: 'm.png' });
    expect(
      readRouterMetadata({ hash: '', provider_metadata: formats['medium']?.provider_metadata }),
    ).toEqual({
      v: 1,
      primary: 'public',
      targets: { public: { provider_metadata: { key: 'm.png' } } },
    });
  });

  test('pages through both queries in batches, by id', async () => {
    const providers = ['cloudinary', 'local', 'ftp', 'cloudinary', 'local', 'ftp', 'cloudinary'];
    const { strapi, queries } = fakeStrapi(
      providers.map((provider, index) => ({
        id: (index + 1) * 10,
        provider,
        provider_metadata: null,
        formats: null,
      })),
    );
    const report = await migrateLegacyFiles(strapi, { local: 'public' }, { batchSize: 2 });
    expect(report).toEqual({
      dryRun: true,
      migrated: { local: { route: 'public', files: 2 } },
      unmapped: { cloudinary: 3, ftp: 2 },
    });
    const pages = (select: number) =>
      queries
        .filter((query) => query.select.length === select)
        .map((query) => [(query.where['id'] as { $gt: number }).$gt, query.limit]);
    // Mapped files (ids 20, 50): one full page, then a short one, then an empty one ends it.
    expect(pages(4)).toEqual([
      [0, 2],
      [50, 2],
    ]);
    // Not mapped (ids 10, 30, 40, 60, 70): three pages, the last one short, then an empty one.
    expect(pages(2)).toEqual([
      [0, 2],
      [30, 2],
      [60, 2],
      [70, 2],
    ]);
  });

  test('after a failure partway through a batch, a re-run finishes the job', async () => {
    const mapping = { 'aws-s3': 'archive', local: 'public' };
    // Ids 1, 2 and 5 are mapped; with batchSize 2 the update of id 2 fails mid-batch.
    let fail = true;
    const { strapi, rows } = fakeStrapi(legacyRows(), undefined, {
      beforeUpdate: (id) => {
        if (fail && id === 2) throw new Error('database is locked');
      },
    });
    await expect(
      migrateLegacyFiles(strapi, mapping, { dryRun: false, batchSize: 2 }),
    ).rejects.toThrow('database is locked');
    expect(rows.map((row) => row.provider)).toEqual([
      ROUTER,
      'local',
      ROUTER,
      'cloudinary',
      'aws-s3',
    ]);
    expect(vi.mocked(strapi.log.info)).not.toHaveBeenCalled();

    fail = false;
    const rerun = await migrateLegacyFiles(strapi, mapping, { dryRun: false, batchSize: 2 });
    expect(rerun.migrated).toEqual({
      'aws-s3': { route: 'archive', files: 1 },
      local: { route: 'public', files: 1 },
    });

    // Same rows as one clean run: the row migrated before the failure isn't wrapped twice.
    const clean = fakeStrapi(legacyRows());
    await migrateLegacyFiles(clean.strapi, mapping, { dryRun: false });
    expect(rows).toEqual(clean.rows);

    // Once done, another run finds nothing to do.
    const { strapi: again, updates } = fakeStrapi(rows);
    const report = await migrateLegacyFiles(again, mapping, { dryRun: false });
    expect(report.migrated).toEqual({
      'aws-s3': { route: 'archive', files: 0 },
      local: { route: 'public', files: 0 },
    });
    expect(updates).toEqual([]);
  });
});
