<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/all1ndev/strapi-provider-upload-router/main/.github/assets/banner-dark.svg">
  <img alt="Upload Router: many upload providers, one Strapi app. A file in the private folder is routed to the private S3 bucket, videos to R2, and everything else falls back to the public bucket." src="https://raw.githubusercontent.com/all1ndev/strapi-provider-upload-router/main/.github/assets/banner-light.svg" width="100%">
</picture>

<br>

[![npm](https://img.shields.io/npm/v/@all1ndev/strapi-provider-upload-router?style=flat-square&color=4945ff&label=npm)](https://www.npmjs.com/package/@all1ndev/strapi-provider-upload-router)
[![CI](https://img.shields.io/github/actions/workflow/status/all1ndev/strapi-provider-upload-router/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/all1ndev/strapi-provider-upload-router/actions/workflows/ci.yml)
[![Strapi 5](https://img.shields.io/badge/Strapi-5.65%2B-4945ff?style=flat-square)](#requirements)
[![Node 26+](https://img.shields.io/badge/Node-26%2B-339933?style=flat-square)](#requirements)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square)](#typescript)
[![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square)](#license)

**[Install](#install)** · **[Configure](#configure)** · **[Rules](#test-helpers)** ·
**[Testing](#checking-a-config-explainroute)** ·
**[Migrating](#fallback-legacy-files-and-migrating-an-existing-app)** ·
**[GitHub](https://github.com/all1ndev/strapi-provider-upload-router)**

</div>

<br>

`@all1ndev/strapi-provider-upload-router` is a Strapi 5 **upload provider that routes each file to
exactly one of several upload providers.**

Strapi lets an app configure only one upload provider. This one wraps a list of real providers
(local, S3, R2, Cloudinary, GCS, …) and sends every file to the one route whose `test(file)`
matches. The typical use is a **public bucket and a private bucket** in the same app, without
forking any provider.

- 🎯 **Exactly one route per file.** No silent "first match wins".
- 🖼️ **Thumbnails follow their original.** Image formats (thumbnail, small, medium, large) always
  go where their original went.
- 🧭 **Changing the rules is safe.** Deleting and signing use the route that stored the file.
- 🔐 **Signed where it matters.** Private routes get signed URLs; public routes keep plain URLs.
- 🧩 **Ready-made tests.** `inFolder('/private/**')`, `byMime()`, `byExt()`, `largerThan()` and
  more, with `and` / `or` / `not` to combine them.
- 🧪 **Testable.** [`explainRoute()`](#checking-a-config-explainroute) shows where a file would go,
  with no credentials.

## Contents

|                   |                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Get started**   | [Requirements](#requirements) · [Versioning](#versioning-while-0x) · [Install](#install) · [Configure](#configure) · [Route options](#route-options) · [Public + private S3 recipe](#recipe-public-and-private-s3-buckets)                                                                                                                                             |
| **Routing**       | [Exactly one match](#the-exactly-one-match-rule) · [Writing tests](#writing-tests) · [Test helpers](#test-helpers) · [Checked patterns](#patterns-checked-by-the-type-checker) · [`inFolder()`](#infolder) · [`inUserFolder()`](#inuserfolder) · [`forRelation()`](#forrelation) · [Who uploaded](#who-uploaded-fromadmin-fromcontentapi-fromserver-byrole-byuploader) |
| **Testing**       | [`explainRoute()`, `fakeStrapi()`, `uploadedFile()`](#checking-a-config-explainroute) · [Keeping the router in its own module](#keeping-the-router-in-its-own-module) · [Route names in the other helpers](#route-names-in-the-other-helpers)                                                                                                                          |
| **In production** | [Hooks and logging](#hooks-and-logging) · [Delete, signed URLs, replace](#after-upload-delete-signed-urls-replace) · [CSP](#security-headers-csp) · [Files that run script](#refusing-files-that-run-script-scriptablemimetypes) · [CORS](#cors-on-private-buckets) · [pnpm](#using-pnpm) · [TypeScript](#typescript)                                                  |
| **Stored files**  | [Migrating an existing app](#fallback-legacy-files-and-migrating-an-existing-app) · [`checkRouterSetup()`](#checking-the-setup-at-startup-checkroutersetup) · [`reportStoredRoutes()`](#whats-stored-where-reportstoredroutes) · [`findMisroutedFiles()`](#files-on-the-wrong-route-findmisroutedfiles) · [`renameRoute()`](#renaming-a-route-renameroute)             |
| **More**          | [Possible future features](#possible-future-features) · [License](#license)                                                                                                                                                                                                                                                                                            |

## Requirements

|                | Supported                                  | Tested with                                    |
| -------------- | ------------------------------------------ | ---------------------------------------------- |
| **Strapi**     | 5.65.0 or newer 5.x (peer range `^5.65.0`) | **5.65.0**, **5.66.0**, **5.67.0**, **5.68.0** |
| **Node.js**    | 26 or newer, ESM only                      | 26                                             |
| **TypeScript** | 5.9 or newer, if you use the types         | **5.9**, **6.0**                               |

- **Strapi:** how each release was verified is in the repo's
  [NOTES.md](https://github.com/all1ndev/strapi-provider-upload-router/blob/main/NOTES.md). Older
  5.x releases were never tested.
- **Node.js:** Strapi loads upload providers with `require()`, which works because Node 26 can
  `require()` an ES module. Older Node versions are not supported, even where Strapi itself still
  runs on them.
- **TypeScript:** older versions get an empty placeholder instead of the types. TypeScript isn't
  needed at runtime.

## Versioning while 0.x

This package is pre-1.0. Under [Semantic Versioning](https://semver.org/#spec-item-4), `0.x`
means the public API can still change, so while the major version is 0:

- **A minor release (`0.1` → `0.2`) may break things.** Its
  [release notes](https://github.com/all1ndev/strapi-provider-upload-router/releases) list the
  breaking changes under **Breaking changes**, each with what to change in your app.
- **A patch release (`0.1.2` → `0.1.3`) only fixes bugs or adds things**, and never breaks a
  working config.

The range `pnpm add` saves, `^0.1.2`, already stops before `0.2.0`, so updating within it is safe.
Read the release notes before moving to a new minor. Pin an exact version if you'd rather review
every update.

## Install

```sh
pnpm add @all1ndev/strapi-provider-upload-router
# plus every provider your routes use, in your app's own dependencies:
pnpm add @strapi/provider-upload-aws-s3
```

## Configure

```ts
// config/plugins.ts
import awsS3 from '@strapi/provider-upload-aws-s3';
import { defineRoute, defineRouter, inFolder, not } from '@all1ndev/strapi-provider-upload-router';

// Everything uploaded into the Media Library's top-level "private" folder, or any folder inside
// it, goes to the private bucket; everything else to the public one.
const inPrivateFolder = inFolder('/private/**');

export default ({ env }) => ({
  upload: {
    config: {
      // The full package name: Strapi's short-name lookup doesn't apply to scoped packages.
      provider: '@all1ndev/strapi-provider-upload-router',
      providerOptions: defineRouter({
        routes: [
          defineRoute({
            name: 'private',
            test: inPrivateFolder,
            provider: awsS3, // the imported module, never a string
            providerOptions: {
              s3Options: {
                credentials: { accessKeyId: env('S3_KEY'), secretAccessKey: env('S3_SECRET') },
                region: env('S3_REGION'),
                params: {
                  Bucket: env('PRIVATE_BUCKET'),
                  ACL: 'private',
                  signedUrlExpires: 15 * 60,
                },
              },
            },
            actionOptions: { upload: {}, uploadStream: {}, delete: {} },
          }),
          defineRoute({
            name: 'public',
            test: not(inPrivateFolder),
            provider: awsS3, // the same module can back several routes
            providerOptions: {
              s3Options: {
                credentials: { accessKeyId: env('S3_KEY'), secretAccessKey: env('S3_SECRET') },
                region: env('S3_REGION'),
                params: { Bucket: env('PUBLIC_BUCKET') },
              },
            },
          }),
        ],
        fallback: 'public', // optional: used when no route matches
        legacyRoute: 'public', // optional: files stored before the router; defaults to fallback
      }),
    },
  },
});
```

> 💡 **Why `defineRoute()` and `defineRouter()`?** They return what you pass them unchanged.
> They're there for TypeScript: `defineRoute()` checks each route's `providerOptions` against that
> provider's `init()` parameter, and `defineRouter()` checks that `fallback` and `legacyRoute` name
> a configured route, so a typo in either fails at compile time instead of at startup. The options
> it returns keep the route names in their type, so `onRoute`/`onError` and `explainRoute()` get
> them too, and [registering the router](#route-names-in-the-other-helpers) types the other
> helpers. Plain objects work too.

### Keeping the router in its own module

To test the config (see [`explainRoute()`](#checking-a-config-explainroute)), build the router in
a module of its own, as a function of the params Strapi passes config files (`{ env }`). Call it
from `config/plugins.ts` with those params, and from your tests with whatever context they need.
Put the module in `src/`, not `config/`: Strapi loads every file in `config/` as a config entry.

```ts
// src/upload-router.ts
import type { Core } from '@strapi/strapi';
import { defineRoute, defineRouter } from '@all1ndev/strapi-provider-upload-router';

export const createUploadRouter = ({ env }: Core.Config.Shared.ConfigParams) =>
  defineRouter({
    routes: [
      defineRoute({ name: 'private', …, providerOptions: { s3Options: { params: { Bucket: env('PRIVATE_BUCKET') } } } }),
      …
    ],
  });

// config/plugins.ts
import { createUploadRouter } from '../src/upload-router';

export default (params: Core.Config.Shared.ConfigParams) => ({
  upload: {
    config: {
      provider: '@all1ndev/strapi-provider-upload-router',
      providerOptions: createUploadRouter(params),
    },
  },
});

// tests/upload-router.test.ts
import { env } from '@strapi/utils'; // Strapi's own env(), reading process.env
const uploadRouter = createUploadRouter({ env });
```

The function keeps `env()` working as in any config file, and lets a test build the router
for different settings (`vi.stubEnv()` first, then call it again). Your tests don't need real
credentials: `explainRoute()` never initialises a provider and never reads `providerOptions`.
If the router reads nothing from its context, a plain exported object works too.

### Route names in the other helpers

`renameRoute()`, `migrateLegacyFiles()`, `reportStoredRoutes()`, `findMisroutedFiles()` and
`readRouterMetadata()` get only `strapi` or a file, not your options, so they type route names as
any string until you register the router, once, in any file your app compiles:

```ts
// src/upload-router.ts, after createUploadRouter
declare module '@all1ndev/strapi-provider-upload-router' {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- only an interface merges
  interface Register {
    router: ReturnType<typeof createUploadRouter>; // or `typeof uploadRouter` for a plain object
  }
}
```

Then `RouteName` is your route names (`'public' | 'private'`), and a typo or a plain `string`
fails to compile where a configured route is expected: `renameRoute()`'s new name and the routes
`migrateLegacyFiles()` maps to. Results that read stored rows (`reportStoredRoutes()`'s keys,
`findMisroutedFiles()`'s `stored`, `readRouterMetadata()`) are typed `StoredRouteName`: a
configured name, or any other string, since rows can name a route you since renamed or removed.

Names built at runtime type as `string`, so register a type that says what you know, or cast. A
name with a prefix from `env()` can keep its fixed part:

```ts
const routeName = <const N extends string>(name: N): `${string}${N}` =>
  `${env('ROUTE_PREFIX', '')}${name}`;
```

### `routes[].provider` is the imported module

The router never looks up packages by name. Add each child provider to **your app's**
dependencies, import it in `config/plugins`, and pass the module. These import styles all work:

```ts
import awsS3 from '@strapi/provider-upload-aws-s3'; // default import of a CJS provider
import * as cloudinary from '@strapi/provider-upload-cloudinary'; // namespace import
import localProvider from '@strapi/provider-upload-local';
```

A string such as `provider: 'aws-s3'` is rejected at startup with a message telling you to import
the module. Each route calls the module's `init()` itself, so two routes using the same module get
two independent instances.

### Route options

| Option            | Required                | Description                                                                                                                                                                    |
| ----------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`            | yes                     | Unique, non-empty. Stored with every file: to rename a route that has files, see [`renameRoute()`](#renaming-a-route-renameroute).                                             |
| `test`            | yes                     | `(file, { strapi }) => boolean`, or a promise of one. Anything but `true` or `false` fails the upload. See [Writing tests](#writing-tests).                                    |
| `provider`        | yes                     | The imported provider module.                                                                                                                                                  |
| `providerOptions` | depends on the provider | Passed to the provider's `init()`.                                                                                                                                             |
| `actionOptions`   | no                      | `{ upload, uploadStream, delete, getSignedUrl, replace, replaceStream }`, passed to that route's provider like Strapi's own `actionOptions`. A `null` entry counts as missing. |

Router options: `routes`, `fallback`, `legacyRoute`, `formatRouteTtlMs` (default 10 minutes;
how long the router remembers an original's route so its formats can follow), and `onRoute`,
`onError`, `debug` ([hooks and logging](#hooks-and-logging)).

Config mistakes fail at startup with a message that names the route: an unknown option, a missing
or duplicate name, a `test` that isn't a function, a provider without `init()`, an async `init()`
(Strapi initialises providers synchronously), or a `fallback`/`legacyRoute` that isn't a route.

## Recipe: public and private S3 buckets

A common setup: a **public** bucket for what editors and the server publish into a `/Public`
folder, and a **private** bucket for everything else, every Content API upload included. Each
point below was found the hard way in a production app.

```ts
// src/upload-router.ts: call it from config/plugins.ts (see "Keeping the router in its own module")
import type { Core } from '@strapi/strapi';
import awsS3 from '@strapi/provider-upload-aws-s3';
import {
  and,
  defineRoute,
  defineRouter,
  fromAdmin,
  fromServer,
  inFolder,
  never,
  or,
} from '@all1ndev/strapi-provider-upload-router';

/** Each route's providerOptions, exported for s3AssetOrigins() in config/middlewares.ts. */
export const s3Routes = ({ env }: Core.Config.Shared.ConfigParams) => {
  const client = {
    credentials: { accessKeyId: env('S3_KEY'), secretAccessKey: env('S3_SECRET') },
    region: env('S3_REGION'),
    endpoint: env('S3_ENDPOINT'), // for an S3-compatible service; leave out on AWS
  };
  const rootPath = env('S3_ROOT_PATH', 'cms'); // a shared prefix, when other services use the buckets
  return {
    publicS3: {
      baseUrl: env('PUBLIC_BASE_URL'), // the CDN or public domain
      rootPath,
      s3Options: { ...client, params: { Bucket: env('PUBLIC_BUCKET'), ACL: undefined } },
    },
    privateS3: {
      rootPath,
      s3Options: {
        ...client,
        params: {
          Bucket: env('PRIVATE_BUCKET'),
          ACL: 'private' as const,
          signedUrlExpires: 15 * 60,
        },
      },
    },
  };
};

export const createUploadRouter = (params: Core.Config.Shared.ConfigParams) => {
  const { publicS3, privateS3 } = s3Routes(params);
  return defineRouter({
    routes: [
      defineRoute({
        name: 'public',
        // Admin and server-side uploads into /Public. Content API uploads never land here.
        test: and(or(fromAdmin(), fromServer()), inFolder('/Public/**')),
        provider: awsS3,
        providerOptions: publicS3,
      }),
      defineRoute({
        name: 'private',
        test: never(), // only takes what fallback sends it
        provider: awsS3,
        providerOptions: privateS3,
      }),
    ],
    fallback: 'private',
  });
};
```

- **Module**: call `createUploadRouter` from `config/plugins.ts` as in
  [Keeping the router in its own module](#keeping-the-router-in-its-own-module).
- **`ACL: undefined` on the public route, written out.** When `params` has no `ACL` key at all,
  `@strapi/provider-upload-aws-s3` sets `public-read`
  ([source, v5.68.0](https://github.com/strapi/strapi/blob/v5.68.0/packages/providers/upload-aws-s3/src/index.ts#L323)),
  which buckets with ACLs disabled (the AWS default since April 2023) reject. With the key present
  but `undefined`, no ACL header is sent
  ([source](https://github.com/strapi/strapi/blob/v5.68.0/packages/providers/upload-aws-s3/src/index.ts#L367)),
  and public reads are left to the bucket policy or the CDN. The provider behaves this way in
  5.65.0 through 5.68.0.
- **`ACL: 'private'` on the private route, and ACLs enabled on its bucket.** The provider's
  `isPrivate()` is true only for that value, and without it Strapi never asks for signed URLs. The
  provider also sends it as an `x-amz-acl: private` header, and a bucket with ACLs disabled
  (Object Ownership **Bucket owner enforced**, the AWS default since April 2023) rejects every
  upload that names an ACL other than `bucket-owner-full-control`
  ([AWS docs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/about-object-ownership.html)).
  The upload then fails with `AccessControlListNotSupported`, and on this route that means every
  Content API upload fails. On AWS, set the private bucket's Object Ownership to **Bucket owner
  preferred**, which enables ACLs and still makes you the owner of what the app uploads. The
  public bucket can stay on Bucket owner enforced, since it gets no ACL header.
- **No `baseUrl` on the private route.** With one, the provider treats every stored URL as foreign
  and never signs it, so private files get plain URLs that don't open.
- **`signedUrlExpires`** (seconds, inside `params`) sets how long signed URLs last; the default is
  15 minutes.
- **`rootPath`** prefixes every key, so a bucket shared with other services keeps the app's files
  under one prefix. Use the same one on both routes.
- **Start-up**: create `/Public`, or admin uploads into folders fail and
  [`checkRouterSetup()`](#checking-the-setup-at-startup-checkroutersetup) reports it missing.
  `setApiUploadFolder()` is optional: Content API uploads go to the private bucket either way (they
  fail `or(fromAdmin(), fromServer())`, so `inFolder()` never runs), and it only files them under
  `/Private` in the Media Library instead of `API Uploads`:

  ```ts
  // src/index.ts
  import type { Core } from '@strapi/strapi';
  import { ensureFolder, setApiUploadFolder } from '@all1ndev/strapi-provider-upload-router';

  export default {
    async bootstrap({ strapi }: { strapi: Core.Strapi }) {
      await ensureFolder(strapi, '/Public');
      await setApiUploadFolder(strapi, '/Private');
    },
  };
  ```

- **Moving a file doesn't change its bucket.** The route is chosen once, at upload. A file uploaded
  to the root and later moved into `/Public` stays private, with signed URLs that expire, so
  content that embeds it as a public asset breaks. A file moved out of `/Public` stays readable
  from the public bucket. To move one, upload it again into the right folder and delete the old
  one. [`findMisroutedFiles()`](#files-on-the-wrong-route-findmisroutedfiles) can't find these
  files here: the public route's test reads the upload request (`fromAdmin()`, `fromServer()`), so
  it lists every file as `unknown`. Check them in a script of your own instead. `folderPath` holds
  path ids (`'/1/4'`), not names (see [Writing tests](#writing-tests)), so take `/Public`'s from
  `(await ensureFolder(strapi, '/Public')).path`. A file is in `/Public` when its `folderPath`
  equals that path or starts with it plus `/`. Compare that with the route
  `readRouterMetadata(file)?.primary` names.
- **CSP**: allow both buckets' origins, signed URLs included, with
  [`s3AssetOrigins()`](#security-headers-csp), from the same options the routes use:

  ```ts
  // config/middlewares.ts
  import type { Core } from '@strapi/strapi';
  import { s3AssetOrigins } from '@all1ndev/strapi-provider-upload-router';
  import { s3Routes } from '../src/upload-router';

  export default (params: Core.Config.Shared.ConfigParams) => {
    const assets = [...new Set(Object.values(s3Routes(params)).flatMap(s3AssetOrigins))];
    return [
      // … 'strapi::security' with assets in 'img-src' and 'media-src', as in that section
    ];
  };
  ```

- **Uploads that run script**: the public bucket serves files inline, so refuse HTML, scripts and
  the like with [`scriptableMimeTypes()`](#refusing-files-that-run-script-scriptablemimetypes).
- **CORS**: allow the admin origin on the private bucket, or its thumbnails stay blank (see
  [CORS on private buckets](#cors-on-private-buckets)).

## The exactly-one-match rule

When a file is uploaded, the router runs **every** route's `test` (concurrently; tests may be async).

- **One match:** the file goes there.
- **More than one match:** the upload fails, and the admin shows
  `Upload router: "report.pdf" matched 2 routes (private, documents); exactly one is required.`
- **No match:** the file goes to `fallback` if you set one, otherwise the upload fails with a
  similar message.
- **A test that throws, or returns anything but `true` or `false`** (`undefined`, `'yes'`, `1`), fails
  the upload with the route's name and the test's error. A JavaScript config can't rely on
  TypeScript to catch a test that forgot its `return`, and counting it as a miss would let
  `not()` turn it into a match.

Errors are Strapi `ApplicationError`s, so the admin shows the message instead of a generic 500.
Content API clients (`/api/upload`) get only
`Upload router: this file could not be uploaded. The server log has the details.`, since the full
message names your routes and can carry a route test's own error; the router logs the full message
with Strapi's logger, and `onError` receives the original error. Errors from a route's provider
(such as a size limit) reach the client unchanged.

When one file of a multi-file upload fails, Strapi 5.67.0 and later remove the files of that
request that did upload ([strapi/strapi#28616](https://github.com/strapi/strapi/pull/28616)), through
the router's `delete`; 5.66.0 and earlier keep them. `onRoute` has already run for those files.

## Writing tests

Tests run **only for originals, before upload**. Image formats never run them: Strapi uploads
formats as separate files without folder information, so the router sends each format to the
route its original went to. If the router doesn't know a format's original (it remembers originals
for `formatRouteTtlMs`, in the process that uploaded them), that format's upload fails rather than
risk a private image's thumbnail landing in a public bucket.

A test is `(file, context) => boolean | Promise<boolean>`. Start with the
[helpers](#test-helpers); write your own when they don't fit.

`file` is a frozen copy of the file. Fields you can rely on for files uploaded through the admin or
the REST upload API:

| Field                        | Example                                | Notes                                                                          |
| ---------------------------- | -------------------------------------- | ------------------------------------------------------------------------------ |
| `name`                       | `'report.pdf'`                         | The uploaded file name.                                                        |
| `ext`                        | `'.pdf'`                               | With the dot.                                                                  |
| `mime`                       | `'application/pdf'`                    |                                                                                |
| `size` / `sizeInBytes`       | `12.5` / `12500`                       | `size` is in **kilobytes**.                                                    |
| `hash`                       | `'report_1a2b3c4d5e'`                  | Generated by Strapi.                                                           |
| `folder`                     | `4`                                    | Numeric folder id, or `undefined` at the root.                                 |
| `folderPath`                 | `'/1/4'`                               | See below.                                                                     |
| `alternativeText`, `caption` |                                        | When the uploader set them.                                                    |
| `related`                    | `[{ __type, id, __pivot: { field } }]` | Content API uploads attached to an entry. See [`forRelation()`](#forrelation). |

> ⚠️ **Folder paths are ids, not names.** Strapi's `folderPath` is built from internal folder
> _path ids_, like `'/1/4'` (and `'/'` at the root). They are not the folder's database id and
> never contain folder names, so `file.folderPath === '/private'` never matches. Use
> [`inFolder()`](#infolder).

Files that plugins or `strapi import`/`strapi transfer` upload may carry fewer fields, so write
tests that tolerate a missing `name` or `folderPath`.

> 🔐 **Know who controls each field.** `name`, `ext` and `mime` come from the uploader's request,
> and so do `ref`, `refId` and `field` on Content API uploads ([`forRelation()`](#forrelation)).
> They're fine for sorting files, but someone uploading through the Content API can set them to
> anything, so they shouldn't be what decides whether a file is kept private. Folders, the
> uploader's API and role, and your own database lookups are set by your app, not by the request.

`context.strapi` is the running Strapi instance, for tests that need the database or a service:

```ts
test: async (file, { strapi }) => {
  const tag = await strapi.db.query('api::tag.tag').findOne({ where: { name: file.caption } });
  return tag?.private === true;
},
```

Strapi doesn't pass its instance to upload providers, so the router supplies it here; your config
doesn't need the global `strapi`, which Strapi plans to remove in its next major version. Reading
`context.strapi` outside a running Strapi throws; tests that don't read it work anywhere, and
[`fakeStrapi()`](#checking-a-config-explainroute) stands in for Strapi in unit tests.

## Test helpers

Ready-made tests, all importable from the package. Each returns a test you can pass to `test` or
combine.

| Helper                                            | Matches                                                                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `inFolder('/private/**')`                         | Files in a Media Library folder: `/private` alone, `/private/*` its direct subfolders, `/private/**` all of it.        |
| `inUserFolder({ usersPermissions: (user) => … })` | Files in the uploader's own folder, such as `/users/<id>/**`. See below.                                               |
| `byMime('image/*', 'application/pdf')`            | Files whose MIME type is one of these; `type/*` matches a whole type, `*/*` any. Patterns are lowercase.               |
| `byExt('pdf', '.docx')`                           | Files with one of these extensions, with or without the dot. Case-insensitive.                                         |
| `byName(/^invoice-/i)`                            | Files whose name matches one of these regular expressions.                                                             |
| `largerThan(50 * 1024 * 1024)`                    | Files larger than this many bytes.                                                                                     |
| `smallerThan(1024 * 1024)`                        | Files smaller than this many bytes.                                                                                    |
| `imageLargerThan({ width: 4000 })`                | Images wider than `width` or taller than `height`.                                                                     |
| `forRelation('api::invoice.invoice')`             | Files the upload attaches to an entry of this content type (optionally one field). See below.                          |
| `fromAdmin()` / `fromContentApi()`                | Files uploaded through the admin panel / the Content API (`/api/upload`). See below.                                   |
| `fromServer()`                                    | Files uploaded outside an admin or Content API request: `bootstrap()`, scripts, cron jobs, plugins.                    |
| `byRole({ admin: ['strapi-editor'] })`            | Files uploaded by a signed-in user with one of these roles.                                                            |
| `byUploader(({ strategy }) => …)`                 | Files whose uploader (API, auth strategy, user) your function accepts.                                                 |
| `and(a, b, …)`                                    | Files every test matches. Stops at the first miss.                                                                     |
| `or(a, b, …)`                                     | Files any test matches. Stops at the first match.                                                                      |
| `not(a)`                                          | Files the test doesn't match.                                                                                          |
| `never()`                                         | No file. For a route that only takes what [`fallback`](#fallback-legacy-files-and-migrating-an-existing-app) sends it. |

Like the router, the combinators fail when a test inside them returns anything but `true` or
`false`. Helpers check their arguments when your config loads, so `byMime('pdf')` fails at startup, not on the first upload.

### Patterns checked by the type checker

`inFolder()`, `ensureFolder()`, `byMime()` and `byExt()` check string literals at compile time too,
with the message they would throw at startup:

```ts
inFolder('private/**');
// Argument of type '"private/**"' is not assignable to parameter of type
// '"inFolder(\"private/**\"): start the path with \"/\" (the top of the Media Library): inFolder('/private/**')."'.
byMime('pdf'); // byMime(): "pdf" is not a lowercase MIME type such as 'application/pdf', or a range such as 'image/*'.
```

A template literal such as `` `/users/${user.id}` `` is checked as far as its fixed parts go. A
plain `string`, for example one read from an environment variable, is a type error: check it first
with the guard of the same name. For a bad value it throws a `BrandError` at the line that reads
it, whose reason is the helper's message:

| Guard                     | For                                 | Accepts                             |
| ------------------------- | ----------------------------------- | ----------------------------------- |
| `FolderPattern(value)`    | `inFolder()`                        | `'/private'`, `'/private/**'`       |
| `FolderPath(value)`       | `ensureFolder()` (and `inFolder()`) | `'/private'`, with no wildcard      |
| `MimeRange(value)`        | `byMime()`                          | `'image/png'`, `'image/*'`, `'*/*'` |
| `MimeEssence(value)`      | `byMime()`, matched exactly         | `'application/pdf'`                 |
| `DotlessExtension(value)` | `byExt()`                           | `'pdf'`                             |
| `DottedExtension(value)`  | `byExt()`                           | `'.pdf'`                            |

```ts
import { FolderPattern, inFolder, MimeRange } from '@all1ndev/strapi-provider-upload-router';

const privateFolder = inFolder(FolderPattern(env('PRIVATE_FOLDER', '/private/**')));
if (MimeRange.is(value)) byMime(value); // narrows instead of throwing
MimeRange.assert(value); // throws or narrows
```

They follow [`@branded-types/guards`](https://github.com/all1ndev/branded-types/tree/main/packages-public/guards#readme):
`Guard(value)` returns the value as the checked type, `Guard.is(value)` narrows, and
`Guard.assert(value)` throws or narrows. `Guard(value)` checks a literal at compile time too, so
`FolderPattern('private')` and `MimeRange('Image/PNG')` are type errors like `inFolder('private')`. The MIME and extension guards are `@branded-types/guards`' own, re-exported so an app needn't depend on it.

Some combinations:

```ts
// Big videos to cheap storage, everything else to the main bucket.
const bigVideo = and(byMime('video/*'), largerThan(100 * 1024 * 1024));
routes: [
  defineRoute({ name: 'archive', test: bigVideo, … }),
  defineRoute({ name: 'main', test: not(bigVideo), … }),
];

// Private: the "private" folder, plus every PDF anywhere.
test: or(inFolder('/private/**'), byExt('pdf')),
```

When routes are exact complements like these, `not()` keeps them in step. A `fallback` route is
the other way to catch everything the specific routes don't take.

### `inFolder()`

`inFolder('/private/**')` makes a folder in the admin act as a private area: create a folder named
`private` at the top level of the Media Library, and every file uploaded into it, or into any
folder inside it, matches.

The pattern is Strapi's `folderPath` with names instead of path ids: where a file in
_clients → acme_ has `folderPath` `'/3/7'`, you write `'/clients/acme'`. A leading `/`, one name per
level, and optionally a wildcard as the last segment:

| Pattern         | Matches files in                                            |
| --------------- | ----------------------------------------------------------- |
| `'/private'`    | `private` only                                              |
| `'/private/*'`  | the folders directly inside `private`, not `private` itself |
| `'/private/**'` | `private` and every folder below it, at any depth           |

> ⚠️ **For a private area, use `/**`.** With `'/private'`, files uploaded into a subfolder someone
> creates later (say `/private/reports`) don't match, and with a `not(…)` public route they go to
> the public bucket.

**A missing folder fails the upload.** If the folder doesn't exist (someone renamed or deleted it,
or it was never created), `inFolder()` throws for every file uploaded into a folder, and those
uploads fail with a message naming the pattern; `not(inFolder(…))` fails too instead of matching.
Admin uploads at the root never look the folder up and are routed as usual; Content API uploads
land in Strapi's `API Uploads` folder, so they fail too. Create the folder again, or
change the pattern, and the next upload works (also with `cacheMs`: a missing folder isn't cached).

**Uploads at the root are outside every folder.** With `not(inFolder('/private/**'))` they go to
the public route. To keep everything private unless it is in a public folder, name what is public
and let everything else fall to the private route:

```ts
routes: [
  defineRoute({ name: 'public', test: inFolder('/public/**'), … }),
  defineRoute({ name: 'private', test: never(), … }), // only takes what fallback sends it
],
fallback: 'private', // anything not in /public, including uploads at the root
```

Which one fits depends on whether a file uploaded without a folder should be public or private.

- Names start at the top of the Media Library: a folder named `private` inside another folder
  doesn't match `'/private/**'`; write `'/docs/private/**'` for that one.
- Anything else fails at startup with the corrected call: a missing leading `/`, a trailing `/`,
  `//`, a name with spaces at either end (Strapi doesn't allow those), a wildcard anywhere but the
  last segment (`'/private/*/reports'`), or the root alone (`'/'`, `'/**'`). A folder whose name
  contains `*` can't be targeted.
- **Looked up on each upload.** Strapi's `folderPath` holds path ids, so the helper finds the
  folder by name in the database (Strapi keeps names unique among siblings) and compares paths.
  Renaming or moving folders takes effect without a restart. Every route's test sees the same
  file, so `inFolder('/private/**')` and `not(inFolder('/private/**'))` (or any patterns on the same
  folder) share one lookup per upload.
- **Moving folders on Strapi 5.66.0 and earlier** can leave the moved folders' subfolders with
  wrong paths ([strapi/strapi#28509](https://github.com/strapi/strapi/pull/28509), fixed in
  5.67.0). A file in such a subfolder may then not match `'/private/*'`, or after a bulk move of a
  folder together with its parent, `'/private/**'`, and goes to the other route. Until you upgrade,
  don't move folders inside the private area, or check uploads with
  [`explainRoute()`](#checking-a-config-explainroute) after a move.
- **Renaming or deleting the folder** fails uploads into folders until a folder with that name
  exists again (see above). Files already stored stay where they are.
- **Creating the folder at startup.** `ensureFolder(strapi, '/private')` creates the folder, and
  any missing folders above it, through Strapi's folder service, and does nothing when it exists.
  Call it from your app's `bootstrap()` so a fresh install works before anyone creates the folder
  in the admin:

  ```ts
  // src/index.ts
  import { ensureFolder } from '@all1ndev/strapi-provider-upload-router';

  export default {
    async bootstrap({ strapi }) {
      await ensureFolder(strapi, '/private'); // { id: 1, path: '/1', created: ['/private'] } the first time
    },
  };
  ```

  It takes the same names as `inFolder()`, without a wildcard. It writes by default, since it only
  adds folders. It's deliberately not an `inFolder()` option: a missing folder fails uploads so
  that a renamed private folder can't send files to the public route, and a test that created it
  would hide that. For the same reason, after someone renames `private`, the next restart creates
  a new, empty `private`: uploads work again, and the renamed folder's files stay where they are.
  Instances starting at the same moment can each create the folder, leaving two folders with one
  name (the Media Library has the same race); on a cluster, call it from one instance.

- **Choosing the folder of Content API uploads.** Content API uploads that name no folder go to
  Strapi's `API Uploads` folder (see below). `setApiUploadFolder(strapi, '/private')` sends them to
  `/private` instead, creating it like `ensureFolder()` does, so with `inFolder('/private/**')`
  your end users' uploads land on the private route:

  ```ts
  // src/index.ts
  import { setApiUploadFolder } from '@all1ndev/strapi-provider-upload-router';

  export default {
    async bootstrap({ strapi }) {
      await setApiUploadFolder(strapi, '/private'); // { id: 1, path: '/1', created: [], previous: 3 }
    },
  };
  ```

  It writes the upload plugin's own setting (the `api-folder` key of the `upload` plugin's store),
  which keeps pointing at the folder by id. `previous` is the folder it pointed at before
  (`undefined` before the first Content API upload). Call it from `bootstrap()`, so that after
  someone renames or deletes the folder, the next restart points it at `/private` again. A client
  that sends a `folder` id still uploads there.

  > [!WARNING]
  > Until that restart, uploads can quietly go to the other route. If someone deletes `/private`
  > and creates it again, the new folder gets a new id. Strapi can't find the stored one, so it
  > creates a new top-level `API Uploads` folder and sends Content API uploads without a folder
  > there. `inFolder('/private/**')` still finds `private`, so nothing fails, and those uploads take
  > the route for files outside it (the public one, in the example) until the app restarts. Without
  > the new `private`, they fail instead, which is safe.

- **Caching across uploads (`cacheMs`).** By default every upload queries the folders table again
  (one small query per name in the path). `inFolder('/private/**', { cacheMs: 60_000 })` reuses the
  answer for a minute instead. Renaming, moving, deleting or creating the folder then takes up to
  that long to affect routing. Concurrent uploads share one query, and neither a failed query nor a missing folder is kept.
  Each `inFolder()` call has its own cache, so build the test once and reuse it:

  ```ts
  const inPrivateFolder = inFolder('/private/**', { cacheMs: 60_000 });
  // private route: test: inPrivateFolder    public route: test: not(inPrivateFolder)
  ```

What to know before relying on it:

- **Routing happens only at upload.** Moving an existing file into `private` (drag and drop, or
  "Move") only changes its folder in the database; the file stays in the public bucket with its
  public URL. To make a file private, upload it into the folder.
- Content API uploads (`/api/upload`) without a folder land in Strapi's top-level `API Uploads`
  folder (checked on Strapi 5.66.0 and 5.67.0), not at the root: `inFolder('/private/**')` doesn't match them,
  but they do look the folder up, so while `private` is missing they fail too. To put them in a
  folder of your choice, use [`setApiUploadFolder()`](#infolder).

### `inUserFolder()`

Gives each user their own area without a route per user: each upload is matched against a folder
built from the signed-in user. A route is a provider instance whose name is stored with every
file, so one route per user would mean thousands of clients and route names.

```ts
const inOwnFolder = inUserFolder({
  usersPermissions: (user) => `/users/${user.id}/**`, // end users of your frontend
  admin: (user) => `/editors/${user.id}/**`, // admin panel users
});
routes: [
  defineRoute({ name: 'private', test: inOwnFolder, … }),
  defineRoute({ name: 'public', test: not(inOwnFolder), … }),
];
```

Each function gets the signed-in user (read from the session, not from fields the client sends)
and returns an [`inFolder()`](#infolder) pattern, which is then matched like `inFolder()`'s,
`cacheMs` option included. The function may be async.

- **One function per kind of user.** Admin users and Users & Permissions users are separate tables
  with separate ids: admin user 1 and end user 1 are different people. So, as in
  [`byRole()`](#who-uploaded-fromadmin-fromcontentapi-fromserver-byrole-byuploader), `admin` only runs for
  admin panel users and `usersPermissions` only for signed-in Users & Permissions users. Give only
  one and the other kind never matches.
- **No match without a user:** API tokens, the Public role, and uploads outside a request
  (`strapi import`/`transfer`, scripts) don't match, and neither do uploads at the root.
- **A user without a folder doesn't match.** Unlike `inFolder()`, a missing folder doesn't fail the
  upload: most users have no folder until someone creates one. On its own, renaming the parent
  folder (`/users`) would then send uploads into the renamed folders to the other route, as if the
  users had none. Put `inFolder()` on the parent in front, which fails uploads into folders while
  the parent is missing, lets [`checkRouterSetup()`](#checking-the-setup-at-startup-checkroutersetup)
  check it, and skips the user lookup for uploads elsewhere:

  ```ts
  const inOwnFolder = and(
    inFolder('/users/**'), // fails while /users is renamed or deleted
    inUserFolder({ usersPermissions: (user) => `/users/${user.id}/**` }),
  );
  ```

  A file uploaded under `/users` but not into the uploader's own folder (another user's, or one
  renamed) still doesn't match `inOwnFolder`. Decide where those go: for example,
  `inFolder('/users/**')` alone on the private route keeps everything under `/users` private.

- **A function that returns anything but a valid pattern fails the upload**, with a message
  naming the function: a non-string, `''`, or a pattern `inFolder()` would refuse (`'/**'`).
- With `cacheMs`, each resolved folder is cached on its own, and expired entries are dropped.
- **It doesn't create the user's folder or put uploads into it.** Strapi picks the upload's folder
  before the router runs. A Content API upload goes into the folder whose id the client sends in
  `folder` (`API Uploads` without one), and **Strapi doesn't check that the folder belongs to the
  uploader**: any signed-in user can upload into another user's folder. `inUserFolder()` keeps
  such a file off the route it would have had in its owner's folder, but the file still lands
  there. So choose the folder on the server: a middleware on the upload route that creates the
  user's folder the first time and replaces whatever `folder` the client sent:

  ```ts
  // src/middlewares/own-upload-folder.ts
  import { ensureFolder } from '@all1ndev/strapi-provider-upload-router';

  export default (_config, { strapi }) =>
    async (ctx, next) => {
      const { auth, user } = ctx.state;
      if (auth?.strategy?.name === 'users-permissions' && user && ctx.query.id === undefined) {
        const { id } = await ensureFolder(strapi, `/users/${user.id}`);
        ctx.request.body = { ...ctx.request.body, folder: String(id) };
      }
      await next();
    };
  ```

  ```ts
  // src/index.ts: attach it to POST /api/upload, where it runs after authentication
  export default {
    register({ strapi }) {
      const route = strapi
        .plugin('upload')
        .routes['content-api'].routes.find((r) => r.method === 'POST' && r.path === '/');
      route.config = {
        ...route.config,
        middlewares: [...(route.config?.middlewares ?? []), 'global::own-upload-folder'],
      };
    },
  };
  ```

  Every upload by a signed-in Users & Permissions user then lands in `/users/<id>`, whatever the
  client asks for; API tokens and the Public role are left alone, as are replacements (`?id=`).
  Also create the folder when the user signs up. `ensureFolder()` doesn't lock, so a new user's
  first uploads, sent in parallel, could each create a `/users/<id>`; `inUserFolder()` finds one
  of them, and files in the other go to the other route. Created at signup, the folder exists
  before the user can upload:

  ```ts
  // src/index.ts, in bootstrap({ strapi })
  strapi.db.lifecycles.subscribe({
    models: ['plugin::users-permissions.user'],
    async afterCreate({ result }) {
      try {
        await ensureFolder(strapi, `/users/${result.id}`);
      } catch (error) {
        strapi.log.warn(`could not create the folder of user ${result.id}: ${error}`); // the middleware retries
      }
    },
  });
  ```

  The hook catches errors so a failed folder doesn't fail the signup. The middleware still creates
  the folder for users who signed up before the hook, so no script is needed for them. Name
  folders by id: usernames and emails change, and a `/` in one would add a level. The
  [playground](https://github.com/all1ndev/strapi-provider-upload-router/tree/main/packages/playground)
  runs this middleware and hook in its end-to-end tests (checked on Strapi 5.68.0). Admin users pick folders
  in the Media Library, so for them create the folders yourself (`ensureFolder()` returns the
  folder's `id`).

- [`checkRouterSetup()`](#checking-the-setup-at-startup-checkroutersetup) can't check these
  folders, and [`findMisroutedFiles()`](#files-on-the-wrong-route-findmisroutedfiles) lists files
  it would need as `unknown`: both depend on who uploaded.

### `forRelation()`

A Content API upload can attach the file to an entry in the same request, with `ref` (the content
type), `refId` (the entry's `documentId` or id) and `field`:

```sh
curl -X POST http://localhost:1337/api/upload \
  -H "Authorization: Bearer $TOKEN" \
  -F files=@invoice-42.pdf \
  -F ref=api::invoice.invoice -F refId=$DOCUMENT_ID -F field=pdf
```

`forRelation('api::invoice.invoice')` matches that upload; `forRelation('api::invoice.invoice',
'pdf')` matches only uploads into the `pdf` field. Server code that calls Strapi's upload service
with `ref`, `refId` and `field` works the same way. Component uids (`'shared.seo'`) work too.

If your app generates its types (`strapi ts:generate-types`, which Strapi also runs on
`strapi develop`), `forRelation()` checks its arguments against them: the editor suggests your
content types and, for the field, only that content type's media fields, and a typo such as
`forRelation('api::invoice.invoice', 'pfd')` fails type-checking. Without generated types, any
uid shaped like Strapi's (`'api::invoice.invoice'`, `'shared.seo'`) and any field type-check. A
uid you build at runtime is a `string`, which never type-checks: cast it,
`forRelation(uid as UID.ContentType)` (`import type { UID } from '@strapi/types'`), and the
config check at startup still rejects a malformed one.

It does **not** see files attached later: uploading in the Content Manager, or picking a file from
the Media Library for a media field, uploads the file unattached and links it when the entry is
saved. For admin uploads, route by folder instead.

### Who uploaded: `fromAdmin()`, `fromContentApi()`, `fromServer()`, `byRole()`, `byUploader()`

These read the HTTP request that triggered the upload (Strapi's request context):

- `fromAdmin()` matches uploads through the admin panel: the Media Library, and media fields in
  the Content Manager.
- `fromContentApi()` matches uploads through `/api/upload`: your frontend's users, API tokens, or
  the Public role. For example, keep end-user uploads out of the bucket your editors use:
  `test: fromContentApi()` on one route, `test: not(fromContentApi())` on the other.
- `fromServer()` matches uploads outside an admin panel or Content API request: `bootstrap()`,
  seed scripts, cron jobs, plugins uploading on their own, and `strapi import`/`strapi transfer`.
  It matches exactly the uploads the other two don't, so every upload matches one of the three.
  For example, admin and server-side uploads into a public folder:
  `and(or(fromAdmin(), fromServer()), inFolder('/public/**'))`. Server code that runs during a
  request counts as that request's upload: a lifecycle hook or service that uploads a generated
  PDF while handling `POST /api/invoices` matches `fromContentApi()` (and the end user's
  `byRole()`), not `fromServer()`.
- `byRole({ admin, usersPermissions })` matches a signed-in user's role. `admin` lists admin panel
  roles by code (`'strapi-super-admin'`, `'strapi-editor'`, `'strapi-author'`) or name;
  `usersPermissions` lists Users & Permissions roles by type (`'authenticated'`) or name. Each list
  only matches users of its own kind, so a Users & Permissions role named `Editor` never passes for
  the admin role `Editor`. Uploads with an API token or through the Public role have no user and
  don't match: `byRole({ admin: ['strapi-editor'], usersPermissions: ['authenticated'] })`. The
  editor suggests Strapi's own roles (`AdminRoleName`, `UsersPermissionsRoleName`), and any custom
  role name is accepted.
- `byUploader(fn)` calls `fn({ api, strategy, user }, file)`, for anything else. `api` is
  `'admin'` or `'content-api'`; `strategy` is the auth strategy as Strapi names it (`'admin'`,
  `'admin-token'`, `'users-permissions'`, `'content-api-token'`); `user` is the signed-in user, if
  any. For example, `byUploader(({ strategy }) => strategy === 'content-api-token')` for uploads
  made with an API token. `isAdminUploader(uploader)` (a signed-in admin user, including admin
  API tokens) and `isUsersPermissionsUploader(uploader)` (a signed-in Users & Permissions user, not
  the Public role) narrow `user` to your app's generated `admin::user` and
  `plugin::users-permissions.user` types, so you can read its fields without casts:

  ```ts
  byUploader(
    (uploader) => isUsersPermissionsUploader(uploader) && uploader.user.confirmed === true,
  );
  ```

  Without generated types, `user` stays a `Record<string, unknown>`.

> ⚠️ **Uploads outside a request match `fromServer()` and none of the other helpers here:**
> `strapi import`/`strapi transfer`, seed scripts, cron jobs, and plugins uploading on their own.
> `not(fromAdmin())` _does_ match them, so check which route they should land on.

## Checking a config: `explainRoute()`

`explainRoute(options, file, context?)` tells you where a file would go, and why, without
uploading anything. It checks the options like the router does but never calls a provider's
`init()`, so it needs no credentials. Use it in your own tests before deploying a rules change:

```ts
import { explainRoute } from '@all1ndev/strapi-provider-upload-router';

const decision = await explainRoute(uploadRouter, { name: 'invoice.pdf', ext: '.pdf' });
// {
//   route: 'private',            // undefined when the upload would fail
//   reason: 'match',             // 'match' | 'fallback' | 'no-match' | 'several-matches' | 'test-threw'
//   matched: ['private'],
//   tests: { private: { result: true }, public: { result: false } },
//   error: undefined,            // the router's error message when route is undefined
// }
```

`uploadRouter` is your router's options, the object you pass to Strapi as `providerOptions`:
build it in a module of its own to use it in tests (see
[Keeping the router in its own module](#keeping-the-router-in-its-own-module)). `file` needs only
the fields your tests read. Tests that use `context.strapi` (`inFolder()`, the
uploader helpers) need a Strapi instance: pass it as `explainRoute(options, file, { strapi })`.
Without one, those tests report `{ threw: 'the Strapi instance is not available…' }`.

**In unit tests, use the test doubles** instead of a running Strapi. `fakeStrapi()` answers the
folder lookups `inFolder()` makes and the request the uploader helpers read, and `uploadedFile()`
builds a file the way Strapi does (`ext`, `hash`, `mime` from the extension, `size` in kilobytes
and `sizeInBytes`), in a folder of `fakeStrapi()`'s Media Library:

```ts
import { explainRoute, fakeStrapi, uploadedFile } from '@all1ndev/strapi-provider-upload-router';

const strapi = fakeStrapi({
  folders: ['/private/reports'], // also creates /private
  uploader: { api: 'admin', strategy: 'admin', user: { roles: [{ code: 'strapi-editor' }] } },
});
const file = uploadedFile({ name: 'q3.pdf', folder: '/private/reports', size: 2_000_000 });
expect((await explainRoute(uploadRouter, file, { strapi })).route).toBe('private');
```

- `folders` are paths of names. The fake folders' paths are made of names too, so `uploadedFile()`
  gives `folderPath: '/private/reports'` where Strapi would give path ids such as `'/1/4'`; build
  files with `uploadedFile()` rather than setting `folderPath` yourself.
- `uploader` is what [`byUploader()`](#who-uploaded-fromadmin-fromcontentapi-fromserver-byrole-byuploader)
  receives: `api`, `strategy` and `user`. Without it, the upload has no request, as in a script.
- `uploadedFile({ related: [{ uid: 'api::invoice.invoice', field: 'files' }] })` attaches the
  upload to an entry, for [`forRelation()`](#forrelation), checked against your generated types
  the same way. Any other field you pass (`caption`, `alternativeText`…) is kept.
- Anything else on `fakeStrapi()` throws, naming what was read (`strapi.db.query('api::tag.tag')`),
  so a test of your own that queries the database needs its own stand-in.

To check against real folders, run `explainRoute()` from a script that loads Strapi (see the
[migration script](#fallback-legacy-files-and-migrating-an-existing-app)), with `folderPath` set
to a real folder's `path`.

## Hooks and logging

```ts
providerOptions: {
  routes: [/* … */],
  onRoute: ({ file, route, reason, decision }) => { /* … */ },
  onError: ({ action, file, route, error }) => { /* … */ },
  debug: true,
}
```

- **`onRoute`** runs once per uploaded file. `reason` is `'match'` or `'fallback'` for originals
  (with `decision`, the same report `explainRoute()` returns), and `'format'` or `'restore'` for
  image formats following their original. Use it for audit logs or metrics.
- **`onError`** runs when an upload, replace, delete, signed URL or size check fails, before the
  error goes back to Strapi. `action` is `'upload'`, `'replace'`, `'delete'`, `'getSignedUrl'` or `'checkFileSize'`, and `route` is the route the router had reached, if any. Strapi signs a file's
  URL before deleting it, so a file the router can't place fails as `getSignedUrl` first.
- **`debug`**: `true` logs every routing decision and error through Strapi's logger at `info`
  level (`Upload router: "a.png" -> route "public" (test matched)`); a function receives each
  message instead.

Inside `defineRouter()`, `route` (and `decision`'s `matched` and `tests`) are typed with your route
names. `file` is a frozen copy. Hooks aren't awaited and can't affect the upload: if one throws or
rejects, the router logs the error and carries on.

What they expose:

- **`onRoute` and `onError`** get every field of the file except its content: `buffer`, `stream`
  and `getStream` are left out, so a hook can't read or consume the upload. Everything else is
  there, including `name`, `alternativeText`, `caption`, `folderPath`, `related`,
  `provider_metadata` and `url`. `onError`'s `error` can carry a route test's or a provider's own
  error message. Treat what you forward to an audit log or a metrics service accordingly.
- **`debug`** messages contain the file name, the route and, on failure, the error message.
  File names can contain personal data, and log pipelines often keep `info` logs. `debug` is meant
  for development: leave it off in production, or pass a function that filters what it logs.

## After upload: delete, signed URLs, replace

The router stores its decision in the file's `provider_metadata`:

```json
{
  "router": { "v": 1, "primary": "private", "targets": { "private": { "provider_metadata": {} } } }
}
```

Each child's own `provider_metadata` is kept under its target and handed back to that child.
Deleting and signing read this and **never run the tests again**, so changing the rules later
doesn't orphan existing files. Formats carry their own copy.

`readRouterMetadata(file)` reads it from a file row or format, for your own scripts and reports:
`{ v: 1, primary, targets }`, or `undefined` for a file the router didn't store.

- `isPrivate()` is `true` if **any** route's provider is private. Strapi then asks the router to sign
  URLs, and the router answers with the stored route's signed URL for private routes and the plain
  URL for public ones.
- URLs embedded in rich text or blocks reach the router without metadata. The router offers them to
  `legacyRoute` first and then to every other private route, and keeps the first signed URL that
  differs from the original (Strapi's own rule for those URLs).
- **Replacing** a file runs the tests again on the new file. If it lands in the same route and that
  provider supports `replace`, the router uses it (so the URL stays the same), passing the route's
  `actionOptions.replaceStream` (or `replace`) as the third argument, as Strapi does since
  [strapi/strapi#28105](https://github.com/strapi/strapi/pull/28105).
- If the replacement goes to **another route**, the router uploads it there first and only then
  deletes the old file, so a failed upload leaves the old file in place. If that delete fails, the
  router removes the new copy and the replace fails, with the file still on its old route.
- In the **same route without `replace`**, the old file is deleted first and the new one uploaded,
  like Strapi's own fallback: the new file keeps the old hash and can take the old file's key.
- The router reads action options **per route** only. Strapi's own `upload.config.actionOptions`
  reaches the router itself, which ignores it.

## Fallback, legacy files and migrating an existing app

Files uploaded before you installed the router have no router metadata, and their `provider`
column still says e.g. `aws-s3`. Strapi only calls the configured provider for rows whose
`provider` matches it, so the router never sees those files: deleting or signing them does nothing
until they're handed over.

To migrate:

1. Add a route for each old provider, with the **same storage** (same bucket, folder, options), so
   that route's provider finds the old files where they are.
2. Hand the old rows to the router with `migrateLegacyFiles()`, once. It changes only database
   rows: `provider` becomes the router, and each file's (and each format's) `provider_metadata` is
   wrapped in router metadata for the mapped route, keeping the old provider's own metadata inside.
   Stored files aren't touched. It's a **dry run by default**:

   ```js
   // scripts/migrate-files.mjs, run from the app folder with the server stopped, after `strapi build`
   import { createRequire } from 'node:module';
   import path from 'node:path';

   const require = createRequire(path.join(process.cwd(), 'package.json'));
   const { createStrapi } = require('@strapi/strapi');
   const { migrateLegacyFiles } = await import('@all1ndev/strapi-provider-upload-router');

   const strapi = await createStrapi({ distDir: path.join(process.cwd(), 'dist') }).load();
   const mapping = { 'aws-s3': 'archive', local: 'public' };
   console.log(await migrateLegacyFiles(strapi, mapping)); // dry run
   // { dryRun: true, migrated: { 'aws-s3': { route: 'archive', files: 1200 }, local: { … } },
   //   unmapped: { cloudinary: 3 } }   <- providers you didn't map
   if (process.argv.includes('--write'))
     await migrateLegacyFiles(strapi, mapping, { dryRun: false });
   await strapi.destroy();
   ```

   It refuses mappings to routes that aren't configured, and running it again finds nothing left
   to do. Rows with no provider at all (only possible if the table was edited by hand) are counted
   in `unmapped` under `null`. Back up the database first, as for any migration.

3. From then on the migrated files are ordinary router files: deleting, replacing and signing go
   to their route with the old provider's metadata. New uploads are routed by the tests.

**Without the helper**, for a single old provider: rewrite the column yourself
(`UPDATE files SET provider = '@all1ndev/strapi-provider-upload-router' WHERE provider = 'aws-s3';`,
where `files` is the default table) and set `legacyRoute` to the route with the old storage. Files
without router metadata then go to `legacyRoute`.

> ⚠️ Set `legacyRoute` (or `fallback`) **before** running `strapi import`/`strapi transfer` into a
> router app: the import deletes every existing asset first, and rows without router metadata need
> a route to be deleted from.

Restored rows keep the **source's** `provider_metadata` on Strapi 5.66.0 and earlier, so after a
transfer between two router apps, delete and signing use the source's route names: keep the same
route names (and storage) on both sides. Strapi 5.67.0 and later store what the destination router sets
([strapi/strapi#28105](https://github.com/strapi/strapi/pull/28105)), so the two apps can name their
routes differently; the end-to-end tests transfer between two such apps.

> ⚠️ **Exporting or transferring _from_ a router app needs absolute URLs on every route.** Strapi
> reads a file from disk only when its `provider` column is `local`; router files are downloaded
> from their URL (signed first, for private routes). A route whose provider stores relative URLs,
> like `@strapi/provider-upload-local`'s `/uploads/<file>`, makes `strapi export` and
> `strapi transfer` fail with `Failed to parse URL from /uploads/…`. Cloud providers (S3,
> Cloudinary, …) store absolute URLs and work. Importing or transferring _into_ a router app works
> with any route.

## Checking the setup at startup: `checkRouterSetup()`

Some mistakes only show up when an upload, delete or signed URL fails. `checkRouterSetup()` looks
for them up front. It only reads:

- every folder an `inFolder()` pattern names exists, including patterns inside `and()`, `or()` and
  `not()` (tests you write yourself aren't looked into). Folders named by `inUserFolder()` depend
  on who uploads, so they aren't checked; an info line lists the routes that use it;
- router files without router metadata have a route (`legacyRoute` or `fallback`);
- no files were stored by a route that is no longer configured.

```ts
// src/index.ts
import { checkRouterSetup, ensureFolder } from '@all1ndev/strapi-provider-upload-router';

export default {
  async bootstrap({ strapi }) {
    await ensureFolder(strapi, '/private');
    await checkRouterSetup(strapi, { throwOnProblems: true }); // refuse to start on a problem
  },
};
```

It returns `{ ok, problems }`, each problem with a `kind` and a `message` that says how to fix it,
and logs each problem as a warning. With `throwOnProblems: true` it throws one error listing them
all instead, so Strapi doesn't start. It runs only when you call it. The file checks page through
every file the router stored (`batchSize`, default 100); on a large table, pass
`checkFiles: false` to keep startup fast and run [`reportStoredRoutes()`](#whats-stored-where-reportstoredroutes)
from a script instead.

## What's stored where: `reportStoredRoutes()`

Each file's router metadata names the route that stored it, and deleting or signing the file later
goes to that route. Before you rename or remove a route, count what it holds. Run it from a script
(like the migration script above) or `bootstrap()`. It only reads, and pages through the files
table in batches (`batchSize`, default 100):

```js
console.log(await reportStoredRoutes(strapi));
// {
//   routes: {
//     public: { configured: true, files: 1200, formats: 3400 },
//     private: { configured: true, files: 0, formats: 0 },
//     archive: { configured: false, files: 3, formats: 0 },   <- removed from the config, files remain
//   },
//   withoutMetadata: { files: 2, formats: 0, route: 'public' }, <- legacyRoute, else fallback
//   otherProviders: { 'aws-s3': 12 },                          <- see migrateLegacyFiles()
// }
```

- A route with `files: 0` and `formats: 0` can be removed or renamed freely.
- A route with `configured: false` and files was renamed or removed while it held files: put it
  back in the config, or those files can't be deleted or signed. If you renamed it, run
  [`renameRoute()`](#renaming-a-route-renameroute).
- `withoutMetadata` counts router rows without router metadata (handed over by hand). They go to
  `route`; when it is `undefined` (no `legacyRoute` or `fallback`), deleting or signing them fails.

## Files on the wrong route: `findMisroutedFiles()`

Routing happens only at upload. A file moved into the private folder afterwards stays in the
public bucket, and changing the rules doesn't move files stored under the old ones.
`findMisroutedFiles()` re-runs the current route tests on every stored original, with its
current folder, and lists the files whose stored route differs. It only reads; moving a file is
up to you (download it, upload it again into the right folder, delete the old one):

```js
const { checked, misrouted, unknown, failed } = await findMisroutedFiles(strapi);
// misrouted: [{ id: 42, name: 'payroll.pdf', folderPath: '/1', stored: 'public', current: 'private' }]
```

- **`unknown`**: files whose decision needs a test that reads the upload request (`fromAdmin()`,
  `fromContentApi()`, `fromServer()`, `byRole()`, `byUploader()`, `inUserFolder()`, `forRelation()`). A stored file no longer has
  that request, so these files are listed with the reason instead of guessed. Since every route's
  test runs, a config that uses one of these anywhere makes every file `unknown`. Tests you write
  yourself that read the request see none, as in a script.
- **`failed`**: files no current route would take, with the router's error (no match, several
  matches, or a test that threw, such as `inFolder()` for a missing folder).
- Tests get the stored row's fields: `name`, `hash`, `ext`, `mime`, `size` (kilobytes, so
  `largerThan()` works to the kilobyte), `width`, `height`, `url`, `folderPath` and
  `provider_metadata`. Image formats aren't checked: they follow their original.

It pages through the files table in batches (`batchSize`, default 100).

## Renaming a route: `renameRoute()`

Every stored file names its route, so renaming a route in the config alone strands its files.
To rename one:

1. Rename the route in the config. Keep its provider and options the same: only the name changes,
   and the files stay where they are.
2. Run `renameRoute()` once, from a script like the migration script above. It rewrites the router
   metadata (`primary` and the `targets` key) on each file and format that names the old route.
   The provider's own metadata inside is kept. It's a **dry run by default**:

   ```js
   console.log(await renameRoute(strapi, 'secret', 'private')); // dry run
   // { dryRun: true, from: 'secret', to: 'private', files: 120, formats: 340, conflicts: [] }
   await renameRoute(strapi, 'secret', 'private', { dryRun: false });
   ```

The new name must be a configured route and the old one must not be, so it can't move files
between two existing routes: that would change only metadata, not where the files are. Rows whose
metadata already has a target under the new name are left alone and listed in `conflicts` by id.
It pages through the files table in batches (`batchSize`, default 100), so a run that fails
partway can be run again. Back up the database first.

## Security headers (CSP)

Strapi's `strapi::security` middleware only allows images and media from listed origins. Add
**every** route's asset origin to `img-src` and `media-src`, including where private files' signed
URLs point. For `@strapi/provider-upload-aws-s3` routes, `s3AssetOrigins(providerOptions)` works
them out from the same options the route uses:

```ts
// config/middlewares.ts
import { s3AssetOrigins } from '@all1ndev/strapi-provider-upload-router';
import { privateS3, publicS3 } from './upload-router'; // each route's providerOptions

const assets = [...new Set([publicS3, privateS3].flatMap(s3AssetOrigins))];

export default [
  // …
  {
    name: 'strapi::security',
    config: {
      contentSecurityPolicy: {
        directives: {
          'img-src': ["'self'", 'data:', 'blob:', ...assets],
          'media-src': ["'self'", 'data:', 'blob:', ...assets],
        },
      },
    },
  },
];
```

It reads only the options, never S3 or the environment:

- **`baseUrl`** (a CDN or custom domain) gives its origin alone: the provider builds every URL
  from it and never signs one.
- **A custom `endpoint`** (MinIO, Cloudflare R2, DigitalOcean Spaces, …) gives the endpoint and,
  unless `forcePathStyle` is set, the bucket's subdomain of it, where signed URLs point:
  `https://acc.r2.cloudflarestorage.com` and `https://private.acc.r2.cloudflarestorage.com`.
- **AWS** gives the bucket's regional host and its global one
  (`https://private.s3.eu-central-1.amazonaws.com`, `https://private.s3.amazonaws.com`), the
  regional `https://s3.eu-central-1.amazonaws.com` with `forcePathStyle`, and the FIPS,
  dual-stack or accelerate host when `useFipsEndpoint`, `useDualstackEndpoint` or
  `useAccelerateEndpoint` is on. A `fips-us-east-1` or `us-east-1-fips` region counts as
  `us-east-1` with `useFipsEndpoint`, as in the S3 client. China regions get `.amazonaws.com.cn`,
  and neither they nor GovCloud get the global host, which there could be another account's bucket.
  Regions of the isolated and sovereign partitions throw, so list those origins yourself.
- A bucket name that can't be a subdomain (one with dots) adds the regional host: the S3 client
  signs its URLs by path, while uploads still store the subdomain URL.

Give `region` and `endpoint` as values: one from a function or an environment variable the S3
client reads itself (`AWS_REGION`) can't be read here, and it throws, naming the option. Other
providers: list their asset hosts yourself, such as `'res.cloudinary.com'`.

## Refusing files that run script: `scriptableMimeTypes()`

A public bucket serves files inline, from its own origin. An uploaded HTML page, XML document or
script then runs in the reader's browser when they open its URL. `scriptableMimeTypes()` lists
those types, for the upload plugin's `security.deniedTypes`, so Strapi refuses them before any
route sees them:

```ts
// config/plugins.ts
import { scriptableMimeTypes } from '@all1ndev/strapi-provider-upload-router';

export default ({ env }) => ({
  upload: {
    config: {
      provider: '@all1ndev/strapi-provider-upload-router',
      providerOptions: /* … */,
      security: {
        allowedTypes: ['image/*', 'video/*', 'application/pdf'], // only what you accept
        deniedTypes: scriptableMimeTypes({ svg: true }),
      },
    },
  },
});
```

It covers HTML and XHTML, XML and XSLT (every `+xml` type but SVG, under any top-level type, which
browsers render as XML), JavaScript, legacy browser code (Flash, HTML Applications, HTML
components, VBScript, XAML browser applications), and shell and server-side scripts (shell, PHP,
Perl, Python). Each type is also listed as a pattern that catches it with whitespace or parameters
(`text/html; charset=utf-8`, `text/html,`): Strapi compares exact strings, and would otherwise
accept and store such a declared type. The patterns run in linear time, so a long declared type
can't slow uploads down.

SVG runs script too, but apps often need SVG logos, so `svg` is required: `{ svg: true }` refuses
SVG uploads, `{ svg: false }` accepts them. If you accept them, keep them off a domain that shares
cookies with your app, or serve them as downloads. `{ svg: false }` also leaves out generic XML
(`application/xml`, `text/xml`): Strapi detects an SVG that starts with an XML declaration
(`<?xml …?>`, as most editors export them) as `application/xml`, so denying it would refuse those
SVGs. Plain `.xml` files, which can run script just as SVG can, are then accepted too; keep them
out with `allowedTypes`.

The `+xml` pattern also refuses data formats that happen to be XML, whatever `svg` is: GPX
(`application/gpx+xml`), KML, DASH manifests (`.mpd`), XLIFF. Strapi checks the type of the file's
extension too, so declaring `application/octet-stream` doesn't get them through. It returns a new
array each call, so add your own types, or filter out the catch-all pattern (the only entry with
`[^`) to accept those formats:

```ts
const denied = [
  ...scriptableMimeTypes({ svg: true }).filter((type) => !type.includes('[^')),
  'application/x-msdownload',
];
```

The `+xml` types it lists (XHTML, XSLT, …) stay refused, with or without parameters. A `.gpx`
file is then accepted, and so is any other `+xml` type a client declares: let `allowedTypes`
decide those.

> 🔐 **A deny list only catches the types it names.** Strapi checks the client's declared type, the
> type it gives the file's extension, and the type it detects from the content. For a file whose
> extension Strapi doesn't know, the declared type decides, and the client picks it: a type no
> list names (say a made-up `text/x-whatever` that some browser renders) is accepted, then stored
> and served with that type. To protect a public bucket, set `allowedTypes` to only what you
> accept (`['image/*', 'application/pdf']`); `scriptableMimeTypes()` catches what a broad one
> (`text/*`, `application/*`) lets through.

## CORS on private buckets

> ⚠️ The admin's Media Library loads thumbnails of private files from **signed URLs**, directly
> from the bucket. Allow your admin origin in the private bucket's CORS rules (`GET`/`HEAD`), or
> thumbnails stay blank.

## Using pnpm

Strapi `require()`s the provider from inside `@strapi/upload`. With pnpm's default layout that works.
With an isolated layout and **no hoisting** or the **global virtual store**, `@strapi/upload` can't see
your app's dependencies. Declare the router as an optional peer of `@strapi/upload` in
`pnpm-workspace.yaml`:

```yaml
packageExtensions:
  '@strapi/upload@5':
    peerDependencies:
      '@all1ndev/strapi-provider-upload-router': '*'
    peerDependenciesMeta:
      '@all1ndev/strapi-provider-upload-router':
        optional: true
```

On Strapi 5.66.0 and earlier, the same layout also hides your app's other Strapi plugins from
Strapi's plugin loader (`@strapi/core`), which skips them **without an error** (5.67.0 resolves
them from the app). If `/api/auth/local` returns 404 or a plugin's admin pages are missing, declare
those plugins as optional peers of `@strapi/core` the same way:

```yaml
packageExtensions:
  '@strapi/core@5':
    peerDependencies:
      '@strapi/plugin-users-permissions': '*'
    peerDependenciesMeta:
      '@strapi/plugin-users-permissions':
        optional: true
```

## TypeScript

Types are included. The router's file and provider types build on Strapi's own
`Providers.Upload.*` types from `@strapi/types` (an optional peer dependency, types only), so
providers typed with `Providers.Upload.Factory` fit routes directly. Exports include
`RouterProviderOptions`, `Route`, `AnyRoute`, `RouteTest`, `RouteTestContext`, `InFolderOptions`, `UploadProviderModule`, `ProviderOptionsOf`,
`ProviderFile`, `RouterFile` and `RouterMetadata`. `RouterProviderOptions`, `RouteDecision`,
`RouteEvent`, `RouterErrorEvent` and `RouterMetadata` take the route names as a type parameter
(`string` by default); `RouteNameOf<typeof options>` reads them from options, and `Register`,
`RouteName` and `StoredRouteName` are described in
[Route names in the other helpers](#route-names-in-the-other-helpers). The checked strings of
[Patterns checked by the type checker](#patterns-checked-by-the-type-checker) are `FolderPattern`,
`FolderPath` (plus `MimeRange`, `MimeEssence`, `DotlessExtension` and `DottedExtension` from `@branded-types/guards`), and `CheckFolderPattern<P>` and its siblings give the
type error for a value `P`, or `P` if it is valid.

The types need **TypeScript 5.9 or newer**, the TypeScript Strapi 5 builds with. Older versions
resolve the package to an empty placeholder, so imports fail with "has no exported member"
instead of errors inside `dist/`.

## Possible future features

> 💬 These are **ideas, not commitments**. If one would help you, or you have a better one,
> [open an issue](https://github.com/all1ndev/strapi-provider-upload-router/issues/new/choose) to
> discuss it.

- **Sending to several providers (`strategy: 'all'`).** Upload to every matching route. One target
  is the primary: it supplies `file.url` and handles signing. The others are copies. This uses the
  `targets` map already in the metadata, so existing files need no migration.
- **What happens when an upload to several providers partly fails.** `atomic` (undo everything and
  throw), `primary-required` (keep the file and record the failed copies), or `best-effort`
  (promote the next successful target to primary).
- **Choosing the primary explicitly.** A `primary: true` flag or a `priority` number on routes, for
  when several routes match.
- **First match wins (`strategy: 'first'`).** Check routes in order and use the first match instead
  of throwing when more than one matches.
- **Moving files between routes.** A script or admin action that copies the files
  [`findMisroutedFiles()`](#files-on-the-wrong-route-findmisroutedfiles) lists to the route they
  belong to, for example after the rules change or when making a folder private.
- **Routing by content type or field for admin uploads.** [`forRelation()`](#forrelation) covers
  uploads that name their entry; files uploaded in the Content Manager are linked only when the
  entry is saved, after upload.
- **Admin visibility.** Show which route stored each file in the Media Library, for example a
  badge or a column.

## License

[MIT](https://github.com/all1ndev/strapi-provider-upload-router/blob/main/LICENSE) © all1ndev
