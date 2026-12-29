import type { Core } from '@strapi/types';
import { describe, expectTypeOf, test } from 'vitest';

import {
  defineRoute,
  defineRouter,
  type findMisroutedFiles,
  migrateLegacyFiles,
  readRouterMetadata,
  renameRoute,
  type reportStoredRoutes,
  type RouteName,
  type StoredRouteName,
  type UploadProviderInstance,
} from '../../src/index.ts';

// These tests type-check with a router registered below, as in an app that registers its own.
// ../types.test.ts covers the same helpers with no router registered.

const provider = {
  init(): UploadProviderInstance {
    return { upload() {}, delete() {} };
  },
};

const uploadRouter = defineRouter({
  routes: [
    defineRoute({ name: 'public', test: () => true, provider }),
    defineRoute({ name: 'private', test: () => false, provider }),
  ],
  fallback: 'public',
});

declare module '../../src/index.ts' {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- only an interface merges
  interface Register {
    router: typeof uploadRouter;
  }
}

declare const strapi: Core.Strapi;

describe('with a registered router (checked by tsc -b)', () => {
  test('RouteName is the registered route names', () => {
    expectTypeOf<RouteName>().toEqualTypeOf<'public' | 'private'>();
    expectTypeOf(uploadRouter.fallback).toEqualTypeOf<RouteName | undefined>();
    expectTypeOf<'old'>().toExtend<StoredRouteName>();
  });

  test('renameRoute() renames to a configured route, from any name', () => {
    expectTypeOf(() => renameRoute(strapi, 'old', 'private')).returns.not.toBeNever();
    expectTypeOf(renameRoute).parameter(1).toEqualTypeOf<string>();
    expectTypeOf(renameRoute).parameter(2).toEqualTypeOf<RouteName>();
    expectTypeOf<'privte'>().not.toExtend<Parameters<typeof renameRoute>[2]>();
    // A name built at runtime has to be cast to RouteName.
    expectTypeOf<string>().not.toExtend<Parameters<typeof renameRoute>[2]>();
  });

  test('migrateLegacyFiles() maps old providers to configured routes', () => {
    expectTypeOf(() => migrateLegacyFiles(strapi, { 'aws-s3': 'private' })).returns.not.toBeNever();
    expectTypeOf<{ 'aws-s3': 'archive' }>().not.toExtend<
      Parameters<typeof migrateLegacyFiles>[1]
    >();
  });

  test('reports name configured routes, and keep names only stored rows still hold', () => {
    type Report = Awaited<ReturnType<typeof reportStoredRoutes>>;
    expectTypeOf<Report['routes']['public']>().toEqualTypeOf<Report['routes'][string]>();
    expectTypeOf<Report['withoutMetadata']['route']>().toEqualTypeOf<RouteName | undefined>();

    type Misrouted = Awaited<ReturnType<typeof findMisroutedFiles>>['misrouted'][number];
    expectTypeOf<Misrouted['current']>().toEqualTypeOf<RouteName>();
    expectTypeOf<Misrouted['stored']>().toEqualTypeOf<StoredRouteName>();
  });

  test('readRouterMetadata() names stored routes, configured or not', () => {
    const metadata = readRouterMetadata({ hash: 'a' });
    expectTypeOf(metadata?.primary).toEqualTypeOf<StoredRouteName | undefined>();
  });
});
