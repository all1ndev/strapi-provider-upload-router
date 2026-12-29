import { describe, expect, test } from 'vitest';

import { scriptableMimeTypes, type ScriptableMimeTypesOptions } from '../src/index.ts';
import { pretend } from './helpers.ts';

describe('scriptableMimeTypes', () => {
  test('lists the types that run script, with SVG and generic XML only when asked', () => {
    const withSvg = scriptableMimeTypes({ svg: true });
    const withoutSvg = scriptableMimeTypes({ svg: false });
    expect(withSvg).toEqual([...withoutSvg, 'image/svg+xml', 'application/xml', 'text/xml']);
    for (const type of ['image/svg+xml', 'application/xml', 'text/xml']) {
      expect(withoutSvg).not.toContain(type);
    }
    for (const type of [
      'text/html',
      'application/xhtml+xml',
      'application/xslt+xml',
      'text/javascript',
      'application/javascript',
      'application/x-sh',
      'application/x-httpd-php',
    ]) {
      expect(withoutSvg).toContain(type);
    }
  });

  // packages/playground/tests/denied-types.test.ts runs Strapi's own MIME validation on these
  // lists, with the mime-types and file-type Strapi installs.

  test('entries are lowercase, unique, and without the wildcards Strapi turns into a regular expression', () => {
    const denied = scriptableMimeTypes({ svg: true });
    expect(new Set(denied).size).toBe(denied.length);
    for (const type of denied) {
      expect(type).toMatch(/^[a-z]+\/[a-z0-9.+-]+$/);
    }
  });

  test('returns a new array each call', () => {
    const first = scriptableMimeTypes({ svg: false });
    first.push('application/x-msdownload');
    expect(scriptableMimeTypes({ svg: false })).not.toContain('application/x-msdownload');
  });

  test('needs the SVG decision', () => {
    const message =
      'Upload router: scriptableMimeTypes() needs { svg: true } to include image/svg+xml, or { svg: false } to leave it out.';
    expect(() => scriptableMimeTypes(pretend<ScriptableMimeTypesOptions>(undefined))).toThrow(
      message,
    );
    expect(() => scriptableMimeTypes(pretend<ScriptableMimeTypesOptions>({}))).toThrow(message);
    expect(() => scriptableMimeTypes(pretend<ScriptableMimeTypesOptions>({ svg: 'yes' }))).toThrow(
      message,
    );
  });
});
