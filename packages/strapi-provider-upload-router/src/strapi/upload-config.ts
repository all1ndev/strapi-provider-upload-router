import type { Core } from '@strapi/types';

import { routerError } from '../errors.ts';
import { isRecord } from '../guards.ts';
import { currentStrapi } from './runtime.ts';

/** Strapi's default image breakpoints: https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/image-manipulation.ts#L219-L226 */
const DEFAULT_BREAKPOINTS = ['large', 'medium', 'small'];

/** The format keys Strapi can generate: `thumbnail` plus the configured breakpoints. */
export function formatKeys(): string[] {
  let breakpoints: unknown;
  try {
    breakpoints = currentStrapi()?.config.get('plugin::upload.breakpoints');
  } catch {
    breakpoints = undefined;
  }
  return ['thumbnail', ...(isRecord(breakpoints) ? Object.keys(breakpoints) : DEFAULT_BREAKPOINTS)];
}

/** The upload plugin's config as the router's helpers read it. */
export type UploadConfig = {
  /** The upload plugin's provider: the router's name, as stored in the files' `provider` column. */
  readonly provider: string;
  /** The configured route names. */
  readonly routes: ReadonlySet<string>;
  /** The route files without router metadata go to: `legacyRoute`, else `fallback`, if set. */
  readonly legacyRoute: string | undefined;
  /** The router's `providerOptions`, unchecked. */
  readonly providerOptions: Readonly<Record<string, unknown>>;
};

/** The upload plugin's configured provider name and the router's route names and options. */
export function readUploadConfig(strapi: Core.Strapi, caller: string): UploadConfig {
  const config: unknown = strapi.config.get('plugin::upload');
  const provider = isRecord(config) ? config['provider'] : undefined;
  const providerOptions = isRecord(config) ? config['providerOptions'] : undefined;
  const routes = isRecord(providerOptions) ? providerOptions['routes'] : undefined;
  if (typeof provider !== 'string' || !isRecord(providerOptions) || !Array.isArray(routes)) {
    throw routerError(
      `${caller}: the upload plugin is not configured with the router (config/plugins: upload.config.provider and providerOptions.routes).`,
    );
  }
  const names = new Set<string>();
  for (const route of routes) {
    if (isRecord(route) && typeof route['name'] === 'string') names.add(route['name']);
  }
  const routeRef = (key: string): string | undefined => {
    const value = providerOptions[key];
    return typeof value === 'string' && names.has(value) ? value : undefined;
  };
  return {
    provider,
    routes: names,
    legacyRoute: routeRef('legacyRoute') ?? routeRef('fallback'),
    providerOptions,
  };
}
