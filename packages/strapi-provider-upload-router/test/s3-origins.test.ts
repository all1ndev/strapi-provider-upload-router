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

// The hosts below are those of the signed URLs @aws-sdk/s3-request-presigner 3.x returns for each
// client config, and of the Location @aws-sdk/lib-storage 3.1023.0 builds for an upload (the
// bucket's subdomain unless forcePathStyle, also for names with dots), as installed by
// @strapi/provider-upload-aws-s3 5.66.0.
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
      'AWS with a bucket name that has dots: by path for signed URLs, the subdomain for uploads',
      s3({ region: 'eu-central-1' }, 'my.bucket'),
      [
        'https://s3.eu-central-1.amazonaws.com',
        'https://my.bucket.s3.eu-central-1.amazonaws.com',
        'https://my.bucket.s3.amazonaws.com',
      ],
    ],
    [
      'AWS in China',
      s3({ region: 'cn-north-1' }),
      ['https://files.s3.cn-north-1.amazonaws.com.cn'],
    ],
    [
      'AWS in China with forcePathStyle',
      s3({ region: 'cn-north-1', forcePathStyle: true }),
      ['https://s3.cn-north-1.amazonaws.com.cn'],
    ],
    [
      'AWS GovCloud',
      s3({ region: 'us-gov-west-1' }),
      ['https://files.s3.us-gov-west-1.amazonaws.com'],
    ],
    [
      'AWS with FIPS',
      s3({ region: 'us-east-1', useFipsEndpoint: true }),
      ['https://files.s3-fips.us-east-1.amazonaws.com', 'https://files.s3.amazonaws.com'],
    ],
    [
      'AWS with FIPS and dual-stack',
      s3({ region: 'us-east-1', useFipsEndpoint: true, useDualstackEndpoint: true }),
      ['https://files.s3-fips.dualstack.us-east-1.amazonaws.com', 'https://files.s3.amazonaws.com'],
    ],
    [
      'a FIPS pseudo-region, fips- first, as the SDK reads it',
      s3({ region: 'fips-us-gov-west-1' }),
      ['https://files.s3-fips.us-gov-west-1.amazonaws.com'],
    ],
    [
      'a FIPS pseudo-region, -fips last',
      s3({ region: 'us-east-1-fips' }),
      ['https://files.s3-fips.us-east-1.amazonaws.com', 'https://files.s3.amazonaws.com'],
    ],
    [
      'a FIPS pseudo-region with dual-stack',
      s3({ region: 'fips-us-east-1', useDualstackEndpoint: true }),
      ['https://files.s3-fips.dualstack.us-east-1.amazonaws.com', 'https://files.s3.amazonaws.com'],
    ],
    [
      'a FIPS pseudo-region with forcePathStyle',
      s3({ region: 'fips-us-east-1', forcePathStyle: true }),
      ['https://s3-fips.us-east-1.amazonaws.com'],
    ],
    [
      'AWS with S3 Accelerate and dual-stack',
      s3({ region: 'eu-central-1', useAccelerateEndpoint: true, useDualstackEndpoint: true }),
      ['https://files.s3-accelerate.dualstack.amazonaws.com'],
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
      'a custom endpoint with a bucket name that has dots: uploads still store the subdomain',
      s3({ endpoint: 'https://s3.example.com' }, 'my.bucket'),
      ['https://s3.example.com', 'https://my.bucket.s3.example.com'],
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
      'a half-migrated config: both layouts merged, as the provider merges them',
      { region: 'eu-central-1', s3Options: { params: { Bucket: 'files' } } },
      ['https://files.s3.eu-central-1.amazonaws.com', 'https://files.s3.amazonaws.com'],
    ],
    [
      'a top-level option wins over s3Options, as in the provider',
      { forcePathStyle: true, ...s3({ region: 'eu-central-1', forcePathStyle: false }) },
      ['https://s3.eu-central-1.amazonaws.com'],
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
    expect(() =>
      s3AssetOrigins(
        s3({ region: 'eu-central-1', useAccelerateEndpoint: true, useFipsEndpoint: true }),
      ),
    ).toThrow(/S3 Accelerate needs/);
    expect(() => s3AssetOrigins(s3({ region: 'cn-north-1', useAccelerateEndpoint: true }))).toThrow(
      /a region outside China/,
    );
    expect(() =>
      s3AssetOrigins(s3({ region: 'fips-us-east-1', endpoint: 'https://s3.example.com' })),
    ).toThrow(/a custom "endpoint" can't be combined with FIPS/);
    expect(() =>
      s3AssetOrigins(s3({ useFipsEndpoint: true, endpoint: 'https://s3.example.com' })),
    ).toThrow(/a custom "endpoint" can't be combined with FIPS/);
    expect(() => s3AssetOrigins(s3({ region: 'cn-north-1-fips' }))).toThrow(
      's3AssetOrigins(): region "cn-north-1" has no FIPS endpoint; the S3 client refuses this config too.',
    );
    expect(() =>
      s3AssetOrigins(s3({ region: 'fips-us-east-1', useAccelerateEndpoint: true })),
    ).toThrow(/S3 Accelerate needs/);
    for (const name of [
      'forcePathStyle',
      'useAccelerateEndpoint',
      'useDualstackEndpoint',
      'useFipsEndpoint',
    ]) {
      expect(() =>
        s3AssetOrigins(s3({ region: 'eu-central-1', [name]: () => Promise.resolve(true) })),
      ).toThrow(
        `s3AssetOrigins(): set s3Options.${name} to true or false; a value from a function or the environment can't be read here.`,
      );
      expect(() => s3AssetOrigins(s3({ region: 'eu-central-1', [name]: 'true' }))).toThrow(
        `s3Options.${name}`,
      );
    }
    for (const region of ['us-iso-east-1', 'us-isob-east-1', 'eusc-de-east-1']) {
      expect(() => s3AssetOrigins(s3({ region }))).toThrow(
        `s3AssetOrigins(): region "${region}" is in an AWS partition whose hostnames it doesn't know; list the bucket's origins yourself.`,
      );
    }
    expect(() => s3AssetOrigins(s3({ region: 'aws-global' }))).toThrow(
      "set the bucket's own region instead of 'aws-global'.",
    );
  });
});
