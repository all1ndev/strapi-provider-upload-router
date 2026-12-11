import { createRouter } from './router.ts';
import type {
  Route,
  RouterProvider,
  RouterProviderOptions,
  UploadProviderModule,
} from './types.ts';

export {
  and,
  byExt,
  byMime,
  byName,
  byRole,
  type ByRoleOptions,
  byUploader,
  forRelation,
  fromAdmin,
  fromContentApi,
  imageLargerThan,
  type ImageSize,
  inFolder,
  type InFolderOptions,
  largerThan,
  not,
  or,
  smallerThan,
  type Uploader,
} from './matchers.ts';
export { explainRoute } from './decide.ts';
export { readRouterMetadata } from './metadata.ts';
export {
  migrateLegacyFiles,
  type MigrateLegacyFilesOptions,
  type MigrateLegacyFilesReport,
} from './migrate.ts';
export type {
  ActionOptions,
  AnyRoute,
  Awaitable,
  CheckFileSizeOptions,
  ProviderFile,
  ProviderOptionsOf,
  Route,
  RouteActionOptions,
  RouteDecision,
  RouteEvent,
  RouterErrorEvent,
  RouterHooks,
  RouteBase,
  RouterMetadata,
  RouterProvider,
  RouterFile,
  RouterProviderOptions,
  RouteTest,
  RouteTestContext,
  SignableProviderFile,
  StoredProviderFile,
  UploadProviderInstance,
  UploadTimeFields,
  UploadProviderModule,
} from './types.ts';

/**
 * Strapi calls this once at startup with the upload config's `providerOptions`. It checks the
 * config and calls every route's provider `init()` (synchronously, like Strapi does).
 */
export function init(options: RouterProviderOptions): RouterProvider {
  return createRouter(options);
}

/**
 * Declares one route with its `providerOptions` checked against the provider module's `init()`
 * parameter. Returns the route unchanged.
 *
 * @example
 * import awsS3 from '@strapi/provider-upload-aws-s3';
 * defineRoute({ name: 'private', test: () => true, provider: awsS3, providerOptions: { s3Options: {…} } });
 */
export function defineRoute<const TModule extends UploadProviderModule>(
  route: Route<TModule>,
): Route<TModule> {
  return route;
}

/** Strapi reads `init` from the module; `default` is there for tools that read the default export. */
const routerModule: { readonly init: typeof init } = { init };
export default routerModule;
