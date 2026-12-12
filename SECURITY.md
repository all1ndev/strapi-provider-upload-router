# Security policy

`@all1ndev/strapi-provider-upload-router` decides which upload provider (bucket, directory, …) each
file goes to. A routing mistake can put a private file somewhere public, so we treat those bugs as
security issues.

## Supported versions

Only the latest published release gets security fixes. While the package is on `0.x`, fixes go into
a new release, not into older minors.

| Version        | Supported |
| -------------- | --------- |
| latest release | yes       |
| anything older | no        |

## Reporting a vulnerability

**Please don't open a public issue, discussion or pull request.** Report it privately through
GitHub instead:

1. Open the repository's [Security tab](https://github.com/all1ndev/strapi-provider-upload-router/security).
2. Click **Report a vulnerability**
   ([direct link](https://github.com/all1ndev/strapi-provider-upload-router/security/advisories/new)).
3. Include the package version, your Strapi version, the router config (routes, matchers,
   `fallback`, `legacyRoute`) with secrets removed, and the steps that send a file to the wrong
   provider or otherwise expose it.

You should hear back within a week. Once the fix is released, we publish a GitHub security advisory
and credit you unless you'd rather not be named.

## Scope

In scope: this package's code, for example

- a file routed to a different provider than its route matchers and `fallback` say;
- `delete`, replace or signed-URL calls reaching the wrong provider;
- a matcher (`inFolder`, `byMime`, …) that matches more than it documents.

Out of scope: bugs in Strapi itself or in the providers you route to (report those to their
maintainers), and configurations that route files where you told them to go.
