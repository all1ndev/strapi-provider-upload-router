import { createRequire } from 'node:module';

import type { Core } from '@strapi/types';
import type * as StrapiUtils from '@strapi/utils';

const require = createRequire(import.meta.url);

/**
 * `@strapi/utils`, loaded with `require()`. Strapi's published ESM builds are broken, so all of
 * Strapi's runtime code is loaded through its CommonJS entry points; this is also the copy Strapi
 * itself runs, so `instanceof` checks on its error classes line up.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- require() returns any; the type-only import describes it
export const strapiUtils: typeof StrapiUtils = require('@strapi/utils') as typeof StrapiUtils;

/**
 * The running Strapi instance, or `undefined` outside Strapi.
 *
 * Strapi calls an upload provider's `init(options)` and nothing else, so a provider has no way to
 * be handed the instance. Strapi 5 sets `global.strapi` (its core marks it "deprecate and remove
 * in next major", and `@strapi/upload` itself uses it). This is the only place the router reads
 * it: route tests get the instance through their context instead of reaching for the global.
 */
export function currentStrapi(): Core.Strapi | undefined {
  return (globalThis as { strapi?: Core.Strapi }).strapi;
}

/** Strapi's logger, or the console outside Strapi (tests, scripts), where there is none. */
export const log: {
  readonly info: (message: string) => void;
  readonly error: (message: string) => void;
} = {
  info(message) {
    const strapi = currentStrapi();
    if (strapi === undefined) console.info(message);
    else strapi.log.info(message);
  },
  error(message) {
    const strapi = currentStrapi();
    if (strapi === undefined) console.error(message);
    else strapi.log.error(message);
  },
};
