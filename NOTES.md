# Notes

Working notes for `@all1ndev/strapi-provider-upload-router`: what Strapi actually does, the
versions this was built and tested against, the workarounds the strict tooling needed, and timings.

## Versions built and tested against

Checked with `pnpm view <pkg> version` on 2026-12-04; Strapi bumped to 5.66.0 (released 2026-12-09) on
2026-12-12. On 2026-12-12 TypeScript moved from 7.0.2 to 6.0.3 so one version serves build and lint;
ESLint stays on 10.16.0 because 10.17.0 was still inside `minimumReleaseAge`.

| Tool                                                                          | Version                    | Note                                                                                                               |
| ----------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Strapi (`@strapi/strapi`, `@strapi/upload`, `@strapi/utils`, `@strapi/types`) | 5.66.0                     | engines: Node `>=22.0.0 <=26.x.x`                                                                                  |
| Node                                                                          | 24.23.0 (mise), CI also 26 | our minimum is 24                                                                                                  |
| pnpm                                                                          | 12.26.0                    | pinned in `mise.toml` and `packageManager`                                                                         |
| mise                                                                          | 2026.12.2                  | 2026.11.10 could not verify pnpm 12.26.0's GitHub release attestation (new signer identity); upgraded via Homebrew |
| TypeScript                                                                    | 6.0.3                      | build, type-check and lint: the newest typescript-eslint supports (peer `<6.1.0`)                                  |
| TypeScript (Strapi's own)                                                     | 5.9.3                      | `@strapi/typescript-utils` compiles the playground with it                                                         |
| Vitest / `@vitest/coverage-v8`                                                | 5.1.2                      | needs `vite` (8.4.1) as an explicit peer                                                                           |
| ESLint                                                                        | 10.16.0                    | `.ts` config loaded natively with `--flag unstable_native_nodejs_ts_config` (no jiti)                              |
| typescript-eslint                                                             | 8.75.0                     | peer `typescript >=4.8.4 <6.1.0`                                                                                   |
| `@eslint/js`                                                                  | 10.0.1                     |                                                                                                                    |
| Prettier                                                                      | 3.10.2                     |                                                                                                                    |
| eslint-config-prettier                                                        | 10.2.0                     |                                                                                                                    |
| np                                                                            | 12.1.1                     |                                                                                                                    |
| `@tsconfig/strictest` / `@tsconfig/node24`                                    | 2.0.9 / 24.0.6             |                                                                                                                    |
| `@types/node`                                                                 | 24.19.4                    | matches the Node 24 minimum                                                                                        |

`module` is **`node20`** (with `moduleResolution: nodenext`), at the maintainer's request instead of
`NodeNext`. It is valid in TS 6.0.3 and Strapi's 5.9.3, and lets CommonJS files import ESM-only
packages (`require(esm)`), which the playground relies on.

## Strapi internals (source of truth for the design)

**Checked against Strapi tag `v5.65.0` (commit `dc647a3b38`).** A peer Claude Code session with a
fork of `strapi/strapi` read every file with `git show v5.65.0:<path>` (the fork's `develop` was at
`501f57f242`, 94 commits ahead; between the tag and that commit `packages/core/upload/server` only
changes `routes/content-api.ts`, which is irrelevant here). The fork was not modified. All paths
below are relative to the Strapi repo root; `upload/` means `packages/core/upload/server/src/`.

**Re-checked for `v5.66.0` on 2026-12-12** with GitHub's compare of the two tags: under
`packages/core/upload/server` and data-transfer's local providers nothing changes (only upload docs
and data-transfer's `package.json`), so every reference below holds for 5.66.0. What `develop` has
merged since is in [Upstream changes after 5.66.0](#upstream-changes-after-5660).

### 1. Loading and wrapping the provider

`upload/register.ts:68-134`:

- `providerName = String(config.provider ?? '').toLowerCase()` (`:71`).
- `require.resolve(\`@strapi/provider-upload-${providerName}\`)`; on `MODULE_NOT_FOUND` it uses the
raw (lowercased) name (`:78-92`). **There is no `strapi-provider-upload-<name>`step.** So the full
scoped name`@all1ndev/strapi-provider-upload-router`works as`provider`, as long as it is
  lowercase (it is).
- `provider = require(modulePath)` (`:95`), resolved **from `@strapi/upload`'s own location**. Under
  pnpm's isolated layout with no hoisting, `@strapi/upload` cannot see the app's dependencies; see
  "pnpm workarounds" below.
- `provider.init(providerOptions)` (`:106`), synchronous, not awaited.
- Throws if the instance has no `delete` (`:108`), or neither `upload` nor `uploadStream` (`:112`);
  warns if it has no `uploadStream` (`:118`).
- Every function member is wrapped as
  `async (file, options = actionOptions[methodName]) => providerInstance[methodName](file, options)`
  (`:126-132`); non-function members are dropped. The default only applies when the caller passes
  no second argument (`checkFileSize` always gets `{ sizeLimit }`, `replace`/`replaceStream` get
  the old file, so through 5.66.0 their `actionOptions` entries are never applied; changed after
  5.66.0, see below).
- The wrapper object's prototype is `baseProvider` (`:134`, `:137-155`): `extend`,
  `checkFileSize` (below), `getSignedUrl(file) { return file; }`, `isPrivate() { return false; }`.

Default `checkFileSize` (`upload/register.ts:141-148`):

```ts
checkFileSize(file: InputFile, { sizeLimit }: { sizeLimit: number }) {
  if (sizeLimit && kbytesToBytes(file.size) > sizeLimit) {
    throw new PayloadTooLargeError(
      `${file.originalFilename} exceeds size limit of ${bytesToHumanReadable(sizeLimit)}.`,
      { code: 'SizeLimitExceeded', limit: sizeLimit } satisfies UploadTooLargeDetails
    );
  }
},
```

`file.size` is in KB, `sizeLimit` in bytes. In v5.65.0 the files passed to `checkFileSize`
(`upload.ts:496`, `:572`) come from `formatFileInfo` and have **no `originalFilename`**, so the
default prints `"undefined exceeds size limit of …"`. The router reproduces the check and error
(class, `code`, `limit`) but names the file with `file.name` when `originalFilename` is missing,
as `@strapi/provider-upload-local` does (`packages/providers/upload-local/src/index.ts:62-77`).

### 2. `require()` vs `import()`, export shape

`require()` (`register.ts:95`), reading **only `mod.init`** with no `.default` interop. The type
docs say the same (`packages/core/types/src/providers/upload.ts:120-121`). On Node 24,
`require()` of an ESM module returns its namespace object, so the named `export function init`
is what Strapi sees. `export default { init }` is also exported for tools that read `default`.
No `module.exports` interop export is needed.

### 3. Is `init` async?

No. `register.ts:106` calls it synchronously and immediately reads `.delete` off the result, so
an async `init` fails with "doesn't implement the delete method". The router's `init` and every
child's `init` are synchronous; a child `init` that returns a thenable makes the router throw.

### 4. `upload` vs `uploadStream`

`upload/services/provider.ts:12-34`: if the provider has `uploadStream`, Strapi sets
`file.stream = file.getStream()` and calls it; otherwise it sets
`file.buffer = await streamToBuffer(file.getStream())` and calls `upload`. Afterwards it deletes
`stream`/`buffer`/`filepath`. Data-transfer restore (see 8) also calls `uploadStream` if present,
else `upload`, with `stream` or `buffer` on the object.

### 5. Image formats

`upload/services/upload.ts:368-417` (`uploadImage`):

1. `queueConcurrentOperation(uploadPromises, getService('provider').upload(fileData))` (`:398`).
   This starts the original's upload **synchronously, before any format exists**. The service's
   `upload` runs synchronously up to the call into the provider wrapper, which calls the router's
   `uploadStream`/`upload` synchronously.
2. `generateThumbnail` then queue its upload (`:401-405`).
3. `generateResponsiveFormats` (sequential resize), then queue each upload (`:407-413`).
4. `await Promise.all(uploadPromises)` (`:416`). All uploads run **concurrently**.

Hash patterns (`upload/services/image-manipulation.ts`): thumbnail `thumbnail_${file.hash}`
(`:140-142`), responsive `${key}_${file.hash}` (`:261-262`), default breakpoints
`{ large: 1000, medium: 750, small: 500 }` (`:219`, keys are configurable so they may contain
`_`). Original hashes are `${slug(name)}_${10 random hex chars}` (`:336-341`), so an original can
itself start with `thumbnail_` / `small_` etc.

Format file objects (`resizeFileTo`, `image-manipulation.ts:115-130`) have only `name`, `hash`,
`ext`, `mime`, `filepath`, `path`, `getStream`, `width`, `height`, `size`, `sizeInBytes`.
**No `folder`, no `folderPath`**, no `alternativeText`/`caption`.

**Router consequence:** the original always reaches the router before its formats, so the router
records `originalHash → Promise<routeName>` synchronously when the original arrives, and a format
finds its original by trying every `_`-split suffix of its hash against that map (handles
breakpoint keys containing `_`). Originals are recognised by carrying a `folderPath` key, which
`formatFileInfo` always sets (`upload.ts:228`) and formats never have. A file without `folderPath`
whose original isn't known is still routed by the tests (a plugin may call the provider directly),
unless it has the shape of a format: numeric `width`, and `name` and `hash` both starting with
`thumbnail_` or a configured breakpoint key (`plugin::upload.breakpoints`, default
`large`/`medium`/`small`, `image-manipulation.ts:219-226`). Such a file fails instead, since a
format routed by the tests could leave a private image's thumbnail in a public bucket.

### 6. Formats' `provider_metadata`

Yes. `setFormat` (`upload.ts:358-360`) stores the very object the provider received, so everything
the router sets on it (`url`, `provider_metadata`) lands in the `formats` JSON. `remove`
(`upload.ts:768-784`) calls `provider.delete(file)` and then `provider.delete(format)` for each
stored format, **only if `file.provider === config.provider`** (`:772`).

### 7. `folder` / `folderPath` at upload time

`formatFileInfo` (`upload.ts:222-234`): `folder: fileInfo.folder` (numeric folder id or undefined),
`folderPath: await fileService.getFolderPath(fileInfo.folder)`. `getFolderPath`
(`upload/services/file.ts:272-283`) returns `'/'` for the root or the folder's `path`. Folder
paths are built from `pathId`s (`upload/services/folder.ts:32-50`): `pathId` is a global
`max + 1` counter (not the db id), and the path is `/<pathId>/<pathId>…`, e.g. `/1/4`. Folder
**names never appear**. README documents this.

### 8. Every provider method this version calls

- `checkFileSize(file, { sizeLimit })`: `upload/services/provider.ts:9`, only for originals
  (`upload.ts:496` upload, `:572` replace). Never for formats, never in data-transfer. It gets the
  same object later passed to `upload`/`uploadStream` (`upload.ts:496-501`).
- `uploadStream` / `upload`: `provider.ts:15-26`; data-transfer
  `packages/core/data-transfer/src/strapi/providers/local-destination/assets-destination-writable.ts:78-95`.
- `replaceStream(newFile, oldFile)` / `replace(newFile, oldFile)`: `provider.ts:36-66`; preferred
  order `replaceStream` > `replace` > fallback `delete(old)` then `upload(new)`.
- `delete`: `upload.ts:478, 603, 773, 780`; data-transfer `local-destination/index.ts:163,166`.
- `getSignedUrl(file)`: `upload/services/file.ts:296-321` (`signFileUrls`), only when
  `isPrivate()` and `file.provider === config.provider`; also for each format. Richtext/blocks
  URLs are signed through the same function with a stub file `{ url, hash, ext, provider }`
  built from the URL (`upload/services/extensions/utils.ts:148-152`); a URL counts as "ours" only
  if `getSignedUrl` returns a different URL (`:178`).
- `isPrivate()`: `file.ts:299`; `services/extensions/index.ts:6` (read **once at bootstrap** to
  decide whether to register the richtext/blocks signing middleware); `services/metrics.ts:5`;
  `migrations/unsign-richtext-and-blocks-urls.ts:144`; data-transfer
  `local-source/assets.ts:77`, `utils/project-settings-logos.ts:92-94`.
- `extend`: base provider only.

No other optional hooks. Members must be omitted rather than set to `undefined`
(`packages/core/types/src/providers/upload.ts:95-96`). The router always defines `uploadStream`
(converting to a buffer for a child with only `upload`), never `replace`, and `replaceStream` only
when at least one child has `replace` or `replaceStream`.

### 9. Replace flow

`upload.ts` `replace()` (`:572-615`): `checkFileSize(fileData)` **before** the hash is reset
(`:572`), then `hash`/`ext` are set to the old file's (`:575-578`, so URLs and format hashes stay
the same), `folderPath` kept unless a folder is sent (`:583-585`). If
`dbFile.provider === config.provider`: images go through `replaceImage` (`:425-484`): the main
`replace(fileData, oldFile)` starts **synchronously before** the formats are generated (`:449`);
each new format is `replace(newFormat, oldFormat)` if the old file had that key, else
`upload(newFormat)`; old keys missing from the new image are `delete`d. Non-images:
`replace(fileData, dbFile)` then `delete` every old format (`:599-607`). If the provider differs,
the new file is uploaded and the old object is **not** deleted (`:608-613`).

**Router consequence:** the per-file route decided in `checkFileSize` is memoised per file
_object_ (WeakMap), not per hash, because the hash changes between `checkFileSize` and
`replace`. A replaced file re-runs the tests (it is new content). If the new route equals the
stored route and the child has `replace`/`replaceStream`, the router delegates, passing the route's
own `actionOptions.replaceStream` / `replace` as the third argument (Strapi's convention after
5.66.0). Into another route, it uploads the new object first and then deletes the old one, so a
failed upload leaves the old object (which the row still points to, since Strapi fails the replace)
in place; if that delete fails, it removes the new copy and fails. In the same route without
`replace`, it deletes first, like Strapi, since the new object keeps the old hash and can take its
key.

### 10. Errors shown in the admin

The router's own errors (no or several matches, a test that threw, an unknown stored route) name
the configured routes and can carry a test's error. In a Content API request
(`ctx.state.route.info.type === 'content-api'`, read through `strapi.requestContext`) the router
logs the full message and throws a generic `ApplicationError`; admin requests and requests outside
HTTP keep the full message. Errors from a child provider pass through unchanged.

`packages/core/core/src/middlewares/errors.ts:22-47` and `src/services/errors.ts:4-75`:
`errors.ApplicationError` (and subclasses) from `@strapi/utils` are returned with their message
(status 400, or the mapped status, e.g. `PayloadTooLargeError` → 413). Anything else becomes a
generic 500. `instanceof` needs the **same** `@strapi/utils` copy as the app, so it is a
`peerDependency` of the router.

**Peer range `^5.65.0`** (`@strapi/utils`, `@strapi/types`), the oldest Strapi this was checked
against: the source reading above (v5.65.0) and the end-to-end scripts (5.65.0 and 5.66.0). Older
5.x releases were never tested and may lack behaviour the router relies on (for example originals
carrying `folderPath`). `pnpm pack:check` installs the tarball with the range's floor and with the
catalog's version, and fails if the catalog falls outside the range, so raise the floor only to a
version that has had the same checks.

### Data-transfer (`strapi transfer` / `strapi import`)

- Restore (`assets-destination-writable.ts:53-136`, through 5.66.0) calls the wrapped `uploadStream`/`upload`
  directly with the **source row** as the file (main files carry `folderPath`, `mime`, the
  source's `provider` and `provider_metadata`; formats carry the stored format object plus
  `type`, `id` and `mainHash`). It writes back **only `url`** (and `provider`), so the
  `provider_metadata` the router sets is lost; the restored row keeps the source's
  `provider_metadata`. Formats and originals are uploaded in no guaranteed order.
- `#deleteAllAssets` (`local-destination/index.ts:142-169`) calls `delete` on **every** row and
  format, whatever its `provider` column says.

**Router consequences:** data-transfer formats find their original by `mainHash` and wait (with a
timeout) for it to be routed. After a transfer, delete/sign use whatever router metadata came
from the source; rows without it go to `legacyRoute`. A transfer into a router app without
`legacyRoute` fails in `#deleteAllAssets` if there are pre-router rows; the README says to set
`legacyRoute` before importing.

### Upstream changes after 5.66.0

Merged on Strapi's `develop` after the v5.66.0 tag and not in a release as of 2026-12-12. Check
them again against the release that ships them.

- **[strapi/strapi#28105](https://github.com/strapi/strapi/pull/28105)** (merged 2026-12-10, commit
  `17f91fd465`), the maintainer's PR: the provider wrapper calls `replace`/`replaceStream` as
  `(newFile, oldFile, options = actionOptions[name])`, a `null` options argument or entry counts as
  missing, arguments after the options are forwarded, and contract methods are read through the
  prototype (class-based providers). `@strapi/types` gives `replace`/`replaceStream` an optional
  third `options?: ActionOptions`. Data-transfer restore no longer passes the source's
  `provider_metadata` to the destination provider and stores what the destination sets (or `null`)
  on the row and on each format. **Router consequences:** route `actionOptions` accept `replace` and
  `replaceStream`, passed third to the child; `null` entries count as missing. The router's own
  `replaceStream` gets Strapi's top-level `actionOptions.replaceStream` third and ignores it, as it
  ignores the top-level options of every method (options are per route). The router already read
  child methods through the prototype (`Reflect.get` in `src/child.ts`). After a transfer, restored
  rows carry the destination router's metadata, so the README's advice to keep route names equal
  between router apps only applies through 5.66.0. The PR's known gap (Cloudinary destroys the old
  asset before the row is updated) is the same shape as the router's own delete-then-upload when a
  replacement changes route.
- **[strapi/strapi#28616](https://github.com/strapi/strapi/pull/28616)** (merged 2026-12-09): when
  one file of a multi-file upload fails, `upload()` removes the files of that request that did
  persist (`remove()`, so provider `delete` per file and format). A routing error on one file now
  deletes its siblings through the router; they already have router metadata, so nothing changes in
  the router. README mentions it.
- **[strapi/strapi#28509](https://github.com/strapi/strapi/pull/28509)** (merged 2026-12-09): moving
  a folder rewrote its descendants' paths with SQL `REPLACE` (`/1` into `/11` made `/1/10` into
  `/11/1/11/10`), and a bulk move of a folder with its parent left inconsistent paths. `inFolder()`
  compares `folderPath` with the named folder's `path`, so through 5.66.0 a moved subfolder can stop
  matching `'/x/*'`, or after a bulk move `'/x/**'`. README warns about it.

### Files whose `provider` column is not the router

Strapi never calls the current provider for them in the normal flows (`upload.ts:772` delete,
`file.ts:303` sign, `upload.ts:592`/`608-613` replace). So `legacyRoute` only takes effect for
rows whose `provider` column has been changed to `@all1ndev/strapi-provider-upload-router`; the
README's migration section says to update that column.

### The Strapi instance in route tests

Providers never get the instance: `createProvider` calls `provider.init(providerOptions)` and
nothing else (`upload/register.ts`), and `config/plugins` factories get only `{ env }`. Strapi 5
sets `global.strapi` in `@strapi/core`'s `createStrapi` under `// TODO: deprecate and remove in
next major` (no `@deprecated` tag), and `@strapi/upload`'s own services read it. The router reads
it in one place (`currentStrapi()` in `src/strapi.ts`) and hands it to tests as
`context.strapi`, lazily, so tests that don't use it run outside Strapi. If Strapi 6 removes the
global, only that function changes (e.g. to an instance the app binds in its `register()`; plugin
`register` runs before the app's, so the upload provider already exists by then).

## pnpm workarounds

Settings checked against the pnpm 12.26.0 docs; spellings that changed: `pmOnFail: error` replaces
`packageManagerStrict*` / `managePackageManagerVersions`; `allowBuilds` (map) replaces
`onlyBuiltDependencies`. `pnpm install` prints no unknown-setting warnings; `pnpm config list` shows
every key; `pnpm doctor` passes (its only warnings are about the machine's global bin dir). With
`CI=true` pnpm keeps `virtualStoreType: global`; the global virtual store lives in
`<pnpm store path>/links`, so CI caches the single store path.

Every fix below is scoped to one package; no global setting was loosened.

| Fix                                                                                                                                     | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vite` as an explicit devDependency next to `vitest`                                                                                    | `autoInstallPeers: false`; vite is a required peer of Vitest 5.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `packageExtensions` `@lazy-node/types-path@1` + `ts-toolbelt`                                                                           | `@strapi/utils` → … → `ts-type` has a required peer on `ts-toolbelt` that nobody provides.                                                                                                                                                                                                                                                                                                                                                                                            |
| `packageExtensions` `@strapi/utils@5` + `@types/lodash`, `@types/http-errors`                                                           | Its `.d.ts` files import them without the `@types` deps, so `skipLibCheck: false` fails (TS7016).                                                                                                                                                                                                                                                                                                                                                                                     |
| `packageExtensions` `@strapi/permissions@5` + `@types/lodash`; `@strapi/logger@5` + `logform`; `@strapi/types@5` + `@types/koa__router` | Same problem in the declarations `@strapi/types` pulls in.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `packageExtensions` `@typescript-eslint/types@8` peer `typescript`                                                                      | Its `.d.ts` files import `typescript` without declaring it; as a peer it resolves to the workspace's TypeScript.                                                                                                                                                                                                                                                                                                                                                                      |
| `packageExtensions` `@strapi/upload@5` optional peer on the router                                                                      | Strapi `require()`s the provider from `@strapi/upload`'s location (`register.ts:80-95`); in the global virtual store that is outside the app. The README documents this for users.                                                                                                                                                                                                                                                                                                    |
| `packageExtensions` `@strapi/admin@5` + `@radix-ui/react-tooltip` 1.1.7, `prismjs` 1.30.0                                               | `strapi build` aliases a fixed module list resolved from `@strapi/admin` (`@strapi/strapi` `dist/src/node/core/admin-vite-alias-modules.js`), which doesn't declare these two. Versions = the ones `@strapi/design-system` / `@strapi/content-manager` use.                                                                                                                                                                                                                           |
| `packageExtensions` `@strapi/strapi@5` + `@strapi/design-system` 2.3.1                                                                  | The same alias code resolves the CodeMirror singletons from `@strapi/design-system`, looked up from `@strapi/strapi`, which doesn't declare it; the aliases are skipped but the modules stay in `resolve.dedupe`, so the admin build fails.                                                                                                                                                                                                                                           |
| `packageExtensions` `@strapi/design-system@2` + `@codemirror/language`, `commands`, `lint`                                              | Three of those singletons are only transitive deps of the design system. Versions already in the tree.                                                                                                                                                                                                                                                                                                                                                                                |
| `packageExtensions` `@strapi/core@5` peer `@strapi/strapi`                                                                              | `get-enabled-plugins.js:64-69` resolves internal plugins via `require.resolve('@strapi/strapi/package.json')` without declaring it. A _dependency_ created a second `@strapi/strapi` copy; a _peer_ links the app's own copy (verified).                                                                                                                                                                                                                                              |
| `packageExtensions` `@strapi/core@5` optional peers `@strapi/plugin-users-permissions`, `@strapi/plugin-cloud`                          | `get-enabled-plugins.js:84-91` finds the app's installed plugins with `require('<dep>/package.json')` from `@strapi/core`'s location and **silently skips** any it can't resolve. In the global virtual store it resolved none, so users-permissions and cloud never loaded (no `/api/auth/*`, no U&P roles) and nothing logged it. Found on 2026-12-12 while testing the uploader matchers; verified loaded after the fix.                                                           |
| `peerDependencyRules.allowedVersions` `'@base-ui/react>date-fns': '2'`                                                                  | `@base-ui/react`'s **optional** `date-fns ^4` peer sees the design system's `date-fns` 2.30.0; that's what stock Strapi runs.                                                                                                                                                                                                                                                                                                                                                         |
| Playground has no `typescript` devDependency                                                                                            | Its TS 6 broke react-intl's optional `typescript ^4.7 \|\| 5` peer; Strapi builds with its own 5.9.3 anyway.                                                                                                                                                                                                                                                                                                                                                                          |
| `trustPolicyExclude`: `react-redux@8.1.3`, `webpack-dev-middleware@7.4.6`                                                               | **Approved by the maintainer on 2026-12-04.** `trustPolicy: no-downgrade` flags both as possible takeovers. react-redux 8.1.3 (via `@strapi/plugin-users-permissions`) was published 2023-10-01 by a Redux maintainer without provenance, after 8.1.2 had it; webpack-dev-middleware 7.4.6 (via `@strapi/strapi`) was published 2026-09-03 by its usual maintainer. Found with a scan on a throwaway copy of the workspace; nothing else in the tree is flagged. Exact versions only. |
| Playground scaffolded **outside** the repo                                                                                              | `create-strapi-app@5.65.0` pins `@vercel/detect-agent@1.2.7`, also flagged by the trust policy. The maintainer chose to run `pnpm dlx create-strapi@5.65.0` in a temp dir (outside our policy, `--no-install`) and move the app in. Only the scaffolder needs that package.                                                                                                                                                                                                           |
| Playground: `react`, `react-dom`, `react-router-dom`, `styled-components` exact versions instead of `catalog:`                          | `strapi build` validates these with semver and rejects `catalog:`. Same versions as the catalog.                                                                                                                                                                                                                                                                                                                                                                                      |
| `allowBuilds`: `better-sqlite3`, `sharp`, `@swc/core`, `esbuild` (`core-js-pure: false`)                                                | What the Strapi generator allowed; `core-js-pure`'s postinstall is only a banner.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `minimumReleaseAge: 1440`, no excludes                                                                                                  | Strapi 5.66.0 (2026-12-09) is old enough. Use a scoped `minimumReleaseAgeExclude` (e.g. `'@strapi/*'`) for a day-0 Strapi, never a lower global value.                                                                                                                                                                                                                                                                                                                                |

## TypeScript, ESM-only and lint

- **One TypeScript, 6.0.3**: the newest typescript-eslint 8.75.0 supports
  (`peerDependencies.typescript: >=4.8.4 <6.1.0`, checked 2026-12-12). It builds, type-checks and
  lints. TypeScript 7 (7.0.2 was used before) waits until typescript-eslint supports it.
- **`.ts` specifiers stay in `.d.ts` output** (`rewriteRelativeImportExtensions` only affects `.js`).
  `dist/*.js` contains only `.js` specifiers (checked by `pnpm pack:check`); the `.d.ts` files keep
  `./types.ts`, which TypeScript resolves to the `.d.ts` files: the pack check type-checks a consumer
  under `nodenext`, `node20` and `bundler`.
- **ESM-only** (`"type": "module"`, `exports` with `types` + `default` only). Strapi `require()`s the
  provider, which works through `require(esm)` on Node 24. Lint rules guard what would break it
  (tested in `tooling/eslint-config/test/esm-rules.test.ts`):
  - `@typescript-eslint/no-restricted-imports` with `allowTypeImports`: no runtime import from
    `@strapi/*`. Its `import` condition loads Strapi's broken ESM builds, a second copy beside the
    CommonJS one Strapi runs; runtime code goes through `createRequire` in `src/strapi.ts`.
    `no-import-type-side-effects` stops `import { type X }` from emitting `import {} from '@strapi/…'`.
  - `no-restricted-syntax`: no top-level `await` in `packages/*/src` (`require(esm)` throws
    `ERR_REQUIRE_ASYNC_MODULE`).
  - `pnpm pack:check` also runs a CommonJS host in plain Node (Vitest bundles and would hide these
    problems): `require()` gives the `__esModule` namespace and the router's errors are built from the
    host's CommonJS `@strapi/utils`.
- **Lint is `strictTypeChecked` + `stylisticTypeChecked`** plus type-aware rules outside those
  presets: `strict-boolean-expressions` (no allowances), `no-unsafe-type-assertion`,
  `prefer-readonly`, `require-array-sort-compare`, `consistent-type-exports`, `return-await`
  (`in-try-catch`), `explicit-function-return-type`, `no-shadow`, `naming-convention` and others.
  Left out on purpose: `method-signature-style` (switching the public provider types to property
  signatures makes their parameters contravariant and can reject providers that work today),
  `promise-function-async` (would make `decide()` async, which must stay synchronous up to returning
  its memoised promise), `prefer-readonly-parameter-types` (Strapi's own types are mutable).
  Inline disables carry a reason; tests turn off `no-unsafe-type-assertion` and
  `explicit-function-return-type`, scripts allow `console`.
- `tsconfig.base.json` adds `libReplacement: false` to `@tsconfig/strictest`.
- Test projects (`noEmit`) set `allowImportingTsExtensions: true` and
  `rewriteRelativeImportExtensions: false`: tests import `../src/*.ts` from another project, which TS
  refuses to rewrite (TS2878).
- Type tests avoid `@ts-expect-error` (not allowed in the router package): negative cases use
  `expectTypeOf<…>().not.toExtend<…>()`.
- Router types build on `@strapi/types` `Providers.Upload.*` (maintainer's request). It is an
  **optional peer** (types only). Strapi's `ActionOptions` is `Record<string, any>`, the only `any` in
  the public types, and it comes from Strapi. The router's own methods take `RouterFile` (only `hash`
  required), wider than Strapi's `ProviderFile`, because plugins, data-transfer and rich-text signing
  pass files with fewer fields; a type test proves it still satisfies `Providers.Upload.Provider`.
- **Strapi runtime code is loaded with `require()`** (maintainer's note: Strapi's published ESM
  builds are broken). `src/strapi.ts` does `createRequire(import.meta.url)('@strapi/utils')`, typed with
  a type-only import. `@strapi/utils`' error classes brand `Symbol.hasInstance`, so `instanceof`
  also works across copies.
- **Playground tsconfig** extends the strict base. Overrides, all for Strapi: `verbatimModuleSyntax:
false` (files emit as CommonJS), `isolatedDeclarations: false` + no declarations (inferred config
  factories), `skipLibCheck: true` (Strapi's own `.d.ts`), `sourceMap: false` (Strapi loads every
  file in `dist/config`, including `.js.map`). Strapi's generated `config/database.ts` was trimmed
  to SQLite only: its mysql/postgres branches fail `exactOptionalPropertyTypes`.

## Caching and timings

All caches live in `.cache/` (`tsc` build info, ESLint `content` cache, Prettier `content` cache,
Vitest `cacheDir`, Node's compile cache via `NODE_COMPILE_CACHE` in `mise.toml`). Measured on an
Apple Silicon Mac, Node 24.23.0, after `rm -rf .cache packages/*/dist`:

| Step                                        | Cold                                       | Warm (nothing changed) |
| ------------------------------------------- | ------------------------------------------ | ---------------------- |
| `pnpm typecheck` (`tsc -b`, all 7 projects) | 6.93 s                                     | 0.20 s                 |
| `pnpm lint`                                 | 6.29 s                                     | 0.85 s                 |
| `pnpm format:check`                         | 0.71 s                                     | 0.25 s                 |
| `pnpm vitest run` (99 tests when measured)  | 2.69 s                                     | 2.43 s                 |
| `pnpm pack:check`                           | about 30 s (first install of the temp app) | —                      |

`tsc -b` uses incremental build info. That build info (in `.cache/tsc/`) records the `dist/` files a
package emitted, and `tsc -b` (TS 6.0.3 too) doesn't notice when they're gone: with the
build info present and `dist/` deleted it reports the packages as up to date and every dependant
fails with TS6305 ("Output file … has not been built from source"). Delete both together, and CI
caches both together (`.cache` plus `packages/*/dist`). The ESLint cache is per file, so the release
`testScript` (`check:release`) and CI on `main` lint without it.

### Observations from the end-to-end run

- `apps/playground/scripts/e2e.mjs` runs against `pnpm start` through the admin API the Media
  Library uses: two 1200×800 PNGs (one per route) plus a text file, checks every format landed with
  its original and has router metadata, the listing shows signed URLs for the private route and plain
  ones for the public route, and deleting removes the original and all formats from disk. **Passed on
  Strapi 5.65.0, and on 5.66.0 on 2026-12-12** (commit `7f7abea`).
- The playground's private route stores files in `.tmp/uploads-private` (outside `public/`, so
  `strapi::public` never serves them). `src/private-files/provider.ts` wraps `test-provider-fs`
  (unchanged, still `?signed=<n>` for unit tests) to sign URLs with an HMAC of path and expiry
  (key derived from `APP_KEYS`, 15 minutes), and the `global::private-files` middleware serves
  `/uploads-private/*` only with a valid signature (403 otherwise). `e2e.mjs` checks the signed URL
  serves the file and the bare, tampered, expired and other-file URLs are refused, original and
  formats. Strapi signs the upload response too, so the script strips the query for the bare URL.
  **Passed on Strapi 5.66.0 on 2026-12-12** (issue #4).
- `apps/playground/scripts/e2e-matchers.mjs` checks all 29 helper variants in
  `apps/playground/src/e2e/matcher-probe.ts` (wrapped around the private route's test only when
  Strapi runs with `E2E_MATCHERS_LOG`) on 8 uploads: admin (super admin and Editor), API token with
  `ref`/`refId`/`field`, and a Users & Permissions user. It uses the playground's `e2e-entry`
  content type for `forRelation()`, and restores the Authenticated role's upload permission
  afterwards. **Passed on Strapi 5.65.0, and on 5.66.0 on 2026-12-12** (commit `7f7abea`, with
  `byRole`'s `{ admin, usersPermissions }` form), 27/29 helpers seen both matching and not (the
  other two are the never-matching controls). Findings: an API token's auth strategy is named
  `content-api-token` (admin tokens: `admin-token`); Content API uploads still accept `ref`/`refId`/
  `field` (unknown body keys pass validation) and Strapi sets `related` on the file before the
  provider runs.
- Hooks, `explainRoute()` and `migrateLegacyFiles()` were checked against the running playground
  on 2026-12-12: `debug`/`onRoute` fire once per original and per format; a file whose route isn't
  configured fails as `getSignedUrl` (Strapi signs before deleting) and reaches `onError`;
  `explainRoute()` with the real config and Strapi routes a file in `/private` through
  `inFolder()`'s database lookup; a pre-router `local` row migrated with `migrateLegacyFiles()` was
  then deleted through the admin, original and all 4 formats removed from disk.
- `migrateLegacyFiles()` also runs in CI against a fresh SQLite file through `@strapi/database`
  5.66.0 (`test/migrate.sqlite.test.ts`), with the upload plugin's `files` columns copied by hand
  (`@strapi/upload` can't be a dev dependency of the router: its `packageExtensions` peer points
  back at the router). The entity manager's `create`/`update` open their transaction through the
  global `strapi`, so the test stubs it. It found that a row with a `NULL` provider was left out
  of `unmapped`, because SQL's `NOT IN` doesn't match `NULL`. Strapi requires `provider`, so only
  a hand-edited row can have one, but the report exists to surface such files: the unmapped query
  now adds `$or` `provider: { $null: true }`, and they are counted under `"null"`.
- Strapi 5.65.0 signs list and single-file responses **twice per file per request**, passing the
  already-signed URL the second time. Real providers re-sign from the URL path, so it's harmless;
  `test-provider-fs` now does the same.

## Releasing

Versions are published by GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml))
with npm provenance, so each version on npm links to this repo, the tagged commit and the workflow
run that built it. No one publishes from a laptop.

1. On an up-to-date `main`, run `pnpm release` from the repo root. It runs np in the router package
   (see [np](#np)): `check:release` locally, version bump, commit, tag `vX.Y.Z`, push, and a
   prefilled GitHub release draft. np never publishes (`publish: false`).
2. The tag push starts the Release workflow:
   - `check` (`contents: read`): refuses a tag whose commit is not on `main` or whose name is not
     `v` + the package's `version`, installs with `--frozen-lockfile` and **no caches**, runs
     `pnpm check:release`, packs with `pnpm pack` (which rewrites `catalog:`/`workspace:`) and
     uploads the tarball as an artifact.
   - `publish` (environment `npm`, `contents: read` + `id-token: write`):
     `npm publish <tarball> --provenance --access public --ignore-scripts`, under the dist-tag
     `next` for a prerelease (`1.2.0-beta.1`) and `latest` otherwise.
3. When the workflow is green, publish the GitHub release draft (GitHub releases are the changelog).

If the workflow fails after np pushed, fix on `main` and release the next patch version; don't move
a pushed tag.

Guards against publishing something else:

- Both jobs require `github.repository == 'all1ndev/strapi-provider-upload-router'`, so a fork's
  tag push never publishes (and a fork has no OIDC trust or secrets for this package anyway).
- `check` requires the tagged commit to be an ancestor of `origin/main`.
- npm's trusted publisher is pinned to this repo, `release.yml` and the `npm` environment; the
  environment only accepts `v*` tags (see the setup below).
- Only `publish` can mint an OIDC token, and it runs no repo code: it installs Node from
  `mise.toml` and publishes the tarball `check` tested. Nothing is cached or restored in the
  workflow, so a cache saved by another run can't end up in the tarball.

Why `npm publish` and not `pnpm publish`: npm trusted publishing needs npm CLI >= 11.5.1 (Node
24.23.0 ships npm 11.21.3; the job checks it). pnpm 12.26.0's `publish` has `--provenance`, but its
help says nothing about npm's OIDC token exchange, so it wasn't relied on.

`NPM_TOKEN` is read from the `npm` environment only to bootstrap the first version (below). When it
is unset the job has no token, and npm uses trusted publishing.

### One-time setup (maintainer)

npm can only add a trusted publisher to a package that exists, and
`@all1ndev/strapi-provider-upload-router` was not on npm on 2026-12-12 (`npm view` → 404). So the
first version goes out with a short-lived token, still from the workflow (it gets provenance too),
and then the token is replaced by trusted publishing.

1. **GitHub environment** (before the first tag; a job naming a missing environment creates it
   without protection): repo **Settings → Environments → New environment** `npm`, then
   - **Deployment branches and tags → Selected branches and tags → Add deployment branch or tag
     rule → Ref type: Tag**, pattern `v*`.
   - Optionally **Required reviewers**: yourself, so each publish waits for approval in Actions.
2. **Tag ruleset** (so only admins can create release tags): **Settings → Rules → Rulesets → New
   ruleset → New tag ruleset**, name `release tags`, enforcement **Active**, **Add target → Include
   by pattern** `v*`, rules **Restrict creations**, **Restrict updates**, **Restrict deletions**,
   bypass list **Repository admin**.
3. **Bootstrap token** (first version only): npmjs.com → avatar → **Access Tokens → Generate New
   Token → Granular Access Token**: expiration 7 days, **Packages and scopes**: Read and write, All
   packages (the package doesn't exist yet), and tick **Bypass two-factor authentication** so CI can
   publish. Add it on GitHub as environment secret `NPM_TOKEN` (**Settings → Environments → npm →
   Add environment secret**).
4. Release the first version (`pnpm release`), and check the workflow published it with provenance
   (the version's page on npmjs.com shows a "Provenance" section).
5. **Trusted publisher**: npmjs.com → the package → **Settings → Trusted Publisher → GitHub
   Actions**: Organization or user `all1ndev`, Repository `strapi-provider-upload-router`, Workflow
   filename `release.yml`, Environment name `npm`. Save. npm's docs say a new configuration
   expires if it isn't used to publish within 2 days; if that happens, delete it and add it again.
6. **Retire the token**: delete the `NPM_TOKEN` environment secret and revoke the token on npm.
   Then on the package's **Settings → Publishing access**, choose **Require two-factor
   authentication and disallow tokens** (trusted publishing still works).

### np

np doesn't support monorepos, so it runs from the package: root `pnpm release` →
`pnpm --dir packages/strapi-provider-upload-router exec np`. Package config (`"np"` in its
`package.json`):

- `publish: false`: np tests, bumps, tags, pushes and opens the release draft; CI publishes.
- `releaseDraft: true` (np's default, written out): the draft opens before CI has published; publish
  it once the workflow is green.
- `cleanup: false`: np's cleanup deletes `node_modules` and reinstalls, which is wrong inside a pnpm
  workspace.
- `testScript: release:check` → root `check:release` (format:check, **uncached** lint, `tsc -b`,
  tests with coverage, pack check), the same command the workflow runs.
- `branch: main`: np can't infer the default branch without a remote.
- `packageManager` is set in the package too, so np picks pnpm.
- `prepack: tsc -b`, so the tarball always contains a fresh `dist`.

`np --preview patch` was run in a committed throwaway clone (before this repo's first commit). It passed
the git and package checks, proposed 0.0.0 → 0.0.1, listed `LICENSE`, `package.json`, `README.md` (+
`dist`, which is gitignored and built by `prepack`), and stopped at **"You must be logged in. Use `npm
login`"**, expected without credentials (that was with np still publishing). In the same clone,
`release:check` and the playground's `strapi build` passed, and the tests and pack check also passed
on Node 26. Tags are plain `vX.Y.Z` (one published package).

### Not verified here

- The end-to-end scripts (`e2e.mjs`, `e2e-matchers.mjs`) are not part of CI; they are run by hand
  (last on Strapi 5.66.0, 2026-12-12). CI (GitHub Actions, passing on `main` since 2026-12-11) runs
  everything else, including the playground's `strapi build`.
- The Content API's generic error for router errors is covered by unit tests only: the playground's
  routes always give exactly one match, so a live upload can't trigger a routing error.
- The Release workflow has not run yet (no `v*` tag as of 2026-12-12): the token bootstrap, the
  trusted publisher's OIDC exchange and the provenance attestation are first exercised by the first
  release. Its tag/`main`/version guards were only read, not triggered.
