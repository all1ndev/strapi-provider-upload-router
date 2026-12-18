/** How a value a route test returned reads in an error message. */
function describeResult(result: unknown): string {
  if (typeof result === 'string') return `${JSON.stringify(result)} (a string)`;
  if (Array.isArray(result)) return 'an array';
  if (typeof result === 'function') return 'a function';
  if (typeof result === 'object' && result !== null) return 'an object';
  return String(result);
}

/**
 * A route test's result, which must be `true` or `false` (TypeScript checks this; JavaScript
 * configs don't). Anything else is a bug in the config, so it fails the upload instead of counting
 * as a miss, which `not()` would turn into a match.
 *
 * The error carries no "Upload router:" prefix: the router reports it as the test's own error.
 */
export function checkResult(result: unknown, subject: string): boolean {
  if (typeof result === 'boolean') return result;
  throw new TypeError(`${subject} must return true or false, not ${describeResult(result)}.`);
}
