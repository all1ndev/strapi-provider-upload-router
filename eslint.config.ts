import { createConfig } from 'eslint-config';

export default createConfig({
  tsconfigRootDir: import.meta.dirname,
  ignores: [
    'apps/playground/**',
    'coverage/**',
    // An empty `export {}` stub for TypeScript < 5.0 users, outside every tsconfig.
    'packages/strapi-provider-upload-router/ts-version-unsupported.d.ts',
  ],
});
