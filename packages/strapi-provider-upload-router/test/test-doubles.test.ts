import { describe, expect, test } from 'vitest';

import {
  and,
  byMime,
  byRole,
  defineRoute,
  defineRouter,
  explainRoute,
  fakeStrapi,
  forRelation,
  fromContentApi,
  inFolder,
  largerThan,
  not,
  or,
  uploadedFile,
} from '../src/index.ts';
import { fakeModule } from './helpers.ts';

const provider = fakeModule();
const inPrivate = inFolder('/private/**');
const uploadRouter = defineRouter({
  routes: [
    defineRoute({
      name: 'private',
      test: or(
        inPrivate,
        byRole({ admin: ['strapi-editor'] }),
        forRelation('api::invoice.invoice'),
      ),
      provider,
      providerOptions: { id: 'fs' },
    }),
    defineRoute({
      name: 'archive',
      test: and(
        not(
          or(inPrivate, byRole({ admin: ['strapi-editor'] }), forRelation('api::invoice.invoice')),
        ),
        byMime('video/*'),
        largerThan(100_000_000),
      ),
      provider,
      providerOptions: { id: 'fs' },
    }),
    defineRoute({ name: 'public', test: () => false, provider, providerOptions: { id: 'fs' } }),
  ],
  fallback: 'public',
});

const routeOf = async (
  file: Parameters<typeof uploadedFile>[0],
  options: Parameters<typeof fakeStrapi>[0] = {},
) => (await explainRoute(uploadRouter, uploadedFile(file), { strapi: fakeStrapi(options) })).route;

describe('uploadedFile() and fakeStrapi() with explainRoute()', () => {
  test('inFolder() finds fakeStrapi() folders, at any depth', async () => {
    const folders = ['/private/reports/2026', '/docs/private'];
    expect(await routeOf({ name: 'a.pdf', folder: '/private' }, { folders })).toBe('private');
    expect(await routeOf({ name: 'a.pdf', folder: '/private/reports/2026' }, { folders })).toBe(
      'private',
    );
    expect(await routeOf({ name: 'a.pdf', folder: '/docs/private' }, { folders })).toBe('public');
    expect(await routeOf({ name: 'a.pdf' }, { folders })).toBe('public');
  });

  test('a folder the fake Media Library lacks fails like a missing real one', async () => {
    const decision = await explainRoute(
      uploadRouter,
      uploadedFile({ name: 'a.pdf', folder: '/x' }),
      {
        strapi: fakeStrapi(),
      },
    );
    expect(decision.reason).toBe('test-threw');
    expect(decision.error).toMatch(/the Media Library has no folder "\/private"/);
  });

  test('the uploader helpers read the uploader you pass', async () => {
    const editor = {
      api: 'admin',
      strategy: 'admin',
      user: { roles: [{ code: 'strapi-editor' }] },
    } as const;
    expect(await routeOf({ name: 'a.png' }, { uploader: editor })).toBe('private');
    const author = { ...editor, user: { roles: [{ code: 'strapi-author' }] } };
    expect(await routeOf({ name: 'a.png' }, { uploader: author })).toBe('public');

    const api = { api: 'content-api', strategy: 'api-token', user: undefined } as const;
    const isApi = fromContentApi();
    expect(
      await isApi(uploadedFile({ name: 'a.png' }), { strapi: fakeStrapi({ uploader: api }) }),
    ).toBe(true);
    expect(await isApi(uploadedFile({ name: 'a.png' }), { strapi: fakeStrapi() })).toBe(false);
  });

  test('size, MIME type and related entries are filled in like Strapi does', async () => {
    expect(await routeOf({ name: 'clip.MOV', size: 200_000_000 })).toBe('archive');
    expect(await routeOf({ name: 'clip.mov', size: 1_000 })).toBe('public');
    expect(
      await routeOf({
        name: 'scan.pdf',
        related: [{ uid: 'api::invoice.invoice', field: 'files' }],
      }),
    ).toBe('private');

    expect(uploadedFile({ name: 'Q3 report.final.PDF', size: 12_345, caption: 'Q3' })).toEqual({
      name: 'Q3 report.final.PDF',
      ext: '.pdf',
      hash: 'Q3_report_final_test',
      mime: 'application/pdf',
      size: 12.35,
      sizeInBytes: 12_345,
      folderPath: '/',
      caption: 'Q3',
    });
    expect(uploadedFile({ name: 'README' })).toMatchObject({
      ext: '',
      mime: 'application/octet-stream',
    });
  });

  test('anything fakeStrapi() lacks fails, naming what was read', () => {
    const strapi = fakeStrapi();
    expect(() => strapi.config).toThrow("fakeStrapi() doesn't provide strapi.config.");
    expect(() => strapi.db.query('api::tag.tag')).toThrow(
      "fakeStrapi() doesn't provide strapi.db.query('api::tag.tag').",
    );
  });

  test('checks folder paths and file fields', () => {
    expect(() => fakeStrapi({ folders: ['private'] })).toThrow(/paths of names from the top/);
    expect(() => fakeStrapi({ folders: ['/private/**'] })).toThrow(/no empty names, trailing/);
    expect(() => uploadedFile({ name: 'a.pdf', folder: '/a/' })).toThrow(/isn't a folder path/);
    expect(() => uploadedFile({} as never)).toThrow(/pass at least a name/);
    expect(() => uploadedFile({ name: 'a', size: -1 })).toThrow(/"size" must be a number of bytes/);
  });
});
