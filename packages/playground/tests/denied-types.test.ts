// scriptableMimeTypes() against Strapi's own upload checks: validateFile() from the installed
// @strapi/upload, with the mime-types and file-type it resolves, on real file contents. The
// helper's list is only as good as the types Strapi compares, so they are checked here, not
// copied by hand.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { scriptableMimeTypes } from '@all1ndev/strapi-provider-upload-router';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const appRequire = createRequire(path.join(__dirname, '../package.json'));
const strapiRequire = createRequire(appRequire.resolve('@strapi/strapi/package.json'));
const uploadPackage = strapiRequire.resolve('@strapi/upload/package.json');
const uploadRequire = createRequire(uploadPackage);

type Validation = { readonly isValid: boolean };
type UploadedFile = { originalFilename: string; mimetype: string; filepath: string };
type MimeValidation = {
  validateFile: (
    file: UploadedFile,
    config: { readonly deniedTypes: readonly string[] },
    strapi: unknown,
  ) => Promise<Validation>;
};
// Not in @strapi/upload's exports: loaded by path, like Strapi's own server code loads it.
// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- require() returns any; the shape is @strapi/upload 5.68.0's utils/mime-validation.ts
const { validateFile } = uploadRequire(
  path.join(path.dirname(uploadPackage), 'dist/server/utils/mime-validation.js'),
) as MimeValidation;
// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- require() returns any; mime-types' lookup()
const mimeTypes = uploadRequire('mime-types') as { lookup: (ext: string) => string | false };

const quietStrapi = { log: { warn: (): void => undefined } };
let directory = '';
beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'denied-types-'));
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

/** Whether Strapi accepts `content` uploaded as `name`, declared as `mimetype`. */
async function accepts(
  svg: boolean,
  name: string,
  mimetype: string,
  content: string,
): Promise<boolean> {
  const filepath = path.join(directory, name);
  await writeFile(filepath, content);
  const result = await validateFile(
    { originalFilename: name, mimetype, filepath },
    { deniedTypes: scriptableMimeTypes({ svg }) },
    quietStrapi,
  );
  return result.isValid;
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>';
const PROLOG = '<?xml version="1.0" encoding="UTF-8"?>\n';

describe("scriptableMimeTypes() in Strapi's upload checks", () => {
  test('{ svg: false } accepts SVGs, with or without an XML declaration', async () => {
    expect(await accepts(false, 'logo.svg', 'image/svg+xml', SVG)).toBe(true);
    expect(await accepts(false, 'logo-prolog.svg', 'image/svg+xml', PROLOG + SVG)).toBe(true);
  });

  test('{ svg: true } refuses them', async () => {
    expect(await accepts(true, 'logo.svg', 'image/svg+xml', SVG)).toBe(false);
    expect(await accepts(true, 'logo-prolog.svg', 'image/svg+xml', PROLOG + SVG)).toBe(false);
    expect(await accepts(true, 'feed.xml', 'application/xml', `${PROLOG}<feed/>`)).toBe(false);
  });

  test('pages and scripts are refused either way, however they are declared', async () => {
    for (const svg of [true, false]) {
      expect(await accepts(svg, 'page.html', 'text/html', '<script>1</script>')).toBe(false);
      expect(await accepts(svg, 'page.html', 'application/octet-stream', '<p>')).toBe(false);
      expect(await accepts(svg, 'notes.txt', 'text/html', '<script>1</script>')).toBe(false);
      expect(await accepts(svg, 'app.js', 'text/plain', 'alert(1)')).toBe(false);
      expect(
        await accepts(
          svg,
          'page.xhtml',
          'application/xhtml+xml',
          '<html xmlns="http://www.w3.org/1999/xhtml"/>',
        ),
      ).toBe(false);
      expect(await accepts(svg, 'run.sh', 'application/octet-stream', 'echo 1')).toBe(false);
      expect(await accepts(svg, 'index.php', 'application/octet-stream', '<?php 1;')).toBe(false);
    }
    expect(await accepts(false, 'notes.txt', 'text/plain', 'hello')).toBe(true);
  });

  test('a declared type with parameters, or an unlisted +xml type, is refused too', async () => {
    const xhtml = '<html xmlns="http://www.w3.org/1999/xhtml"><script>1</script></html>';
    for (const svg of [true, false]) {
      // An extension Strapi has no type for: only the declared type is left to check.
      expect(await accepts(svg, 'page.foo', 'text/html; charset=utf-8', '<p>')).toBe(false);
      expect(await accepts(svg, 'page.foo', 'text/html;charset=utf-8', '<p>')).toBe(false);
      expect(await accepts(svg, 'page', 'TEXT/HTML; charset=utf-8', '<p>')).toBe(false);
      expect(await accepts(svg, 'app.foo', 'text/javascript; charset=utf-8', '1')).toBe(false);
      expect(await accepts(svg, 'page.foo', 'application/x-foo+xml', xhtml)).toBe(false);
      expect(await accepts(svg, 'page.foo', 'application/xhtml+xml; q=1', xhtml)).toBe(false);
      // A browser reads these as text/html too: whitespace before parameters, or a list.
      expect(await accepts(svg, 'page.foo', 'text/html\t;charset=utf-8', '<p>')).toBe(false);
      expect(await accepts(svg, 'page.foo', 'text/html,', '<p>')).toBe(false);
      // Browsers render a +xml type under any top-level type as XML.
      expect(await accepts(svg, 'page.foo', 'image/x-foo+xml', xhtml)).toBe(false);
      expect(await accepts(svg, 'page.foo', 'model/x-foo+xml', xhtml)).toBe(false);
    }
    // The +xml catch-all refuses XML data formats as well, through the extension's type too.
    expect(await accepts(false, 'track.gpx', 'application/octet-stream', '<gpx/>')).toBe(false);
    expect(await accepts(false, 'logo.svg', 'image/svg+xml; charset=utf-8', SVG)).toBe(true);
    expect(await accepts(false, 'logo.foo', 'image/svg+xml', SVG)).toBe(true);
    expect(await accepts(false, 'notes.foo', 'text/plain; charset=utf-8', 'hello')).toBe(true);
  });

  test("covers the type Strapi's mime-types gives each risky extension", () => {
    const denied = scriptableMimeTypes({ svg: true });
    for (const ext of [
      'html',
      'htm',
      'shtml',
      'xhtml',
      'xht',
      'xml',
      'xsl',
      'xsd',
      'xslt',
      'rdf',
      'mathml',
      'js',
      'mjs',
      'cjs',
      'es',
      'jsx',
      'swf',
      'htc',
      'xbap',
      'sh',
      'csh',
      'php',
      'pl',
      'svg',
      'svgz',
    ]) {
      expect(denied, `.${ext}`).toContain(mimeTypes.lookup(ext));
    }
  });

  test('risky extensions mime-types has no type for are left to the declared and detected types', () => {
    // If a mime-types update gives one of these a type, the list must be checked for it.
    for (const ext of [
      'hta',
      'vbs',
      'vbe',
      'wsf',
      'jse',
      'py',
      'pyc',
      'phtml',
      'pht',
      'php3',
      'php4',
      'php5',
      'bash',
      'zsh',
      'ksh',
      'asp',
      'aspx',
      'jsp',
      'cgi',
    ]) {
      expect(mimeTypes.lookup(ext), `.${ext}`).toBe(false);
    }
  });
});
