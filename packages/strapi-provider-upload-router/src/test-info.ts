import type { RouteTest } from './types.ts';

/** What a helper-built route test is made of, for the checks that look inside a config. */
export type TestInfo =
  | { readonly kind: 'inFolder'; readonly pattern: string; readonly names: readonly string[] }
  | { readonly kind: 'inUserFolder' }
  | { readonly kind: 'combine'; readonly tests: readonly RouteTest[] };

const infos = new WeakMap<object, TestInfo>();

/** Records what `test` is made of, and returns it. */
export function describeTest(test: RouteTest, info: TestInfo): RouteTest {
  infos.set(test, info);
  return test;
}

/**
 * Every `inFolder()` pattern in `test`, including those inside `and()`, `or()` and `not()`.
 * Tests you write yourself are opaque: folders they look up aren't found.
 */
export function folderPatterns(
  test: unknown,
): { readonly pattern: string; readonly names: readonly string[] }[] {
  const info = typeof test === 'function' ? infos.get(test) : undefined;
  if (info === undefined) return [];
  if (info.kind === 'inFolder') return [{ pattern: info.pattern, names: info.names }];
  if (info.kind === 'inUserFolder') return [];
  return info.tests.flatMap(folderPatterns);
}

/** Whether `test` contains an `inUserFolder()`, including inside `and()`, `or()` and `not()`. */
export function hasUserFolders(test: unknown): boolean {
  const info = typeof test === 'function' ? infos.get(test) : undefined;
  if (info === undefined || info.kind === 'inFolder') return false;
  return info.kind === 'inUserFolder' || info.tests.some(hasUserFolders);
}
