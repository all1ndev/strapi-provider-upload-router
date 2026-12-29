# Changelog

All notable changes to `@all1ndev/strapi-provider-upload-router`. While the version is 0.x, a minor
release may break things and a patch release must not. [release-please](https://github.com/googleapis/release-please)
writes each section from the [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)
since the previous release.

## [0.4.0](https://github.com/all1ndev/strapi-provider-upload-router/compare/v0.3.0...v0.4.0) (2026-12-29)


### ⚠ BREAKING CHANGES

* with a registered router, renameRoute()'s new name and migrateLegacyFiles()' routes must be configured route names (cast a plain string). RouterMetadata.targets is Partial, so its entries may be undefined.
* these four helpers no longer take a plain string, byMime() refuses uppercase and parameters, and byExt() refuses surrounding whitespace.
* infer forRelation() and uploadedFile() types from the app's content types ([#70](https://github.com/all1ndev/strapi-provider-upload-router/issues/70))

### Features

* add fromServer() and never() route tests ([#77](https://github.com/all1ndev/strapi-provider-upload-router/issues/77)) ([14cf8c2](https://github.com/all1ndev/strapi-provider-upload-router/commit/14cf8c2116e00b37d9f1696b8aa4870ea3c2ffe6))
* add s3AssetOrigins() to work out an S3 route's CSP origins ([#79](https://github.com/all1ndev/strapi-provider-upload-router/issues/79)) ([7c1f504](https://github.com/all1ndev/strapi-provider-upload-router/commit/7c1f5045d11db6644dc6d21ff2e1e5227eb3eb19))
* add scriptableMimeTypes() for the upload plugin's deniedTypes ([#80](https://github.com/all1ndev/strapi-provider-upload-router/issues/80)) ([e223bcc](https://github.com/all1ndev/strapi-provider-upload-router/commit/e223bcca38d514c264667c80052ee0bcb6f7496c))
* add setApiUploadFolder() to choose the folder of Content API uploads ([#78](https://github.com/all1ndev/strapi-provider-upload-router/issues/78)) ([dd8018c](https://github.com/all1ndev/strapi-provider-upload-router/commit/dd8018cb32a11fc57318ae76d292cd5b221b44af))
* check folder, MIME and extension patterns at compile time ([#72](https://github.com/all1ndev/strapi-provider-upload-router/issues/72)) ([be9f4f7](https://github.com/all1ndev/strapi-provider-upload-router/commit/be9f4f7f0ea345c449bcab360264e72c9134ec6e))
* infer forRelation() and uploadedFile() types from the app's content types ([#70](https://github.com/all1ndev/strapi-provider-upload-router/issues/70)) ([a121fcb](https://github.com/all1ndev/strapi-provider-upload-router/commit/a121fcb0944610e535ea63ae98b7bbf4259e3f57))
* type route names through defineRouter() and a router registry ([#74](https://github.com/all1ndev/strapi-provider-upload-router/issues/74)) ([e2a7eeb](https://github.com/all1ndev/strapi-provider-upload-router/commit/e2a7eebeac8236bd79114860ddfd924b3234c6a1))


### Documentation

* add a public + private S3 buckets recipe ([#81](https://github.com/all1ndev/strapi-provider-upload-router/issues/81)) ([3673b2d](https://github.com/all1ndev/strapi-provider-upload-router/commit/3673b2db2f4c8b9b8590688954e4a0e9519538b1))

## [0.3.0](https://github.com/all1ndev/strapi-provider-upload-router/compare/v0.2.0...v0.3.0) (2026-12-27)

### ⚠ BREAKING CHANGES

- require Node 26 ([#60](https://github.com/all1ndev/strapi-provider-upload-router/issues/60))

### Features

- add inUserFolder() to match each uploader's own folder ([#59](https://github.com/all1ndev/strapi-provider-upload-router/issues/59)) ([536d943](https://github.com/all1ndev/strapi-provider-upload-router/commit/536d9434629d4cf95dacda780e45eadc3d95b074))
- require Node 26 ([#60](https://github.com/all1ndev/strapi-provider-upload-router/issues/60)) ([509aa4a](https://github.com/all1ndev/strapi-provider-upload-router/commit/509aa4ac7e91a8655367d5a04377e474c3b1af2d))

## [0.2.0](https://github.com/all1ndev/strapi-provider-upload-router/compare/v0.1.2...v0.2.0) (2026-12-23)

### ⚠ BREAKING CHANGES

- TypeScript older than 5.9, the version Strapi 5 builds with, now resolves the package's types to an
  empty stub (the floor was 5.0) ([#51](https://github.com/all1ndev/strapi-provider-upload-router/pull/51))
- A route test that returns anything but `true` or `false` now fails the upload, reported like a test
  that threw; before, it counted as a miss, and `not()` turned it into a match. `and()`, `or()`,
  `not()` and `byUploader()` check the same way ([#26](https://github.com/all1ndev/strapi-provider-upload-router/pull/26))
- `inFolder()` throws when the named folder doesn't exist, so uploads into folders fail instead of
  going to the `not(inFolder(…))` route. Create the folder (see `ensureFolder()`) before deploying.
  A missing folder is no longer cached by `cacheMs` ([#26](https://github.com/all1ndev/strapi-provider-upload-router/pull/26))

### Features

- `defineRouter()`: types `fallback` and `legacyRoute` as one of the configured route names, so a
  typo fails type-checking instead of startup ([#28](https://github.com/all1ndev/strapi-provider-upload-router/pull/28))
- `ensureFolder()` creates a Media Library folder, and any missing parents, at startup ([#33](https://github.com/all1ndev/strapi-provider-upload-router/pull/33))
- `reportStoredRoutes()` counts the stored files and formats per route ([#34](https://github.com/all1ndev/strapi-provider-upload-router/pull/34))
- `checkRouterSetup()` finds missing folders, files without a route and unconfigured routes at
  startup ([#35](https://github.com/all1ndev/strapi-provider-upload-router/pull/35))
- `renameRoute()` rewrites the stored metadata after renaming a route (dry run by default) ([#36](https://github.com/all1ndev/strapi-provider-upload-router/pull/36))
- `findMisroutedFiles()` lists stored files that the current rules would put on another route
  ([#37](https://github.com/all1ndev/strapi-provider-upload-router/pull/37))
- `uploadedFile()` and `fakeStrapi()` test doubles for checking routes with `explainRoute()` without
  a running Strapi ([#38](https://github.com/all1ndev/strapi-provider-upload-router/pull/38))
- Verified against Strapi 5.67.0 ([#27](https://github.com/all1ndev/strapi-provider-upload-router/pull/27))

### Bug fixes

- `migrateLegacyFiles()` stops before writing anything when a row has no numeric id, instead of
  breaking its pagination ([#28](https://github.com/all1ndev/strapi-provider-upload-router/pull/28))

### Documentation

- Content API uploads go to Strapi's "API Uploads" folder, not the root ([#26](https://github.com/all1ndev/strapi-provider-upload-router/pull/26))
- "Keeping the router in its own module", so tests can build the same router ([#42](https://github.com/all1ndev/strapi-provider-upload-router/pull/42))
- Redesigned package README, with a table of contents and a requirements table ([#44](https://github.com/all1ndev/strapi-provider-upload-router/pull/44))
- "Versioning while 0.x": a minor release may break things, a patch release must not ([#53](https://github.com/all1ndev/strapi-provider-upload-router/pull/53))

## [0.1.2](https://github.com/all1ndev/strapi-provider-upload-router/compare/v0.1.1...v0.1.2) (2026-12-18)

### Other changes

- Make each check one command, put routing rules in types, fix a format routing bug ([#24](https://github.com/all1ndev/strapi-provider-upload-router/pull/24))
- Keep Prettier off Strapi's runtime updater file in the playground ([#25](https://github.com/all1ndev/strapi-provider-upload-router/pull/25))

## [0.1.1](https://github.com/all1ndev/strapi-provider-upload-router/compare/v0.1.0...v0.1.1) (2026-12-14)

### Other changes

- Declare and test the TypeScript floor (5.0) for the published types ([#23](https://github.com/all1ndev/strapi-provider-upload-router/pull/23))

## [0.1.0](https://github.com/all1ndev/strapi-provider-upload-router/commits/v0.1.0) (2026-12-12)

First release.

### Other changes

- Sync with Strapi 5.66.0 and harden routing ([#2](https://github.com/all1ndev/strapi-provider-upload-router/pull/2))
- Use TypeScript 6.0.3 everywhere, add ESM guards and stricter lint ([#13](https://github.com/all1ndev/strapi-provider-upload-router/pull/13))
- Leave file content out of hook snapshots; document what hooks and debug expose ([#14](https://github.com/all1ndev/strapi-provider-upload-router/pull/14))
- Narrow @strapi/\* peer range to ^5.65.0 ([#17](https://github.com/all1ndev/strapi-provider-upload-router/pull/17))
- Test migrateLegacyFiles more thoroughly, including on SQLite ([#18](https://github.com/all1ndev/strapi-provider-upload-router/pull/18))
- migrateLegacyFiles: report rows with a NULL provider as not mapped ([#19](https://github.com/all1ndev/strapi-provider-upload-router/pull/19))
