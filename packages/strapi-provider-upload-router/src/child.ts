import { routerError } from './errors.ts';
import type { RouteActionOptions, RouteTest } from './types.ts';

/** A provider method, bound to its instance. Results are awaited and checked by the caller. */
export type BoundMethod = (...args: readonly unknown[]) => Promise<unknown>;

const METHOD_NAMES = [
  'upload',
  'uploadStream',
  'replace',
  'replaceStream',
  'delete',
  'checkFileSize',
  'getSignedUrl',
  'isPrivate',
] as const;

export type MethodName = (typeof METHOD_NAMES)[number];

/** One configured route with its own, initialised provider instance. */
export type ChildRoute = {
  readonly name: string;
  readonly test: RouteTest;
  readonly actionOptions: RouteActionOptions;
  readonly methods: Readonly<Partial<Record<MethodName, BoundMethod>>>;
  /** `delete` is required by Strapi, so it is always there. */
  readonly delete: BoundMethod;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isThenable(value: unknown): boolean {
  return (
    (isRecord(value) || typeof value === 'function') &&
    typeof Reflect.get(value, 'then') === 'function'
  );
}

function describeValue(value: unknown): string {
  if (typeof value === 'string') return `string ${JSON.stringify(value)}`;
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (isRecord(value)) {
    const keys = Object.keys(value);
    return keys.length === 0
      ? 'an object with no init() function'
      : `an object with no init() function (keys: ${keys.slice(0, 5).join(', ')})`;
  }
  return typeof value;
}

/**
 * Finds the `init` function of an imported provider module. Accepts an object with `init` (a CJS
 * `module.exports`, or a default import of it) and an ESM namespace whose `init` is a named export
 * or whose `default` has `init`.
 */
export function resolveInit(routeName: string, module: unknown): (options: unknown) => unknown {
  const candidates: unknown[] = [module];
  if (isRecord(module)) candidates.push(module['default']);

  for (const candidate of candidates) {
    if (isRecord(candidate) || typeof candidate === 'function') {
      const owner = candidate as object;
      const init: unknown = Reflect.get(owner, 'init');
      if (typeof init === 'function') {
        return (options: unknown): unknown => Reflect.apply(init, owner, [options]) as unknown;
      }
    }
  }

  throw routerError(
    `route "${routeName}": "provider" must be an imported upload provider module (an object with an init() function); got ${describeValue(module)}. Import the provider in config/plugins and pass the module.`,
  );
}

function bindMethods(instance: object): Partial<Record<MethodName, BoundMethod>> {
  const methods: Partial<Record<MethodName, BoundMethod>> = {};
  for (const name of METHOD_NAMES) {
    const method: unknown = Reflect.get(instance, name);
    if (typeof method === 'function') {
      methods[name] = async (...args: readonly unknown[]): Promise<unknown> =>
        (await Reflect.apply(method, instance, args)) as unknown;
    }
  }
  return methods;
}

/** Calls the route's provider `init()` and checks the instance it returns. */
export function initChild(
  routeName: string,
  test: RouteTest,
  module: unknown,
  providerOptions: unknown,
  actionOptions: RouteActionOptions,
): ChildRoute {
  const init = resolveInit(routeName, module);

  let instance: unknown;
  try {
    instance = init(providerOptions);
  } catch (error) {
    if (error instanceof Error) {
      error.message = `Upload router: route "${routeName}": the provider's init() threw: ${error.message}`;
      throw error;
    }
    throw routerError(`route "${routeName}": the provider's init() threw: ${String(error)}`);
  }

  if (isThenable(instance)) {
    throw routerError(
      `route "${routeName}": the provider's init() returned a Promise. Strapi initialises upload providers synchronously, so the router does too; use a provider whose init() returns the provider object.`,
    );
  }
  if (!isRecord(instance)) {
    throw routerError(
      `route "${routeName}": the provider's init() must return an object; got ${describeValue(instance)}.`,
    );
  }

  const methods = bindMethods(instance);
  const deleteMethod = methods.delete;
  if (deleteMethod === undefined) {
    throw routerError(`route "${routeName}": the provider doesn't implement delete().`);
  }
  if (methods.upload === undefined && methods.uploadStream === undefined) {
    throw routerError(
      `route "${routeName}": the provider implements neither upload() nor uploadStream().`,
    );
  }

  return { name: routeName, test, actionOptions, methods, delete: deleteMethod };
}
