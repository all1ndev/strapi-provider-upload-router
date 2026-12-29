import { type ChildRoute, initChild, resolveInit } from './child.ts';
import { isRecord } from './guards.ts';
import { routerError } from './errors.ts';
import type {
  AnyRoute,
  RouteActionOptions,
  RouteEvent,
  RouterErrorEvent,
  RouterHooks,
  RouterProviderOptions,
  RouteTest,
} from './types.ts';

export const DEFAULT_FORMAT_ROUTE_TTL_MS: number = 10 * 60 * 1000;

/** A route as configured, before its provider is initialised. */
export type RouteDefinition = {
  readonly name: string;
  readonly test: RouteTest;
  readonly provider: unknown;
  readonly providerOptions: unknown;
  readonly actionOptions: RouteActionOptions;
};

/** The validated `providerOptions`, with no provider initialised yet. */
export type RouterOptions = {
  readonly routes: readonly RouteDefinition[];
  readonly fallback: string | undefined;
  readonly legacyRoute: string | undefined;
  readonly formatRouteTtlMs: number;
  readonly hooks: CheckedHooks;
};

export type RouterConfig = Omit<RouterOptions, 'routes'> & {
  readonly routes: ReadonlyMap<string, ChildRoute>;
};

/**
 * The keys of `value`. Each list below is checked against its option type: a key missing from the
 * list, or one the type doesn't have, is a type error.
 */
function keySet(value: Readonly<Record<string, true>>): ReadonlySet<string> {
  return new Set(Object.keys(value));
}

const ACTION_OPTION_KEYS = keySet({
  upload: true,
  uploadStream: true,
  delete: true,
  getSignedUrl: true,
  replace: true,
  replaceStream: true,
} satisfies Record<keyof RouteActionOptions, true>);
const OPTION_KEYS = keySet({
  routes: true,
  fallback: true,
  legacyRoute: true,
  formatRouteTtlMs: true,
  onRoute: true,
  onError: true,
  debug: true,
} satisfies Record<keyof RouterProviderOptions, true>);
const ROUTE_KEYS = keySet({
  name: true,
  test: true,
  provider: true,
  providerOptions: true,
  actionOptions: true,
} satisfies Record<keyof AnyRoute, true>);

function rejectUnknownKeys(
  where: string,
  value: Record<string, unknown>,
  known: ReadonlySet<string>,
): void {
  for (const key of Object.keys(value)) {
    if (!known.has(key)) {
      throw routerError(
        `${where}: unknown option "${key}"; expected one of ${[...known].join(', ')}.`,
      );
    }
  }
}

/**
 * A route's `actionOptions`, checked. A `null` entry, or a `null` value for the whole option, counts
 * as missing, as in Strapi (an `env.json()` that isn't set gives `null`).
 */
function readActionOptions(routeName: string, value: unknown): RouteActionOptions {
  if (value === undefined || value === null) return {};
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
    if (options === undefined || options === null) continue;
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
  names: ReadonlySet<string>,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !names.has(value)) {
    throw routerError(
      `"${key}" must name a configured route (${[...names].join(', ')}); got ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

/** The hooks as the router calls them: functions checked by `readHooks()`, not the options' methods. */
export type CheckedHooks = {
  readonly onRoute?: (event: RouteEvent) => void | Promise<void>;
  readonly onError?: (event: RouterErrorEvent) => void | Promise<void>;
  readonly debug?: RouterHooks['debug'];
};

function readHooks(options: Record<string, unknown>): CheckedHooks {
  const hooks: { -readonly [K in keyof CheckedHooks]: CheckedHooks[K] } = {};
  for (const key of ['onRoute', 'onError'] as const) {
    const hook = options[key];
    if (hook === undefined) continue;
    if (typeof hook !== 'function') throw routerError(`"${key}" must be a function.`);
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- checked to be a function above; the hook's parameters can't be checked at runtime
    hooks[key] = hook as never;
  }
  const debug = options['debug'];
  if (debug !== undefined && typeof debug !== 'boolean' && typeof debug !== 'function') {
    throw routerError('"debug" must be true, false or a function (message) => void.');
  }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- checked to be true or a function above
  if (debug !== undefined && debug !== false) hooks.debug = debug as never;
  return hooks;
}

/**
 * Validates the router's `providerOptions` without initialising any provider (only checking that
 * each `provider` has an `init()`).
 */
export function readRouterOptions(options: unknown): RouterOptions {
  if (!isRecord(options)) {
    throw routerError('"providerOptions" must be an object with a "routes" array.');
  }
  rejectUnknownKeys('providerOptions', options, OPTION_KEYS);
  const rawRoutes = options['routes'];
  if (!Array.isArray(rawRoutes) || rawRoutes.length === 0) {
    throw routerError('"providerOptions.routes" must be a non-empty array.');
  }

  const routes: RouteDefinition[] = [];
  const names = new Set<string>();
  rawRoutes.forEach((raw: unknown, index) => {
    if (!isRecord(raw)) throw routerError(`routes[${String(index)}] must be an object.`);
    const name = raw['name'];
    if (typeof name !== 'string' || name.trim() === '') {
      throw routerError(`routes[${String(index)}]: "name" must be a non-empty string.`);
    }
    rejectUnknownKeys(`route "${name}"`, raw, ROUTE_KEYS);
    if (names.has(name)) throw routerError(`route names must be unique; "${name}" is used twice.`);
    const test = raw['test'];
    if (typeof test !== 'function') {
      throw routerError(`route "${name}": "test" must be a function (file) => boolean.`);
    }
    const actionOptions = readActionOptions(name, raw['actionOptions']);
    resolveInit(name, raw['provider']);
    names.add(name);
    routes.push({
      name,
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- checked to be a function above
      test: test as RouteTest,
      provider: raw['provider'],
      providerOptions: raw['providerOptions'],
      actionOptions,
    });
  });

  const fallback = readRouteRef('fallback', options['fallback'], names);
  const legacyRoute = readRouteRef('legacyRoute', options['legacyRoute'], names) ?? fallback;

  const ttl = options['formatRouteTtlMs'];
  if (ttl !== undefined && (typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl <= 0)) {
    throw routerError('"formatRouteTtlMs" must be a positive number of milliseconds.');
  }

  return {
    routes,
    fallback,
    legacyRoute,
    formatRouteTtlMs: ttl ?? DEFAULT_FORMAT_ROUTE_TTL_MS,
    hooks: readHooks(options),
  };
}

/** Validates the router's `providerOptions` and initialises every route's provider. */
export function readConfig(options: unknown): RouterConfig {
  const { routes, ...rest } = readRouterOptions(options);
  const children = new Map<string, ChildRoute>();
  for (const route of routes) {
    children.set(
      route.name,
      initChild(route.name, route.test, route.provider, route.providerOptions, route.actionOptions),
    );
  }
  return { ...rest, routes: children };
}
