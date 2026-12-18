import type { Core } from '@strapi/types';

import type { RouteTestContext } from './types.ts';

/** Contexts of route tests re-run on stored files, long after the upload request ended. */
const replays = new WeakSet<object>();

/** Errors thrown by helpers that can't answer for a stored file. */
const unanswerable = new WeakSet<object>();

/** The context for re-running route tests on stored files. */
export function replayContext(strapi: Core.Strapi): RouteTestContext {
  const context: RouteTestContext = Object.freeze({ strapi });
  replays.add(context);
  return context;
}

/**
 * Throws when `context` re-runs tests on a stored file: `helper` reads what only the upload
 * request had (who uploaded, the entry it was attached to), so its answer now would be a guess.
 */
export function failOnReplay(context: RouteTestContext, helper: string): void {
  if (!replays.has(context)) return;
  const error = new Error(`${helper} reads the upload request, which a stored file no longer has.`);
  unanswerable.add(error);
  throw error;
}

/** Whether `error` came from {@link failOnReplay}. */
export function isUnanswerable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && unanswerable.has(error);
}
