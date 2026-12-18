import {
  byName,
  defineRoute,
  defineRouter,
  inFolder,
  not,
} from '@all1ndev/strapi-provider-upload-router';
import localProvider from '@strapi/provider-upload-local';
import type { Core } from '@strapi/strapi';
import { withMatcherProbe } from '../src/e2e/matcher-probe';
import * as privateProvider from '../src/private-files/provider';
import { privateBaseUrl, privateDirectory } from '../src/private-files/signing';

/**
 * Files uploaded into the Media Library's top-level "private" folder, or any folder inside it, go
 * to the private route; everything else is public.
 */
const inPrivateFolder = inFolder('/private/**');

const uploadRouter = defineRouter({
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
    ...(process.env['E2E_ROUTING_ERRORS'] === 'true'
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

const allowedMediaTypes = [
  'image/*',
  'video/*',
  'audio/*',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.*',
  'text/plain',
  'text/csv',
];

const deniedTypes = [
  'image/svg+xml',
  'application/vnd.microsoft.portable-executable',
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-executable',
  'application/x-dosexec',
  'application/x-sh',
  'text/x-shellscript',
  'application/x-mach-binary',
];

const config = (): Core.Config.Plugin => ({
  'users-permissions': {
    config: {
      jwtManagement: 'refresh',
      sessions: {
        httpOnly: true,
      },
    },
  },
  upload: {
    config: {
      provider: '@all1ndev/strapi-provider-upload-router',
      providerOptions: uploadRouter,
      security: {
        allowedTypes: allowedMediaTypes,
        deniedTypes,
      },
    },
  },
});

export default config;
