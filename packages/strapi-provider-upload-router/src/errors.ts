import { strapiUtils } from './strapi/runtime.ts';
import type { RouterErrorEvent } from './types.ts';

const { errors } = strapiUtils;

/** Errors the router made itself, whose message may name routes or carry a test's error. */
const routerErrors = new WeakSet<object>();

/**
 * An error Strapi shows in the admin with its message (status 400). Plain `Error`s become a
 * generic "Internal Server Error".
 */
export function routerError(message: string): Error {
  const error = new errors.ApplicationError(`Upload router: ${message}`);
  routerErrors.add(error);
  return error;
}

/** Whether `error` came from {@link routerError}. */
export function isRouterError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && routerErrors.has(error);
}

const NOT_UPLOADED =
  'Upload router: this file could not be uploaded. The server log has the details.';
const NOT_PROCESSED =
  'Upload router: this file could not be processed. The server log has the details.';
const PUBLIC_MESSAGES: Readonly<Record<RouterErrorEvent['action'], string>> = {
  upload: NOT_UPLOADED,
  replace: NOT_UPLOADED,
  checkFileSize: NOT_UPLOADED,
  delete: NOT_PROCESSED,
  getSignedUrl: NOT_PROCESSED,
};

/**
 * What a Content API client sees instead of a router error: the details stay in the server log
 * and `onError`, since they name routes and can carry a route test's own error.
 */
export function publicRouterError(action: RouterErrorEvent['action']): Error {
  return new errors.ApplicationError(PUBLIC_MESSAGES[action]);
}

/** The error Strapi's default size check throws (status 413). */
export function payloadTooLargeError(message: string, details: Record<string, unknown>): Error {
  return new errors.PayloadTooLargeError(message, details);
}

/** A short, safe description of a thrown value for an error message. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Throws unless a helper that takes no arguments got none. Catches `test: fromAdmin` (the factory
 * itself, which Strapi would call with the file), which would silently never match.
 */
export function checkNoArguments(name: string, args: readonly unknown[]): void {
  if (args.length > 0) {
    throw routerError(`${name}() takes no arguments; write test: ${name}(), with the parentheses.`);
  }
}
