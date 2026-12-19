import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import type { ESLint, Linter, Rule } from 'eslint';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export type Options = {
  /** Directory containing the root tsconfig, for typescript-eslint's project service. */
  readonly tsconfigRootDir: string;
  /** Extra global ignores (dist, coverage, …). */
  readonly ignores?: readonly string[];
  /**
   * Package sources that must not load Strapi's runtime at all, even through `errors.ts`, so they
   * stay usable and testable without Strapi installed.
   */
  readonly pureFiles?: readonly string[];
};

const noJsSpecifier = {
  selector:
    ':matches(ImportDeclaration, ExportAllDeclaration, ExportNamedDeclaration, ImportExpression) > Literal[value=/^\\.{1,2}\\/.*\\.(c|m)?js$/]',
  message: 'Use a .ts extension for relative imports (tsc rewrites it to .js).',
};

const noTopLevelAwait = {
  selector:
    'AwaitExpression:not(:function AwaitExpression), ForOfStatement[await=true]:not(:function ForOfStatement)',
  message:
    'No top-level await: Strapi require()s the provider, and require(esm) rejects it (ERR_REQUIRE_ASYNC_MODULE).',
};

const noStrapiGlobalProperty = {
  selector:
    "MemberExpression[property.name='strapi'][object.name=/^(globalThis|global)$/], MemberExpression[property.name='strapi'][object.type='TSAsExpression'][object.expression.name=/^(globalThis|global)$/]",
  message: 'Read the running Strapi instance through currentStrapi() in src/strapi/runtime.ts.',
};

const noStrapiRuntimeImport = {
  group: ['@strapi/*'],
  allowTypeImports: true,
  message:
    "Strapi's ESM builds are broken and a second copy beside the CommonJS one Strapi runs: load its runtime with require() in src/strapi/runtime.ts (createRequire); import only types from @strapi/*.",
};

/** Comments a package's sources may hold besides JSDoc: tool directives. */
const DIRECTIVE = /^\s*(eslint[\s-]|@ts-|v8 ignore|c8 ignore|istanbul ignore|prettier-ignore)/;

/**
 * Package sources keep knowledge in types, tests and names, not in comments that drift. A comment
 * there is a JSDoc block (on the declaration it documents), a link to where the knowledge lives
 * (`https://…`, such as an upstream issue or the Strapi source it follows), or a tool directive.
 */
const commentPolicy: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      prose:
        'Package sources take JSDoc, a link (https://…) or a directive as comments. Put a rule in a type, a test or a name, and an explanation in the JSDoc of what it explains.',
    },
  },
  create(context) {
    return {
      Program(): void {
        for (const comment of context.sourceCode.getAllComments()) {
          const isJsDoc = comment.type === 'Block' && comment.value.startsWith('*');
          if (isJsDoc || /https?:\/\//.test(comment.value) || DIRECTIVE.test(comment.value)) {
            continue;
          }
          const { loc } = comment;
          if (loc !== undefined && loc !== null) context.report({ loc, messageId: 'prose' });
        }
      },
    };
  },
};

const localPlugin: ESLint.Plugin = { rules: { 'comment-policy': commentPolicy } };

/** Keeps the given package sources from loading Strapi's runtime, even through another module. */
function pureModuleRules(files: readonly string[]): Linter.Config[] {
  if (files.length === 0) return [];
  return [
    {
      files: [...files],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            paths: [{ name: 'node:module', message: 'A pure module loads nothing at runtime.' }],
            patterns: [
              noStrapiRuntimeImport,
              {
                group: ['**/strapi/*', '**/errors.ts', '**/child.ts', '**/router.ts'],
                message:
                  "A pure module must not load Strapi's runtime, even through another module: keep it usable without Strapi installed.",
              },
            ],
          },
        ],
      },
    },
  ];
}

/** The Strapi app; every other workspace package is a library. */
const app = 'packages/playground';
/** Libraries the app must import by name, never by their sources. */
const libraries = ['strapi-provider-upload-router', 'test-provider-fs'];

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
        'no-restricted-syntax': ['error', noJsSpecifier],
        '@typescript-eslint/no-restricted-imports': [
          'error',
          { patterns: [noStrapiRuntimeImport] },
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
      files: ['packages/*/src/**/*.ts'],
      ignores: [`${app}/**`],
      plugins: { local: localPlugin },
      rules: {
        'local/comment-policy': 'error',
        'no-restricted-syntax': ['error', noJsSpecifier, noTopLevelAwait, noStrapiGlobalProperty],
        'no-restricted-globals': [
          'error',
          {
            name: 'strapi',
            message:
              'Read the running Strapi instance through currentStrapi() in src/strapi/runtime.ts.',
          },
        ],
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'node:module',
                message: 'Only src/strapi/ loads CommonJS modules (createRequire).',
              },
            ],
            patterns: [noStrapiRuntimeImport],
          },
        ],
      },
    },
    {
      // The one place that touches the running Strapi: its instance, logger, request and database.
      files: ['packages/*/src/strapi/**/*.ts'],
      ignores: [`${app}/**`],
      rules: {
        'no-restricted-syntax': ['error', noJsSpecifier, noTopLevelAwait],
        'no-restricted-globals': 'off',
        '@typescript-eslint/no-restricted-imports': [
          'error',
          { patterns: [noStrapiRuntimeImport] },
        ],
        'no-console': 'off',
      },
    },
    ...pureModuleRules(options.pureFiles ?? []),
    {
      // Scripts report on stdout and cast the JSON they parse.
      files: ['scripts/**/*.ts'],
      rules: { 'no-console': 'off', '@typescript-eslint/no-unsafe-type-assertion': 'off' },
    },
    {
      // A Strapi app is CommonJS and imports Strapi like any app; what it must not do is reach
      // into a workspace package's sources instead of the package.
      files: [`${app}/**/*.{ts,mts}`],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: libraries.flatMap((name) => [`**/${name}/src`, `**/${name}/src/**`]),
                message: 'Import the package by its name, as an app that installed it would.',
              },
            ],
          },
        ],
      },
    },
    {
      // Strapi's generated config asserts the env values it requires (`env('X')!`).
      files: [`${app}/config/**/*.ts`],
      rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
    },
    {
      // End-to-end scripts report on stdout and read the untyped JSON of Strapi's HTTP APIs.
      files: [`${app}/scripts/**/*.mts`],
      rules: {
        'no-console': 'off',
        '@typescript-eslint/no-explicit-any': 'off',
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/no-unsafe-type-assertion': 'off',
        '@typescript-eslint/restrict-template-expressions': 'off',
        '@typescript-eslint/strict-boolean-expressions': 'off',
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
