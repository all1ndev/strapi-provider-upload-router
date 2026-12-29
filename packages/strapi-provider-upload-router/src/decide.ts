import type { Core } from '@strapi/types';

import { readRouterOptions } from './config.ts';
import { describeError, routerError } from './errors.ts';
import { currentStrapi } from './strapi/runtime.ts';
import { checkResult } from './test-result.ts';
import type {
  RouteDecision,
  RouterFile,
  RouterProviderOptions,
  RouteTest,
  RouteTestContext,
} from './types.ts';

export function displayName(file: Readonly<RouterFile>): string {
  if (typeof file.name === 'string' && file.name !== '') return file.name;
  return `${file.hash}${file.ext ?? ''}`;
}

export function routeList(names: readonly string[]): string {
  return names.join(', ');
}

/**
 * The context route tests receive. `strapi` is read lazily, so tests that don't use it work
 * outside a running Strapi too.
 */
export function testContext(strapi?: Core.Strapi): RouteTestContext {
  return Object.freeze({
    get strapi() {
      const instance = strapi ?? currentStrapi();
      if (instance === undefined) {
        throw routerError('the Strapi instance is not available (is Strapi running?).');
      }
      return instance;
    },
  });
}

/**
 * Runs every route's test on a frozen copy of the file and decides, without throwing, where the
 * file goes. The router throws `decision.error` when there's no route.
 */
export async function evaluateRoutes(
  routes: readonly { readonly name: string; readonly test: RouteTest }[],
  fallback: string | undefined,
  file: Readonly<RouterFile>,
  context: RouteTestContext,
): Promise<RouteDecision> {
  const snapshot: Readonly<RouterFile> = Object.isFrozen(file) ? file : Object.freeze({ ...file });
  const outcomes = await Promise.all(
    routes.map(async (route) => {
      try {
        return { result: checkResult(await route.test(snapshot, context), 'test()') };
      } catch (error) {
        return { threw: describeError(error) };
      }
    }),
  );
  const tests: Record<string, { result: boolean } | { threw: string }> = {};
  routes.forEach((route, index) => {
    const outcome = outcomes[index];
    if (outcome !== undefined) tests[route.name] = outcome;
  });
  const routed = (reason: 'match' | 'fallback', route: string): RouteDecision =>
    Object.freeze({ route, reason, matched, tests, error: undefined });
  const failed = (
    reason: 'no-match' | 'several-matches' | 'test-threw',
    error: string,
  ): RouteDecision => Object.freeze({ route: undefined, reason, matched, tests, error });

  const name = displayName(file);
  const matched = routes
    .filter((route) => {
      const outcome = tests[route.name];
      return outcome !== undefined && 'result' in outcome && outcome.result;
    })
    .map((route) => route.name);
  const thrower = routes.find((route) => {
    const outcome = tests[route.name];
    return outcome !== undefined && 'threw' in outcome;
  });
  if (thrower !== undefined) {
    const outcome = tests[thrower.name];
    const message = outcome !== undefined && 'threw' in outcome ? outcome.threw : '';
    return failed('test-threw', `route "${thrower.name}": test() threw for "${name}": ${message}`);
  }
  const [only, ...others] = matched;
  if (only !== undefined && others.length === 0) return routed('match', only);
  if (only !== undefined) {
    return failed(
      'several-matches',
      `"${name}" matched ${String(matched.length)} routes (${routeList(matched)}); exactly one is required.`,
    );
  }
  if (fallback !== undefined) return routed('fallback', fallback);
  return failed(
    'no-match',
    `"${name}" matched no route (${routeList(routes.map((route) => route.name))}) and no "fallback" is configured; exactly one is required.`,
  );
}

/**
 * Dry run: which route a file would go to under these options, and why, without uploading
 * anything. Checks the options like the router does but never calls a provider's `init()`.
 *
 * `file` needs only the fields your tests read (`hash` defaults to `'explain'`). Tests that use
 * `context.strapi` need a running Strapi, or a `strapi` you pass.
 *
 * @example
 * const decision = await explainRoute(uploadRouter, { name: 'a.pdf', ext: '.pdf', mime: 'application/pdf', folderPath: '/' });
 * // { route: 'public', reason: 'match', matched: ['public'], tests: { … }, error: undefined }
 */
export async function explainRoute<const TName extends string>(
  options: RouterProviderOptions<TName>,
  file: Partial<RouterFile>,
  context: { readonly strapi?: Core.Strapi } = {},
): Promise<RouteDecision<TName>> {
  const { routes, fallback } = readRouterOptions(options);
  const sample: RouterFile = { ...file, hash: file.hash ?? 'explain' };
  const decision = evaluateRoutes(
    routes,
    fallback,
    Object.freeze(sample),
    testContext(context.strapi),
  );
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- every name in the decision is a name from options.routes, checked by readRouterOptions()
  return decision as Promise<RouteDecision<TName>>;
}
