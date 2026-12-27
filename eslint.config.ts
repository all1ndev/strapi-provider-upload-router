import { createConfig } from 'eslint-config';

export default createConfig({
  tsconfigRootDir: import.meta.dirname,
  pureFiles: [
    'packages/strapi-provider-upload-router/src/{guards,metadata,test-info,test-result,types,upload-kind}.ts',
  ],
  ignores: [
    // What Strapi generates, and its scaffold's example files for customising the admin.
    'packages/playground/{build,.strapi,.tmp,.cache,types,public}/**',
    'packages/playground/src/admin/**',
    'coverage/**',
    // pnpm's hook file: CommonJS, outside every tsconfig.
    '.pnpmfile.cjs',
    // An empty `export {}` stub for TypeScript < 5.9 users, outside every tsconfig.
    'packages/strapi-provider-upload-router/ts-version-unsupported.d.ts',
  ],
});
