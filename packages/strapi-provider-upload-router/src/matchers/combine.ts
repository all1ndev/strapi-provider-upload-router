import { checkNoArguments, routerError } from '../errors.ts';
import { describeTest } from '../test-info.ts';
import { checkResult } from '../test-result.ts';
import type { RouteTest } from '../types.ts';

function checkTests(name: string, tests: readonly RouteTest[]): void {
  if (tests.length === 0) throw routerError(`${name}() needs at least one test.`);
  if (tests.some((test) => typeof test !== 'function')) {
    throw routerError(`${name}(): every test must be a function (file) => boolean.`);
  }
}

/** Matches when every test matches. Runs them in order and stops at the first that doesn't. */
export function and(...tests: readonly RouteTest[]): RouteTest {
  checkTests('and', tests);
  return describeTest(
    async (file, context) => {
      for (const test of tests) {
        if (!checkResult(await test(file, context), 'a test inside and()')) return false;
      }
      return true;
    },
    { kind: 'combine', tests },
  );
}

/** Matches when any test matches. Runs them in order and stops at the first that does. */
export function or(...tests: readonly RouteTest[]): RouteTest {
  checkTests('or', tests);
  return describeTest(
    async (file, context) => {
      for (const test of tests) {
        if (checkResult(await test(file, context), 'a test inside or()')) return true;
      }
      return false;
    },
    { kind: 'combine', tests },
  );
}

/** Matches when the test doesn't. */
export function not(test: RouteTest): RouteTest {
  checkTests('not', [test]);
  return describeTest(
    async (file, context) => !checkResult(await test(file, context), 'the test inside not()'),
    { kind: 'combine', tests: [test] },
  );
}

/**
 * Never matches. For a route that only takes what `fallback` sends it: name it in `fallback` and
 * give it `test: never()`.
 *
 * @example defineRoute({ name: 'private', test: never(), … }) // with fallback: 'private'
 */
export function never(...args: readonly never[]): RouteTest {
  checkNoArguments('never', args);
  return () => false;
}
