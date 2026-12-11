import { afterEach, describe, expect, test, vi } from 'vitest';

import { FORMAT_WAIT_MS, FormatRoutes } from '../src/format-routes.ts';

describe('FormatRoutes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('finds an original by every _-split suffix of a format hash', async () => {
    const routes = new FormatRoutes(1000);
    routes.remember('cat_abc', Promise.resolve('private'));
    await expect(routes.findByFormatHash('thumbnail_cat_abc')).resolves.toBe('private');
    await expect(routes.findByFormatHash('x_large_cat_abc')).resolves.toBe('private');
    expect(routes.findByFormatHash('cat_abc')).toBeUndefined();
    expect(routes.findByFormatHash('nounderscore')).toBeUndefined();
  });

  test('entries expire after the TTL', () => {
    let now = 0;
    const routes = new FormatRoutes(1000, () => now);
    routes.remember('a_1', Promise.resolve('r'));
    now = 999;
    expect(routes.findByFormatHash('thumbnail_a_1')).toBeDefined();
    now = 1000;
    expect(routes.findByFormatHash('thumbnail_a_1')).toBeUndefined();
    expect(routes.size).toBe(0);
  });

  test('a rejected route does not cause an unhandled rejection', async () => {
    const routes = new FormatRoutes(1000);
    routes.remember('a_1', Promise.reject(new Error('no route')));
    await expect(routes.findByFormatHash('small_a_1')).rejects.toThrow('no route');
  });

  test('waitFor resolves when the original arrives later', async () => {
    const routes = new FormatRoutes(1000);
    const waiting = routes.waitFor('main_1', 'thumbnail_main.png');
    // A pending waiter is not a known original for findByFormatHash.
    expect(routes.findByFormatHash('thumbnail_main_1')).toBeUndefined();
    // A second waiter shares the first.
    expect(routes.waitFor('main_1', 'small_main.png')).toBe(waiting);
    routes.remember('main_1', Promise.resolve('public'));
    await expect(waiting).resolves.toBe('public');
    await expect(routes.waitFor('main_1', 'x')).resolves.toBe('public');
  });

  test('waitFor times out with a clear error', async () => {
    vi.useFakeTimers();
    const routes = new FormatRoutes(1000);
    const waiting = routes.waitFor('main_2', 'thumbnail_main.png');
    vi.advanceTimersByTime(FORMAT_WAIT_MS);
    await expect(waiting).rejects.toThrow(
      'Upload router: could not route the image format "thumbnail_main.png": its original (hash "main_2") was not uploaded within 60s.',
    );
    expect(routes.size).toBe(0);
  });

  test('pending waiters survive the sweep', () => {
    let now = 0;
    const routes = new FormatRoutes(10, () => now);
    void routes.waitFor('w_1', 'f').catch(() => undefined);
    now = 10_000_000;
    routes.remember('other_1', Promise.resolve('r'));
    expect(routes.size).toBe(2);
  });
});
