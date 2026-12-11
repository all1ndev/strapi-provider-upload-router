import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import type { Linter } from 'eslint';
import { defineConfig } from 'eslint/config';
import ts from 'typescript';
import tseslint from 'typescript-eslint';

/**
 * The TypeScript version typescript-eslint parses with. It must be 6.x (typescript-eslint 8.74
 * supports `typescript >=4.8.4 <6.1.0`); the build uses TypeScript 7. A test checks this.
 */
export const lintTypeScriptVersion: string = ts.version;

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
        '@typescript-eslint/consistent-type-imports': 'error',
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
        eqeqeq: ['error', 'always'],
      },
    },
    {
      // Tests build fake providers with empty methods, read methods off objects in assertions,
      // and capture `this` to check how init() is called.
      files: ['**/test/**/*.ts'],
      rules: {
        '@typescript-eslint/no-empty-function': 'off',
        '@typescript-eslint/unbound-method': 'off',
        '@typescript-eslint/no-this-alias': 'off',
      },
    },
    prettier,
  );
}
