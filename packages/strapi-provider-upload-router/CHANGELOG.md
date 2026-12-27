# Changelog

All notable changes to `@all1ndev/strapi-provider-upload-router`. While the version is 0.x, a minor
release may break things and a patch release must not. [release-please](https://github.com/googleapis/release-please)
writes each section from the [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)
since the previous release.

## [0.3.0](https://github.com/all1ndev/strapi-provider-upload-router/compare/v0.2.0...v0.3.0) (2026-12-27)


### ⚠ BREAKING CHANGES

* require Node 26 ([#60](https://github.com/all1ndev/strapi-provider-upload-router/issues/60))

### Features

* add inUserFolder() to match each uploader's own folder ([#59](https://github.com/all1ndev/strapi-provider-upload-router/issues/59)) ([536d943](https://github.com/all1ndev/strapi-provider-upload-router/commit/536d9434629d4cf95dacda780e45eadc3d95b074))
* require Node 26 ([#60](https://github.com/all1ndev/strapi-provider-upload-router/issues/60)) ([509aa4a](https://github.com/all1ndev/strapi-provider-upload-router/commit/509aa4ac7e91a8655367d5a04377e474c3b1af2d))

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
