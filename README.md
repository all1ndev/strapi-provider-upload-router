<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
  <img alt="Upload Router: many upload providers, one Strapi app. A file in the private folder is routed to the private S3 bucket, videos to R2, and everything else falls back to the public bucket." src=".github/assets/banner-light.svg" width="100%">
</picture>

<br>

[![npm](https://img.shields.io/npm/v/@all1ndev/strapi-provider-upload-router?style=flat-square&color=4945ff&label=npm)](https://www.npmjs.com/package/@all1ndev/strapi-provider-upload-router)
[![CI](https://img.shields.io/github/actions/workflow/status/all1ndev/strapi-provider-upload-router/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/all1ndev/strapi-provider-upload-router/actions/workflows/ci.yml)
[![Strapi 5](https://img.shields.io/badge/Strapi-5.65%2B-4945ff?style=flat-square)](packages/strapi-provider-upload-router/README.md#requirements)
[![Node 26+](https://img.shields.io/badge/Node-26%2B-339933?style=flat-square)](packages/strapi-provider-upload-router/README.md#requirements)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square)](packages/strapi-provider-upload-router/README.md#typescript)
[![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square)](LICENSE)

**[Quick start](#quick-start)** · **[Routing rules](#route-by-anything)** ·
**[Tools](#tools-for-live-apps)** · **[Full docs](packages/strapi-provider-upload-router/README.md)**

</div>

<br>

> [!WARNING]
> Upload Router is pre-1.0: a minor release (`0.1` → `0.2`) may include breaking changes, listed
> with migration notes in the [release notes](https://github.com/all1ndev/strapi-provider-upload-router/releases).
> Patch releases never break a working config. See
> [Versioning](packages/strapi-provider-upload-router/README.md#versioning-while-0x).

Strapi lets an app use **one** upload provider. Upload Router wraps as many as you need (local, S3,
R2, Cloudinary, GCS, …) and sends each file to the single route whose rule matches it. A public and
a private bucket in the same app, without forking a provider.

## Why it's safe to trust with private files

<table>
<tr>
<td width="50%" valign="top">

### 🎯 Exactly one match

Every route's rule runs on every upload. Two matches, or none without a `fallback`, fails the
upload with a message naming the routes. No silent "first match wins".

</td>
<td width="50%" valign="top">

### 🖼️ Thumbnails follow

Image formats (thumbnail, small, medium, large) always go where their original went, so a private
photo never leaks a public thumbnail.

</td>
</tr>
<tr>
<td valign="top">

### 🧭 Rules can change

Each file records the route that stored it. Deleting and signing use that route, even after you
rewrite the rules.

</td>
<td valign="top">

### 🔐 Signed where it matters

Private routes answer with signed URLs, public routes keep plain ones, per file, decided at
upload.

</td>
</tr>
<tr>
<td valign="top">

### 🧪 Testable without credentials

`explainRoute()` says where a file would go and why, with test doubles for Strapi. No uploads, no
buckets.

</td>
<td valign="top">

### 🛟 Built for live apps

Hand over files stored before the router, rename routes, find misrouted files, and check the setup
at startup.

</td>
</tr>
</table>

## Quick start

**1. Install** the router and the providers your routes use:

```sh
pnpm add @all1ndev/strapi-provider-upload-router @strapi/provider-upload-aws-s3
```

**2. Configure** the routes in `config/plugins.ts`:

```ts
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

**3. Create a folder** named `private` in the Media Library. Files uploaded into it go to the private
bucket; everything else goes to the public one.

> [!TIP]
> Also add both buckets to your [CSP](packages/strapi-provider-upload-router/README.md#security-headers-csp),
> and allow the admin origin in the private bucket's
> [CORS rules](packages/strapi-provider-upload-router/README.md#cors-on-private-buckets), or private
> thumbnails stay blank in the admin.

## Route by anything

Ready-made rules, combined with `and()`, `or()` and `not()`. Or write your own
`(file, { strapi }) => boolean`, sync or async.

| Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Routes files…                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| [`inFolder('/private/**')`](packages/strapi-provider-upload-router/README.md#infolder)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | uploaded into a Media Library folder or below it |
| [`byMime('image/*')`](packages/strapi-provider-upload-router/README.md#test-helpers) · [`byExt('pdf')`](packages/strapi-provider-upload-router/README.md#test-helpers) · [`byName(/^invoice-/)`](packages/strapi-provider-upload-router/README.md#test-helpers)                                                                                                                                                                                                                                                                                                                                                                                                                                        | by type, extension or name                       |
| [`largerThan(50 * 1024 * 1024)`](packages/strapi-provider-upload-router/README.md#test-helpers) · [`smallerThan(…)`](packages/strapi-provider-upload-router/README.md#test-helpers) · [`imageLargerThan({ width: 4000 })`](packages/strapi-provider-upload-router/README.md#test-helpers)                                                                                                                                                                                                                                                                                                                                                                                                              | by size or image dimensions                      |
| [`forRelation('api::invoice.invoice')`](packages/strapi-provider-upload-router/README.md#forrelation)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | attached to an entry of a content type on upload |
| [`fromAdmin()`](packages/strapi-provider-upload-router/README.md#who-uploaded-fromadmin-fromcontentapi-fromserver-byrole-byuploader) · [`fromContentApi()`](packages/strapi-provider-upload-router/README.md#who-uploaded-fromadmin-fromcontentapi-fromserver-byrole-byuploader) · [`fromServer()`](packages/strapi-provider-upload-router/README.md#who-uploaded-fromadmin-fromcontentapi-fromserver-byrole-byuploader) · [`byRole(…)`](packages/strapi-provider-upload-router/README.md#who-uploaded-fromadmin-fromcontentapi-fromserver-byrole-byuploader) · [`byUploader(…)`](packages/strapi-provider-upload-router/README.md#who-uploaded-fromadmin-fromcontentapi-fromserver-byrole-byuploader) | by who uploaded them, and how                    |

```ts
// Big videos to cheap storage, everything else to the main bucket.
const bigVideo = and(byMime('video/*'), largerThan(100 * 1024 * 1024));
```

## Tools for live apps

| Function                                                                                                                       | What it does                                                           |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| [`explainRoute()`](packages/strapi-provider-upload-router/README.md#checking-a-config-explainroute)                            | Where a file would go, and why. For unit tests, with `fakeStrapi()`.   |
| [`ensureFolder()`](packages/strapi-provider-upload-router/README.md#infolder)                                                  | Creates the private folder at startup on a fresh install.              |
| [`s3AssetOrigins()`](packages/strapi-provider-upload-router/README.md#security-headers-csp)                                    | Works out the CSP origins of S3 routes, signed URLs included.          |
| [`setApiUploadFolder()`](packages/strapi-provider-upload-router/README.md#infolder)                                            | Sends Content API uploads without a folder to a folder you choose.     |
| [`scriptableMimeTypes()`](packages/strapi-provider-upload-router/README.md#refusing-files-that-run-script-scriptablemimetypes) | Lists HTML, script and other types to refuse on a public bucket.       |
| [`checkRouterSetup()`](packages/strapi-provider-upload-router/README.md#checking-the-setup-at-startup-checkroutersetup)        | Finds missing folders and orphaned routes before an upload fails.      |
| [`reportStoredRoutes()`](packages/strapi-provider-upload-router/README.md#whats-stored-where-reportstoredroutes)               | Counts the files each route holds.                                     |
| [`findMisroutedFiles()`](packages/strapi-provider-upload-router/README.md#files-on-the-wrong-route-findmisroutedfiles)         | Lists files stored on a route the current rules wouldn't pick.         |
| [`renameRoute()`](packages/strapi-provider-upload-router/README.md#renaming-a-route-renameroute)                               | Renames a route that already has files.                                |
| [`migrateLegacyFiles()`](packages/strapi-provider-upload-router/README.md#fallback-legacy-files-and-migrating-an-existing-app) | Hands files uploaded before the router over to it. Dry run by default. |

## Requirements

|            | Version                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| Strapi     | 5.65.0 or newer 5.x ([verified releases](packages/strapi-provider-upload-router/README.md#requirements)) |
| Node.js    | 26 or newer (the package is ESM only)                                                                    |
| TypeScript | 5.9 or newer, if you use the types                                                                       |

<div align="center">
<br>

### [Read the full documentation →](packages/strapi-provider-upload-router/README.md)

Every option, the exactly-one-match rule in detail, hooks and logging, migrating an existing app,
pnpm notes and TypeScript.

<br>
</div>

## Contributing

Issues and pull requests are welcome: start with [CONTRIBUTING.md](CONTRIBUTING.md). Found a way
to send a file to the wrong provider? Please report it privately: see [SECURITY.md](SECURITY.md).

<details>
<summary><b>Develop locally</b></summary>
<br>

Node and pnpm come from [mise](https://mise.jdx.dev) (`mise.toml`):

```sh
mise install
pnpm install
pnpm check:quick  # format, lint, tsc -b, tests with coverage, consistency: about 20 s
pnpm check        # the same plus the pack check: a few minutes
pnpm e2e          # the playground on a real Strapi, with a throwaway database and admin,
                  # then `strapi transfer` between two more copies
pnpm clean        # removes .cache, packages/*/dist and coverage
```

CI runs `pnpm check:ci` (`check` plus `strapi build`) and `pnpm e2e`. Releases come from CI: merging
release-please's release PR tags the version, creates the GitHub release and publishes to npm. See
[NOTES.md](NOTES.md#releasing).

| Path                                                                             | What                                                                 |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [packages/strapi-provider-upload-router](packages/strapi-provider-upload-router) | The published package                                                |
| [packages/test-provider-fs](packages/test-provider-fs)                           | A tiny provider that writes to a directory, for tests and playground |
| [packages/playground](packages/playground)                                       | A Strapi app for the end-to-end check                                |
| [packages/eslint-config](packages/eslint-config)                                 | Strict type-aware ESLint config                                      |
| [NOTES.md](NOTES.md)                                                             | Strapi internals (with sources) and the decisions behind the tooling |

</details>

## License

[MIT](LICENSE) © all1ndev
