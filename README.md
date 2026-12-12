# strapi-provider-upload-router (monorepo)

The published package and its docs live in
[packages/strapi-provider-upload-router](packages/strapi-provider-upload-router/README.md).

| Path                                                                             | What                                                                              |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [packages/strapi-provider-upload-router](packages/strapi-provider-upload-router) | `@all1ndev/strapi-provider-upload-router`, the published package                  |
| [packages/test-provider-fs](packages/test-provider-fs)                           | Private: a tiny provider that writes to a directory, for tests and the playground |
| [apps/playground](apps/playground)                                               | Private: a Strapi 5.66.0 app for the end-to-end check                             |
| [tooling/eslint-config](tooling/eslint-config)                                   | Private: strict type-aware ESLint (typescript-eslint)                             |
| [NOTES.md](NOTES.md)                                                             | Strapi internals (with sources), versions, workarounds, timings                   |
| [SECURITY.md](SECURITY.md)                                                       | Supported versions and how to report a vulnerability privately                    |

## Develop

Node and pnpm come from [mise](https://mise.jdx.dev) (`mise.toml`).

```sh
mise install
pnpm install
pnpm check        # format:check, lint, tsc -b, tests with coverage, pack check
```

End-to-end check (see [NOTES.md](NOTES.md#caching-and-timings)):

```sh
pnpm --filter playground build
pnpm --filter playground strapi admin:create-user --email you@example.com --password '…' --firstname You --lastname Dev
pnpm --filter playground start          # in another terminal
cd apps/playground && E2E_EMAIL=you@example.com E2E_PASSWORD='…' node scripts/e2e.mjs
```

Every route-test helper against real uploads (admin, API token, Users & Permissions user): start
the playground with `E2E_MATCHERS_LOG` so it logs what each helper returns, then run the script with
the same path:

```sh
E2E_MATCHERS_LOG=/tmp/matchers.jsonl pnpm --filter playground start          # in another terminal
cd apps/playground && E2E_EMAIL=you@example.com E2E_PASSWORD='…' E2E_MATCHERS_LOG=/tmp/matchers.jsonl node scripts/e2e-matchers.mjs
```

## Release

From the repo root on an up-to-date `main`: `pnpm release`. It runs `np` in the router package,
which runs `check:release`, bumps the version, tags `vX.Y.Z`, pushes and opens a GitHub release
draft, but doesn't publish. The tag starts the [Release workflow](.github/workflows/release.yml),
which runs `check:release` again on the tagged commit and publishes to npm with provenance (npm
trusted publishing). Publish the release draft once it's green. Details and the one-time setup:
[NOTES.md](NOTES.md#releasing).
