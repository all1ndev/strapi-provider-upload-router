import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import * as api from '../src/index.ts';

const readme = readFileSync(path.join(import.meta.dirname, '../README.md'), 'utf8');

/** Exports users never call by name: Strapi calls `init`, and `default` only mirrors it. */
const UNDOCUMENTED = new Set(['default', 'init']);

describe('README', () => {
  test.each(Object.keys(api).filter((name) => !UNDOCUMENTED.has(name)))(
    'documents the export %s',
    (name) => {
      expect(readme).toMatch(new RegExp(`\`${name}\\(`));
    },
  );

  test('names only exports that exist', () => {
    const named = [...readme.matchAll(/^\| `([a-zA-Z]+)\(/gm)].map((match) => match[1]);
    expect(named.length).toBeGreaterThan(10);
    for (const name of named) expect(Object.keys(api)).toContain(name);
  });
});
