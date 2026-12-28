import type { UID } from '@strapi/types';

import { MimeEssence, MimeRange } from '@branded-types/guards';

import { routerError } from '../errors.ts';
import { describeArgument, isRecord } from '../guards.ts';
import { failOnReplay } from '../replay.ts';
import { type CheckExtension, type CheckMime, normalizeExtension } from '../patterns.ts';
import type { MediaFieldOf } from '../strapi/schema.ts';
import type { RouterFile, RouteTest } from '../types.ts';

/**
 * Matches files by MIME type, ignoring the case of `file.mime`. A pattern is a `MimeRange`
 * (`'image/png'`, `'image/*'`, or `*` for both parts) or, matched exactly, any other `MimeEssence`, both lowercase and without
 * parameters. Anything else is a type error; check a string built at runtime with `MimeRange()` or
 * `MimeEssence()` first.
 */
export function byMime<const TPatterns extends readonly [string, ...string[]]>(
  ...patterns: { readonly [K in keyof TPatterns]: CheckMime<TPatterns[K]> }
): RouteTest {
  const given: readonly unknown[] = patterns;
  if (given.length === 0) throw routerError('byMime() needs at least one MIME type.');
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const pattern of given) {
    if (MimeRange.is(pattern) && pattern.endsWith('/*')) {
      prefixes.push(pattern === '*/*' ? '' : pattern.slice(0, -1));
    } else if (MimeEssence.is(pattern)) {
      exact.add(pattern);
    } else {
      throw routerError(
        `byMime(): ${describeArgument(pattern)} is not a lowercase MIME type such as 'application/pdf', or a range such as 'image/*'.`,
      );
    }
  }
  return (file) => {
    if (typeof file.mime !== 'string') return false;
    const mime = file.mime.toLowerCase();
    return exact.has(mime) || prefixes.some((prefix) => mime.startsWith(prefix));
  };
}

/**
 * Matches files by extension, with or without the dot (`'pdf'` or `'.pdf'`); case doesn't matter.
 * An empty extension, or one with whitespace, a `.` or a `/` inside, is a type error; check a
 * string built at runtime with `DotlessExtension()` or `DottedExtension()` first.
 */
export function byExt<const TExtensions extends readonly [string, ...string[]]>(
  ...extensions: { readonly [K in keyof TExtensions]: CheckExtension<TExtensions[K]> }
): RouteTest {
  const given: readonly unknown[] = extensions;
  if (given.length === 0) throw routerError('byExt() needs at least one extension.');
  const wanted = new Set(
    given.map((extension) => {
      if (typeof extension !== 'string') {
        throw routerError(
          `byExt(): ${describeArgument(extension)} is not an extension such as 'pdf' or '.pdf'.`,
        );
      }
      return normalizeExtension(extension, (problem) => routerError(`byExt(): ${problem}`));
    }),
  );
  return (file) => typeof file.ext === 'string' && wanted.has(file.ext.toLowerCase());
}

/**
 * Matches files whose name matches any of the regular expressions: the name the uploader gave the
 * file, which is the original file name unless they renamed it while uploading. `g` and `y` flags
 * are ignored (they'd make the same expression alternate between matching and not).
 */
export function byName(...patterns: readonly RegExp[]): RouteTest {
  if (patterns.length === 0) throw routerError('byName() needs at least one regular expression.');
  const expressions = patterns.map((pattern) => {
    if (!(pattern instanceof RegExp)) {
      throw routerError(
        `byName(): ${describeArgument(pattern)} is not a regular expression such as /^invoice-/i.`,
      );
    }
    return new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
  });
  return (file) => {
    const name =
      typeof file.name === 'string'
        ? file.name
        : typeof file.originalFilename === 'string'
          ? file.originalFilename
          : undefined;
    return name !== undefined && expressions.some((expression) => expression.test(name));
  };
}

/** A file's size in bytes: Strapi's `sizeInBytes`, or `size` (kilobytes) when that is missing. */
function sizeInBytes(file: Readonly<RouterFile>): number | undefined {
  if (typeof file.sizeInBytes === 'number') return file.sizeInBytes;
  if (typeof file.size === 'number') return file.size * 1000;
  return undefined;
}

function checkBytes(name: string, bytes: number): void {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    throw routerError(`${name}() needs a size in bytes (a non-negative number).`);
  }
}

/**
 * Matches files larger than `bytes`. Uses Strapi's `sizeInBytes`, or `size` (kilobytes) when that
 * is missing. Files with no size don't match.
 */
export function largerThan(bytes: number): RouteTest {
  checkBytes('largerThan', bytes);
  return (file) => {
    const size = sizeInBytes(file);
    return size !== undefined && size > bytes;
  };
}

/**
 * Matches files smaller than `bytes`. Uses Strapi's `sizeInBytes`, or `size` (kilobytes) when that
 * is missing. Files with no size don't match (unlike `not(largerThan(…))`, which matches them).
 */
export function smallerThan(bytes: number): RouteTest {
  checkBytes('smallerThan', bytes);
  return (file) => {
    const size = sizeInBytes(file);
    return size !== undefined && size < bytes;
  };
}

export type ImageSize = {
  /** Match images wider than this many pixels. */
  readonly width?: number;
  /** Match images taller than this many pixels. */
  readonly height?: number;
};

/**
 * Matches images wider than `width` or taller than `height` (either is enough), using the
 * dimensions Strapi reads from the image. Files without dimensions (anything but images) don't
 * match.
 */
export function imageLargerThan(size: ImageSize): RouteTest {
  const { width, height } = isRecord(size) ? size : {};
  const valid = (value: unknown): boolean =>
    value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
  if ((width === undefined && height === undefined) || !valid(width) || !valid(height)) {
    throw routerError(
      'imageLargerThan() needs a width and/or height in pixels, such as { width: 4000 }.',
    );
  }
  return (file) =>
    (width !== undefined && typeof file.width === 'number' && file.width > width) ||
    (height !== undefined && typeof file.height === 'number' && file.height > height);
}

/**
 * Matches files the upload attaches to an entry: a Content API upload with `ref` (the content
 * type, e.g. `'api::invoice.invoice'`), `refId` and `field`, or server code passing the same to
 * Strapi's upload service. With `field`, only uploads into that field match. Files attached to an
 * entry later, by picking them in the Content Manager, don't: they were uploaded unattached.
 *
 * With the app's generated types (`strapi ts:generate-types`), `uid` must be one of its content
 * types or components and `field` one of its media fields. A uid built at runtime needs a cast
 * (`uid as UID.ContentType`).
 *
 * @example forRelation('api::invoice.invoice', 'pdf')
 */
export function forRelation<TUid extends UID.Schema>(
  uid: TUid,
  field?: MediaFieldOf<TUid>,
): RouteTest {
  if (typeof uid !== 'string' || !/^([\w-]+::)?[\w-]+\.[\w-]+$/.test(uid)) {
    throw routerError(
      `forRelation(): ${describeArgument(uid)} is not a content type uid such as 'api::invoice.invoice'.`,
    );
  }
  if (field !== undefined && (typeof field !== 'string' || field.trim() === '')) {
    throw routerError(
      `forRelation(${JSON.stringify(uid)}): the field must be a field name such as 'attachments'.`,
    );
  }
  return (file, context) => {
    failOnReplay(context, 'forRelation()');
    const related: unknown = file.related;
    return (
      Array.isArray(related) &&
      related.some(
        (entry: unknown) =>
          isRecord(entry) &&
          entry['__type'] === uid &&
          (field === undefined ||
            (isRecord(entry['__pivot']) && entry['__pivot']['field'] === field)),
      )
    );
  };
}
