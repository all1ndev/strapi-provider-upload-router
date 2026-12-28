import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';

/**
 * The playground's private route: files are stored outside `public/` (so `strapi::public` never
 * serves them) and are readable only through a URL signed here and checked by the
 * `global::private-files` middleware.
 */
export const privateDirectory = path.resolve(
  process.cwd(),
  process.env['PRIVATE_UPLOADS_DIR'] ?? '.tmp/uploads-private',
);
export const privateBaseUrl = '/uploads-private';

/** How long a signed URL stays valid. */
const ttlSeconds = 15 * 60;

// Derived from APP_KEYS (which `strapi start` requires) so the signer in the upload provider and
// the checker in the middleware agree, also across restarts within the TTL.
function key(): Buffer {
  const appKeys = process.env['APP_KEYS'];
  if (appKeys === undefined || appKeys === '') {
    throw new Error('playground private files: APP_KEYS must be set to sign URLs');
  }
  return createHash('sha256').update(`playground-private-files:${appKeys}`).digest();
}

function signature(pathname: string, expires: number): string {
  return createHmac('sha256', key())
    .update(`${pathname}\n${String(expires)}`)
    .digest('hex');
}

/**
 * `/uploads-private/x.png` → `/uploads-private/x.png?expires=<unix s>&signature=<hmac>`. An
 * absolute URL (`UPLOADS_ORIGIN`) keeps its origin; the signature covers only the path, which is
 * what the middleware checks.
 */
export function signPrivateUrl(url: string, now: number = Date.now()): string {
  const bare = url.split('?')[0] ?? '';
  const origin = /^https?:\/\/[^/]+/.exec(bare)?.[0] ?? '';
  const pathname = bare.slice(origin.length);
  const expires = Math.floor(now / 1000) + ttlSeconds;
  return `${origin}${pathname}?expires=${String(expires)}&signature=${signature(pathname, expires)}`;
}

/** Whether `expires`/`signature` are a valid, unexpired signature of `pathname`. */
export function isValidSignature(
  pathname: string,
  expires: string | undefined,
  given: string | undefined,
  now: number = Date.now(),
): boolean {
  if (expires === undefined || given === undefined || !/^\d+$/.test(expires)) return false;
  const expiresAt = Number(expires);
  if (expiresAt * 1000 < now) return false;
  const expected = Buffer.from(signature(pathname, expiresAt), 'hex');
  const actual = Buffer.from(given, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
