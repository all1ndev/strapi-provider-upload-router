// Unit tests of the playground's router config, the way an app would test its own: explainRoute()
// runs the routes' tests without initialising any provider, and fakeStrapi() / uploadedFile()
// stand in for Strapi's folders and the uploaded file.
import {
  explainRoute,
  fakeStrapi,
  uploadedFile,
  type UploadedFileFields,
} from '@all1ndev/strapi-provider-upload-router';
import { describe, expect, test } from 'vitest';

import { uploadRouter } from '../src/upload-router';

/** The Media Library: a top-level "private" folder with a subfolder, and an unrelated tree. */
const strapi = fakeStrapi({ folders: ['/private/reports/2026', '/docs/private'] });

const routeOf = async (file: UploadedFileFields): Promise<string | undefined> =>
  (await explainRoute(uploadRouter, uploadedFile(file), { strapi })).route;

describe('the playground router', () => {
  test('files in the top-level "private" folder, at any depth, are private', async () => {
    expect(await routeOf({ name: 'payroll.pdf', folder: '/private' })).toBe('private');
    expect(await routeOf({ name: 'q3.xlsx', folder: '/private/reports/2026' })).toBe('private');
  });

  test('everything else is public, including a "private" folder that is not top-level', async () => {
    expect(await routeOf({ name: 'logo.png' })).toBe('public');
    expect(await routeOf({ name: 'manual.pdf', folder: '/docs' })).toBe('public');
    expect(await routeOf({ name: 'notes.txt', folder: '/docs/private' })).toBe('public');
  });

  test('without a "private" folder, uploads into folders fail instead of going public', async () => {
    const decision = await explainRoute(
      uploadRouter,
      uploadedFile({ name: 'payroll.pdf', folder: '/docs' }),
      { strapi: fakeStrapi({ folders: ['/docs'] }) },
    );
    expect(decision.route).toBeUndefined();
    expect(decision.error).toMatch(/the Media Library has no folder "\/private"/);
  });
});
