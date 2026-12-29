import type { Core, UID } from '@strapi/types';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  and,
  byExt,
  byMime,
  byName,
  byRole,
  byUploader,
  type DotlessExtension,
  type FolderPattern,
  forRelation,
  fromAdmin,
  fromContentApi,
  fromServer,
  imageLargerThan,
  inFolder,
  init,
  inUserFolder,
  isAdminUploader,
  isUsersPermissionsUploader,
  largerThan,
  MimeEssence,
  type MimeRange,
  never,
  not,
  or,
  smallerThan,
  type Uploader,
  type RouterFile,
  type RouteTest,
  type RouteTestContext,
} from '../src/index.ts';
import { replayContext } from '../src/replay.ts';
import { callsOf, fakeModule, original, strapiUpload, pretend } from './helpers.ts';

type Folder = { readonly id: number; readonly name: string; readonly parent: number | null };

/**
 * A Strapi stand-in with the Media Library folders below. Paths are built from path ids like
 * Strapi does (here the path id is the id + 10, so it never equals the database id).
 */
function fakeStrapi(folders: readonly Folder[]) {
  const pathOf = (folder: Folder): string => {
    const parent = folders.find((candidate) => candidate.id === folder.parent);
    return `${parent === undefined ? '' : pathOf(parent)}/${String(folder.id + 10)}`;
  };
  const queries: unknown[] = [];
  const findOne = vi.fn(
    (params: { where: { name: string; parent: number | null } }): Promise<unknown> => {
      queries.push(params);
      const folder = folders.find(
        (candidate) =>
          candidate.name === params.where.name && candidate.parent === params.where.parent,
      );
      return Promise.resolve(folder === undefined ? null : { id: folder.id, path: pathOf(folder) });
    },
  );
  const strapi = {
    db: {
      query: (uid: string) => {
        expect(uid).toBe('plugin::upload.folder');
        return { findOne };
      },
    },
  } as unknown as Core.Strapi;
  const pathOfId = (id: number): string => {
    const folder = folders.find((candidate) => candidate.id === id);
    if (folder === undefined) throw new Error(`no folder ${String(id)}`);
    return pathOf(folder);
  };
  return { strapi, queries, pathOf: pathOfId };
}

// private (1) ─ reports (2) ─ 2026 (3);  docs (4) ─ private (5)
const library = fakeStrapi([
  { id: 1, name: 'private', parent: null },
  { id: 2, name: 'reports', parent: 1 },
  { id: 3, name: '2026', parent: 2 },
  { id: 4, name: 'docs', parent: null },
  { id: 5, name: 'private', parent: 4 },
]);
const context: RouteTestContext = { strapi: library.strapi };

const fileIn = (folderId: number | null, overrides: Partial<RouterFile> = {}): RouterFile =>
  original({
    folder: folderId ?? undefined,
    folderPath: folderId === null ? '/' : library.pathOf(folderId),
    ...overrides,
  });

const run = (test: RouteTest, file: RouterFile): Promise<boolean> =>
  Promise.resolve(test(Object.freeze({ ...file }), context));

describe('inFolder', () => {
  // private (1) ─ reports (2) ─ 2026 (3);  docs (4) ─ private (5)
  const matches = async (pattern: string): Promise<number[]> => {
    const test = inFolder(pretend<FolderPattern>(pattern));
    const hits: number[] = [];
    for (const id of [1, 2, 3, 4, 5]) if (await run(test, fileIn(id))) hits.push(id);
    if (await run(test, fileIn(null))) hits.push(0);
    return hits;
  };

  test("'/private' matches files in that folder only", async () => {
    expect(await matches('/private')).toEqual([1]);
  });

  test("'/private/*' matches files in the folders directly inside it", async () => {
    expect(await matches('/private/*')).toEqual([2]);
  });

  test("'/private/**' matches the folder and everything below it", async () => {
    expect(await matches('/private/**')).toEqual([1, 2, 3]);
  });

  test('a path of names reaches nested folders; a same-named folder deeper down is not top-level', async () => {
    expect(await matches('/docs/private')).toEqual([5]);
    expect(await matches('/private/reports/**')).toEqual([2, 3]);
    expect(await matches('/private/reports/*')).toEqual([3]);
    expect(await matches('/docs/*')).toEqual([5]);
  });

  test('does not confuse a path id prefix with a parent folder', async () => {
    // '/11' is "private"; a folder whose path is '/111' is not inside it.
    const unrelated = original({ folderPath: '/111' });
    expect(await run(inFolder('/private/**'), unrelated)).toBe(false);
    expect(await run(inFolder('/private/*'), unrelated)).toBe(false);
  });

  test('a folder that does not exist throws for files in folders, not for files at the root', async () => {
    await expect(run(inFolder('/missing/**'), fileIn(1))).rejects.toThrow(
      'inFolder("/missing/**"): the Media Library has no folder "/missing" (names from the top). Create it, or change the pattern.',
    );
    await expect(run(inFolder('/private/missing'), fileIn(3))).rejects.toThrow(
      /no folder "\/private\/missing"/,
    );
    expect(await run(inFolder('/missing/**'), fileIn(null))).toBe(false);
  });

  test('not() of a missing folder fails too, instead of matching every file', async () => {
    await expect(run(not(inFolder('/missing/**')), fileIn(1))).rejects.toThrow(/no folder/);
  });

  test('files without a folderPath (plugins, data transfer) do not match and skip the lookup', async () => {
    const before = library.queries.length;
    const { folderPath: _omit, ...file } = fileIn(1);
    expect(await run(inFolder('/private/**'), file as RouterFile)).toBe(false);
    expect(library.queries.length).toBe(before);
  });

  test('patterns on the same folder share one lookup per upload', async () => {
    const file = Object.freeze(fileIn(2));
    const before = library.queries.length;
    const results = await Promise.all(
      ['/private', '/private/*', '/private/**'].map((pattern) =>
        Promise.resolve(inFolder(pretend<FolderPattern>(pattern))(file, context)),
      ),
    );
    expect(results).toEqual([false, true, true]);
    expect(library.queries.length - before).toBe(1);
  });

  const message = (pattern: string): string => {
    try {
      inFolder(pretend<FolderPattern>(pattern));
    } catch (error) {
      return (error as Error).message.replace(
        `Upload router: inFolder(${JSON.stringify(pattern)}): `,
        '',
      );
    }
    throw new Error(`inFolder(${JSON.stringify(pattern)}) did not throw`);
  };

  test('anything but "/name/…[/*|/**]" fails at config time, with the fix', () => {
    expect(message('private')).toBe(
      `start the path with "/" (the top of the Media Library): inFolder('/private').`,
    );
    expect(message('private/**')).toBe(
      `start the path with "/" (the top of the Media Library): inFolder('/private/**').`,
    );
    expect(message('/private/')).toBe(`remove the trailing "/": inFolder('/private').`);
    expect(message('/private//')).toBe(`remove the trailing "/": inFolder('/private').`);
    for (const root of ['', '/', '/*', '/**']) {
      expect(message(root)).toMatch(/^name a folder, such as '\/private\/\*\*'/);
    }
    expect(message('//private')).toBe('empty folder name between slashes ("//").');
    expect(message('/docs//private')).toBe('empty folder name between slashes ("//").');
    expect(message('/ private/**')).toBe(
      `folder " private" starts or ends with a space, which Strapi doesn't allow in folder names.`,
    );
    expect(() => inFolder(pretend<FolderPattern>(7))).toThrow(/must be a string/);
  });

  test('wildcards anywhere but the last segment fail, suggesting both forms', () => {
    expect(message('/private/*/reports')).toBe(
      `"*" and "**" are only allowed as the last segment: inFolder('/private/reports/*') for the folders directly inside, inFolder('/private/reports/**') for the folder and everything below.`,
    );
    expect(message('/priv*')).toMatch(/inFolder\('\/private\/\*'\)/);
    expect(message('/private/**/x')).toMatch(/only allowed as the last segment/);
    expect(message('/private/***')).toMatch(/only allowed as the last segment/);
    expect(message('/private/re*')).toMatch(/inFolder\('\/private\/\*\*'\)/);
  });
});

describe('inFolder cacheMs', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** One top-level folder whose name can change, and a findOne that can be made to fail. */
  function liveLibrary() {
    const state = { name: 'private', fail: false, queries: 0 };
    const findOne = (params: { where: { name: string } }): Promise<unknown> => {
      state.queries += 1;
      if (state.fail) return Promise.reject(new Error('database down'));
      return Promise.resolve(params.where.name === state.name ? { id: 1, path: '/11' } : null);
    };
    const strapi = { db: { query: () => ({ findOne }) } } as unknown as Core.Strapi;
    return { state, context: { strapi } satisfies RouteTestContext };
  }

  const upload = (test: RouteTest, ctx: RouteTestContext): Promise<boolean> =>
    Promise.resolve(test(Object.freeze(original({ folderPath: '/11' })), ctx));

  test('without cacheMs every upload queries again', async () => {
    const { state, context: ctx } = liveLibrary();
    const test = inFolder('/private');
    await upload(test, ctx);
    await upload(test, ctx);
    expect(state.queries).toBe(2);
  });

  test('reuses the lookup across uploads until it expires', async () => {
    vi.useFakeTimers({ now: 0, toFake: ['Date'] });
    const { state, context: ctx } = liveLibrary();
    const test = inFolder('/private', { cacheMs: 60_000 });

    expect(await upload(test, ctx)).toBe(true);
    state.name = 'renamed';
    vi.setSystemTime(59_999);
    expect(await upload(test, ctx)).toBe(true); // still the cached answer
    expect(state.queries).toBe(1);

    vi.setSystemTime(60_000);
    await expect(upload(test, ctx)).rejects.toThrow(/no folder/); // looked up again: renamed
    expect(state.queries).toBe(2);

    state.name = 'private'; // a missing folder isn't cached: creating it works at once
    expect(await upload(test, ctx)).toBe(true);
    expect(state.queries).toBe(3);
  });

  test('concurrent uploads share one query', async () => {
    const { state, context: ctx } = liveLibrary();
    const test = inFolder('/private', { cacheMs: 1000 });
    expect(await Promise.all([upload(test, ctx), upload(test, ctx), upload(test, ctx)])).toEqual([
      true,
      true,
      true,
    ]);
    expect(state.queries).toBe(1);
  });

  test('a failed lookup is not cached', async () => {
    const { state, context: ctx } = liveLibrary();
    const test = inFolder('/private', { cacheMs: 60_000 });
    state.fail = true;
    await expect(upload(test, ctx)).rejects.toThrow('database down');
    state.fail = false;
    expect(await upload(test, ctx)).toBe(true);
    expect(state.queries).toBe(2);
  });

  test('a cache hit does not need the Strapi instance', async () => {
    const { context: ctx } = liveLibrary();
    const test = inFolder('/private', { cacheMs: 60_000 });
    await upload(test, ctx);
    const noStrapi = {
      get strapi(): Core.Strapi {
        throw new Error('not running');
      },
    };
    expect(await upload(test, noStrapi)).toBe(true);
  });

  test('rejects a negative or non-numeric cacheMs', () => {
    expect(() => inFolder('/private', { cacheMs: -1 })).toThrow(/"cacheMs" must be/);
    expect(() => inFolder('/private', { cacheMs: Number.POSITIVE_INFINITY })).toThrow(
      /"cacheMs" must be/,
    );
    expect(() => inFolder('/private', { cacheMs: '5' as unknown as number })).toThrow(
      /"cacheMs" must be/,
    );
  });
});

describe('route tests get the Strapi instance through their context', () => {
  function folderRouter(privateTest: RouteTest, publicTest: RouteTest) {
    const module = fakeModule();
    const router = init({
      routes: [
        { name: 'private', test: privateTest, provider: module, providerOptions: { id: 'p' } },
        { name: 'public', test: publicTest, provider: module, providerOptions: { id: 'q' } },
      ],
    });
    const [privateInstance, publicInstance] = module.instances;
    return { router, privateCalls: callsOf(privateInstance), publicCalls: callsOf(publicInstance) };
  }

  test('inFolder routes uploads, and the complementary test shares one lookup', async () => {
    const strapi = fakeStrapi([{ id: 1, name: 'private', parent: null }]);
    vi.stubGlobal('strapi', strapi.strapi);
    const { router, privateCalls, publicCalls } = folderRouter(
      inFolder('/private/**'),
      not(inFolder('/private/**')),
    );

    await strapiUpload(router, original({ folder: 1, folderPath: strapi.pathOf(1) }));
    expect(privateCalls).toHaveLength(1);
    expect(publicCalls).toHaveLength(0);
    expect(strapi.queries).toHaveLength(1);

    await strapiUpload(router, original({ folderPath: '/' }));
    expect(publicCalls).toHaveLength(1);
  });

  test('a custom test receives the running instance', async () => {
    const strapi = fakeStrapi([]);
    vi.stubGlobal('strapi', strapi.strapi);
    const seen: unknown[] = [];
    const { router } = folderRouter(
      (_file, { strapi: instance }) => {
        seen.push(instance);
        return true;
      },
      () => false,
    );
    await strapiUpload(router, original());
    expect(seen).toEqual([strapi.strapi]);
  });

  test('reading strapi outside a running Strapi fails the upload with a clear message', async () => {
    vi.stubGlobal('strapi', undefined);
    const { router } = folderRouter(inFolder('/private'), () => false);
    await expect(strapiUpload(router, original({ folderPath: '/1' }))).rejects.toThrow(
      /route "private": test\(\) threw for ".*": Upload router: the Strapi instance is not available/,
    );
  });

  test('tests that do not use strapi work without it', async () => {
    vi.stubGlobal('strapi', undefined);
    const { router, privateCalls } = folderRouter(byExt('png'), not(byExt('png')));
    await strapiUpload(router, original());
    expect(privateCalls).toHaveLength(1);
  });
});

describe('byMime', () => {
  test('matches exact types and type/* wildcards, ignoring case', async () => {
    const test = byMime('application/pdf', 'image/*');
    expect(await run(test, original({ mime: 'application/pdf' }))).toBe(true);
    expect(await run(test, original({ mime: 'IMAGE/PNG' }))).toBe(true);
    expect(await run(test, original({ mime: 'video/mp4' }))).toBe(false);
    expect(await run(test, original({ mime: 'application/pdfx' }))).toBe(false);
  });

  test('files without a mime do not match', async () => {
    const { mime: _omit, ...file } = original();
    expect(await run(byMime('image/*'), file as RouterFile)).toBe(false);
  });

  test("'*/*' matches every file with a mime", async () => {
    expect(await run(byMime('*/*'), original({ mime: 'application/zip' }))).toBe(true);
  });

  test('an essence that contains "*" but is no range only matches exactly', async () => {
    const test = byMime(MimeEssence('image/p*g'));
    expect(await run(test, original({ mime: 'image/png' }))).toBe(false);
    expect(await run(test, original({ mime: 'image/p*g' }))).toBe(true);
  });

  test('uppercase patterns are refused', () => {
    expect(() => byMime(pretend<MimeRange>('Image/PNG'))).toThrow(/not a lowercase MIME type/);
  });

  test('rejects missing or malformed patterns', () => {
    expect(() => byMime(...pretend<[MimeRange]>([]))).toThrow(/at least one/);
    expect(() => byMime(pretend<MimeRange>('pdf'))).toThrow(
      `Upload router: byMime(): "pdf" is not a lowercase MIME type such as 'application/pdf', or a range such as 'image/*'.`,
    );
    expect(() => byMime(pretend<MimeRange>('*/*/x'))).toThrow(/not a lowercase MIME type/);
    expect(() => byMime(pretend<MimeRange>(7))).toThrow(/7 is not a lowercase MIME type/);
  });
});

describe('byExt', () => {
  test('matches with or without the dot, ignoring case', async () => {
    const test = byExt('pdf', '.DOCX');
    expect(await run(test, original({ ext: '.PDF' }))).toBe(true);
    expect(await run(test, original({ ext: '.docx' }))).toBe(true);
    expect(await run(test, original({ ext: '.png' }))).toBe(false);
  });

  test('rejects missing or malformed extensions', () => {
    expect(() => byExt(...pretend<[DotlessExtension]>([]))).toThrow(/at least one/);
    expect(() => byExt(pretend<DotlessExtension>('.'))).toThrow(/not an extension/);
    expect(() => byExt(pretend<DotlessExtension>('tar.gz'))).toThrow(
      `Upload router: byExt(): "tar.gz" is not an extension such as 'pdf' or '.pdf'.`,
    );
    expect(() => byExt(pretend<DotlessExtension>(' '))).toThrow(/not an extension/);
    expect(() => byExt(pretend<DotlessExtension>(7))).toThrow(/7 is not an extension/);
  });
});

describe('largerThan', () => {
  test('uses sizeInBytes, then size in kilobytes', async () => {
    const test = largerThan(1000);
    expect(await run(test, original({ sizeInBytes: 1001 }))).toBe(true);
    expect(await run(test, original({ sizeInBytes: 1000 }))).toBe(false);
    const { sizeInBytes: _omit, ...kbOnly } = original({ size: 1.5 });
    expect(await run(test, kbOnly as RouterFile)).toBe(true);
  });

  test('files without a size do not match', async () => {
    const { sizeInBytes: _a, size: _b, ...file } = original();
    expect(await run(largerThan(0), file as RouterFile)).toBe(false);
  });

  test('rejects a negative or non-finite size', () => {
    expect(() => largerThan(-1)).toThrow(/non-negative/);
    expect(() => largerThan(Number.NaN)).toThrow(/non-negative/);
  });
});

describe('and / or / not', () => {
  const yes: RouteTest = () => true;
  const no: RouteTest = () => false;
  const asyncYes: RouteTest = () => Promise.resolve(true);
  // JavaScript tests can return anything; anything but true or false is an error.
  const truthy = (() => 'yes') as unknown as RouteTest;

  test('and matches when every test does, and stops at the first miss', async () => {
    const later = vi.fn(yes);
    expect(await run(and(yes, asyncYes), original())).toBe(true);
    expect(await run(and(yes, no, later), original())).toBe(false);
    expect(later).not.toHaveBeenCalled();
    await expect(run(and(yes, truthy), original())).rejects.toThrow(
      new TypeError('a test inside and() must return true or false, not "yes" (a string).'),
    );
  });

  test('or matches when any test does, and stops at the first match', async () => {
    const later = vi.fn(no);
    expect(await run(or(no, asyncYes, later), original())).toBe(true);
    expect(later).not.toHaveBeenCalled();
    await expect(run(or(no, truthy), original())).rejects.toThrow(
      'a test inside or() must return true or false, not "yes" (a string).',
    );
  });

  test('not inverts, and fails on anything but true or false instead of matching', async () => {
    expect(await run(not(yes), original())).toBe(false);
    expect(await run(not(no), original())).toBe(true);
    await expect(run(not(truthy), original())).rejects.toThrow(
      'the test inside not() must return true or false, not "yes" (a string).',
    );
    const undefinedTest = (() => undefined) as unknown as RouteTest;
    await expect(run(not(undefinedTest), original())).rejects.toThrow(/not undefined\./);
  });

  test('combinators pass the context through', async () => {
    const seen: RouteTestContext[] = [];
    const spy: RouteTest = (_file, ctx) => {
      seen.push(ctx);
      return true;
    };
    await run(and(or(spy), not(not(spy))), original());
    expect(seen).toEqual([context, context]);
  });

  test('never matches nothing, and catches being passed without parentheses', async () => {
    expect(await run(never(), original())).toBe(false);
    expect(await run(not(never()), original())).toBe(true);
    const asTest = never as unknown as (...args: unknown[]) => unknown;
    expect(() => asTest(original(), context)).toThrow(/write test: never\(\)/);
  });

  test('reject no tests or a non-function', () => {
    expect(() => and()).toThrow(/and\(\) needs at least one test/);
    expect(() => or()).toThrow(/or\(\) needs at least one test/);
    expect(() => not('x' as unknown as RouteTest)).toThrow(/must be a function/);
  });
});

describe('byName', () => {
  test('matches the name against any of the expressions', async () => {
    const test = byName(/^invoice-/i, /\.draft\./);
    expect(await run(test, original({ name: 'Invoice-42.pdf' }))).toBe(true);
    expect(await run(test, original({ name: 'notes.draft.md' }))).toBe(true);
    expect(await run(test, original({ name: 'my-invoice-42.pdf' }))).toBe(false);
  });

  test('falls back to originalFilename, and files without either do not match', async () => {
    const { name: _omit, ...unnamed } = original();
    expect(await run(byName(/^a/), { ...unnamed, originalFilename: 'a.png' })).toBe(true);
    expect(await run(byName(/./), unnamed as RouterFile)).toBe(false);
  });

  test('ignores g and y, so the same expression gives the same answer every time', async () => {
    const test = byName(/report/g);
    const file = original({ name: 'report.pdf' });
    expect([await run(test, file), await run(test, file), await run(test, file)]).toEqual([
      true,
      true,
      true,
    ]);
  });

  test('rejects no expressions or a string', () => {
    expect(() => byName()).toThrow(/at least one/);
    expect(() => byName('report' as unknown as RegExp)).toThrow(/"report" is not a regular/);
  });
});

describe('smallerThan', () => {
  test('uses sizeInBytes, then size in kilobytes', async () => {
    const test = smallerThan(1000);
    expect(await run(test, original({ sizeInBytes: 999 }))).toBe(true);
    expect(await run(test, original({ sizeInBytes: 1000 }))).toBe(false);
    const { sizeInBytes: _omit, ...kbOnly } = original({ size: 0.5 });
    expect(await run(test, kbOnly as RouterFile)).toBe(true);
  });

  test('files without a size do not match', async () => {
    const { sizeInBytes: _a, size: _b, ...file } = original();
    expect(await run(smallerThan(1e12), file as RouterFile)).toBe(false);
  });

  test('rejects a negative or non-finite size', () => {
    expect(() => smallerThan(-1)).toThrow(/smallerThan\(\) needs a size/);
    expect(() => smallerThan(Number.POSITIVE_INFINITY)).toThrow(/non-negative/);
  });
});

describe('imageLargerThan', () => {
  test('matches images wider than width or taller than height', async () => {
    const test = imageLargerThan({ width: 4000, height: 3000 });
    expect(await run(test, original({ width: 4001, height: 10 }))).toBe(true);
    expect(await run(test, original({ width: 10, height: 3001 }))).toBe(true);
    expect(await run(test, original({ width: 4000, height: 3000 }))).toBe(false);
  });

  test('checks only the dimensions given', async () => {
    expect(await run(imageLargerThan({ width: 100 }), original({ width: 50, height: 9999 }))).toBe(
      false,
    );
    expect(
      await run(imageLargerThan({ height: 100 }), original({ width: 9999, height: 101 })),
    ).toBe(true);
  });

  test('files without dimensions do not match', async () => {
    expect(await run(imageLargerThan({ width: 0, height: 0 }), original())).toBe(false);
  });

  test('rejects missing or invalid dimensions', () => {
    expect(() => imageLargerThan({})).toThrow(/width and\/or height/);
    expect(() => imageLargerThan({ width: -1 })).toThrow(/width and\/or height/);
    expect(() => imageLargerThan(undefined as unknown as { width: number })).toThrow(/width/);
  });
});

describe('forRelation', () => {
  // What Strapi's upload service sets from `ref`, `refId` and `field`.
  const attached = (type: string, field: string): RouterFile =>
    original({ related: [{ id: 7, __type: type, __pivot: { field } }] });

  test('matches files the upload attaches to that content type', async () => {
    const test = forRelation('api::invoice.invoice');
    expect(await run(test, attached('api::invoice.invoice', 'pdf'))).toBe(true);
    expect(await run(test, attached('api::article.article', 'cover'))).toBe(false);
    expect(await run(test, original())).toBe(false);
  });

  test('with a field, matches only that field', async () => {
    const test = forRelation('api::invoice.invoice', 'pdf');
    expect(await run(test, attached('api::invoice.invoice', 'pdf'))).toBe(true);
    expect(await run(test, attached('api::invoice.invoice', 'logo'))).toBe(false);
  });

  test('accepts plugin and component uids', () => {
    expect(() => forRelation('plugin::users-permissions.user')).not.toThrow();
    expect(() => forRelation('shared.seo')).not.toThrow();
  });

  test('rejects a malformed uid or an empty field', () => {
    expect(() => forRelation('invoice' as unknown as UID.Schema)).toThrow(
      /"invoice" is not a content type uid/,
    );
    expect(() => forRelation(42 as unknown as UID.Schema)).toThrow(/42 is not a content type uid/);
    expect(() => forRelation('api::invoice.invoice', ' ')).toThrow(/field must be/);
  });
});

describe('uploader helpers', () => {
  /** A Strapi stand-in whose request context is `request` (a Koa context, or undefined). */
  const during = (request: unknown): RouteTestContext => ({
    strapi: { requestContext: { get: () => request } } as unknown as Core.Strapi,
  });
  const requestTo = (
    api: string,
    strategy?: string,
    user?: Record<string, unknown>,
  ): RouteTestContext =>
    during({
      state: {
        route: { info: { type: api } },
        ...(strategy === undefined ? {} : { auth: { strategy: { name: strategy } } }),
        ...(user === undefined ? {} : { user }),
      },
    });
  const editor = { id: 1, roles: [{ code: 'strapi-editor', name: 'Editor' }] };
  const member = { id: 2, role: { type: 'authenticated', name: 'Authenticated' } };
  const check = (test: RouteTest, ctx: RouteTestContext): Promise<boolean> =>
    Promise.resolve(test(Object.freeze(original()), ctx));

  test('fromAdmin and fromContentApi match the API that handled the upload', async () => {
    const admin = requestTo('admin', 'admin', editor);
    const api = requestTo('content-api', 'content-api-token');
    expect([await check(fromAdmin(), admin), await check(fromAdmin(), api)]).toEqual([true, false]);
    expect([await check(fromContentApi(), admin), await check(fromContentApi(), api)]).toEqual([
      false,
      true,
    ]);
  });

  test('uploads outside a request match neither, but fromServer', async () => {
    for (const ctx of [during(undefined), during({ state: {} }), requestTo('webhook')]) {
      expect(await check(fromAdmin(), ctx)).toBe(false);
      expect(await check(fromContentApi(), ctx)).toBe(false);
      expect(await check(fromServer(), ctx)).toBe(true);
      expect(await check(not(fromAdmin()), ctx)).toBe(true);
    }
  });

  test('fromServer refuses to answer for a stored file instead of matching it', () => {
    // A script re-running tests on stored files has no request either; that isn't a server upload.
    const replay = replayContext(during(undefined).strapi);
    expect(() => check(fromServer(), replay)).toThrow(
      'fromServer() reads the upload request, which a stored file no longer has.',
    );
  });

  test('fromServer matches no admin or Content API upload', async () => {
    for (const ctx of [requestTo('admin', 'admin', editor), requestTo('content-api')]) {
      expect(await check(fromServer(), ctx)).toBe(false);
    }
  });

  test('the factories catch being passed without parentheses', () => {
    const asTest = fromAdmin as unknown as (...args: unknown[]) => unknown;
    expect(() => asTest(original(), context)).toThrow(/write test: fromAdmin\(\)/);
    expect(() => (fromContentApi as unknown as (x: unknown) => unknown)(1)).toThrow(
      /fromContentApi\(\)/,
    );
    expect(() => (fromServer as unknown as (x: unknown) => unknown)(1)).toThrow(/fromServer\(\)/);
  });

  test('byRole matches admin role codes and names, and U&P role types and names', async () => {
    const admin = requestTo('admin', 'admin', editor);
    const site = requestTo('content-api', 'users-permissions', member);
    expect(await check(byRole({ admin: ['strapi-editor'] }), admin)).toBe(true);
    expect(await check(byRole({ admin: ['Editor'] }), admin)).toBe(true);
    expect(await check(byRole({ admin: ['strapi-super-admin'] }), admin)).toBe(false);
    expect(await check(byRole({ usersPermissions: ['authenticated'] }), site)).toBe(true);
    expect(await check(byRole({ usersPermissions: ['Authenticated'] }), site)).toBe(true);
    expect(await check(byRole({ admin: ['strapi-editor'] }), site)).toBe(false);
  });

  test('byRole never lets a role of one kind pass for the other', async () => {
    // A U&P role named like an admin role, and an admin role named like a U&P role.
    const lookalike = { id: 3, role: { type: 'editor', name: 'Editor' } };
    const site = requestTo('content-api', 'users-permissions', lookalike);
    expect(await check(byRole({ admin: ['Editor', 'editor'] }), site)).toBe(false);
    const adminNamedLikeUp = { id: 4, roles: [{ code: 'authenticated', name: 'Authenticated' }] };
    const admin = requestTo('admin', 'admin', adminNamedLikeUp);
    expect(await check(byRole({ usersPermissions: ['authenticated'] }), admin)).toBe(false);
    // Another strategy with a user object (a custom one) matches neither list.
    const custom = requestTo('content-api', 'my-sso', { roles: editor.roles, role: member.role });
    expect(
      await check(byRole({ admin: ['Editor'], usersPermissions: ['authenticated'] }), custom),
    ).toBe(false);
  });

  test('byRole does not match without a signed-in user', async () => {
    const test = byRole({ usersPermissions: ['authenticated'] });
    expect(await check(test, requestTo('content-api', 'content-api-token'))).toBe(false);
    expect(await check(test, during(undefined))).toBe(false);
    expect(await check(byRole({ admin: ['Editor'] }), requestTo('admin', 'admin', {}))).toBe(false);
  });

  test('byRole rejects strings, unknown keys, no roles or an empty one', () => {
    const unchecked = byRole as unknown as (...args: unknown[]) => unknown;
    expect(() => unchecked('strapi-editor')).toThrow(/pass \{ admin: \[\.\.\.\]/);
    expect(() => unchecked(['Editor'])).toThrow(/pass \{ admin/);
    expect(() => unchecked({ editors: ['x'] })).toThrow(/unknown key "editors"/);
    expect(() => byRole({})).toThrow(/at least one role/);
    expect(() => byRole({ admin: [] })).toThrow(/at least one role/);
    expect(() => byRole({ admin: [''] })).toThrow(/"admin" must be an array/);
    expect(() => unchecked({ usersPermissions: 'authenticated' })).toThrow(
      /"usersPermissions" must be an array/,
    );
  });

  test('byUploader gets the API, strategy and user, and its function must return a boolean', async () => {
    const seen: Uploader[] = [];
    const test = byUploader((uploader) => {
      seen.push(uploader);
      return uploader.strategy === 'content-api-token';
    });
    expect(await check(test, requestTo('content-api', 'content-api-token'))).toBe(true);
    expect(await check(test, requestTo('admin', 'admin', editor))).toBe(false);
    expect(seen).toEqual([
      { api: 'content-api', strategy: 'content-api-token', user: undefined },
      { api: 'admin', strategy: 'admin', user: editor },
    ]);
    const truthy = byUploader(() => 'yes' as unknown as boolean);
    await expect(check(truthy, requestTo('admin'))).rejects.toThrow(
      'byUploader()\'s function must return true or false, not "yes" (a string).',
    );
  });

  test('isAdminUploader and isUsersPermissionsUploader need the strategy and a signed-in user', () => {
    const as = (strategy: string | undefined, user?: Record<string, unknown>): Uploader => ({
      api: strategy === 'admin' || strategy === 'admin-token' ? 'admin' : 'content-api',
      strategy,
      user,
    });
    const cases: [Uploader, boolean, boolean][] = [
      [as('admin', editor), true, false],
      [as('admin-token', editor), true, false],
      [as('admin'), false, false],
      [as('users-permissions', member), false, true],
      [as('users-permissions'), false, false], // the Public role
      [as('content-api-token'), false, false],
      [as('my-sso', member), false, false],
      [as(undefined), false, false],
    ];
    for (const [uploader, admin, usersPermissions] of cases) {
      expect([isAdminUploader(uploader), isUsersPermissionsUploader(uploader)]).toEqual([
        admin,
        usersPermissions,
      ]);
    }
    expect(isAdminUploader(undefined as unknown as Uploader)).toBe(false);
  });

  test('byUploader is not called outside a request', async () => {
    const spy = vi.fn(() => true);
    expect(await check(byUploader(spy), during(undefined))).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(() => byUploader('x' as unknown as () => boolean)).toThrow(/needs a function/);
  });
});

describe('inUserFolder', () => {
  // private (1) ─ reports (2) ─ 2026 (3);  docs (4) ─ private (5)
  /** The library's folders, during a request by `user` signed in with `strategy`. */
  const asUser = (strategy: string | undefined, user?: Record<string, unknown>) => {
    const findOne = vi.fn((params: { where: { name: string; parent: number | null } }) =>
      Promise.resolve(library.strapi.db.query('plugin::upload.folder').findOne(params)),
    );
    const strapi = {
      db: { query: () => ({ findOne }) },
      requestContext: {
        get: () => ({
          state: {
            route: { info: { type: strategy === 'admin' ? 'admin' : 'content-api' } },
            ...(strategy === undefined ? {} : { auth: { strategy: { name: strategy } } }),
            ...(user === undefined ? {} : { user }),
          },
        }),
      },
    } as unknown as Core.Strapi;
    return { context: { strapi } satisfies RouteTestContext, findOne };
  };
  const member = { id: 'reports', role: { type: 'authenticated' } };
  const editor = { id: 'reports', roles: [{ code: 'strapi-editor' }] };
  const perUser = inUserFolder({
    usersPermissions: (user) => `/private/${String(user['id'])}/**`,
  });
  const upload = (test: RouteTest, folderId: number | null, ctx: RouteTestContext) =>
    Promise.resolve(test(Object.freeze(fileIn(folderId)), ctx));

  test("matches files in the folder the user's function names", async () => {
    const { context: ctx } = asUser('users-permissions', member);
    const hits: (number | null)[] = [];
    for (const id of [1, 2, 3, 4, 5, null]) if (await upload(perUser, id, ctx)) hits.push(id);
    expect(hits).toEqual([2, 3]);
  });

  test('admin users and Users & Permissions users never share a function', async () => {
    const admin = asUser('admin', editor).context;
    expect(await upload(perUser, 2, admin)).toBe(false);
    const both = inUserFolder({
      admin: () => '/docs/**',
      usersPermissions: () => '/private/**',
    });
    expect(await upload(both, 5, admin)).toBe(true);
    expect(await upload(both, 2, admin)).toBe(false);
    const site = asUser('users-permissions', member).context;
    expect(await upload(both, 2, site)).toBe(true);
    expect(await upload(both, 5, site)).toBe(false);
  });

  test('does not match without a signed-in user, or for another strategy, and skips the function', async () => {
    const pattern = vi.fn(() => '/private/**');
    const test = inUserFolder({ admin: pattern, usersPermissions: pattern });
    for (const ctx of [
      asUser('content-api-token').context,
      asUser('users-permissions').context, // the Public role
      asUser('admin-token').context,
      asUser('my-sso', { ...member, roles: editor.roles }).context,
      { strapi: { requestContext: { get: () => undefined } } as unknown as Core.Strapi },
    ]) {
      expect(await upload(test, 2, ctx)).toBe(false);
    }
    expect(pattern).not.toHaveBeenCalled();
  });

  test('uploads at the root do not match and never call the function', async () => {
    const pattern = vi.fn(() => '/private/**');
    const { context: ctx, findOne } = asUser('users-permissions', member);
    expect(await upload(inUserFolder({ usersPermissions: pattern }), null, ctx)).toBe(false);
    expect(pattern).not.toHaveBeenCalled();
    expect(findOne).not.toHaveBeenCalled();
  });

  test("a user whose folder doesn't exist yet doesn't match, instead of failing the upload", async () => {
    const { context: ctx } = asUser('users-permissions', { ...member, id: 'nobody' });
    expect(await upload(perUser, 2, ctx)).toBe(false);
    expect(await upload(not(perUser), 2, ctx)).toBe(true);
  });

  test('behind inFolder() on the parent, a renamed parent fails uploads instead of not matching', async () => {
    const { context: ctx } = asUser('users-permissions', member);
    const guarded = and(inFolder('/private/**'), perUser);
    expect(await upload(guarded, 3, ctx)).toBe(true);
    expect(await upload(guarded, 4, ctx)).toBe(false);
    // The parent "users" doesn't exist (renamed): uploads into folders fail, root uploads don't.
    const renamed = and(
      inFolder('/users/**'),
      inUserFolder({ usersPermissions: (user) => `/users/${String(user['id'])}/**` }),
    );
    await expect(upload(renamed, 2, ctx)).rejects.toThrow(/no folder "\/users"/);
    await expect(upload(not(renamed), 2, ctx)).rejects.toThrow(/no folder "\/users"/);
    expect(await upload(renamed, null, ctx)).toBe(false);
  });

  test('the function may be async, and gets the signed-in user', async () => {
    const seen: unknown[] = [];
    const test = inUserFolder({
      usersPermissions: (user) => {
        seen.push(user);
        return Promise.resolve('/private/reports');
      },
    });
    expect(await upload(test, 2, asUser('users-permissions', member).context)).toBe(true);
    expect(seen).toEqual([member]);
  });

  test('a result that is not a valid pattern fails the upload', async () => {
    const { context: ctx } = asUser('users-permissions', member);
    const returning = (value: unknown) => inUserFolder({ usersPermissions: () => value as string });
    await expect(upload(returning(undefined), 2, ctx)).rejects.toThrow(
      "inUserFolder()'s usersPermissions function must return a folder pattern such as '/users/1/**', not undefined.",
    );
    await expect(upload(returning(''), 2, ctx)).rejects.toThrow(/not ""\./);
    await expect(upload(returning(7), 2, ctx)).rejects.toThrow(/not 7\./);
    await expect(upload(returning(['/private']), 2, ctx)).rejects.toThrow(/not an array\./);
    await expect(upload(returning('/**'), 2, ctx)).rejects.toThrow(
      /usersPermissions function returned "\/\*\*": name a folder/,
    );
    await expect(upload(returning('private/x'), 2, ctx)).rejects.toThrow(
      /returned "private\/x": start the path with "\/"/,
    );
    await expect(upload(not(returning('/a//b')), 2, ctx)).rejects.toThrow(/empty folder name/);
  });

  test('shares the per-upload lookup with inFolder() on the same folder', async () => {
    const { context: ctx, findOne } = asUser('users-permissions', member);
    const file = Object.freeze(fileIn(3));
    const results = await Promise.all(
      [perUser, inFolder('/private/reports/**')].map((test) => Promise.resolve(test(file, ctx))),
    );
    expect(results).toEqual([true, true]);
    expect(findOne).toHaveBeenCalledTimes(2); // "private", then "reports", once
  });

  test('cacheMs keeps one entry per resolved folder and drops expired ones', async () => {
    vi.useFakeTimers({ now: 0, toFake: ['Date'] });
    try {
      const { context: ctx, findOne } = asUser('users-permissions', member);
      const other = asUser('users-permissions', { ...member, id: 'missing' });
      const test = inUserFolder(
        { usersPermissions: (user) => `/private/${String(user['id'])}/**` },
        { cacheMs: 1000 },
      );
      expect(await upload(test, 2, ctx)).toBe(true);
      expect(await upload(test, 2, ctx)).toBe(true);
      expect(findOne).toHaveBeenCalledTimes(2); // cached after the first upload
      // A missing folder isn't cached.
      const otherStrapi = { ...other.context.strapi, db: ctx.strapi.db };
      expect(await upload(test, 2, { strapi: otherStrapi })).toBe(false);
      expect(await upload(test, 2, { strapi: otherStrapi })).toBe(false);
      expect(findOne).toHaveBeenCalledTimes(6);
      vi.setSystemTime(1000);
      expect(await upload(test, 2, ctx)).toBe(true);
      expect(findOne).toHaveBeenCalledTimes(8); // expired: looked up again
    } finally {
      vi.useRealTimers();
    }
  });

  test('fails with the reason when re-run on a stored file', async () => {
    await expect(
      Promise.resolve(perUser(Object.freeze(fileIn(2)), replayContext(library.strapi))),
    ).rejects.toThrow(
      'inUserFolder() reads the upload request, which a stored file no longer has.',
    );
  });

  test('checks its arguments when the config loads', () => {
    const unchecked = inUserFolder as unknown as (...args: unknown[]) => unknown;
    expect(() => unchecked('/users/**')).toThrow(/pass \{ admin, usersPermissions \}/);
    expect(() => unchecked(() => '/users/**')).toThrow(/pass \{ admin, usersPermissions \}/);
    expect(() => unchecked([])).toThrow(/pass \{ admin, usersPermissions \}/);
    expect(() => unchecked({ users: () => '/u' })).toThrow(/unknown key "users"/);
    expect(() => unchecked({ toString: () => '/u' })).toThrow(/unknown key "toString"/);
    expect(() => unchecked({})).toThrow(/needs a pattern function/);
    expect(() => unchecked({ admin: '/editors/**' })).toThrow(/"admin" must be a function/);
    expect(() => inUserFolder({ admin: () => '/e' }, { cacheMs: -1 })).toThrow(
      'Upload router: inUserFolder(): "cacheMs" must be a non-negative number of milliseconds.',
    );
  });
});
