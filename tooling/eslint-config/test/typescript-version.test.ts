import { createRequire } from 'node:module';

import { expect, test } from 'vitest';

import { lintTypeScriptVersion } from '../index.ts';

const require = createRequire(import.meta.url);

test('typescript-eslint parses with TypeScript 6, not the TypeScript 7 used for the build', () => {
  expect(lintTypeScriptVersion).toMatch(/^6\./);

  // Follow the same resolution path the parser uses at lint time.
  const fromTsEslint = createRequire(require.resolve('typescript-eslint'));
  const fromParser = createRequire(fromTsEslint.resolve('@typescript-eslint/parser'));
  const fromEstree = createRequire(fromParser.resolve('@typescript-eslint/typescript-estree'));
  const parserTs = fromEstree('typescript') as { version: string };
  expect(parserTs.version).toBe(lintTypeScriptVersion);
});
