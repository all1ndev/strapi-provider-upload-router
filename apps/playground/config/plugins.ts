import path from 'node:path';

import {
  defineRoute,
  inFolder,
  not,
  type RouterProviderOptions,
} from '@all1ndev/strapi-provider-upload-router';
import localProvider from '@strapi/provider-upload-local';
import type { Core } from '@strapi/strapi';
import * as fsProvider from 'test-provider-fs';

import { withMatcherProbe } from '../src/e2e/matcher-probe';

/**
 * Files uploaded into the Media Library's top-level "private" folder, or any folder inside it, go
 * to the private route; everything else is public.
 */
const inPrivateFolder = inFolder('/private/**');

const uploadRouter = {
  routes: [
    defineRoute({
      name: 'private',
      // withMatcherProbe changes nothing unless Strapi runs with E2E_MATCHERS_LOG
      // (scripts/e2e-matchers.mjs).
      test: withMatcherProbe(inPrivateFolder),
      // Namespace import with a named init(): one of the module shapes the router accepts.
      provider: fsProvider,
      providerOptions: {
        directory: path.join(process.cwd(), 'public/uploads-private'),
        baseUrl: '/uploads-private',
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
  ],
  // Files uploaded before the router (provider column rewritten to the router) belong to local.
  legacyRoute: 'public',
} satisfies RouterProviderOptions;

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
