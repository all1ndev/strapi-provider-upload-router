// Unit tests of the playground's router config, the way an app would test its own: the router is
// built from the same { env } Strapi passes config files, explainRoute() runs the routes' tests
// without initialising any provider, and fakeStrapi() / uploadedFile() stand in for Strapi's
// folders and the uploaded file.
import {
  explainRoute,
  fakeStrapi,
  uploadedFile,
  type RouterProviderOptions,
  type UploadedFileFields,
} from '@all1ndev/strapi-provider-upload-router';
import { env } from '@strapi/utils';
import { describe, expect, test, vi } from 'vitest';

import { createUploadRouter } from '../src/upload-router';

/** The router as Strapi builds it, reading the environment through Strapi's own env(). */
const uploadRouter = (): RouterProviderOptions => createUploadRouter({ env });

/** The Media Library: a top-level "private" folder with a subfolder, and an unrelated tree. */
const strapi = fakeStrapi({ folders: ['/private/reports/2026', '/docs/private'] });

const routeOf = async (file: UploadedFileFields): Promise<string | undefined> =>
  (await explainRoute(uploadRouter(), uploadedFile(file), { strapi })).route;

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
      uploadRouter(),
      uploadedFile({ name: 'payroll.pdf', folder: '/docs' }),
      { strapi: fakeStrapi({ folders: ['/docs'] }) },
    );
    expect(decision.route).toBeUndefined();
    expect(decision.error).toMatch(/the Media Library has no folder "\/private"/);
  });

  test('E2E_ROUTING_ERRORS=true adds a route that conflicts with the public one', async () => {
    const conflict = uploadedFile({ name: 'e2e-conflict-a.txt' });
    expect((await explainRoute(uploadRouter(), conflict, { strapi })).route).toBe('public');

    vi.stubEnv('E2E_ROUTING_ERRORS', 'true');
    const decision = await explainRoute(uploadRouter(), conflict, { strapi });
    expect(decision.reason).toBe('several-matches');
    expect(decision.matched).toEqual(['public', 'conflict']);
  });
});
