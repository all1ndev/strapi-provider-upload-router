import { createRequire } from 'node:module';

import type * as StrapiUtils from '@strapi/utils';

const require = createRequire(import.meta.url);

/**
 * `@strapi/utils`, loaded with `require()`. Strapi's published ESM builds are broken, so all of
 * Strapi's runtime code is loaded through its CommonJS entry points; this is also the copy Strapi
 * itself runs, so `instanceof` checks on its error classes line up.
 */
export const strapiUtils: typeof StrapiUtils = require('@strapi/utils') as typeof StrapiUtils;
