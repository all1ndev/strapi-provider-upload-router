import { strapiUtils } from '../src/strapi/runtime.ts';
import { Milliseconds } from '@branded-types/guards';
import { describe, expect, test, vi } from 'vitest';

import { init, readRouterMetadata, type RouterFile, type RouteTest } from '../src/index.ts';
import {
  callsOf,
  type FakeMethod,
  fakeModule,
  format,
  original,
  stored,
  strapiReplace,
  strapiUpload,
  strapiUploadImage,
} from './helpers.ts';

const { errors } = strapiUtils;

type Setup = {
  readonly privateTest?: RouteTest;
  readonly publicTest?: RouteTest;
  readonly fallback?: string;
  readonly legacyRoute?: string;
  readonly privateMethods?: readonly FakeMethod[];
  readonly publicMethods?: readonly FakeMethod[];
  readonly publicPrivate?: boolean;
};

const byString = (a: string, b: string): number => a.localeCompare(b);
const isPdf: RouteTest = (file) => file.ext === '.pdf';
const notPdf: RouteTest = (file) => file.ext !== '.pdf';

function setup(options: Setup = {}) {
  const module = fakeModule();
  const router = init({
    routes: [
      {
        name: 'private',
        test: options.privateTest ?? isPdf,
        provider: module,
        providerOptions: {
          id: 'private',
          private: true,
          ...(options.privateMethods === undefined ? {} : { methods: options.privateMethods }),
        },
        actionOptions: {
          upload: { acl: 'private-upload' },
          uploadStream: { acl: 'private-stream' },
          delete: { acl: 'private-delete' },
          getSignedUrl: { expires: 60 },
          replace: { acl: 'private-replace' },
          replaceStream: { acl: 'private-replace-stream' },
        },
      },
      {
        name: 'public',
        test: options.publicTest ?? notPdf,
        provider: module,
        providerOptions: {
          id: 'public',
          private: options.publicPrivate ?? false,
          ...(options.publicMethods === undefined ? {} : { methods: options.publicMethods }),
        },
        actionOptions: { uploadStream: { acl: 'public-stream' }, delete: { acl: 'public-delete' } },
      },
    ],
    ...(options.fallback === undefined ? {} : { fallback: options.fallback }),
    ...(options.legacyRoute === undefined ? {} : { legacyRoute: options.legacyRoute }),
  });
  const [privateInstance, publicInstance] = module.instances;
  return {
    router,
    privateCalls: callsOf(privateInstance),
    publicCalls: callsOf(publicInstance),
  };
}

describe('routing originals', () => {
  test('exactly one match uploads there with that route’s action options', async () => {
    const { router, privateCalls, publicCalls } = setup();
    const file = original({ name: 'report.pdf', ext: '.pdf' });
    await router.checkFileSize(file, { sizeLimit: 0 });
    await strapiUpload(router, file);

    expect(publicCalls).toHaveLength(0);
    expect(privateCalls).toMatchObject([
      { method: 'uploadStream', hash: file.hash, arg: { acl: 'private-stream' }, hadStream: true },
    ]);
    expect(file.url).toBe(`https://private.example/${file.hash}.pdf`);
    expect(file['childField']).toBe('private');
    expect(file.provider_metadata).toEqual({
      router: {
        v: 1,
        primary: 'private',
        targets: { private: { provider_metadata: { store: 'private', key: file.hash } } },
      },
    });
  });

  test('several matches throw an ApplicationError naming the file and the routes', async () => {
    const { router, privateCalls, publicCalls } = setup({ publicTest: () => true });
    const file = original({ name: 'report.pdf', ext: '.pdf' });
    const upload = strapiUpload(router, file);
    await expect(upload).rejects.toThrow(
      'Upload router: "report.pdf" matched 2 routes (private, public); exactly one is required.',
    );
    await expect(upload).rejects.toBeInstanceOf(errors.ApplicationError);
    expect([...privateCalls, ...publicCalls]).toHaveLength(0);
  });

  test('zero matches use the fallback', async () => {
    const { router, publicCalls } = setup({ publicTest: () => false, fallback: 'public' });
    const file = original();
    await strapiUpload(router, file);
    expect(publicCalls.map((call) => call.method)).toEqual(['uploadStream']);
    expect(readRouterMetadata(file)?.primary).toBe('public');
  });

  test('zero matches without a fallback throw', async () => {
    const { router } = setup({ publicTest: () => false });
    const file = original({ name: 'cat.png' });
    await expect(strapiUpload(router, file)).rejects.toThrow(
      'Upload router: "cat.png" matched no route (private, public) and no "fallback" is configured; exactly one is required.',
    );
  });

  test('tests may be async, and run once per file even with checkFileSize first', async () => {
    const privateTest = vi.fn(async (file: Readonly<RouterFile>) => {
      await new Promise((resolve) => setTimeout(resolve, Milliseconds(5)));
      return file.folderPath === '/7';
    });
    const publicTest = vi.fn(async (file: Readonly<RouterFile>) => {
      await Promise.resolve();
      return file.folderPath !== '/7';
    });
    const { router, privateCalls } = setup({ privateTest, publicTest });
    const file = original({ folderPath: '/7', folder: 3 });
    await router.checkFileSize(file, { sizeLimit: 0 });
    await strapiUpload(router, file);
    expect(privateCalls.map((call) => call.method)).toEqual(['uploadStream']);
    expect(privateTest).toHaveBeenCalledTimes(1);
    expect(publicTest).toHaveBeenCalledTimes(1);
  });

  test('tests get a frozen copy of the file', async () => {
    let seen: Readonly<RouterFile> | undefined;
    const { router } = setup({
      privateTest: (file) => {
        seen = file;
        return false;
      },
    });
    const file = original();
    await strapiUpload(router, file);
    expect(seen).not.toBe(file);
    expect(Object.isFrozen(seen)).toBe(true);
  });

  test('a test that throws becomes a readable error', async () => {
    const { router } = setup({
      privateTest: () => {
        throw new Error('boom');
      },
    });
    const file = original({ name: 'x.png' });
    await expect(strapiUpload(router, file)).rejects.toThrow(
      'Upload router: route "private": test() threw for "x.png": boom',
    );
  });

  test('a test that throws a non-Error is reported too', async () => {
    const { router } = setup({
      privateTest: () => Promise.reject(new Error('nope')),
      publicTest: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- testing a non-Error throw
        throw 'plain';
      },
    });
    await expect(strapiUpload(router, original({ name: 'y.png' }))).rejects.toThrow(
      /test\(\) threw for "y.png": (nope|plain)/,
    );
  });

  test('a test that returns anything but true or false fails the upload', async () => {
    const { router, privateCalls, publicCalls } = setup({
      privateTest: () => 'yes' as unknown as boolean,
      publicTest: () => true,
    });
    await expect(strapiUpload(router, original({ name: 'z.png' }))).rejects.toThrow(
      'Upload router: route "private": test() threw for "z.png": test() must return true or false, not "yes" (a string).',
    );
    expect([...privateCalls, ...publicCalls]).toHaveLength(0);
  });

  test('a file with no name is named by its hash in errors', async () => {
    const { router } = setup({ publicTest: () => false });
    const file = original({ ext: '.bin' });
    delete file.name;
    await expect(strapiUpload(router, file)).rejects.toThrow(`"${file.hash}.bin" matched no route`);
  });
});

describe('image formats', () => {
  test('formats follow their original even if they would match another route or several', async () => {
    // Formats have no folderPath, so a folder-based test would send them elsewhere.
    const { router, privateCalls, publicCalls } = setup({
      privateTest: (file) => file.folderPath === '/1/4',
      publicTest: (file) => file.folderPath !== '/1/4',
    });
    const file = original({ folderPath: '/1/4' });
    const formats = await strapiUploadImage(router, file, ['thumbnail', 'large', 'x_large']);

    expect(publicCalls).toHaveLength(0);
    expect(privateCalls.map((call) => call.hash).sort(byString)).toEqual(
      [file.hash, ...formats.map((f) => f.hash)].sort(byString),
    );
    for (const f of formats) {
      expect(readRouterMetadata(f)).toEqual({
        v: 1,
        primary: 'private',
        targets: { private: { provider_metadata: { store: 'private', key: f.hash } } },
      });
    }
  });

  test('formats never run the tests', async () => {
    const privateTest = vi.fn(() => true);
    const publicTest = vi.fn(() => true);
    const { router } = setup({ privateTest, publicTest, fallback: 'public' });
    privateTest.mockReturnValueOnce(true);
    publicTest.mockReturnValueOnce(false);
    const file = original();
    await strapiUploadImage(router, file);
    expect(privateTest).toHaveBeenCalledTimes(1);
    expect(publicTest).toHaveBeenCalledTimes(1);
  });

  test('a format whose original failed to route fails too', async () => {
    const { router } = setup({ publicTest: () => false });
    const file = original();
    await expect(strapiUploadImage(router, file)).rejects.toThrow('matched no route');
  });

  test('an original whose name starts like a format key is still tested', async () => {
    const { router, privateCalls } = setup();
    const first = original({ name: 'a.pdf', ext: '.pdf', hash: 'a_0123456789' });
    await strapiUpload(router, first);
    // Same shape as a format hash of `first`, but it is an original (it has folderPath).
    const second = original({ name: 'small_a.png', ext: '.png', hash: 'small_a_0123456789' });
    await strapiUpload(router, second);
    expect(privateCalls).toHaveLength(1);
    expect(readRouterMetadata(second)?.primary).toBe('public');
  });

  test('a format whose original the router does not know fails instead of running the tests', async () => {
    const privateTest = vi.fn(() => false);
    const publicTest = vi.fn(() => true);
    const { router, privateCalls, publicCalls } = setup({ privateTest, publicTest });
    const thumb = format('thumbnail', original({ name: 'secret.png', hash: 'secret_0123456789' }));
    await expect(strapiUpload(router, thumb)).rejects.toThrow(
      /cannot route the image format "thumbnail_secret.png": the router doesn't know where its original went/,
    );
    expect(privateTest).not.toHaveBeenCalled();
    expect(publicTest).not.toHaveBeenCalled();
    expect([...privateCalls, ...publicCalls]).toHaveLength(0);
  });

  test('a format arriving after its original was forgotten fails too', async () => {
    vi.useFakeTimers();
    try {
      const { router, privateCalls } = setup();
      const file = original({ ext: '.pdf', name: 'a.pdf' });
      await strapiUpload(router, file);
      vi.advanceTimersByTime(10 * 60 * 1000 + 1);
      await expect(strapiUpload(router, format('small', file))).rejects.toThrow(
        /cannot route the image format "small_a.pdf"/,
      );
      expect(privateCalls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('format keys come from Strapi’s configured breakpoints', async () => {
    const get = vi.fn(() => ({ xl: 1920 }));
    vi.stubGlobal('strapi', { config: { get }, log: { error: vi.fn(), info: vi.fn() } });
    try {
      const { router } = setup();
      const base = original({ name: 'b.png', hash: 'b_0123456789' });
      await expect(strapiUpload(router, format('xl', base))).rejects.toThrow(
        /cannot route the image format "xl_b.png"/,
      );
      // `small` isn't a breakpoint here, so this one is an original a plugin uploaded.
      await expect(strapiUpload(router, format('small', base))).resolves.toBeUndefined();
      expect(get).toHaveBeenCalledWith('plugin::upload.breakpoints');
      // A Strapi whose config can't be read: Strapi's default breakpoints.
      vi.stubGlobal('strapi', { log: { error: vi.fn(), info: vi.fn() } });
      await expect(strapiUpload(router, format('medium', base))).rejects.toThrow(
        /cannot route the image format "medium_b.png"/,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('a format follows its original, not an earlier format whose key its own ends in', async () => {
    vi.stubGlobal('strapi', {
      config: { get: () => ({ x_large: 1920, large: 1000 }) },
      log: { error: vi.fn(), info: vi.fn() },
    });
    try {
      const { router } = setup();
      const before = original({ name: 'a.png', hash: 'a_0123456789' });
      await strapiUpload(router, before);
      const oldLarge = format('large', before);
      await strapiUpload(router, oldLarge);
      expect(readRouterMetadata(oldLarge)?.primary).toBe('public');

      // Replaced by a file the tests send to the other route; x_large arrives before large.
      const after = original({ name: 'a.pdf', ext: '.pdf', hash: before.hash });
      await strapiReplace(router, after, stored(before));
      const newXLarge = format('x_large', after);
      await strapiUpload(router, newXLarge);
      expect(readRouterMetadata(after)?.primary).toBe('private');
      expect(readRouterMetadata(newXLarge)?.primary).toBe('private');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('a file without folderPath that is not a known format is routed by the tests', async () => {
    const { router, publicCalls } = setup();
    const file = original({ hash: 'loose_file_1' });
    delete file.folderPath;
    await strapiUpload(router, file);
    expect(publicCalls).toHaveLength(1);
  });

  test('data-transfer formats find their original by mainHash, in any order', async () => {
    const { router, privateCalls } = setup();
    const file = original({ ext: '.pdf' });
    const thumb: RouterFile = {
      hash: `thumbnail_${file.hash}`,
      ext: '.pdf',
      mainHash: file.hash,
      type: 'thumbnail',
      buffer: Buffer.from('thumb'),
      provider_metadata: { from: 'source' },
    };
    const formatUpload = router.upload(thumb);
    await strapiUpload(router, file);
    await formatUpload;
    expect(privateCalls.map((call) => call.hash).sort(byString)).toEqual(
      [file.hash, thumb.hash].sort(byString),
    );
    // The source's provider_metadata never reaches the child.
    expect(privateCalls.find((call) => call.hash === thumb.hash)).toMatchObject({
      providerMetadata: undefined,
      content: 'thumb',
    });
    expect(readRouterMetadata(thumb)?.primary).toBe('private');
  });

  test('a data-transfer format whose original is already routed does not wait', async () => {
    const { router, publicCalls } = setup();
    const file = original();
    await strapiUpload(router, file);
    await router.upload({
      hash: `small_${file.hash}`,
      mainHash: file.hash,
      buffer: Buffer.from('s'),
    });
    expect(publicCalls).toHaveLength(2);
  });
});

describe('upload and uploadStream conversion', () => {
  test('a child with only upload gets a buffer when Strapi calls uploadStream', async () => {
    const { router, publicCalls } = setup({ publicMethods: ['upload'] });
    const file = original();
    await strapiUpload(router, file);
    expect(publicCalls).toMatchObject([
      { method: 'upload', hadBuffer: true, hadStream: false, arg: undefined },
    ]);
    expect(publicCalls[0]?.content).toMatch(/^content-/);
  });

  test('a child with only uploadStream gets a stream when Strapi calls upload', async () => {
    const { router, publicCalls } = setup({ publicMethods: ['uploadStream'] });
    const file = original({ buffer: Buffer.from('buffered') });
    await router.upload(file);
    expect(publicCalls).toMatchObject([
      { method: 'uploadStream', hadStream: true, hadBuffer: false, content: 'buffered' },
    ]);
  });

  test('a child with both gets upload when only a buffer is there', async () => {
    const { router, privateCalls } = setup();
    const file = original({ ext: '.pdf', buffer: Buffer.from('b') });
    await router.upload(file);
    expect(privateCalls).toMatchObject([
      { method: 'upload', hadBuffer: true, arg: { acl: 'private-upload' }, content: 'b' },
    ]);
  });

  test('a file with no stream or buffer is read through getStream', async () => {
    const { router, publicCalls } = setup({ publicMethods: ['upload'] });
    const file = original();
    await router.upload(file);
    expect(publicCalls[0]?.content).toMatch(/^content-/);

    const streamOnly = setup({ publicMethods: ['uploadStream'] });
    const other = original();
    await streamOnly.router.upload(other);
    expect(streamOnly.publicCalls[0]?.content).toMatch(/^content-/);
  });

  test('a file with nothing to upload throws', async () => {
    const { router } = setup({ publicMethods: ['upload'] });
    const file = original({ name: 'empty.png' });
    delete file['getStream'];
    await expect(router.upload(file)).rejects.toThrow(
      '"empty.png" has neither a stream nor a buffer to upload.',
    );
    const streamOnly = setup({ publicMethods: ['uploadStream'] });
    const other = original({ name: 'empty2.png', getStream: () => 'not a stream' });
    await expect(streamOnly.router.upload(other)).rejects.toThrow('neither a stream nor a buffer');
    const buffered = setup({ publicMethods: ['upload'] });
    const third = original({ name: 'empty3.png', getStream: () => 'not a stream' });
    await expect(buffered.router.upload(third)).rejects.toThrow('neither a stream nor a buffer');
  });

  test('the child cannot write into router-managed fields of the real file', async () => {
    const module = {
      init: () => ({
        uploadStream(file: RouterFile) {
          file.url = 'https://x/1';
          file.buffer = Buffer.from('leak');
          file['getStream'] = 'overwritten';
        },
        delete() {
          /* nothing */
        },
      }),
    };
    const router = init({ routes: [{ name: 'only', test: () => true, provider: module }] });
    const file = original();
    const getStream = file['getStream'];
    await strapiUpload(router, file);
    expect(file.url).toBe('https://x/1');
    expect(file.buffer).toBeUndefined();
    expect(file['getStream']).toBe(getStream);
    expect(readRouterMetadata(file)?.targets).toEqual({ only: { provider_metadata: null } });
  });
});

describe('after upload: delete and getSignedUrl use the stored route', () => {
  test('delete goes to the stored route with its own view and action options', async () => {
    const tests = { pdfIsPrivate: true };
    const { router, privateCalls, publicCalls } = setup({
      privateTest: (file) => tests.pdfIsPrivate && file.ext === '.pdf',
      publicTest: (file) => !(tests.pdfIsPrivate && file.ext === '.pdf'),
    });
    const file = original({ ext: '.pdf' });
    const formats = await strapiUploadImage(router, file, ['thumbnail']);
    tests.pdfIsPrivate = false; // the rules change after upload

    await router.delete(stored(file));
    for (const f of formats) await router.delete(stored(f));

    expect(publicCalls).toHaveLength(0);
    const deletes = privateCalls.filter((call) => call.method === 'delete');
    expect(deletes).toEqual([
      expect.objectContaining({
        hash: file.hash,
        arg: { acl: 'private-delete' },
        providerMetadata: { store: 'private', key: file.hash },
      }),
      expect.objectContaining({
        hash: `thumbnail_${file.hash}`,
        providerMetadata: { store: 'private', key: `thumbnail_${file.hash}` },
      }),
    ]);
  });

  test('getSignedUrl signs through the stored private route', async () => {
    const { router, privateCalls } = setup();
    const file = original({ ext: '.pdf' });
    await strapiUpload(router, file);
    const result = await router.getSignedUrl(stored(file));
    expect(result).toEqual({ url: `${file.url ?? ''}?sig=1` });
    expect(privateCalls.at(-1)).toMatchObject({
      method: 'getSignedUrl',
      arg: { expires: 60 },
      providerMetadata: { store: 'private', key: file.hash },
    });
  });

  test('getSignedUrl returns the plain URL for a public route', async () => {
    const { router, publicCalls } = setup();
    const file = original();
    await strapiUpload(router, file);
    expect(await router.getSignedUrl(stored(file))).toEqual({ url: file.url });
    expect(publicCalls.map((call) => call.method)).toEqual(['uploadStream']);
  });

  test('getSignedUrl on a private route without getSignedUrl returns the plain URL', async () => {
    const { router } = setup({ privateMethods: ['upload', 'isPrivate'] });
    const file = original({ ext: '.pdf' });
    await strapiUpload(router, file);
    expect(await router.getSignedUrl(stored(file))).toEqual({ url: file.url });
    const noUrl = stored(file);
    delete noUrl.url;
    expect(await router.getSignedUrl(noUrl)).toEqual({ url: '' });
  });

  test('a child getSignedUrl returning garbage is reported', async () => {
    const module = {
      init: () => ({
        upload(file: RouterFile) {
          file.url = 'u';
        },
        delete() {
          /* nothing */
        },
        isPrivate: () => true,
        getSignedUrl: () => 'nope' as unknown as { url: string },
      }),
    };
    const router = init({ routes: [{ name: 'p', test: () => true, provider: module }] });
    const file = original({ name: 'g.png' });
    await strapiUpload(router, file);
    await expect(router.getSignedUrl(stored(file))).rejects.toThrow(
      'route "p": getSignedUrl() must return { url: string } (file "g.png").',
    );
  });

  test('files stored by a route that no longer exists give a clear error', async () => {
    const { router } = setup();
    const file: RouterFile = {
      hash: 'h',
      name: 'old.png',
      url: 'u',
      provider_metadata: { router: { v: 1, primary: 'gone', targets: { gone: {} } } },
    };
    await expect(router.delete(file)).rejects.toThrow(
      'cannot delete "old.png": it was stored by route "gone", which is not configured anymore (configured: private, public).',
    );
  });

  test('malformed router metadata counts as none', () => {
    expect(readRouterMetadata({ hash: 'a', provider_metadata: { router: { v: 2 } } })).toBe(
      undefined,
    );
    expect(readRouterMetadata({ hash: 'a', provider_metadata: { router: 'x' } })).toBe(undefined);
    expect(
      readRouterMetadata({ hash: 'a', provider_metadata: { router: { v: 1, primary: 'p' } } }),
    ).toBe(undefined);
    expect(
      readRouterMetadata({
        hash: 'a',
        provider_metadata: { router: { v: 1, primary: 'p', targets: { p: 'x' } } },
      }),
    ).toEqual({ v: 1, primary: 'p', targets: { p: { provider_metadata: null } } });
  });
});

describe('legacy files (no router metadata)', () => {
  const legacy = (): RouterFile => ({
    hash: 'legacy_1',
    ext: '.png',
    name: 'legacy.png',
    url: 'https://private.example/legacy_1.png',
    provider_metadata: { bucket: 'old' },
  });

  test('delete goes to legacyRoute with the file as stored', async () => {
    const { router, privateCalls } = setup({ legacyRoute: 'private' });
    await router.delete(legacy());
    expect(privateCalls).toMatchObject([{ method: 'delete', providerMetadata: { bucket: 'old' } }]);
  });

  test('legacyRoute defaults to fallback', async () => {
    const { router, publicCalls } = setup({ fallback: 'public' });
    await router.delete(legacy());
    expect(publicCalls.map((call) => call.method)).toEqual(['delete']);
  });

  test('without legacyRoute or fallback, delete throws a clear error', async () => {
    const { router } = setup();
    await expect(router.delete(legacy())).rejects.toThrow(
      'Upload router: cannot delete "legacy.png": it has no router metadata (it was probably stored before the router was installed) and neither "legacyRoute" nor "fallback" is configured.',
    );
  });

  test('getSignedUrl tries legacyRoute first, then other private routes', async () => {
    const { router, privateCalls } = setup({ legacyRoute: 'public', publicPrivate: true });
    expect(await router.getSignedUrl(legacy())).toEqual({
      url: 'https://private.example/legacy_1.png?sig=1',
    });
    expect(privateCalls.map((call) => call.method)).toEqual(['getSignedUrl']);
  });

  test('richtext URLs nobody owns come back unchanged', async () => {
    const { router } = setup();
    const stub: RouterFile = { url: 'https://elsewhere.example/a.png', hash: 'a', ext: '.png' };
    expect(await router.getSignedUrl(stub)).toEqual({ url: stub.url });
    const noUrl: RouterFile = { hash: 'a' };
    expect(await router.getSignedUrl(noUrl)).toEqual({ url: '' });
  });
});

describe('isPrivate', () => {
  test('true if any child is private', async () => {
    expect(await setup().router.isPrivate()).toBe(true);
  });

  test('false if no child is private (or a child has no isPrivate)', async () => {
    const { router } = setup({
      privateMethods: ['upload'],
      publicPrivate: false,
    });
    expect(await router.isPrivate()).toBe(false);
  });
});

describe('checkFileSize', () => {
  test('goes to the chosen child when it has one', async () => {
    const { router, privateCalls } = setup({
      privateMethods: ['upload', 'checkFileSize'],
    });
    const file = original({ ext: '.pdf' });
    await router.checkFileSize(file, { sizeLimit: 10 });
    expect(privateCalls).toMatchObject([{ method: 'checkFileSize', arg: { sizeLimit: 10 } }]);
    await router.checkFileSize(original({ ext: '.pdf' }));
    expect(privateCalls[1]).toMatchObject({ arg: {} });
  });

  test('otherwise reproduces Strapi’s default check', async () => {
    const { router } = setup();
    const big = original({ name: 'big.png', size: 2048 });
    const check = router.checkFileSize(big, { sizeLimit: 1_000_000 });
    await expect(check).rejects.toThrow('big.png exceeds size limit of 1 MB.');
    await expect(check).rejects.toBeInstanceOf(errors.PayloadTooLargeError);
    await expect(check).rejects.toMatchObject({
      details: { code: 'SizeLimitExceeded', limit: 1_000_000 },
    });

    const named = original({ originalFilename: 'orig.png', size: 2048 });
    await expect(router.checkFileSize(named, { sizeLimit: 1_000_000 })).rejects.toThrow(
      'orig.png exceeds',
    );

    await expect(router.checkFileSize(original({ size: 2048 }), { sizeLimit: 0 })).resolves.toBe(
      undefined,
    );
    await expect(router.checkFileSize(original({ size: 2048 }))).resolves.toBe(undefined);
    const sizeless = original();
    delete sizeless.size;
    await expect(router.checkFileSize(sizeless, { sizeLimit: 1 })).resolves.toBe(undefined);
  });
});

describe('replace', () => {
  test('without any child replace support the router has no replaceStream', () => {
    expect(setup().router.replaceStream).toBeUndefined();
  });

  test('same route with replaceStream delegates with the old file’s child view', async () => {
    const { router, privateCalls } = setup({
      privateMethods: ['upload', 'uploadStream', 'replaceStream'],
    });
    const old = original({ ext: '.pdf' });
    await strapiUpload(router, old);
    const oldStored = stored(old);

    const next = original({ ext: '.pdf' });
    await router.checkFileSize(next, { sizeLimit: 0 });
    next.hash = old.hash; // Strapi keeps the hash when replacing
    await strapiReplace(router, next, oldStored);

    expect(privateCalls.at(-1)).toMatchObject({
      method: 'replaceStream',
      hadStream: true,
      arg: { hash: old.hash, provider_metadata: { store: 'private', key: old.hash } },
      options: { acl: 'private-replace-stream' },
    });
    expect(readRouterMetadata(next)?.primary).toBe('private');
  });

  test('same route with only replace gets a buffer', async () => {
    const { router, publicCalls } = setup({ publicMethods: ['upload', 'replace'] });
    const old = original();
    await strapiUpload(router, old);
    const next = original({ hash: old.hash });
    await strapiReplace(router, next, stored(old));
    expect(publicCalls.at(-1)).toMatchObject({ method: 'replace', hadBuffer: true });
    expect(publicCalls.at(-1)?.content).toMatch(/^content-/);
    // The public route sets no replace options: the child gets undefined, as from Strapi.
    expect(publicCalls.at(-1)).toHaveProperty('options', undefined);
  });

  test('same route with only replace gets that route’s replace options', async () => {
    const { router, privateCalls } = setup({ privateMethods: ['upload', 'replace'] });
    const old = original({ ext: '.pdf' });
    await strapiUpload(router, old);
    const next = original({ ext: '.pdf', hash: old.hash });
    await strapiReplace(router, next, stored(old));
    expect(privateCalls.at(-1)).toMatchObject({
      method: 'replace',
      options: { acl: 'private-replace' },
    });
  });

  test('a replaced image’s formats follow the new original', async () => {
    const { router, privateCalls } = setup({
      privateMethods: ['upload', 'uploadStream', 'replaceStream'],
    });
    const old = original({ ext: '.pdf' });
    const [oldThumb] = await strapiUploadImage(router, old, ['thumbnail']);
    if (oldThumb === undefined) throw new Error('no thumbnail');
    const next = original({ ext: '.pdf', hash: old.hash });
    const nextThumb = original({ hash: oldThumb.hash });
    delete nextThumb.folderPath;
    await Promise.all([
      strapiReplace(router, next, stored(old)),
      strapiReplace(router, nextThumb, stored(oldThumb)),
    ]);
    expect(privateCalls.filter((call) => call.method === 'replaceStream')).toHaveLength(2);
  });

  test('a replacement that routes elsewhere deletes the old file and uploads the new one', async () => {
    const { router, privateCalls, publicCalls } = setup({
      privateMethods: ['upload', 'uploadStream', 'replaceStream'],
    });
    const old = original({ ext: '.pdf' });
    await strapiUpload(router, old);
    const next = original({ ext: '.png', hash: old.hash });
    await strapiReplace(router, next, stored(old));

    expect(privateCalls.at(-1)).toMatchObject({ method: 'delete', arg: { acl: 'private-delete' } });
    expect(publicCalls).toMatchObject([{ method: 'uploadStream' }]);
    expect(readRouterMetadata(next)?.primary).toBe('public');
  });

  test('a replacement that routes elsewhere uploads before it deletes the old file', async () => {
    const order: string[] = [];
    const logging = (name: string) => ({
      init: () => ({
        uploadStream: (file: RouterFile) => {
          order.push(`${name}:upload ${file.hash}`);
          file.url = name;
          return Promise.resolve();
        },
        replaceStream: () => Promise.resolve(),
        delete: (file: RouterFile) => {
          order.push(`${name}:delete ${file.hash}`);
          return Promise.resolve();
        },
      }),
    });
    const router = init({
      routes: [
        { name: 'a', test: isPdf, provider: logging('a') },
        { name: 'b', test: notPdf, provider: logging('b') },
      ],
    });
    const old = original({ ext: '.pdf', hash: 'h_1' });
    await strapiUpload(router, old);
    await strapiReplace(router, original({ ext: '.png', hash: 'h_1' }), stored(old));
    expect(order).toEqual(['a:upload h_1', 'b:upload h_1', 'a:delete h_1']);
  });

  test('same route without replace support deletes first, since the new file takes the old key', async () => {
    const { router, publicCalls } = setup({
      privateMethods: ['upload', 'uploadStream', 'replaceStream'],
    });
    const old = original({ ext: '.png' });
    await strapiUpload(router, old);
    await strapiReplace(router, original({ ext: '.png', hash: old.hash }), stored(old));
    expect(publicCalls.map((call) => call.method)).toEqual([
      'uploadStream',
      'delete',
      'uploadStream',
    ]);
  });

  test('a failed upload to the new route leaves the old file alone', async () => {
    const module = fakeModule();
    const failingUpload = {
      init: () => ({
        uploadStream: () => Promise.reject(new Error('new store is down')),
        delete: () => Promise.resolve(),
      }),
    };
    const router = init({
      routes: [
        {
          name: 'old',
          test: isPdf,
          provider: module,
          providerOptions: { id: 'old', methods: ['uploadStream', 'replaceStream'] },
        },
        { name: 'new', test: notPdf, provider: failingUpload },
      ],
    });
    const old = original({ ext: '.pdf' });
    await strapiUpload(router, old);
    await expect(
      strapiReplace(router, original({ ext: '.png', hash: old.hash }), stored(old)),
    ).rejects.toThrow('new store is down');
    expect(module.instances[0]?.calls.map((call) => call.method)).toEqual(['uploadStream']);
  });

  test('when deleting the old file fails, the new copy is removed and the replace fails', async () => {
    const module = fakeModule();
    const failingDelete = {
      init: () => ({
        uploadStream: (file: RouterFile) => {
          file.url = 'old';
          file.provider_metadata = { k: 1 };
          return Promise.resolve();
        },
        replaceStream: () => Promise.resolve(),
        delete: () => Promise.reject(new Error('old store is read-only')),
      }),
    };
    const router = init({
      routes: [
        { name: 'old', test: isPdf, provider: failingDelete },
        { name: 'new', test: notPdf, provider: module, providerOptions: { id: 'new' } },
      ],
    });
    const old = original({ ext: '.pdf' });
    await strapiUpload(router, old);
    await expect(
      strapiReplace(router, original({ ext: '.png', hash: old.hash }), stored(old)),
    ).rejects.toThrow('old store is read-only');
    expect(module.instances[0]?.calls.map((call) => call.method)).toEqual([
      'uploadStream',
      'delete',
    ]);
  });

  test('a cleanup that fails too is logged, and the delete error is what Strapi sees', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = (url: string) => ({
      init: () => ({
        uploadStream: (file: RouterFile) => {
          file.url = url;
          return Promise.resolve();
        },
        replaceStream: () => Promise.resolve(),
        delete: () => Promise.reject(new Error(`cannot delete from ${url}`)),
      }),
    });
    const router = init({
      routes: [
        { name: 'a', test: isPdf, provider: failing('a') },
        { name: 'b', test: notPdf, provider: failing('b') },
      ],
    });
    const old = original({ ext: '.pdf', name: 'r.pdf' });
    await strapiUpload(router, old);
    await expect(
      strapiReplace(router, original({ ext: '.png', hash: old.hash, name: 'r.png' }), stored(old)),
    ).rejects.toThrow('cannot delete from a');
    expect(logged).toHaveBeenCalledWith(
      'Upload router: could not remove the new copy of "r.png" from route "b" after the replace failed: cannot delete from b',
    );
  });

  test('replacing a legacy file uses legacyRoute for the old file', async () => {
    const { router, publicCalls } = setup({
      legacyRoute: 'public',
      publicMethods: ['upload', 'uploadStream', 'replaceStream'],
    });
    const oldFile: RouterFile = { hash: 'l', url: 'u', provider_metadata: { old: true } };
    const next = original({ hash: 'l' });
    await strapiReplace(router, next, oldFile);
    expect(publicCalls).toMatchObject([
      { method: 'replaceStream', arg: { provider_metadata: { old: true } } },
    ]);
  });

  test('replacing a legacy file without legacyRoute throws', async () => {
    const { router } = setup({ publicMethods: ['upload', 'replace'] });
    const oldFile: RouterFile = { hash: 'l', name: 'l.png', url: 'u' };
    await expect(strapiReplace(router, original(), oldFile)).rejects.toThrow(
      'cannot replace "l.png": it has no router metadata',
    );
  });
});
