import { createRouter } from './router.ts';
import type {
  AnyRoute,
  Route,
  RouterProvider,
  RouterProviderOptions,
  UploadProviderModule,
} from './types.ts';

export { and, never, not, or } from './matchers/combine.ts';
export {
  byExt,
  byMime,
  byName,
  forRelation,
  imageLargerThan,
  type ImageSize,
  largerThan,
  smallerThan,
} from './matchers/file.ts';
export {
  inFolder,
  type InFolderOptions,
  inUserFolder,
  type UserFolderPattern,
  type UserFolderPatterns,
} from './matchers/folder.ts';
export {
  type AdminRoleName,
  byRole,
  type ByRoleOptions,
  byUploader,
  fromAdmin,
  fromContentApi,
  fromServer,
  isAdminUploader,
  isUsersPermissionsUploader,
  type UsersPermissionsRoleName,
} from './matchers/uploader.ts';
export {
  type CheckExtension,
  type CheckFolderPath,
  type CheckFolderPattern,
  type CheckMime,
  FolderPath,
  FolderPattern,
  type FolderPathGuard,
  type FolderPatternGuard,
} from './patterns.ts';
export { DotlessExtension, DottedExtension, MimeEssence, MimeRange } from '@branded-types/guards';
export type {
  AdminUploader,
  AdminUser,
  Uploader,
  UsersPermissionsUploader,
  UsersPermissionsUser,
} from './strapi/request.ts';
export type { MediaFieldOf } from './strapi/schema.ts';
export {
  checkRouterSetup,
  type CheckRouterSetupOptions,
  type RouterSetupProblem,
  type RouterSetupReport,
} from './check-setup.ts';
export { explainRoute } from './decide.ts';
export { ensureFolder, type EnsureFolderReport } from './ensure-folder.ts';
export { setApiUploadFolder, type SetApiUploadFolderReport } from './api-upload-folder.ts';
export { readRouterMetadata } from './metadata.ts';
export { scriptableMimeTypes, type ScriptableMimeTypesOptions } from './scriptable-types.ts';
export {
  type S3AssetOriginsOptions,
  type S3ClientOriginOptions,
  s3AssetOrigins,
} from './s3-origins.ts';
export {
  findMisroutedFiles,
  type FindMisroutedFilesOptions,
  type MisroutedFilesReport,
  type StoredFileRef,
} from './misrouted.ts';
export { renameRoute, type RenameRouteOptions, type RenameRouteReport } from './rename-route.ts';
export {
  fakeStrapi,
  type FakeStrapiOptions,
  uploadedFile,
  type UploadedFileFields,
  type UploadedFileRelation,
} from './test-doubles.ts';
export {
  reportStoredRoutes,
  type ReportStoredRoutesOptions,
  type StoredRouteCount,
  type StoredRoutesReport,
} from './report-routes.ts';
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
  Register,
  RelatedEntry,
  RouteActionOptions,
  RouteDecision,
  RouteEvent,
  RouteName,
  RouteNameOf,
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
  StoredRouteName,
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
 * parameter, keeping its name as a literal type for `defineRouter()`. Returns the route unchanged.
 *
 * @example
 * import awsS3 from '@strapi/provider-upload-aws-s3';
 * defineRoute({ name: 'private', test: () => true, provider: awsS3, providerOptions: { s3Options: {…} } });
 */
export function defineRoute<
  const TModule extends UploadProviderModule,
  const TName extends string = string,
>(route: Route<TModule> & { readonly name: TName }): Route<TModule> & { readonly name: TName } {
  return route;
}

/**
 * Declares the router's `providerOptions` with `fallback` and `legacyRoute` checked against the
 * route names, so a typo fails type-checking instead of startup. Returns the options unchanged,
 * typed with their route names: `onRoute` and `onError` receive them, `explainRoute()` returns
 * them, and registering the result (see `Register`) types the other helpers.
 *
 * @example
 * defineRouter({ routes: [defineRoute({ name: 'public', … }), defineRoute({ name: 'private', … })], fallback: 'public' });
 */
export function defineRouter<const TRoutes extends readonly AnyRoute[]>(
  options: RouterProviderOptions<TRoutes[number]['name']> & { readonly routes: TRoutes },
): RouterProviderOptions<TRoutes[number]['name']> {
  return options;
}

/** Strapi reads `init` from the module; `default` is there for tools that read the default export. */
const routerModule: { readonly init: typeof init } = { init };
export default routerModule;
