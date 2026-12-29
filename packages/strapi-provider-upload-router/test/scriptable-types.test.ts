import { describe, expect, test } from 'vitest';

import { scriptableMimeTypes, type ScriptableMimeTypesOptions } from '../src/index.ts';
import { pretend } from './helpers.ts';

describe('scriptableMimeTypes', () => {
  test('lists the types that run script, with SVG only when asked', () => {
    const withSvg = scriptableMimeTypes({ svg: true });
    const withoutSvg = scriptableMimeTypes({ svg: false });
    expect(withSvg).toEqual([...withoutSvg, 'image/svg+xml']);
    expect(withoutSvg).not.toContain('image/svg+xml');
    for (const type of [
      'text/html',
      'application/xhtml+xml',
      'application/xml',
      'text/xml',
      'text/javascript',
      'application/javascript',
      'application/x-sh',
      'application/x-httpd-php',
    ]) {
      expect(withoutSvg).toContain(type);
    }
  });

  // The extension types are what mime-types 2.1.35 (the version @strapi/upload 5.68.0 uses)
  // gives .html, .htm, .shtml, .xhtml, .xht, .xml, .xsl, .xsd, .xslt, .rdf, .mathml, .js, .mjs,
  // .cjs, .es, .jsx, .swf, .htc, .sh, .csh, .php, .pl and .svg.
  test('covers the type Strapi gives each risky file extension', () => {
    const denied = scriptableMimeTypes({ svg: true });
    for (const type of [
      'text/html',
      'application/xhtml+xml',
      'application/xml',
      'application/xslt+xml',
      'application/rdf+xml',
      'application/mathml+xml',
      'application/javascript',
      'application/node',
      'application/ecmascript',
      'text/jsx',
      'application/x-shockwave-flash',
      'text/x-component',
      'application/x-sh',
      'application/x-csh',
      'application/x-httpd-php',
      'application/x-perl',
      'image/svg+xml',
    ]) {
      expect(denied).toContain(type);
    }
  });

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
