import type { RouterFile } from './types.ts';

/**
 * What an uploaded file is, which decides how it is routed. Only an original is ever shown to the
 * route tests on its own merits; everything else follows an original.
 */
export type UploadKind =
  /** Carries `folderPath`, which Strapi sets on every original and on no image format. */
  | { readonly kind: 'original' }
  /** A format restored by `strapi import`/`transfer`: it names its original's hash. */
  | { readonly kind: 'restored-format'; readonly mainHash: string }
  /**
   * No `folderPath`, and the shape of a Strapi image format (dimensions, name and hash prefixed
   * with a format key). It must follow its original: tested on its own, without folder
   * information, it could land on a route its original didn't (a private image's thumbnail in the
   * public bucket).
   */
  | { readonly kind: 'format' }
  /**
   * No `folderPath` and not format-shaped: a format with an unusual key if its hash ends in a known
   * original's, otherwise a file a plugin uploaded directly.
   */
  | { readonly kind: 'untagged' };

function isFormatShaped(file: Readonly<RouterFile>, formatKeys: readonly string[]): boolean {
  const { name } = file;
  if (typeof file.width !== 'number' || typeof name !== 'string') return false;
  return formatKeys.some((key) => file.hash.startsWith(`${key}_`) && name.startsWith(`${key}_`));
}

/**
 * Classifies an uploaded file. `formatKeys` gives the format keys Strapi can generate
 * (`thumbnail` plus the breakpoints); it is only called for files without `folderPath`.
 */
export function classifyUpload(
  file: Readonly<RouterFile>,
  formatKeys: () => readonly string[],
): UploadKind {
  if (typeof file.mainHash === 'string')
    return { kind: 'restored-format', mainHash: file.mainHash };
  if ('folderPath' in file) return { kind: 'original' };
  return isFormatShaped(file, formatKeys()) ? { kind: 'format' } : { kind: 'untagged' };
}
