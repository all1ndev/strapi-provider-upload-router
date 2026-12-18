import path from 'node:path';

import { defineConfig } from 'vitest/config';

const root = import.meta.dirname;

export default defineConfig({
  cacheDir: path.join(root, '.cache/vitest'),
  test: {
    projects: [
      'packages/*/vitest.config.ts',
      'tooling/*/vitest.config.ts',
      'apps/*/vitest.config.ts',
    ],
    allowOnly: false,
    passWithNoTests: false,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    sequence: { shuffle: true },
    coverage: {
      provider: 'v8',
      reportsDirectory: path.join(root, 'coverage'),
      reporter: ['text', 'html', 'lcov', 'json-summary'],
      include: ['packages/strapi-provider-upload-router/src/**/*.ts'],
      exclude: ['packages/strapi-provider-upload-router/src/types.ts'],
      thresholds: {
        lines: 98,
        branches: 95,
        functions: 98,
        statements: 98,
      },
    },
  },
});
