import { isRecord } from './guards.ts';
import type { RouterFile, RouterMetadata, StoredRouteName } from './types.ts';

/** Reads the router's metadata from a stored file (or format), if it has any. */
export function readRouterMetadata(file: RouterFile): RouterMetadata<StoredRouteName> | undefined {
  const metadata = file.provider_metadata;
  if (!isRecord(metadata)) return undefined;
  const router = metadata['router'];
  if (!isRecord(router) || router['v'] !== 1) return undefined;
  const primary = router['primary'];
  const targets = router['targets'];
  if (typeof primary !== 'string' || !isRecord(targets)) return undefined;
  const parsed: Record<string, { provider_metadata: unknown }> = {};
  for (const [name, target] of Object.entries(targets)) {
    parsed[name] = { provider_metadata: isRecord(target) ? target['provider_metadata'] : null };
  }
  return { v: 1, primary, targets: parsed };
}

/** The route a stored file's (or format's) `provider_metadata` names, if it has router metadata. */
export function storedRoute(providerMetadata: unknown): string | undefined {
  return readRouterMetadata({
    hash: '',
    provider_metadata: isRecord(providerMetadata) ? providerMetadata : null,
  })?.primary;
}

/** A child's `provider_metadata` as the router keeps it: an object, or null. */
export function childMetadata(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

/**
 * The `provider_metadata` the router stores for a file (or format) that route `route` holds, with
 * the child provider's own metadata kept inside.
 */
export function routerProviderMetadata(
  route: string,
  childProviderMetadata: unknown,
): { router: RouterMetadata } {
  return {
    router: {
      v: 1,
      primary: route,
      targets: { [route]: { provider_metadata: childMetadata(childProviderMetadata) } },
    },
  };
}
