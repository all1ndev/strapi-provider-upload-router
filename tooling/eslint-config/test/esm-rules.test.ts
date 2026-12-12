import path from 'node:path';

import { ESLint } from 'eslint';
import { beforeAll, describe, expect, test } from 'vitest';

import { createConfig } from '../index.ts';

const root = path.resolve(import.meta.dirname, '../../..');
/** A real source file, so the project service type-checks the text as part of the router. */
const srcFile = path.join(root, 'packages/strapi-provider-upload-router/src/strapi.ts');

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: createConfig({ tsconfigRootDir: root }),
});

async function ruleIds(code: string): Promise<readonly (string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath: srcFile });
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
});
