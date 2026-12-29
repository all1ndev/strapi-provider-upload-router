import { routerError } from './errors.ts';
import { isRecord } from './guards.ts';

const CALLER = 's3AssetOrigins()';

/** The S3 client options `s3AssetOrigins()` reads. Others are allowed and ignored. */
export type S3ClientOriginOptions = {
  readonly endpoint?: unknown;
  readonly region?: unknown;
  readonly forcePathStyle?: unknown;
  readonly useAccelerateEndpoint?: unknown;
  readonly useDualstackEndpoint?: unknown;
  readonly params?: unknown;
};

/**
 * A route's `providerOptions` for `@strapi/provider-upload-aws-s3`, as far as `s3AssetOrigins()`
 * reads them: `baseUrl`, and the S3 client options in `s3Options` (or at the top level, the
 * provider's deprecated layout).
 */
export type S3AssetOriginsOptions = S3ClientOriginOptions & {
  readonly baseUrl?: unknown;
  readonly s3Options?: unknown;
};

/** `value` as an `http(s)` URL; a bare host counts as `https://`, as the provider reads it. */
function parseUrl(value: string, what: string): URL {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    throw routerError(`${CALLER}: ${what} ${JSON.stringify(value)} is not a URL.`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw routerError(`${CALLER}: ${what} ${JSON.stringify(value)} is not an http(s) URL.`);
  }
  return url;
}

/** The client's `endpoint` as a URL: a string, a `URL`, or the SDK's `{ protocol, hostname, port }`. */
function endpointUrl(endpoint: unknown): URL | undefined {
  if (endpoint === undefined || endpoint === null || endpoint === '') return undefined;
  if (typeof endpoint === 'string') return parseUrl(endpoint, '"endpoint"');
  if (endpoint instanceof URL) return parseUrl(endpoint.href, '"endpoint"');
  if (isRecord(endpoint) && typeof endpoint['hostname'] === 'string') {
    const protocol = typeof endpoint['protocol'] === 'string' ? endpoint['protocol'] : 'https:';
    const port = endpoint['port'];
    const host =
      typeof port === 'number' || typeof port === 'string'
        ? `${endpoint['hostname']}:${String(port)}`
        : endpoint['hostname'];
    return parseUrl(`${protocol.replace(/:?$/, ':')}//${host}`, '"endpoint"');
  }
  throw routerError(
    `${CALLER}: "endpoint" must be a URL string, a URL or { protocol, hostname, port }; a function can't be read without calling the S3 client.`,
  );
}

/**
 * Whether the S3 client addresses `bucket` as a subdomain: like the SDK (checked on
 * @aws-sdk/client-s3 3.x), it falls back to the path when the name can't be a single DNS label,
 * such as a name with dots.
 */
function isHostableBucket(bucket: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket);
}

/**
 * The origins (`https://host[:port]`) the browser loads a route's files from, for the `img-src`
 * and `media-src` directives of Strapi's `strapi::security` middleware, worked out from the
 * route's `@strapi/provider-upload-aws-s3` `providerOptions`:
 *
 * - with `baseUrl`, its origin alone: the provider builds every URL from it and signs none;
 * - with a custom `endpoint` (MinIO, R2, Spaces, …), the endpoint, plus the bucket's subdomain of
 *   it, where signed URLs point, unless `forcePathStyle` is set;
 * - on AWS, the bucket's regional host (`<bucket>.s3.<region>.amazonaws.com`, or the
 *   accelerate or dual-stack one when those are on) and its global one, or the regional
 *   `s3.<region>.amazonaws.com` with `forcePathStyle`.
 *
 * Buckets whose name can't be a subdomain (with dots, say) are addressed by path, as the SDK
 * does. It only reads options; it doesn't call S3 or read environment variables, so give
 * `region` and `endpoint` as values, not functions.
 *
 * @example
 * const origins = [...new Set([publicS3, privateS3].flatMap(s3AssetOrigins))];
 * // 'img-src': ["'self'", 'data:', 'blob:', ...origins], 'media-src': [...]
 */
export function s3AssetOrigins(options: S3AssetOriginsOptions): string[] {
  if (!isRecord(options)) {
    throw routerError(`${CALLER} needs a route's providerOptions for the S3 provider.`);
  }
  const { baseUrl } = options;
  if (baseUrl !== undefined && baseUrl !== null && baseUrl !== '') {
    if (typeof baseUrl !== 'string') throw routerError(`${CALLER}: "baseUrl" must be a string.`);
    return [parseUrl(baseUrl, '"baseUrl"').origin];
  }

  const client: Record<string, unknown> = isRecord(options.s3Options) ? options.s3Options : options;
  const params = client['params'];
  const bucket = isRecord(params) ? params['Bucket'] : undefined;
  if (typeof bucket !== 'string' || bucket === '') {
    throw routerError(`${CALLER}: set s3Options.params.Bucket, the bucket the route stores in.`);
  }
  const pathStyle = client['forcePathStyle'] === true || !isHostableBucket(bucket);

  const endpoint = endpointUrl(client['endpoint']);
  if (endpoint !== undefined) {
    const origins: string[] = [endpoint.origin];
    if (!pathStyle) origins.push(`${endpoint.protocol}//${bucket}.${endpoint.host}`);
    return origins;
  }

  const region = client['region'];
  if (typeof region !== 'string' || region === '') {
    throw routerError(
      `${CALLER}: set s3Options.region (such as 'eu-central-1') or s3Options.endpoint; a region from a function or the environment can't be read here.`,
    );
  }
  if (client['useAccelerateEndpoint'] === true) {
    if (pathStyle) {
      throw routerError(
        `${CALLER}: S3 Accelerate needs a bucket name without dots and no forcePathStyle; the S3 client refuses this config too.`,
      );
    }
    return [`https://${bucket}.s3-accelerate.amazonaws.com`];
  }
  const host =
    client['useDualstackEndpoint'] === true
      ? `s3.dualstack.${region}.amazonaws.com`
      : `s3.${region}.amazonaws.com`;
  if (pathStyle) return [`https://${host}`];
  return [`https://${bucket}.${host}`, `https://${bucket}.s3.amazonaws.com`];
}
