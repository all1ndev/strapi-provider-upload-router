import { strapiUtils } from '../src/strapi/runtime.ts';
import { describe, expect, test } from 'vitest';

import routerDefault, { init, type RouterFile } from '../src/index.ts';
import { fakeModule, original, strapiUpload } from './helpers.ts';

const { errors } = strapiUtils;

/** Calls `init` with config the types would reject, as a user's JS config might. */
function initUnchecked(options: unknown): ReturnType<typeof init> {
  return Reflect.apply(init, undefined, [options]) as ReturnType<typeof init>;
}

const minimalProvider = {
  init: () => ({
    upload(file: RouterFile) {
      file.url = 'x';
    },
    delete() {
      /* nothing */
    },
  }),
};

const route = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'a',
  test: () => true,
  provider: minimalProvider,
  ...overrides,
});

describe('config validation at init', () => {
  test.each([
    [undefined, '"providerOptions" must be an object with a "routes" array.'],
    [{}, '"providerOptions.routes" must be a non-empty array.'],
    [{ routes: [] }, '"providerOptions.routes" must be a non-empty array.'],
    [{ routes: [route()], extra: 1 }, 'providerOptions: unknown option "extra"'],
    [{ routes: ['x'] }, 'routes[0] must be an object.'],
    [{ routes: [route({ name: '' })] }, 'routes[0]: "name" must be a non-empty string.'],
    [{ routes: [route({ name: 3 })] }, 'routes[0]: "name" must be a non-empty string.'],
    [{ routes: [route(), route()] }, 'route names must be unique; "a" is used twice.'],
    [{ routes: [route({ test: true })] }, 'route "a": "test" must be a function'],
    [{ routes: [route({ providerOption: {} })] }, 'route "a": unknown option "providerOption"'],
    [{ routes: [route({ actionOptions: 1 })] }, 'route "a": "actionOptions" must be an object.'],
    [
      { routes: [route({ actionOptions: { uplaod: {} } })] },
      'route "a": unknown "actionOptions.uplaod"',
    ],
    [
      { routes: [route({ actionOptions: { upload: 'x' } })] },
      'route "a": "actionOptions.upload" must be an object.',
    ],
    [{ routes: [route()], fallback: 'b' }, '"fallback" must name a configured route (a); got "b".'],
    [
      { routes: [route()], legacyRoute: 1 },
      '"legacyRoute" must name a configured route (a); got 1.',
    ],
    [{ routes: [route()], formatRouteTtlMs: 0 }, '"formatRouteTtlMs" must be a positive number'],
    [{ routes: [route()], formatRouteTtlMs: 'x' }, '"formatRouteTtlMs" must be a positive number'],
  ])('rejects %j', (options, message) => {
    expect(() => initUnchecked(options)).toThrow(`Upload router: ${message}`);
    expect(() => initUnchecked(options)).toThrow(errors.ApplicationError);
  });

  test('accepts undefined action options entries', () => {
    expect(() =>
      initUnchecked({ routes: [route({ actionOptions: { upload: undefined } })] }),
    ).not.toThrow();
  });

  test('null action options count as missing, as in Strapi (env.json() unset)', async () => {
    expect(() => initUnchecked({ routes: [route({ actionOptions: null })] })).not.toThrow();
    const module = fakeModule();
    const router = initUnchecked({
      routes: [
        route({
          provider: module,
          providerOptions: { id: 'a' },
          actionOptions: { uploadStream: null, replace: null, replaceStream: null },
        }),
      ],
    });
    await strapiUpload(router, original());
    expect(module.instances[0]?.calls).toMatchObject([{ method: 'uploadStream', arg: undefined }]);
  });
});

describe('provider modules', () => {
  test.each([
    ['a string', 'aws-s3', 'got string "aws-s3". Import the provider in config/plugins'],
    ['null', null, 'got null.'],
    ['a number', 3, 'got number.'],
    ['an array', [], 'got an array.'],
    ['an empty object', {}, 'got an object with no init() function.'],
    [
      'an object without init',
      { upload: 1 },
      'got an object with no init() function (keys: upload).',
    ],
    [
      'a default without init',
      { default: {} },
      'got an object with no init() function (keys: default).',
    ],
  ])('rejects %s', (_label, provider, message) => {
    expect(() => initUnchecked({ routes: [route({ provider })] })).toThrow(
      `Upload router: route "a": "provider" must be an imported upload provider module (an object with an init() function); ${message}`,
    );
  });

  const instance = (): Record<string, unknown> => ({
    uploadStream(file: RouterFile) {
      file.url = 'shape';
    },
    delete() {
      /* nothing */
    },
  });

  test.each([
    ['a CJS-style object', { init: instance }],
    ['a default import of a CJS module', { init: instance, name: 'x' }],
    [
      'a namespace import with a named init',
      Object.freeze({ init: instance, default: { init: instance } }),
    ],
    ['a namespace import with only default.init', Object.freeze({ default: { init: instance } })],
    ['a function with an init property', Object.assign(() => undefined, { init: instance })],
  ])('accepts %s', async (_label, provider) => {
    const router = initUnchecked({ routes: [route({ provider })] });
    const file = original();
    await strapiUpload(router, file);
    expect(file.url).toBe('shape');
  });

  test('calls init with the module as this and the route’s providerOptions', () => {
    let seenThis: unknown;
    let seenOptions: unknown;
    const provider = {
      init(this: unknown, options: unknown) {
        seenThis = this;
        seenOptions = options;
        return { upload() {}, delete() {} };
      },
    };
    initUnchecked({ routes: [route({ provider, providerOptions: { a: 1 } })] });
    expect(seenThis).toBe(provider);
    expect(seenOptions).toEqual({ a: 1 });
  });

  test('the same module on two routes gets two separate instances', async () => {
    const module = fakeModule();
    const router = init({
      routes: [
        {
          name: 'one',
          test: (f) => f.ext === '.pdf',
          provider: module,
          providerOptions: { id: 'one' },
        },
        {
          name: 'two',
          test: (f) => f.ext !== '.pdf',
          provider: module,
          providerOptions: { id: 'two' },
        },
      ],
    });
    expect(module.instances.map((i) => i.id)).toEqual(['one', 'two']);
    await strapiUpload(router, original({ ext: '.pdf' }));
    expect(module.instances[0]?.calls).toHaveLength(1);
    expect(module.instances[1]?.calls).toHaveLength(0);
  });

  test('an async init is rejected', () => {
    const provider = { init: () => Promise.resolve({ upload() {}, delete() {} }) };
    expect(() => initUnchecked({ routes: [route({ provider })] })).toThrow(
      'Upload router: route "a": the provider\'s init() returned a Promise. Strapi initialises upload providers synchronously',
    );
  });

  test('init must return an object with delete and upload or uploadStream', () => {
    expect(() => initUnchecked({ routes: [route({ provider: { init: () => 'x' } })] })).toThrow(
      'route "a": the provider\'s init() must return an object; got string "x".',
    );
    expect(() =>
      initUnchecked({ routes: [route({ provider: { init: () => ({ upload() {} }) } })] }),
    ).toThrow('route "a": the provider doesn\'t implement delete().');
    expect(() =>
      initUnchecked({ routes: [route({ provider: { init: () => ({ delete() {} }) } })] }),
    ).toThrow('route "a": the provider implements neither upload() nor uploadStream().');
  });

  test('errors thrown by a child init name the route', () => {
    const failing = {
      init: () => {
        throw new Error('missing bucket');
      },
    };
    expect(() => initUnchecked({ routes: [route({ provider: failing })] })).toThrow(
      'Upload router: route "a": the provider\'s init() threw: missing bucket',
    );
    const failingString = {
      init: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- testing a non-Error throw
        throw 'bad';
      },
    };
    expect(() => initUnchecked({ routes: [route({ provider: failingString })] })).toThrow(
      'Upload router: route "a": the provider\'s init() threw: bad',
    );
  });
});

describe('module exports', () => {
  test('default export has the same init', () => {
    expect(routerDefault.init).toBe(init);
  });
});
