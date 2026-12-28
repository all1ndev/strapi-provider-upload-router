# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

**Security problems** (a file routed to the wrong provider, a private file exposed): don't open an
issue. Report them privately as described in [SECURITY.md](SECURITY.md).

## Before you start

For anything bigger than a small fix, [open an issue](https://github.com/all1ndev/strapi-provider-upload-router/issues/new/choose)
first so we can agree on the approach. [NOTES.md](NOTES.md) explains the Strapi internals the
router depends on (with sources) and why the tooling is set up the way it is.

## Setup

Node and pnpm versions come from [mise](https://mise.jdx.dev) (`mise.toml`):

```sh
mise install
pnpm install
```

## Checks

```sh
pnpm check:quick  # format, lint, tsc -b, tests with coverage, consistency: about 20 s
pnpm check        # the same plus the pack check: a few minutes
pnpm e2e          # the playground on a real Strapi, with a throwaway database and admin,
                  # then `strapi transfer` between two more copies
pnpm format       # fix formatting
pnpm lint:fix     # fix what ESLint can
pnpm types:generate  # regenerate the playground's content types (packages/playground/types)
```

CI runs `pnpm check:ci` (`check`, then `types:check`, then `strapi build`) and `pnpm e2e`.
`types:check` fails when the committed playground types differ from its content types: after
changing a content type or upgrading Strapi, run `pnpm types:generate` and commit the result.

## Pull requests

- Title each pull request as a [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/):
  `type(scope)!: description`, for example `feat: add ensureFolder()` or
  `fix(matchers): match uppercase extensions`. Pull requests are squash-merged and the title becomes
  the commit on `main`, which the release reads to pick the version and write the
  [changelog](packages/strapi-provider-upload-router/CHANGELOG.md). Types: `feat`, `fix`, `perf`,
  `revert`, `docs`, `refactor`, `test`, `build`, `ci`, `chore`, `style`. A `!` marks a breaking
  change. commitlint checks the title in CI, and your commit messages in a git hook that
  `pnpm install` sets up.
- Keep each pull request to one change, with tests.
- If you change behaviour or options, update the
  [package README](packages/strapi-provider-upload-router/README.md): it's the documentation users
  read on npm.
- New Strapi versions are verified with `pnpm strapi:canary`, which lists the files to update.
