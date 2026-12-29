import {
  byName,
  defineRoute,
  defineRouter,
  inFolder,
  not,
  type RouterProviderOptions,
} from '@all1ndev/strapi-provider-upload-router';
import localProvider from '@strapi/provider-upload-local';
import type { Core } from '@strapi/strapi';
import { withMatcherProbe } from './e2e/matcher-probe';
import { withOrigin } from './e2e/with-origin';
import * as privateProvider from './private-files/provider';
import { privateBaseUrl, privateDirectory } from './private-files/signing';

// The router's config, in its own module so tests/upload-router.test.ts can build it too:
// config/plugins.ts calls createUploadRouter() with the params Strapi gives config files. It lives
// in src/, not config/, because Strapi loads every file in config/ as a config entry.

/**
 * Files uploaded into the Media Library's top-level "private" folder, or any folder inside it, go
 * to the private route; everything else is public.
 */
const inPrivateFolder = inFolder('/private/**');

/**
 * The playground's route names. `E2E_ROUTE_PREFIX` (see below) puts a prefix before the private and
 * public routes, so their names are typed with any prefix.
 */
export type UploadRouteName = `${string}private` | `${string}public` | 'conflict';

/** The router's `providerOptions`, from the same params Strapi passes config files (`{ env }`). */
export const createUploadRouter = ({
  env,
}: Core.Config.Shared.ConfigParams): RouterProviderOptions<UploadRouteName> => {
  // Only for the transfer run of scripts/e2e.ts: the source app stores absolute URLs, which
  // `strapi transfer` needs to read the files, and the destination app names its routes
  // differently, to show which router's metadata the restored rows carry.
  const origin = env('UPLOADS_ORIGIN', '');
  const routeName = <const TName extends string>(name: TName): `${string}${TName}` =>
    `${env('E2E_ROUTE_PREFIX', '')}${name}`;
  return defineRouter({
    routes: [
      defineRoute({
        name: routeName('private'),
        // withMatcherProbe changes nothing unless Strapi runs with E2E_MATCHERS_LOG
        // (scripts/e2e-matchers.mts).
        test: withMatcherProbe(inPrivateFolder),
        // Namespace import with a named init(): one of the module shapes the router accepts.
        // test-provider-fs with checked signed URLs; files live outside public/ (.tmp/) and are
        // served only by the global::private-files middleware.
        provider: privateProvider,
        providerOptions: {
          directory: privateDirectory,
          baseUrl: `${origin}${privateBaseUrl}`,
          private: true,
        },
      }),
      defineRoute({
        name: routeName('public'),
        test: not(inPrivateFolder),
        // Default import of a CJS provider.
        provider: origin === '' ? localProvider : withOrigin(localProvider, origin),
        providerOptions: {},
      }),
      // Only for scripts/e2e.mts: files named e2e-conflict-* match this route and the public one, so
      // their upload fails, and the script checks what the admin and the Content API are told.
      ...(env.bool('E2E_ROUTING_ERRORS', false)
        ? [
            defineRoute({
              name: 'conflict',
              test: byName(/^e2e-conflict-/),
              provider: localProvider,
              providerOptions: {},
            }),
          ]
        : []),
    ],
    // Files uploaded before the router (provider column rewritten to the router) belong to local.
    legacyRoute: routeName('public'),
  });
};

// Types renameRoute(), migrateLegacyFiles(), reportStoredRoutes(), findMisroutedFiles() and
// readRouterMetadata() with the route names above.
declare module '@all1ndev/strapi-provider-upload-router' {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- only an interface merges
  interface Register {
    router: ReturnType<typeof createUploadRouter>;
  }
}
