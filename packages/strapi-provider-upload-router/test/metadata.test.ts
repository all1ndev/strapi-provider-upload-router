import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import { readRouterMetadata } from '../src/index.ts';
import { routerProviderMetadata } from '../src/metadata.ts';

/**
 * `provider_metadata` as written to users' databases. These files are never regenerated from the
 * code: a fixture that stops passing means stored rows would stop being read.
 */
const directory = path.join(import.meta.dirname, 'fixtures/metadata-v1');
const fixtures = readdirSync(directory).filter((name) => name.endsWith('.json'));

describe('stored router metadata, version 1', () => {
  test('the fixtures are there', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(10);
  });

  test.each(fixtures)('%s reads as recorded', (name) => {
    const { stored, read } = JSON.parse(readFileSync(path.join(directory, name), 'utf8')) as {
      stored: never;
      read: unknown;
    };
    expect(readRouterMetadata({ hash: 'fixture', provider_metadata: stored }) ?? null).toEqual(
      read,
    );
  });

  test('an upload writes exactly this shape', () => {
    expect(routerProviderMetadata('private', { bucket: 'b', key: 'a.png' })).toMatchInlineSnapshot(`
      {
        "router": {
          "primary": "private",
          "targets": {
            "private": {
              "provider_metadata": {
                "bucket": "b",
                "key": "a.png",
              },
            },
          },
          "v": 1,
        },
      }
    `);
    expect(routerProviderMetadata('public', undefined)).toMatchInlineSnapshot(`
      {
        "router": {
          "primary": "public",
          "targets": {
            "public": {
              "provider_metadata": null,
            },
          },
          "v": 1,
        },
      }
    `);
  });

  test('what is written reads back', () => {
    const written = routerProviderMetadata('private', { key: 'a' });
    expect(readRouterMetadata({ hash: 'x', provider_metadata: written })).toEqual(written.router);
  });
});
