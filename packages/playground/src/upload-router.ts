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

/** The router's `providerOptions`, from the same params Strapi passes config files (`{ env }`). */
export const createUploadRouter = ({
  env,
}: Core.Config.Shared.ConfigParams): RouterProviderOptions =>
  defineRouter({
    routes: [
      defineRoute({
        name: 'private',
        // withMatcherProbe changes nothing unless Strapi runs with E2E_MATCHERS_LOG
        // (scripts/e2e-matchers.mts).
        test: withMatcherProbe(inPrivateFolder),
        // Namespace import with a named init(): one of the module shapes the router accepts.
        // test-provider-fs with checked signed URLs; files live outside public/ (.tmp/) and are
        // served only by the global::private-files middleware.
        provider: privateProvider,
        providerOptions: {
          directory: privateDirectory,
          baseUrl: privateBaseUrl,
          private: true,
        },
      }),
      defineRoute({
        name: 'public',
        test: not(inPrivateFolder),
        // Default import of a CJS provider.
        provider: localProvider,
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
    legacyRoute: 'public',
  });
