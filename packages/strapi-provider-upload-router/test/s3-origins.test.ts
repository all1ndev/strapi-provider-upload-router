import { describe, expect, test } from 'vitest';

import { type S3AssetOriginsOptions, s3AssetOrigins } from '../src/index.ts';
import { pretend } from './helpers.ts';

const s3 = (options: Record<string, unknown>, bucket = 'files'): S3AssetOriginsOptions => ({
  s3Options: {
    credentials: { accessKeyId: 'a', secretAccessKey: 'b' },
    ...options,
    params: { Bucket: bucket },
  },
});

// The hosts of signed URLs below are what @aws-sdk/s3-request-presigner 3.x returns for each
// client config (checked against the SDK @strapi/provider-upload-aws-s3 5.66.0 installs).
describe('s3AssetOrigins', () => {
  test.each<[string, S3AssetOriginsOptions, string[]]>([
    [
      'AWS: the regional subdomain signed URLs use, and the global one',
      s3({ region: 'eu-central-1' }),
      ['https://files.s3.eu-central-1.amazonaws.com', 'https://files.s3.amazonaws.com'],
    ],
    [
      'AWS with forcePathStyle',
      s3({ region: 'eu-central-1', forcePathStyle: true }),
      ['https://s3.eu-central-1.amazonaws.com'],
    ],
    [
      'AWS with a bucket name that has dots: by path, as the SDK falls back to',
      s3({ region: 'eu-central-1' }, 'my.bucket'),
      ['https://s3.eu-central-1.amazonaws.com'],
    ],
    [
      'AWS with S3 Accelerate',
      s3({ region: 'eu-central-1', useAccelerateEndpoint: true }),
      ['https://files.s3-accelerate.amazonaws.com'],
    ],
    [
      'AWS dual-stack',
      s3({ region: 'eu-central-1', useDualstackEndpoint: true }),
      ['https://files.s3.dualstack.eu-central-1.amazonaws.com', 'https://files.s3.amazonaws.com'],
    ],
    [
      'a custom endpoint: itself, and the bucket subdomain signed URLs use',
      s3({ region: 'auto', endpoint: 'https://acc.r2.cloudflarestorage.com' }),
      ['https://acc.r2.cloudflarestorage.com', 'https://files.acc.r2.cloudflarestorage.com'],
    ],
    [
      'a custom endpoint with a port and a path',
      s3({ endpoint: 'http://localhost:9000/base' }),
      ['http://localhost:9000', 'http://files.localhost:9000'],
    ],
    [
      'a custom endpoint with forcePathStyle',
      s3({ endpoint: 'http://localhost:9000', forcePathStyle: true }),
      ['http://localhost:9000'],
    ],
    [
      'a custom endpoint with a bucket name that has dots',
      s3({ endpoint: 'https://s3.example.com' }, 'my.bucket'),
      ['https://s3.example.com'],
    ],
    [
      'an endpoint without a scheme is https, as the provider builds URLs',
      s3({ endpoint: 'nyc3.digitaloceanspaces.com' }),
      ['https://nyc3.digitaloceanspaces.com', 'https://files.nyc3.digitaloceanspaces.com'],
    ],
    [
      'an endpoint as a URL',
      s3({ endpoint: new URL('https://s3.example.com') }),
      ['https://s3.example.com', 'https://files.s3.example.com'],
    ],
    [
      'an endpoint as the SDK object',
      s3({ endpoint: { protocol: 'https:', hostname: 's3.example.com', port: 8443, path: '/' } }),
      ['https://s3.example.com:8443', 'https://files.s3.example.com:8443'],
    ],
    [
      'baseUrl alone: the provider builds every URL from it and signs none',
      { baseUrl: 'https://cdn.example.com/assets', ...s3({ region: 'eu-central-1' }) },
      ['https://cdn.example.com'],
    ],
    [
      "the provider's deprecated top-level layout",
      { region: 'eu-central-1', params: { Bucket: 'files' } },
      ['https://files.s3.eu-central-1.amazonaws.com', 'https://files.s3.amazonaws.com'],
    ],
  ])('%s', (_name, options, origins) => {
    expect(s3AssetOrigins(options)).toEqual(origins);
  });

  test('several routes: flatMap and drop duplicates', () => {
    const routes = [
      s3({ region: 'eu-central-1' }, 'public'),
      s3({ region: 'eu-central-1' }, 'private'),
      { baseUrl: 'https://cdn.example.com', ...s3({ region: 'eu-central-1' }) },
      { baseUrl: 'https://cdn.example.com/other', ...s3({ region: 'eu-central-1' }) },
    ];
    expect([...new Set(routes.flatMap(s3AssetOrigins))]).toEqual([
      'https://public.s3.eu-central-1.amazonaws.com',
      'https://public.s3.amazonaws.com',
      'https://private.s3.eu-central-1.amazonaws.com',
      'https://private.s3.amazonaws.com',
      'https://cdn.example.com',
    ]);
  });

  test('fails on what it cannot read, naming the option', () => {
    expect(() => s3AssetOrigins(pretend<S3AssetOriginsOptions>(null))).toThrow(
      "Upload router: s3AssetOrigins() needs a route's providerOptions for the S3 provider.",
    );
    expect(() => s3AssetOrigins({ s3Options: { region: 'eu-central-1' } })).toThrow(
      's3AssetOrigins(): set s3Options.params.Bucket',
    );
    expect(() => s3AssetOrigins(s3({}))).toThrow(
      "s3AssetOrigins(): set s3Options.region (such as 'eu-central-1') or s3Options.endpoint",
    );
    expect(() => s3AssetOrigins(s3({ region: () => Promise.resolve('eu-central-1') }))).toThrow(
      /set s3Options\.region/,
    );
    expect(() => s3AssetOrigins(s3({ endpoint: () => Promise.resolve({}) }))).toThrow(
      /"endpoint" must be a URL string, a URL or \{ protocol, hostname, port \}/,
    );
    expect(() => s3AssetOrigins(s3({ endpoint: 'ftp://files.example.com' }))).toThrow(
      's3AssetOrigins(): "endpoint" "ftp://files.example.com" is not an http(s) URL.',
    );
    expect(() => s3AssetOrigins(s3({ endpoint: 'https://' }))).toThrow(
      's3AssetOrigins(): "endpoint" "https://" is not a URL.',
    );
    expect(() => s3AssetOrigins({ baseUrl: 5 })).toThrow('"baseUrl" must be a string.');
    expect(() =>
      s3AssetOrigins(s3({ region: 'eu-central-1', useAccelerateEndpoint: true }, 'my.bucket')),
    ).toThrow(/S3 Accelerate needs a bucket name without dots/);
  });
});
