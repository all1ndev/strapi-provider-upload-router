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

/** The upload plugin's configured provider name and the router's route names. */
export function readUploadConfig(strapi: Core.Strapi): { provider: string; routes: Set<string> } {
  const config: unknown = strapi.config.get('plugin::upload');
  const provider = isRecord(config) ? config['provider'] : undefined;
  const providerOptions = isRecord(config) ? config['providerOptions'] : undefined;
  const routes = isRecord(providerOptions) ? providerOptions['routes'] : undefined;
  if (typeof provider !== 'string' || !Array.isArray(routes)) {
    throw routerError(
      'migrateLegacyFiles(): the upload plugin is not configured with the router (config/plugins: upload.config.provider and providerOptions.routes).',
    );
  }
  const names = new Set<string>();
  for (const route of routes) {
    if (isRecord(route) && typeof route['name'] === 'string') names.add(route['name']);
  }
  return { provider, routes: names };
}
