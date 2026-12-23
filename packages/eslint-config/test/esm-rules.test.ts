import path from 'node:path';

import { ESLint } from 'eslint';
import { beforeAll, describe, expect, test } from 'vitest';

import { createConfig } from '../index.ts';

const root = path.resolve(import.meta.dirname, '../../..');
/** Real source files, so the project service type-checks the text as part of the router. */
const srcFile = path.join(root, 'packages/strapi-provider-upload-router/src/errors.ts');
const strapiFile = path.join(root, 'packages/strapi-provider-upload-router/src/strapi/runtime.ts');
const pureFile = path.join(root, 'packages/strapi-provider-upload-router/src/metadata.ts');
const pureFiles = ['packages/strapi-provider-upload-router/src/metadata.ts'];
/** A real file outside the packages' sources. */
const scriptFile = path.join(root, 'scripts/consistency.ts');

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: createConfig({ tsconfigRootDir: root, pureFiles }),
});

async function ruleIds(code: string, filePath = srcFile): Promise<readonly (string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return result?.messages.map((message) => message.ruleId) ?? [];
}

describe('ESM-only rules', () => {
  // The first lint builds the TypeScript program for the whole router (several seconds cold in CI).
  beforeAll(async () => {
    await ruleIds('export {};\n');
  }, 60_000);

  test('a runtime import from @strapi/* is an error', async () => {
    expect(
      await ruleIds("import { errors } from '@strapi/utils';\nexport const e = errors;\n"),
    ).toContain('@typescript-eslint/no-restricted-imports');
  });

  test('a type-only import from @strapi/* is allowed', async () => {
    expect(
      await ruleIds("import type { Core } from '@strapi/types';\nexport type S = Core.Strapi;\n"),
    ).not.toContain('@typescript-eslint/no-restricted-imports');
  });

  test('top-level await in package sources is an error', async () => {
    expect(await ruleIds('export const value: number = await Promise.resolve(1);\n')).toContain(
      'no-restricted-syntax',
    );
  });

  test('await inside a function is allowed', async () => {
    expect(
      await ruleIds(
        'export async function value(): Promise<number> {\n  return await Promise.resolve(1);\n}\n',
      ),
    ).not.toContain('no-restricted-syntax');
  });

  test('a .js relative specifier is an error in package sources', async () => {
    expect(await ruleIds("export { init } from './index.js';\n")).toContain('no-restricted-syntax');
  });

  test('a .js relative specifier is an error outside package sources too', async () => {
    expect(await ruleIds("export { init } from './index.js';\n", scriptFile)).toContain(
      'no-restricted-syntax',
    );
  });
});

describe('Strapi runtime access is confined to src/strapi/', () => {
  const readsGlobal =
    'export const a: unknown = (globalThis as { strapi?: unknown }).strapi;\nexport const b: unknown = strapi;\n';
  const requires =
    "import { createRequire } from 'node:module';\nexport const load: NodeJS.Require = createRequire(import.meta.url);\n";

  test('reading the global strapi is an error in package sources', async () => {
    const ids = await ruleIds(readsGlobal);
    expect(ids).toContain('no-restricted-syntax');
    expect(ids).toContain('no-restricted-globals');
  });

  test('createRequire is an error in package sources', async () => {
    expect(await ruleIds(requires)).toContain('@typescript-eslint/no-restricted-imports');
  });

  test('console is an error in package sources', async () => {
    expect(await ruleIds("console.info('x');\nexport {};\n")).toContain('no-console');
  });

  test('src/strapi/ may do all three, but still not import the Strapi runtime', async () => {
    const ids = await ruleIds(
      `${requires}${readsGlobal}console.info('x');\nimport { errors } from '@strapi/utils';\nexport const e = errors;\n`,
      strapiFile,
    );
    expect(ids).not.toContain('no-restricted-syntax');
    expect(ids).not.toContain('no-restricted-globals');
    expect(ids).not.toContain('no-console');
    expect(ids).toEqual(expect.arrayContaining(['@typescript-eslint/no-restricted-imports']));
    expect(ids.filter((id) => id === '@typescript-eslint/no-restricted-imports')).toHaveLength(1);
  });
});

describe('pure modules', () => {
  test.each([
    "import { log } from './strapi/runtime.ts';\nexport const l = log;\n",
    "import { routerError } from './errors.ts';\nexport const e = routerError;\n",
  ])('may not load the Strapi runtime: %s', async (code) => {
    expect(await ruleIds(code, pureFile)).toContain('@typescript-eslint/no-restricted-imports');
  });

  test('may import other pure modules and types', async () => {
    expect(
      await ruleIds(
        "import { isRecord } from './guards.ts';\nimport type { RouterFile } from './types.ts';\nexport const f = (x: RouterFile): boolean => isRecord(x);\n",
        pureFile,
      ),
    ).not.toContain('@typescript-eslint/no-restricted-imports');
  });
});

describe('comments in package sources', () => {
  test.each([
    ['a line comment', '// the new file takes the old key, so delete first\nexport {};\n'],
    ['a plain block comment', '/* explains nothing a name could not */\nexport {};\n'],
  ])('%s is an error', async (_name, code) => {
    expect(await ruleIds(code)).toContain('local/comment-policy');
  });

  test.each([
    ['JSDoc', '/** Deletes first: the new file takes the old key. */\nexport const a = 1;\n'],
    ['a link', '// Options go third: https://github.com/strapi/strapi/pull/28105\nexport {};\n'],
    [
      'a directive',
      '// eslint-disable-next-line no-console -- outside Strapi there is no logger\nconsole.info(1);\nexport {};\n',
    ],
  ])('%s is allowed', async (_name, code) => {
    expect(await ruleIds(code, strapiFile)).not.toContain('local/comment-policy');
  });
});
