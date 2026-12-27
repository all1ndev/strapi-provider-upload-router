import { Milliseconds } from '@branded-types/guards';

import { routerError } from './errors.ts';

type Entry = {
  promise: Promise<string>;
  expires: number;
  /** Set while a data-transfer format is waiting for its original to arrive. */
  waiter?: {
    readonly resolve: (route: Promise<string>) => void;
    readonly timer: NodeJS.Timeout;
  };
};

/** How long a data-transfer format waits for its original to be routed. */
export const FORMAT_WAIT_MS: Milliseconds = Milliseconds(60_000);

/**
 * Keeps a stored promise's rejection from surfacing as an unhandled rejection: it may never be
 * awaited (an original without formats). Callers that await it still see the error.
 */
function swallow(promise: Promise<unknown>): void {
  promise.catch(() => undefined);
}

/**
 * Remembers which route each original went to, by hash, so its image formats (uploaded as separate
 * calls, with hashes `${formatKey}_${originalHash}`) follow it without running the tests.
 */
export class FormatRoutes {
  readonly #entries = new Map<string, Entry>();
  readonly #ttlMs: number;
  readonly #now: () => number;

  constructor(ttlMs: number, now: () => number = Date.now) {
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  /** Records the (possibly still pending) route of an original. Call it synchronously. */
  remember(originalHash: string, route: Promise<string>): void {
    this.#sweep();
    swallow(route);
    const existing = this.#entries.get(originalHash);
    if (existing?.waiter !== undefined) {
      clearTimeout(existing.waiter.timer);
      existing.waiter.resolve(route);
    }
    this.#entries.set(originalHash, { promise: route, expires: this.#now() + this.#ttlMs });
  }

  /**
   * Finds the original of a format from its hash, trying every `_`-separated prefix as the format
   * key (breakpoint keys may contain `_`). `undefined` when no known original matches.
   */
  findByFormatHash(formatHash: string): Promise<string> | undefined {
    this.#sweep();
    for (
      let index = formatHash.indexOf('_');
      index !== -1;
      index = formatHash.indexOf('_', index + 1)
    ) {
      const entry = this.#entries.get(formatHash.slice(index + 1));
      if (entry !== undefined && entry.waiter === undefined) return entry.promise;
    }
    return undefined;
  }

  /**
   * The route of the original with this hash, waiting up to {@link FORMAT_WAIT_MS} for it to be
   * routed (data-transfer restores files in no guaranteed order).
   */
  waitFor(originalHash: string, formatName: string): Promise<string> {
    this.#sweep();
    const existing = this.#entries.get(originalHash);
    if (existing !== undefined) return existing.promise;

    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const timer = setTimeout(() => {
      this.#entries.delete(originalHash);
      reject(
        routerError(
          `could not route the image format "${formatName}": its original (hash "${originalHash}") was not uploaded within ${String(FORMAT_WAIT_MS / 1000)}s.`,
        ),
      );
    }, FORMAT_WAIT_MS);
    timer.unref();
    swallow(promise);
    this.#entries.set(originalHash, {
      promise,
      expires: this.#now() + this.#ttlMs + FORMAT_WAIT_MS,
      waiter: { resolve, timer },
    });
    return promise;
  }

  get size(): number {
    return this.#entries.size;
  }

  #sweep(): void {
    const now = this.#now();
    for (const [hash, entry] of this.#entries) {
      if (entry.expires <= now && entry.waiter === undefined) this.#entries.delete(hash);
    }
  }
}
