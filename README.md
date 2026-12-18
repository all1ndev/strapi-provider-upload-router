# Strapi Upload Router

[![npm](https://img.shields.io/npm/v/@all1ndev/strapi-provider-upload-router)](https://www.npmjs.com/package/@all1ndev/strapi-provider-upload-router)
[![CI](https://github.com/all1ndev/strapi-provider-upload-router/actions/workflows/ci.yml/badge.svg)](https://github.com/all1ndev/strapi-provider-upload-router/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Use more than one upload provider in Strapi 5.** A public bucket and a private bucket, local disk
and S3, Cloudinary for images and R2 for everything else, all in one app, without forking a
provider.

Strapi lets an app configure only one upload provider. This one wraps several and sends each file to
the one route whose rule matches it:

```
                       ┌─ inFolder('/private/**') ──▶ private S3 bucket (signed URLs)
upload ─▶ router ──────┤
                       └─ not(inFolder(...)) ───────▶ public S3 bucket
```

## Why use it

- **Exactly one route per file.** If a file matches two routes or none, the upload fails with a clear
  message. No silent "first match wins" that sends a private file to a public bucket.
- **Thumbnails follow their original.** Image formats (thumbnail, small, medium, large) always land
  where the original went.
- **Changing the rules is safe.** Each file remembers the route that stored it, so deleting and
  signing still work after you change the rules.
- **Signed URLs where you need them.** Private routes get signed URLs; public routes keep plain ones.
- **Ready-made rules.** `inFolder()`, `byMime()`, `byExt()`, `largerThan()`, `fromAdmin()`, `byRole()`
  and more, combined with `and` / `or` / `not`.
- **Testable.** `explainRoute()` tells you where a file would go and why, without uploading anything
  or needing credentials.
- **Tools for existing apps.** Hand over files uploaded before the router, rename routes, find files
  stored on the wrong route, and check the setup at startup.

## Quick start

Requires Strapi 5.65+ and Node.js 24+.

```sh
pnpm add @all1ndev/strapi-provider-upload-router @strapi/provider-upload-aws-s3
```

```ts
// config/plugins.ts
import awsS3 from '@strapi/provider-upload-aws-s3';
import { defineRoute, defineRouter, inFolder, not } from '@all1ndev/strapi-provider-upload-router';

const inPrivateFolder = inFolder('/private/**');

export default ({ env }) => ({
  upload: {
    config: {
      provider: '@all1ndev/strapi-provider-upload-router',
      providerOptions: defineRouter({
        routes: [
          defineRoute({
            name: 'private',
            test: inPrivateFolder, // the Media Library's "private" folder and everything in it
            provider: awsS3,
            providerOptions: {
              s3Options: {
                region: env('S3_REGION'),
                params: { Bucket: env('PRIVATE_BUCKET'), ACL: 'private' },
              },
            },
          }),
          defineRoute({
            name: 'public',
            test: not(inPrivateFolder), // everything else
            provider: awsS3,
            providerOptions: {
              s3Options: { region: env('S3_REGION'), params: { Bucket: env('PUBLIC_BUCKET') } },
            },
          }),
        ],
      }),
    },
  },
});
```

Create a folder named `private` in the Media Library. Files uploaded into it go to the private
bucket, and everything else goes to the public one.

**[Read the full documentation →](packages/strapi-provider-upload-router/README.md)**: every
option, all the rules, migrating an existing app, CSP and CORS setup, pnpm notes and TypeScript.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). For security
problems, see [SECURITY.md](SECURITY.md).

Node and pnpm come from [mise](https://mise.jdx.dev) (`mise.toml`):

```sh
mise install
pnpm install
pnpm check:quick  # format, lint, tsc -b, tests with coverage, consistency: about 20 s
pnpm check        # the same plus the pack check: a few minutes
pnpm e2e          # the playground on a real Strapi, with a throwaway database and admin
pnpm clean        # removes .cache, packages/*/dist and coverage
```

CI runs `pnpm check:ci` (`check` plus `strapi build`) and `pnpm e2e`. To release, run
`pnpm release <version>` from the repo root (add `--dry-run` first). See
[NOTES.md](NOTES.md#releasing).

| Path                                                                             | What                                                                 |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [packages/strapi-provider-upload-router](packages/strapi-provider-upload-router) | The published package                                                |
| [packages/test-provider-fs](packages/test-provider-fs)                           | A tiny provider that writes to a directory, for tests and playground |
| [apps/playground](apps/playground)                                               | A Strapi app for the end-to-end check                                |
| [tooling/eslint-config](tooling/eslint-config)                                   | Strict type-aware ESLint config                                      |
| [NOTES.md](NOTES.md)                                                             | Strapi internals (with sources) and the decisions behind the tooling |

## License

[MIT](LICENSE)
