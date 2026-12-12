import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import type { Linter } from 'eslint';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export type Options = {
  /** Directory containing the root tsconfig, for typescript-eslint's project service. */
  readonly tsconfigRootDir: string;
  /** Extra global ignores (dist, coverage, …). */
  readonly ignores?: readonly string[];
};

/** The shared flat config: strict, type-aware, with Prettier last. */
export function createConfig(options: Options): Linter.Config[] {
  return defineConfig(
    { ignores: ['**/dist/**', '**/coverage/**', '**/.cache/**', ...(options.ignores ?? [])] },
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        parserOptions: {
          projectService: true,
          tsconfigRootDir: options.tsconfigRootDir,
        },
      },
      linterOptions: {
        reportUnusedDisableDirectives: 'error',
        reportUnusedInlineConfigs: 'error',
      },
      rules: {
        // `.ts` is the only form for relative imports; tsc rewrites them to `.js` in dist.
        'no-restricted-syntax': [
          'error',
          {
            selector:
              ':matches(ImportDeclaration, ExportAllDeclaration, ExportNamedDeclaration, ImportExpression) > Literal[value=/^\\.{1,2}\\/.*\\.(c|m)?js$/]',
            message: 'Use a .ts extension for relative imports (tsc rewrites it to .js).',
          },
        ],
        // ESM-only packages must not import runtime values from @strapi/*: the `import` condition
        // loads Strapi's broken ESM builds, a second copy beside the CommonJS one Strapi runs.
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['@strapi/*'],
                allowTypeImports: true,
                message:
                  "Load Strapi's runtime with require() in src/strapi.ts (createRequire); import only types from @strapi/*.",
              },
            ],
          },
        ],
        '@typescript-eslint/consistent-type-imports': 'error',
        '@typescript-eslint/consistent-type-exports': [
          'error',
          { fixMixedExportsWithInlineTypeSpecifier: true },
        ],
        '@typescript-eslint/no-import-type-side-effects': 'error',
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        '@typescript-eslint/switch-exhaustiveness-check': 'error',
        '@typescript-eslint/no-non-null-assertion': 'error',
        '@typescript-eslint/ban-ts-comment': [
          'error',
          { 'ts-expect-error': true, 'ts-ignore': true, 'ts-nocheck': true },
        ],
        '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
        // Same convention as tsc's noUnusedParameters: a leading underscore marks it unused.
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'all' },
        ],
        // Type-aware rules beyond strictTypeChecked.
        '@typescript-eslint/strict-boolean-expressions': [
          'error',
          {
            allowString: false,
            allowNumber: false,
            allowNullableObject: false,
            allowNullableBoolean: false,
            allowNullableString: false,
            allowNullableNumber: false,
            allowAny: false,
          },
        ],
        '@typescript-eslint/no-unsafe-type-assertion': 'error',
        '@typescript-eslint/prefer-readonly': 'error',
        '@typescript-eslint/require-array-sort-compare': ['error', { ignoreStringArrays: false }],
        '@typescript-eslint/no-unnecessary-qualifier': 'error',
        '@typescript-eslint/return-await': ['error', 'in-try-catch'],
        '@typescript-eslint/prefer-nullish-coalescing': 'error',
        '@typescript-eslint/naming-convention': [
          'error',
          { selector: 'typeLike', format: ['PascalCase'] },
        ],
        '@typescript-eslint/explicit-function-return-type': [
          'error',
          { allowExpressions: true, allowTypedFunctionExpressions: true },
        ],
        '@typescript-eslint/no-useless-empty-export': 'error',
        '@typescript-eslint/default-param-last': 'error',
        '@typescript-eslint/no-shadow': 'error',
        '@typescript-eslint/no-loop-func': 'error',
        '@typescript-eslint/consistent-return': 'error',
        '@typescript-eslint/no-unnecessary-parameter-property-assignment': 'error',
        eqeqeq: ['error', 'always'],
        'no-console': 'error',
        'no-param-reassign': 'error',
        'no-implicit-coercion': 'error',
        'prefer-const': 'error',
        'object-shorthand': 'error',
        'no-else-return': ['error', { allowElseIf: false }],
        'no-useless-rename': 'error',
        'no-useless-concat': 'error',
        'prefer-template': 'error',
      },
    },
    {
      // Strapi loads providers with a synchronous require(); Node refuses an ESM graph with
      // top-level await there (ERR_REQUIRE_ASYNC_MODULE).
      files: ['packages/*/src/**/*.ts'],
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector:
              ':matches(ImportDeclaration, ExportAllDeclaration, ExportNamedDeclaration, ImportExpression) > Literal[value=/^\\.{1,2}\\/.*\\.(c|m)?js$/]',
            message: 'Use a .ts extension for relative imports (tsc rewrites it to .js).',
          },
          {
            selector:
              'AwaitExpression:not(:function AwaitExpression), ForOfStatement[await=true]:not(:function ForOfStatement)',
            message:
              'No top-level await: Strapi require()s the provider, and require(esm) rejects it (ERR_REQUIRE_ASYNC_MODULE).',
          },
        ],
      },
    },
    {
      // Scripts report on stdout and cast the JSON they parse.
      files: ['scripts/**/*.ts'],
      rules: { 'no-console': 'off', '@typescript-eslint/no-unsafe-type-assertion': 'off' },
    },
    {
      // Tests build fake providers with empty methods, read methods off objects in assertions,
      // and capture `this` to check how init() is called.
      files: ['**/test/**/*.ts'],
      rules: {
        '@typescript-eslint/no-empty-function': 'off',
        '@typescript-eslint/unbound-method': 'off',
        '@typescript-eslint/no-this-alias': 'off',
        // Tests cast fakes and parsed values to the shapes under test, name route tests `test`
        // (shadowing Vitest's) and let helpers infer their return types.
        '@typescript-eslint/no-unsafe-type-assertion': 'off',
        '@typescript-eslint/no-shadow': ['error', { allow: ['test'] }],
        '@typescript-eslint/explicit-function-return-type': 'off',
      },
    },
    prettier,
  );
}
