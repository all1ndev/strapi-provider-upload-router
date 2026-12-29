import type { Providers, UID } from '@strapi/types';
import { describe, expect, expectTypeOf, test } from 'vitest';

import {
  byUploader,
  defineRoute,
  defineRouter,
  explainRoute,
  forRelation,
  init,
  isAdminUploader,
  isUsersPermissionsUploader,
  migrateLegacyFiles,
  renameRoute,
  type AdminUser,
  type AnyRoute,
  type MediaFieldOf,
  type RelatedEntry,
  type RouterFile,
  type UploadedFileRelation,
  type UsersPermissionsUser,
  type ProviderOptionsOf,
  type Route,
  type RouteDecision,
  type RouteEvent,
  type RouteName,
  type RouterProvider,
  type RouterProviderOptions,
  type UploadProviderInstance,
  type UploadProviderModule,
  uploadedFile,
} from '../src/index.ts';

import { asPlainString } from './helpers.ts';

type S3Options = { bucket: string; region?: string };

const s3Like = {
  init(_options: S3Options): UploadProviderInstance {
    return { upload() {}, delete() {} };
  },
};
const noOptions = {
  init(): UploadProviderInstance {
    return { upload() {}, delete() {} };
  },
};
const namespaceLike = { default: s3Like };

describe('exported config types (checked by tsc -b)', () => {
  test('the router satisfies Strapi’s own provider contract', () => {
    expectTypeOf<RouterProvider>().toExtend<Providers.Upload.Provider>();
    expectTypeOf({ init }).toExtend<Providers.Upload.Factory<RouterProviderOptions>>();
  });

  test('a provider typed with Strapi’s Factory is accepted as a route provider', () => {
    const strapiTyped = {
      init: (_options: { root: string }) => {
        return { uploadStream() {}, delete() {} };
      },
    } satisfies Providers.Upload.Factory<{ root: string }>;
    expectTypeOf<ProviderOptionsOf<typeof strapiTyped>>().toEqualTypeOf<{ root: string }>();
    defineRoute({
      name: 's',
      test: () => true,
      provider: strapiTyped,
      providerOptions: { root: '/' },
    });
  });

  test('ProviderOptionsOf infers the init parameter, for every module shape', () => {
    expectTypeOf<ProviderOptionsOf<typeof s3Like>>().toEqualTypeOf<S3Options>();
    expectTypeOf<ProviderOptionsOf<typeof namespaceLike>>().toEqualTypeOf<S3Options>();
    expectTypeOf<ProviderOptionsOf<typeof noOptions>>().toEqualTypeOf<unknown>();
    expectTypeOf<ProviderOptionsOf<string>>().toEqualTypeOf<never>();
  });

  test('modules are UploadProviderModules', () => {
    expectTypeOf(s3Like).toExtend<UploadProviderModule<S3Options>>();
    expectTypeOf(namespaceLike).toExtend<UploadProviderModule<S3Options>>();
    expectTypeOf('aws-s3').not.toExtend<UploadProviderModule>();
  });

  test('defineRoute checks providerOptions against the module', () => {
    const route = defineRoute({
      name: 'private',
      test: (file) => file.mime === 'application/pdf',
      provider: s3Like,
      providerOptions: { bucket: 'b' },
    });
    expectTypeOf(route).toExtend<Route<typeof s3Like>>();
    expectTypeOf(route).toExtend<AnyRoute>();

    type Base = { name: 'x'; test: () => true; provider: typeof s3Like };
    // A typo in a child's option.
    expectTypeOf<Base & { providerOptions: { buckt: string } }>().not.toExtend<
      Route<typeof s3Like>
    >();
    // Required options are missing.
    expectTypeOf<Base>().not.toExtend<Route<typeof s3Like>>();
    // A package name is not a module.
    expectTypeOf<{ name: 'x'; test: () => true; provider: 'aws-s3' }>().not.toExtend<AnyRoute>();

    // Options are optional when init takes none.
    defineRoute({ name: 'x', test: () => true, provider: noOptions });
  });

  test('a full config satisfies RouterProviderOptions', () => {
    const options = {
      routes: [
        defineRoute({
          name: 'a',
          test: () => Promise.resolve(true),
          provider: s3Like,
          providerOptions: { bucket: 'a' },
        }),
        { name: 'b', test: () => true, provider: namespaceLike, providerOptions: { anything: 1 } },
      ],
      fallback: 'b',
      legacyRoute: 'a',
    } satisfies RouterProviderOptions;
    expectTypeOf(init(options)).toEqualTypeOf<RouterProvider>();

    // `test` must be a function.
    expectTypeOf<{
      routes: [{ name: 'x'; test: true; provider: typeof s3Like }];
    }>().not.toExtend<RouterProviderOptions>();
  });

  test('a decision has a route or an error, never both and never neither', () => {
    type Outcomes = { matched: readonly string[]; tests: Record<string, { result: boolean }> };
    expectTypeOf<
      Outcomes & { reason: 'match'; route: string; error: undefined }
    >().toExtend<RouteDecision>();
    expectTypeOf<
      Outcomes & { reason: 'no-match'; route: undefined; error: string }
    >().toExtend<RouteDecision>();
    expectTypeOf<
      Outcomes & { reason: 'match'; route: undefined; error: undefined }
    >().not.toExtend<RouteDecision>();
    expectTypeOf<
      Outcomes & { reason: 'several-matches'; route: string; error: undefined }
    >().not.toExtend<RouteDecision>();
  });

  test('only events for originals carry a decision', () => {
    type Routed = Extract<RouteDecision, { route: string }>;
    type Base = { file: { hash: string }; route: string };
    expectTypeOf<Base & { reason: 'fallback'; decision: Routed }>().toExtend<RouteEvent>();
    expectTypeOf<Base & { reason: 'format' }>().toExtend<RouteEvent>();
    expectTypeOf<Base & { reason: 'match' }>().not.toExtend<RouteEvent>();
    expectTypeOf<Base & { reason: 'restore'; decision: Routed }>().not.toExtend<RouteEvent>();
    expectTypeOf<
      Extract<RouteEvent, { decision: object }>['decision']['route']
    >().toEqualTypeOf<string>();
  });

  test('defineRouter checks fallback and legacyRoute against the route names', () => {
    const routes = [
      defineRoute({ name: 'public', test: () => true, provider: noOptions }),
      { name: 'private', test: () => false, provider: noOptions },
    ] as const;
    expectTypeOf(routes[0].name).toEqualTypeOf<'public'>();
    defineRouter({ routes, fallback: 'public', legacyRoute: 'private' });
    type Options = Parameters<typeof defineRouter<typeof routes>>[0];
    expectTypeOf<{ routes: typeof routes; fallback: 'publik' }>().not.toExtend<Options>();
    expectTypeOf<{ routes: typeof routes; legacyRoute: 'archive' }>().not.toExtend<Options>();
    expectTypeOf(defineRouter({ routes })).toEqualTypeOf<
      RouterProviderOptions<'public' | 'private'>
    >();
  });
});

// With no router registered: test/registered-router covers the same helpers with one.
describe('route names, with no router registered (checked by tsc -b)', () => {
  const routes = [
    defineRoute({ name: 'public', test: () => true, provider: noOptions }),
    defineRoute({ name: 'private', test: () => false, provider: noOptions }),
  ] as const;
  type Name = 'public' | 'private';

  test('options typed with their route names still fit where any options do', () => {
    const options = defineRouter({ routes, onRoute: () => {}, onError: () => {} });
    expectTypeOf(options).toExtend<RouterProviderOptions>();
    expectTypeOf(init).toBeCallableWith(options);
  });

  test('onRoute and onError receive the route names', () => {
    defineRouter({
      routes,
      onRoute(event) {
        expectTypeOf(event.route).toEqualTypeOf<Name>();
        if (event.decision !== undefined) {
          expectTypeOf(event.decision.matched).toEqualTypeOf<readonly Name[]>();
        }
      },
      onError(event) {
        expectTypeOf(event.route).toEqualTypeOf<Name | undefined>();
      },
    });
  });

  test('explainRoute() infers the route names from its options', () => {
    const decision = explainRoute(defineRouter({ routes }), { name: 'a.pdf' });
    expectTypeOf(decision).resolves.toEqualTypeOf<RouteDecision<Name>>();
    expectTypeOf<RouteDecision<Name>['tests']>().toEqualTypeOf<
      Readonly<Record<Name, { readonly result: boolean } | { readonly threw: string }>>
    >();
  });

  test('the helpers that only get strapi take any route name', () => {
    expectTypeOf<RouteName>().toEqualTypeOf<string>();
    expectTypeOf(renameRoute).parameter(2).toEqualTypeOf<string>();
    expectTypeOf(migrateLegacyFiles).parameter(1).toEqualTypeOf<Readonly<Record<string, string>>>();
  });
});

// Without the app's generated types: test/generated-types covers the same helpers with them.
describe('schema-inferred types, without generated types (checked by tsc -b)', () => {
  test('forRelation() takes any namespaced uid or component uid, with any field', () => {
    expectTypeOf(forRelation).toBeCallableWith('api::invoice.invoice', 'pdf');
    expectTypeOf(forRelation).toBeCallableWith('plugin::users-permissions.user', 'avatar');
    expectTypeOf(forRelation).toBeCallableWith('shared.seo', 'metaImage');
    expectTypeOf<MediaFieldOf<'api::invoice.invoice'>>().toEqualTypeOf<string>();
  });

  test('a literal that is no Strapi uid fails type-checking, and so does a plain string', () => {
    expectTypeOf<'invoice'>().not.toExtend<Parameters<typeof forRelation>[0]>();
    expectTypeOf<{ uid: 'invoice' }>().not.toExtend<UploadedFileRelation>();
    expectTypeOf<string>().not.toExtend<Parameters<typeof forRelation>[0]>();
    expectTypeOf<{ uid: string }>().not.toExtend<UploadedFileRelation>();
    // A uid built at runtime takes a cast.
    expectTypeOf(forRelation).toBeCallableWith(
      asPlainString('api::invoice.invoice') as UID.ContentType,
    );
    expect(() => forRelation('invoice' as unknown as UID.Schema)).toThrow(/not a content type uid/);
  });

  test('uploadedFile({ related }) takes any uid with any field', () => {
    expectTypeOf(uploadedFile).toBeCallableWith({
      name: 'a.pdf',
      related: [{ uid: 'api::invoice.invoice', field: 'pdf' }],
    });
    expectTypeOf(uploadedFile).toBeCallableWith({
      name: 'a.pdf',
      related: [
        { uid: asPlainString('api::invoice.invoice') as UID.ContentType, id: 2, field: 'pdf' },
      ],
    });
    expectTypeOf<UploadedFileRelation['field']>().toEqualTypeOf<string | undefined>();
  });

  test('RouterFile.related is typed, so tests read it without casts', () => {
    expectTypeOf<RouterFile['related']>().toEqualTypeOf<readonly RelatedEntry[] | undefined>();
    const fields = (file: RouterFile): string[] =>
      (file.related ?? []).flatMap((entry) => entry.__pivot?.field ?? []);
    expect(
      fields(uploadedFile({ name: 'a.pdf', related: [{ uid: 'api::a.a', field: 'f' }] })),
    ).toEqual(['f']);
  });

  test('the uploader guards narrow strategy, and user to a plain record', () => {
    expectTypeOf<AdminUser>().toEqualTypeOf<Readonly<Record<string, unknown>>>();
    expectTypeOf<UsersPermissionsUser>().toEqualTypeOf<Readonly<Record<string, unknown>>>();
    byUploader((uploader) => {
      if (isAdminUploader(uploader)) {
        expectTypeOf(uploader.strategy).toEqualTypeOf<'admin' | 'admin-token'>();
        expectTypeOf(uploader.user).toEqualTypeOf<AdminUser>();
      }
      if (isUsersPermissionsUploader(uploader)) {
        expectTypeOf(uploader.user).toEqualTypeOf<UsersPermissionsUser>();
      }
      return false;
    });
  });
});
