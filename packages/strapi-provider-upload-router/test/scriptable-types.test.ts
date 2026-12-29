import { describe, expect, test } from 'vitest';

import { scriptableMimeTypes, type ScriptableMimeTypesOptions } from '../src/index.ts';
import { pretend } from './helpers.ts';

/**
 * Strapi's `matchesMimePattern()` (@strapi/upload 5.68.0, server/src/utils/mime-validation.ts):
 * lowercase, then exact, or for a pattern with `*` a regular expression with each `*` made `.*`.
 * packages/playground/tests/denied-types.test.ts runs Strapi's own code on these lists.
 */
function strapiDenies(type: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    const lower = pattern.toLowerCase();
    if (!lower.includes('*')) return lower === type.toLowerCase();
    return new RegExp(`^${lower.replace(/\*/g, '.*')}$`).test(type.toLowerCase());
  });
}

const exact = (patterns: readonly string[]): string[] =>
  patterns.filter((pattern) => !pattern.includes('*'));

describe('scriptableMimeTypes', () => {
  test('lists the types that run script, with SVG and generic XML only when asked', () => {
    const withSvg = exact(scriptableMimeTypes({ svg: true }));
    const withoutSvg = exact(scriptableMimeTypes({ svg: false }));
    expect(withSvg).toEqual([...withoutSvg, 'image/svg+xml', 'application/xml', 'text/xml']);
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

  test('catches each type with parameters or a prefix, and nothing it should not', () => {
    for (const svg of [true, false]) {
      const denied = scriptableMimeTypes({ svg });
      for (const type of exact(denied)) {
        expect(strapiDenies(type, denied), type).toBe(true);
        expect(strapiDenies(`${type}; charset=utf-8`, denied), `${type}; …`).toBe(true);
        expect(strapiDenies(`${type};charset=utf-8`, denied), `${type};…`).toBe(true);
        expect(strapiDenies(` ${type}`, denied), ` ${type}`).toBe(true);
        expect(strapiDenies(`${type}\t;charset=utf-8`, denied), `${type}\t;…`).toBe(true);
        expect(strapiDenies(`${type},`, denied), `${type},`).toBe(true);
        expect(strapiDenies(`\t${type} `, denied), `\t${type} `).toBe(true);
        expect(strapiDenies(type.toUpperCase(), denied), type.toUpperCase()).toBe(true);
      }
      for (const type of [
        'text/plain',
        'text/csv',
        'image/png',
        'application/pdf',
        'application/json',
        'application/zip',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/x-shapefile',
        'text/htmlx',
        'x-text/html',
        'application/gpx+xmlfoo',
      ]) {
        expect(strapiDenies(type, denied), type).toBe(false);
      }
    }
  });

  test('catches every +xml type under any top-level type, but SVG and generic XML only when asked', () => {
    for (const svg of [true, false]) {
      const denied = scriptableMimeTypes({ svg });
      expect(strapiDenies('application/x-foo+xml', denied)).toBe(true);
      expect(strapiDenies('application/vnd.example+xml; charset=utf-8', denied)).toBe(true);
      expect(strapiDenies('text/x-foo+xml', denied)).toBe(true);
      expect(strapiDenies('image/x-foo+xml', denied)).toBe(true);
      expect(strapiDenies('model/x3d+xml', denied)).toBe(true);
      expect(strapiDenies('message/x-foo+xml; charset=utf-8', denied)).toBe(true);
      expect(strapiDenies('x-made-up/page+xml', denied)).toBe(true);
      expect(strapiDenies('image/svg+xmlx+xml', denied)).toBe(true);
      expect(strapiDenies('image/svg+xml,', denied)).toBe(svg);
      expect(strapiDenies('\timage/svg+xml\t;charset=utf-8', denied)).toBe(svg);
      expect(strapiDenies('image/svg+xml', denied)).toBe(svg);
      expect(strapiDenies('image/svg+xml; charset=utf-8', denied)).toBe(svg);
      expect(strapiDenies('application/xml', denied)).toBe(svg);
      expect(strapiDenies('text/xml', denied)).toBe(svg);
    }
  });

  test("the README's filter drops only the +xml catch-all", () => {
    for (const svg of [true, false]) {
      const denied = scriptableMimeTypes({ svg }).filter((type) => !type.includes('[^'));
      expect(scriptableMimeTypes({ svg }).length - denied.length).toBe(1);
      expect(strapiDenies('application/gpx+xml', denied)).toBe(false);
      expect(strapiDenies('application/xhtml+xml; charset=utf-8', denied)).toBe(true);
      expect(strapiDenies('text/html; charset=utf-8', denied)).toBe(true);
    }
  });

  test('matches a long client-chosen type in linear time', () => {
    const denied = scriptableMimeTypes({ svg: true });
    for (const type of [
      'application/'.repeat(20_000),
      `text/${'a'.repeat(200_000)}`,
      ` ${'+xml'.repeat(50_000)}`,
      `${'a'.repeat(100_000)}/${'b'.repeat(100_000)}`,
      `image/${'svg+xml'.repeat(30_000)}`,
      `text/html${';'.repeat(100_000)}x`,
    ]) {
      const started = performance.now();
      strapiDenies(type, denied);
      expect(performance.now() - started, type.slice(0, 20)).toBeLessThan(500);
    }
  });

  test('exact entries are lowercase types, and every entry is unique and a valid pattern', () => {
    const denied = scriptableMimeTypes({ svg: true });
    expect(new Set(denied).size).toBe(denied.length);
    for (const type of exact(denied)) expect(type).toMatch(/^[a-z]+\/[a-z0-9.+-]+$/);
    for (const pattern of denied.filter((entry) => entry.includes('*'))) {
      expect(() => new RegExp(`^${pattern.replace(/\*/g, '.*')}$`), pattern).not.toThrow();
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
