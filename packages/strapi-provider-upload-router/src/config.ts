import { type ChildRoute, initChild, isRecord } from './child.ts';
import { routerError } from './errors.ts';
import type { RouteActionOptions, RouteTest } from './types.ts';

export const DEFAULT_FORMAT_ROUTE_TTL_MS: number = 10 * 60 * 1000;

export type RouterConfig = {
  readonly routes: ReadonlyMap<string, ChildRoute>;
  readonly fallback: string | undefined;
  readonly legacyRoute: string | undefined;
  readonly formatRouteTtlMs: number;
};

const ACTION_OPTION_KEYS = new Set(['upload', 'uploadStream', 'delete', 'getSignedUrl']);
const OPTION_KEYS = new Set(['routes', 'fallback', 'legacyRoute', 'formatRouteTtlMs']);
const ROUTE_KEYS = new Set(['name', 'test', 'provider', 'providerOptions', 'actionOptions']);

function rejectUnknownKeys(
  where: string,
  value: Record<string, unknown>,
  known: Set<string>,
): void {
  for (const key of Object.keys(value)) {
    if (!known.has(key)) {
      throw routerError(
        `${where}: unknown option "${key}"; expected one of ${[...known].join(', ')}.`,
      );
    }
  }
}

function readActionOptions(routeName: string, value: unknown): RouteActionOptions {
  if (value === undefined) return {};
  if (!isRecord(value) || Array.isArray(value)) {
    throw routerError(`route "${routeName}": "actionOptions" must be an object.`);
  }
  const result: Record<string, Readonly<Record<string, unknown>>> = {};
  for (const [key, options] of Object.entries(value)) {
    if (!ACTION_OPTION_KEYS.has(key)) {
      throw routerError(
        `route "${routeName}": unknown "actionOptions.${key}"; expected one of ${[...ACTION_OPTION_KEYS].join(', ')}.`,
      );
    }
    if (options === undefined) continue;
    if (!isRecord(options) || Array.isArray(options)) {
      throw routerError(`route "${routeName}": "actionOptions.${key}" must be an object.`);
    }
    result[key] = options;
  }
  return result;
}

function readRouteRef(
  key: 'fallback' | 'legacyRoute',
  value: unknown,
  routes: ReadonlyMap<string, ChildRoute>,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !routes.has(value)) {
    throw routerError(
      `"${key}" must name a configured route (${[...routes.keys()].join(', ')}); got ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

/** Validates the router's `providerOptions` and initialises every route's provider. */
export function readConfig(options: unknown): RouterConfig {
  if (!isRecord(options)) {
    throw routerError('"providerOptions" must be an object with a "routes" array.');
  }
  rejectUnknownKeys('providerOptions', options, OPTION_KEYS);
  const rawRoutes = options['routes'];
  if (!Array.isArray(rawRoutes) || rawRoutes.length === 0) {
    throw routerError('"providerOptions.routes" must be a non-empty array.');
  }

  const routes = new Map<string, ChildRoute>();
  rawRoutes.forEach((raw: unknown, index) => {
    if (!isRecord(raw)) throw routerError(`routes[${String(index)}] must be an object.`);
    const name = raw['name'];
    if (typeof name !== 'string' || name.trim() === '') {
      throw routerError(`routes[${String(index)}]: "name" must be a non-empty string.`);
    }
    rejectUnknownKeys(`route "${name}"`, raw, ROUTE_KEYS);
    if (routes.has(name)) throw routerError(`route names must be unique; "${name}" is used twice.`);
    const test = raw['test'];
    if (typeof test !== 'function') {
      throw routerError(`route "${name}": "test" must be a function (file) => boolean.`);
    }
    const actionOptions = readActionOptions(name, raw['actionOptions']);
    routes.set(
      name,
      initChild(name, test as RouteTest, raw['provider'], raw['providerOptions'], actionOptions),
    );
  });

  const fallback = readRouteRef('fallback', options['fallback'], routes);
  const legacyRoute = readRouteRef('legacyRoute', options['legacyRoute'], routes) ?? fallback;

  const ttl = options['formatRouteTtlMs'];
  if (ttl !== undefined && (typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl <= 0)) {
    throw routerError('"formatRouteTtlMs" must be a positive number of milliseconds.');
  }

  return {
    routes,
    fallback,
    legacyRoute,
    formatRouteTtlMs: ttl ?? DEFAULT_FORMAT_ROUTE_TTL_MS,
  };
}
