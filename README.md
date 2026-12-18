# strapi-provider-upload-router (monorepo)

The published package and its docs live in
[packages/strapi-provider-upload-router](packages/strapi-provider-upload-router/README.md).

| Path                                                                             | What                                                                              |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [packages/strapi-provider-upload-router](packages/strapi-provider-upload-router) | `@all1ndev/strapi-provider-upload-router`, the published package                  |
| [packages/test-provider-fs](packages/test-provider-fs)                           | Private: a tiny provider that writes to a directory, for tests and the playground |
| [apps/playground](apps/playground)                                               | Private: a Strapi app for the end-to-end check                                    |
| [tooling/eslint-config](tooling/eslint-config)                                   | Private: strict type-aware ESLint (typescript-eslint)                             |
| [NOTES.md](NOTES.md)                                                             | Strapi internals (with sources) and the decisions behind the tooling              |
| [SECURITY.md](SECURITY.md)                                                       | Supported versions and how to report a vulnerability privately                    |

## Develop

Node and pnpm come from [mise](https://mise.jdx.dev) (`mise.toml`).

```sh
mise install
pnpm install
pnpm check:quick  # format, lint, tsc -b, tests with coverage, consistency: about 20 s
pnpm check        # the same plus the pack check: a few minutes
pnpm e2e          # the playground on a real Strapi, with a throwaway database and admin
pnpm clean        # removes .cache, packages/*/dist and coverage together
```

CI runs `pnpm check:ci` (`check` plus `strapi build`) and `pnpm e2e`.

## Release

From the repo root, in a terminal: `pnpm release <version>` (for example `pnpm release 0.1.0`), or
`pnpm release <version> --dry-run` first. See [NOTES.md](NOTES.md#releasing).
