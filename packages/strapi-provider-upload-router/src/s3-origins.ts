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
  readonly useFipsEndpoint?: unknown;
  readonly params?: unknown;
};

/**
 * A route's `providerOptions` for `@strapi/provider-upload-aws-s3`, as far as `s3AssetOrigins()`
 * reads them: `baseUrl`, and the S3 client options in `s3Options` and at the top level (the
 * provider's deprecated layout), merged like the provider merges them, the top level winning.
 */
export type S3AssetOriginsOptions = S3ClientOriginOptions & {
  readonly baseUrl?: unknown;
  readonly s3Options?: unknown;
  /** Not read; listed so it isn't taken for an S3 client option. */
  readonly rootPath?: unknown;
  /** Not read; listed so it isn't taken for an S3 client option. */
  readonly providerConfig?: unknown;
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
 * `region` without a FIPS marker, and whether it had one: like the SDK (`@smithy/config-resolver`),
 * `fips-us-east-1` and `us-east-1-fips` mean `us-east-1` with `useFipsEndpoint`.
 */
function stripFips(region: string): { readonly region: string; readonly fips: boolean } {
  const match = /^fips-(.+)$/.exec(region) ?? /^(.+)-fips$/.exec(region);
  return match?.[1] === undefined ? { region, fips: false } : { region: match[1], fips: true };
}

/**
 * A boolean client option, `false` when left out. The S3 client also takes a function for these;
 * its value can't be read here, so that throws, naming the option.
 */
function flag(client: Readonly<Record<string, unknown>>, name: string): boolean {
  const value = client[name];
  if (value === undefined || typeof value === 'boolean') return value === true;
  throw routerError(
    `${CALLER}: set s3Options.${name} to true or false; a value from a function or the environment can't be read here.`,
  );
}

/**
 * The DNS suffix of the AWS partition `region` is in, as the S3 client picks it: `amazonaws.com`,
 * or `amazonaws.com.cn` for China. Regions of the isolated and sovereign partitions have their own
 * suffixes (`c2s.ic.gov`, `amazonaws.eu`, …), which this doesn't know, so it refuses them.
 */
function partitionSuffix(region: string): string {
  if (region.startsWith('cn-')) return 'amazonaws.com.cn';
  if (region === 'aws-global') {
    throw routerError(`${CALLER}: set the bucket's own region instead of 'aws-global'.`);
  }
  if (/^(us-iso[a-z]?-|eu-iso[a-z]?-|eusc-)/.test(region)) {
    throw routerError(
      `${CALLER}: region ${JSON.stringify(region)} is in an AWS partition whose hostnames it doesn't know; list the bucket's origins yourself.`,
    );
  }
  return 'amazonaws.com';
}

/**
 * The origins (`https://host[:port]`) the browser loads a route's files from, for the `img-src`
 * and `media-src` directives of Strapi's `strapi::security` middleware, worked out from the
 * route's `@strapi/provider-upload-aws-s3` `providerOptions`:
 *
 * - with `baseUrl`, its origin alone: the provider builds every URL from it and signs none;
 * - with a custom `endpoint` (MinIO, R2, Spaces, …), the endpoint, plus the bucket's subdomain of
 *   it unless `forcePathStyle` is set;
 * - on AWS, the bucket's subdomain of the regional host (`<bucket>.s3.<region>.amazonaws.com`,
 *   `.amazonaws.com.cn` in China, or the FIPS, dual-stack or accelerate host when those are on)
 *   and its global one, or the regional host alone with `forcePathStyle`.
 *
 * A bucket name that can't be a subdomain (with dots, say) gets the regional host too: the S3
 * client signs those URLs by path, while uploads still store a subdomain URL. It only reads
 * options; it doesn't call S3 or read environment variables, so give `region` and `endpoint` as
 * values, not functions.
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

  const {
    s3Options,
    baseUrl: _baseUrl,
    rootPath: _rootPath,
    providerConfig: _config,
    ...legacy
  } = options;
  const client: Record<string, unknown> = { ...(isRecord(s3Options) ? s3Options : {}), ...legacy };
  const params = client['params'];
  const bucket = isRecord(params) ? params['Bucket'] : undefined;
  if (typeof bucket !== 'string' || bucket === '') {
    throw routerError(`${CALLER}: set s3Options.params.Bucket, the bucket the route stores in.`);
  }
  const forcePathStyle = flag(client, 'forcePathStyle');
  const signsByPath = forcePathStyle || !isHostableBucket(bucket);

  const configured = client['region'];
  const fipsRegion = typeof configured === 'string' ? stripFips(configured) : undefined;
  const fips = flag(client, 'useFipsEndpoint') || fipsRegion?.fips === true;

  const endpoint = endpointUrl(client['endpoint']);
  if (endpoint !== undefined) {
    if (fips) {
      throw routerError(
        `${CALLER}: a custom "endpoint" can't be combined with FIPS (useFipsEndpoint, or a "fips-" region); the S3 client refuses this config too.`,
      );
    }
    const origins: string[] = [endpoint.origin];
    if (!forcePathStyle) origins.push(`${endpoint.protocol}//${bucket}.${endpoint.host}`);
    return origins;
  }

  const region = fipsRegion?.region;
  if (region === undefined || region === '') {
    throw routerError(
      `${CALLER}: set s3Options.region (such as 'eu-central-1') or s3Options.endpoint; a region from a function or the environment can't be read here.`,
    );
  }
  const suffix = partitionSuffix(region);
  const dualStack = flag(client, 'useDualstackEndpoint') ? '.dualstack' : '';
  if (fips && suffix !== 'amazonaws.com') {
    throw routerError(
      `${CALLER}: region ${JSON.stringify(region)} has no FIPS endpoint; the S3 client refuses this config too.`,
    );
  }
  if (flag(client, 'useAccelerateEndpoint')) {
    if (signsByPath || fips || suffix !== 'amazonaws.com') {
      throw routerError(
        `${CALLER}: S3 Accelerate needs a bucket name without dots, no forcePathStyle or useFipsEndpoint, and a region outside China; the S3 client refuses this config too.`,
      );
    }
    return [`https://${bucket}.s3-accelerate${dualStack}.amazonaws.com`];
  }
  const host = `${fips ? 's3-fips' : 's3'}${dualStack}.${region}.${suffix}`;
  const origins: string[] = [];
  if (signsByPath) origins.push(`https://${host}`);
  if (!forcePathStyle) {
    origins.push(`https://${bucket}.${host}`);
    /**
     * The client never uses the global host, but URLs stored on it still turn up: S3 answers a
     * multipart upload with a `Location` on the host the request went to, and older clients (SDK v2,
     * older provider releases) sent `us-east-1` requests there. It belongs to the commercial
     * partition: bucket names are unique only within a partition, so for China or GovCloud the
     * same host can be someone else's bucket, and Accelerate has no such history. They get none.
     */
    const globalHost = `https://${bucket}.s3.amazonaws.com`;
    if (suffix === 'amazonaws.com' && !region.startsWith('us-gov-')) origins.push(globalHost);
  }
  return origins;
}
