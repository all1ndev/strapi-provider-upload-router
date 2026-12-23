# Changelog

All notable changes to `@all1ndev/strapi-provider-upload-router`. While the version is 0.x, a minor
release may break things and a patch release must not. `pnpm release` writes each section from the
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) since the previous release.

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
