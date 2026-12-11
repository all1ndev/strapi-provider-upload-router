import { createRequire } from 'node:module';

import { describe, expect, test } from 'vitest';

const require = createRequire(import.meta.url);

/** These load the *built* package by name, like Strapi does; `pnpm test` runs `tsc -b` first. */
describe('loading the built package', () => {
  test('require() returns a module with init, like Strapi reads it', () => {
    const loaded = require('@all1ndev/strapi-provider-upload-router') as unknown;
    expect(loaded).toHaveProperty('init', expect.any(Function) as unknown);
    expect(loaded).toHaveProperty('default.init');
  });

  test('import() returns the same exports', async () => {
    const loaded = (await import('@all1ndev/strapi-provider-upload-router')) as unknown;
    expect(loaded).toHaveProperty('init', expect.any(Function) as unknown);
    expect(loaded).toHaveProperty('default.init', expect.any(Function) as unknown);
  });
});
