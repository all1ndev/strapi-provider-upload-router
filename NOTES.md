# Notes

Working notes for `@all1ndev/strapi-provider-upload-router`: what Strapi actually does, and the
decisions behind the tooling that the config files don't explain themselves. Anything a script
checks is left to that script: `pnpm check:quick` while working, `pnpm check` and `pnpm e2e` before
a pull request.

## Versions

Each version is written once: tools and dependencies in the catalog of `pnpm-workspace.yaml`, Node
and pnpm in `mise.toml`, and the Strapi releases the router was verified against in
[scripts/strapi-versions.ts](scripts/strapi-versions.ts). `pnpm consistency` holds the playground's
pins, the `packageExtensions` peers and the package README to them, and `pnpm strapi:canary`
(weekly in CI) fails when npm has a Strapi newer than the newest verified one.

What those files don't say:

- TypeScript 7.1.2 builds and type-checks; TypeScript 6.0.2 (`@typescript/typescript6`, installed as
  `typescript`) is only the compiler API for typescript-eslint (peer `<6.1.0`). Strapi compiles the
  playground with its own TypeScript (5.9.3, `@strapi/typescript-utils`).
- mise 2026.12.2 or newer: 2026.11.10 could not verify pnpm 12.26.0's GitHub release attestation
  (new signer identity).
- ESLint loads its `.ts` config natively with `--flag unstable_native_nodejs_ts_config` (no jiti).
- Strapi's engines allow Node `>=22.0.0 <=26.x.x`; ours start at 24, and CI also runs 26.

`module` is **`node20`** (with `moduleResolution: nodenext`), at the maintainer's request instead of
`NodeNext`. It is valid in TS 7.1.2 and Strapi's 5.9.3, and lets CommonJS files import ESM-only
packages (`require(esm)`), which the playground relies on.

## Strapi internals (source of truth for the design)

**Checked against Strapi tag `v5.65.0` (commit `dc647a3b38`)**, reading every file with
`git show v5.65.0:<path>`. All paths below are relative to the Strapi repo root; `upload/` means
`packages/core/upload/server/src/`.

**Re-checked for `v5.66.0` on 2026-12-12** with GitHub's compare of the two tags: under
`packages/core/upload/server` and data-transfer's local providers nothing changes (only upload docs
and data-transfer's `package.json`), so every reference below holds for 5.66.0. What changed in 5.67.0
is in [Changes in 5.67.0](#changes-in-5670), and in 5.68.0 in
[Changes in 5.68.0](#changes-in-5680).

### 1. Loading and wrapping the provider

[`upload/register.ts:68-134`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/register.ts#L68-L134):

- `providerName = String(config.provider ?? '').toLowerCase()` (`:71`).
- It tries `require.resolve()` of `@strapi/provider-upload-<providerName>`; on `MODULE_NOT_FOUND`
  it uses the raw (lowercased) name (`:78-92`). **There is no `strapi-provider-upload-<name>`
  step.** So the full scoped name `@all1ndev/strapi-provider-upload-router` works as `provider`, as
  long as it is lowercase (it is).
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
  the old file, so through 5.66.0 their `actionOptions` entries are never applied; changed in
  5.67.0, see below).
- The wrapper object's prototype is `baseProvider` (`:134`, `:137-155`): `extend`,
  `checkFileSize` (below), `getSignedUrl(file) { return file; }`, `isPrivate() { return false; }`.

Default `checkFileSize` ([`upload/register.ts:141-148`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/register.ts#L141-L148)):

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
([`upload.ts:496`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L496), `:572`) come from `formatFileInfo` and have **no `originalFilename`**, so the
default prints `"undefined exceeds size limit of …"`. The router reproduces the check and error
(class, `code`, `limit`) but names the file with `file.name` when `originalFilename` is missing,
as `@strapi/provider-upload-local` does ([`packages/providers/upload-local/src/index.ts:62-77`](https://github.com/strapi/strapi/blob/v5.65.0/packages/providers/upload-local/src/index.ts#L62-L77)).

### 2. `require()` vs `import()`, export shape

`require()` ([`register.ts:95`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/register.ts#L95)), reading **only `mod.init`** with no `.default` interop. The type
docs say the same ([`packages/core/types/src/providers/upload.ts:120-121`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/types/src/providers/upload.ts#L120-L121)). On Node 26,
`require()` of an ESM module returns its namespace object, so the named `export function init`
is what Strapi sees. `export default { init }` is also exported for tools that read `default`.
No `module.exports` interop export is needed.

### 3. Is `init` async?

No. [`register.ts:106`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/register.ts#L106) calls it synchronously and immediately reads `.delete` off the result, so
an async `init` fails with "doesn't implement the delete method". The router's `init` and every
child's `init` are synchronous; a child `init` that returns a thenable makes the router throw.

### 4. `upload` vs `uploadStream`

[`upload/services/provider.ts:12-34`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/provider.ts#L12-L34): if the provider has `uploadStream`, Strapi sets
`file.stream = file.getStream()` and calls it; otherwise it sets
`file.buffer = await streamToBuffer(file.getStream())` and calls `upload`. Afterwards it deletes
`stream`/`buffer`/`filepath`. Data-transfer restore (see 8) also calls `uploadStream` if present,
else `upload`, with `stream` or `buffer` on the object.

### 5. Image formats

[`upload/services/upload.ts:368-417`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L368-L417) (`uploadImage`):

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

Format file objects (`resizeFileTo`, [`image-manipulation.ts:115-130`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/image-manipulation.ts#L115-L130)) have only `name`, `hash`,
`ext`, `mime`, `filepath`, `path`, `getStream`, `width`, `height`, `size`, `sizeInBytes`.
**No `folder`, no `folderPath`**, no `alternativeText`/`caption`.

**Router consequence:** the original always reaches the router before its formats, so the router
records `originalHash → Promise<routeName>` synchronously when the original arrives, and a format
finds its original by trying every `_`-split suffix of its hash against that map (handles
breakpoint keys containing `_`). Originals are recognised by carrying a `folderPath` key, which
`formatFileInfo` always sets ([`upload.ts:228`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L228)) and formats never have. A file without `folderPath`
whose original isn't known is still routed by the tests (a plugin may call the provider directly),
unless it has the shape of a format: numeric `width`, and `name` and `hash` both starting with
`thumbnail_` or a configured breakpoint key (`plugin::upload.breakpoints`, default
`large`/`medium`/`small`, [`image-manipulation.ts:219-226`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/image-manipulation.ts#L219-L226)). Such a file fails instead, since a
format routed by the tests could leave a private image's thumbnail in a public bucket.

### 6. Formats' `provider_metadata`

Yes. `setFormat` ([`upload.ts:358-360`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L358-L360)) stores the very object the provider received, so everything
the router sets on it (`url`, `provider_metadata`) lands in the `formats` JSON. `remove`
([`upload.ts:768-784`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L768-L784)) calls `provider.delete(file)` and then `provider.delete(format)` for each
stored format, **only if `file.provider === config.provider`** (`:772`).

### 7. `folder` / `folderPath` at upload time

`formatFileInfo` ([`upload.ts:222-234`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L222-L234)): `folder: fileInfo.folder` (numeric folder id or undefined),
`folderPath: await fileService.getFolderPath(fileInfo.folder)`. `getFolderPath`
([`upload/services/file.ts:272-283`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/file.ts#L272-L283)) returns `'/'` for the root or the folder's `path`. Folder
paths are built from `pathId`s ([`upload/services/folder.ts:32-50`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/folder.ts#L32-L50)): `pathId` is a global
`max + 1` counter (not the db id), and the path is `/<pathId>/<pathId>…`, e.g. `/1/4`. Folder
**names never appear**. README documents this.

### 8. Every provider method this version calls

- `checkFileSize(file, { sizeLimit })`: [`upload/services/provider.ts:9`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/provider.ts#L9), only for originals
  ([`upload.ts:496`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L496) upload, `:572` replace). Never for formats, never in data-transfer. It gets the
  same object later passed to `upload`/`uploadStream` ([`upload.ts:496-501`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L496-L501)).
- `uploadStream` / `upload`: [`provider.ts:15-26`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/provider.ts#L15-L26); data-transfer
  [`packages/core/data-transfer/src/strapi/providers/local-destination/assets-destination-writable.ts:78-95`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/data-transfer/src/strapi/providers/local-destination/assets-destination-writable.ts#L78-L95).
- `replaceStream(newFile, oldFile)` / `replace(newFile, oldFile)`: [`provider.ts:36-66`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/provider.ts#L36-L66); preferred
  order `replaceStream` > `replace` > fallback `delete(old)` then `upload(new)`.
- `delete`: `upload.ts:478, 603, 773, 780`; data-transfer `local-destination/index.ts:163,166`.
- `getSignedUrl(file)`: [`upload/services/file.ts:296-321`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/file.ts#L296-L321) (`signFileUrls`), only when
  `isPrivate()` and `file.provider === config.provider`; also for each format. Richtext/blocks
  URLs are signed through the same function with a stub file `{ url, hash, ext, provider }`
  built from the URL ([`upload/services/extensions/utils.ts:148-152`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/extensions/utils.ts#L148-L152)); a URL counts as "ours" only
  if `getSignedUrl` returns a different URL (`:178`).
- `isPrivate()`: [`file.ts:299`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/file.ts#L299); `services/extensions/index.ts:6` (read **once at bootstrap** to
  decide whether to register the richtext/blocks signing middleware); `services/metrics.ts:5`;
  `migrations/unsign-richtext-and-blocks-urls.ts:144`; data-transfer
  `local-source/assets.ts:77`, `utils/project-settings-logos.ts:92-94`.
- `extend`: base provider only.

No other optional hooks. Members must be omitted rather than set to `undefined`
([`packages/core/types/src/providers/upload.ts:95-96`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/types/src/providers/upload.ts#L95-L96)). The router always defines `uploadStream`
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

[`packages/core/core/src/middlewares/errors.ts:22-47`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/core/src/middlewares/errors.ts#L22-L47) and `src/services/errors.ts:4-75`:
`errors.ApplicationError` (and subclasses) from `@strapi/utils` are returned with their message
(status 400, or the mapped status, e.g. `PayloadTooLargeError` → 413). Anything else becomes a
generic 500. `instanceof` needs the **same** `@strapi/utils` copy as the app, so it is a
`peerDependency` of the router.

**Peer range `^5.65.0`** (`@strapi/utils`, `@strapi/types`), the oldest Strapi this was checked
against: the source reading above (v5.65.0) and the end-to-end scripts (5.65.0 through 5.68.0). Older
5.x releases were never tested and may lack behaviour the router relies on (for example originals
carrying `folderPath`). `pnpm pack:check` installs the tarball with the range's floor and with the
catalog's version, and fails if the catalog falls outside the range, so raise the floor only to a
version that has had the same checks.

### Data-transfer (`strapi transfer` / `strapi import`)

- Restore ([`assets-destination-writable.ts:53-136`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/data-transfer/src/strapi/providers/local-destination/assets-destination-writable.ts#L53-L136), through 5.66.0) calls the wrapped `uploadStream`/`upload`
  directly with the **source row** as the file (main files carry `folderPath`, `mime`, the
  source's `provider` and `provider_metadata`; formats carry the stored format object plus
  `type`, `id` and `mainHash`). It writes back **only `url`** (and `provider`), so the
  `provider_metadata` the router sets is lost; the restored row keeps the source's
  `provider_metadata`. Formats and originals are uploaded in no guaranteed order.
- `#deleteAllAssets` (`local-destination/index.ts:142-169`) calls `delete` on **every** row and
  format, whatever its `provider` column says.
- Reading the source ([`local-source/assets.ts:120-124`](https://github.com/strapi/strapi/blob/v5.68.0/packages/core/data-transfer/src/strapi/providers/local-source/assets.ts#L120-L124), for `strapi transfer` and
  `strapi export`) opens a file from disk only when its `provider` column is `local`. Every other
  row, so every router row, is read with `strapi.fetch(file.url)`, a plain `fetch`, after
  `getSignedUrl` when the provider `isPrivate()` (`:74-90`). A relative URL, like the local
  provider's `/uploads/<file>`, fails with "Failed to parse URL" and stops the whole transfer.
  The progress totals (`local-source/estimate-asset-totals.ts:92-97`, since
  [strapi/strapi#23479](https://github.com/strapi/strapi/pull/23479); the same through 5.68.0 and on
  `develop`) add up the `size` column, which is in KB, as bytes, and the CLI's `readableBytes` throws
  on a total under 1 ("Cannot read properties of undefined (reading 'padStart')"). Reported as
  [strapi/strapi#29347](https://github.com/strapi/strapi/issues/29347), fix in
  [strapi/strapi#29348](https://github.com/strapi/strapi/pull/29348).

**Router consequences:** data-transfer formats find their original by `mainHash` and wait (with a
timeout) for it to be routed. After a transfer, delete/sign use whatever router metadata came
from the source; rows without it go to `legacyRoute`. A transfer into a router app without
`legacyRoute` fails in `#deleteAllAssets` if there are pre-router rows; the README says to set
`legacyRoute` before importing. A router app is a transfer or export **source** only if every
route stores absolute URLs; the README says so. The router can't work around it: Strapi decides
from the `provider` column, before the router is asked anything.

### Changes in 5.67.0

**Checked for `v5.67.0` on 2026-12-18** by diffing, between the two tags, every Strapi file this
document cites (GitHub's compare lists only the first 300 files). Changed for the router:

- **[strapi/strapi#28105](https://github.com/strapi/strapi/pull/28105)**: the provider wrapper
  (`upload/register.ts`) calls `replace`/`replaceStream` as `(newFile, oldFile, options =
actionOptions[name])`; a `null` options argument or entry counts as missing, arguments after the
  options are forwarded, and contract methods are read through the prototype (class-based
  providers). `@strapi/types` gives `replace`/`replaceStream` an optional third `options`.
  Data-transfer restore (`local-destination/assets-destination-writable.ts`) no longer passes the
  source's `provider_metadata` to the destination provider and stores what the destination sets (or
  `null`) on the row and on each format. **Router consequences:** route `actionOptions` accept
  `replace` and `replaceStream`, passed third to the child; `null` entries count as missing. The
  router's own `replaceStream` gets Strapi's top-level `actionOptions.replaceStream` third and
  ignores it, as it ignores the top-level options of every method (options are per route). The
  router already read child methods through the prototype (`Reflect.get` in `src/child.ts`). After a
  transfer, restored rows carry the destination router's metadata, so the README's advice to keep
  route names equal between router apps only applies through 5.66.0. The PR's known gap (Cloudinary
  destroys the old asset before the row is updated) is the same shape as the router's own
  delete-then-upload when a replacement changes route.
- **[strapi/strapi#28616](https://github.com/strapi/strapi/pull/28616)**: when one file of a
  multi-file upload fails, `upload()` removes the files of that request that did persist
  (`remove()`, so provider `delete` per file and format). A routing error on one file now deletes
  its siblings through the router; they already have router metadata, so nothing changes in the
  router.
- **[strapi/strapi#28509](https://github.com/strapi/strapi/pull/28509)**: moving a folder rewrote
  its descendants' paths with SQL `REPLACE` (`/1` into `/11` made `/1/10` into `/11/1/11/10`), and
  a bulk move of a folder with its parent left inconsistent paths. `inFolder()` compares
  `folderPath` with the named folder's `path`, so through 5.66.0 a moved subfolder can stop matching
  `'/x/*'`, or after a bulk move `'/x/**'`. The README warns about it for those versions.
- `signFileUrls` (`upload/services/file.ts`) sets `isUrlSigned` only when `getSignedUrl` changed the
  URL. The router returns the plain URL for public routes, so their files now report `false`.
- `@strapi/core`'s plugin loader (`loaders/plugins/get-enabled-plugins.ts`) resolves the app's
  plugins, and `@strapi/strapi` for the internal ones, from the app root. The `packageExtensions`
  entry that declared them as peers of `@strapi/core` is gone: the end-to-end run, which needs Users
  & Permissions, passes without it.
- `@strapi/design-system` is 2.6.0 (was 2.3.1), so the `@strapi/strapi@5` extension pins 2.6.0.

Unchanged: the provider service (`services/provider.ts`), image formats
(`services/image-manipulation.ts`), the Content API upload folder, the error middleware, and
`@strapi/utils`' size helpers.

### Changes in 5.68.0

**Checked for `v5.68.0` on 2026-12-28** by diffing, between the two tags, every Strapi file this
document cites. Nothing the router relies on changed:

- The upload service (`services/upload.ts`) only gains `validateFiles`, which runs the upload
  security checks (`plugin::upload.security`) on its own; `upload()`, `replace()` and
  `formatFileInfo` are unchanged.
- The admin "update file info" route (`controllers/admin-upload.ts`) runs the admin's
  form-extension steps before it validates the body, and fills in the file's current folder when
  `fileInfo` has none. It still saves through `updateFileInfo`, which never calls the provider.
- New admin routes list the documents that use a file (`/upload/files/:id/references`,
  `/upload/files/usage-count`), behind the asset-usage future flag. Read-only.
- `@strapi/utils`' `getStreamSize` waits for the stream to finish instead of its `close` event.
  The router doesn't call it.
- Data-transfer's file and directory sources forward read errors through `pipeline()`. Restore
  (`local-destination/assets-destination-writable.ts`) is unchanged.
- `@strapi/design-system` is 2.7.0, so the `@strapi/strapi@5` extension pins 2.7.0.

Unchanged: the provider wrapper (`register.ts`), the provider service, image formats, the file
service (signing), folders and the Content API upload folder, the error middleware, and the plugin
loader.

### Files whose `provider` column is not the router

Strapi never calls the current provider for them in the normal flows ([`upload.ts:772`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L772) delete,
[`file.ts:303`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/file.ts#L303) sign, [`upload.ts:592`](https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/upload.ts#L592)/`608-613` replace). So `legacyRoute` only takes effect for
rows whose `provider` column has been changed to `@all1ndev/strapi-provider-upload-router`; the
README's migration section says to update that column.

### The Strapi instance in route tests

Providers never get the instance: `createProvider` calls `provider.init(providerOptions)` and
nothing else (`upload/register.ts`), and `config/plugins` factories get only `{ env }`. Strapi 5
sets `global.strapi` in `@strapi/core`'s `createStrapi` under `// TODO: deprecate and remove in
next major` (no `@deprecated` tag), and `@strapi/upload`'s own services read it. The router reads
it in one place (`currentStrapi()` in `src/strapi/runtime.ts`) and hands it to tests as
`context.strapi`, lazily, so tests that don't use it run outside Strapi. If Strapi 6 removes the
global, only that function changes (e.g. to an instance the app binds in its `register()`; plugin
`register` runs before the app's, so the upload provider already exists by then).

### The Content API upload folder

[`upload/services/api-upload-folder.ts`](https://github.com/strapi/strapi/blob/v5.68.0/packages/core/upload/server/src/services/api-upload-folder.ts)
(checked on 5.68.0, the dist the playground installs): Content API uploads that name no folder go
to `getAPIUploadFolder()`. It reads `{ id }` from the core store (`type: 'plugin'`,
`name: 'upload'`, `key: 'api-folder'`) and looks the folder up **by id**. When no id is stored or
that folder is gone, it creates a top-level `API Uploads` (or `API Uploads (1)`, … if the name is
taken) and overwrites the setting with the new id. `setApiUploadFolder()` writes the same key
(`src/strapi/api-upload-folder.ts`). Because the lookup is by id, renaming the chosen folder keeps
uploads going into it, and deleting it makes Strapi create a new `API Uploads`, outside an
`inFolder('/private/**')` area, until the next `bootstrap()` points the setting back. The README
says to call it from `bootstrap()`.

### Upload type checks (`deniedTypes`)

[`upload/utils/mime-validation.ts`](https://github.com/strapi/strapi/blob/v5.68.0/packages/core/upload/server/src/utils/mime-validation.ts)
is byte-identical on `v5.65.0`, `v5.66.0`, `v5.67.0` and `v5.68.0` (compared on 2026-12-29), and
`@strapi/upload` pins `mime-types` `2.1.35` and `file-type` `21.3.4` on all four. What
`scriptableMimeTypes()` relies on:

- `matchesMimePattern()` (lines 80–97) lowercases the pattern and the type. A pattern without `*`
  must equal the type. One with `*` becomes `new RegExp('^' + pattern.replace(/\*/g, '.*') + '$')`,
  with nothing else escaped, so the rest of the pattern is a regular expression as written.
- `validateFile()` (line 204) tests the declared type (unless it's empty or
  `application/octet-stream`), then the type `mime-types` gives the extension, against
  `deniedTypes`. Then it tests the type `file-type` detects from the first 4100 bytes, before its
  ZIP and SVG-as-XML exceptions, which only apply to `allowedTypes`.
- `file-type` detects nothing for HTML, JavaScript or an SVG without a prolog, and
  `application/xml` for anything starting with `<?xml`.

`packages/playground/tests/denied-types.test.ts` runs the installed copy of `validateFile()`. A
Strapi update re-checks this file with the others.

## pnpm workarounds

Settings checked against the pnpm 12.26.0 docs; spellings that changed: `pmOnFail: error` replaces
`packageManagerStrict*` / `managePackageManagerVersions`; `allowBuilds` (map) replaces
`onlyBuiltDependencies`. With `CI=true` pnpm keeps `virtualStoreType: global`; the global virtual
store lives in `<pnpm store path>/links`, so CI caches the single store path.

Every fix is scoped to one package; no global setting was loosened. Each `packageExtensions` entry,
`allowBuilds` and the release-age settings are explained beside them in `pnpm-workspace.yaml`. What
has no line there:

- **`vite` as an explicit devDependency next to `vitest`**: `autoInstallPeers: false`; vite is a required peer of Vitest 5.
- **`.pnpmfile.cjs` drops the `typescript` peer of `@branded-types/*`**: they are declaration-only but peer on `typescript >=7.1.2`. `typescript` is TypeScript 6 here (typescript-eslint) and Strapi brings 5.9.3, so pnpm failed the install (unmet peers) or, with the peer allowed, installed one `@branded-types/builtins` copy per TypeScript, whose brands don't match. Without the peer there is one copy.
- **No `shamefullyHoist: false`**: pnpm 12.26.0 ignores `nodeLinker.hoist.public` when it is set, and TypeScript then silently loads its own lib files instead of the branded copies. Nothing else is hoisted either way (`hoist.private: []`).
- **zod 4.6.7 patch**: zod's `File` redeclares `size: number`, which doesn't fit the branded `Blob#size` (`Bytes`), so `skipLibCheck: false` fails (TS2430). [colinhacks/zod#6825](https://github.com/colinhacks/zod/issues/6825).
- **Playground has no `typescript` devDependency**: Its TS 6 broke react-intl's optional `typescript ^4.7 || 5` peer; Strapi builds with its own 5.9.3 anyway.
- **`trustPolicyExclude`: `react-redux@8.1.3`, `webpack-dev-middleware@7.4.6`**: **Approved by the maintainer on 2026-12-04.** `trustPolicy: no-downgrade` flags both as possible takeovers. react-redux 8.1.3 (via `@strapi/plugin-users-permissions`) was published 2023-10-01 by a Redux maintainer without provenance, after 8.1.2 had it; webpack-dev-middleware 7.4.6 (via `@strapi/strapi`) was published 2026-09-03 by its usual maintainer. Found with a scan on a throwaway copy of the workspace; nothing else in the tree is flagged. Exact versions only.
- **Playground scaffolded outside the repo**: `create-strapi-app@5.65.0` pins `@vercel/detect-agent@1.2.7`, also flagged by the trust policy. The maintainer chose to run `pnpm dlx create-strapi@5.65.0` in a temp dir (outside our policy, `--no-install`) and move the app in. Only the scaffolder needs that package.
- **Playground: `react`, `react-dom`, `react-router-dom`, `styled-components` exact versions instead of `catalog:`**: `strapi build` validates these with semver and rejects `catalog:`. Same versions as the catalog, which `pnpm consistency` checks.

## TypeScript, ESM-only and lint

- **Brands from [@branded-types](https://github.com/all1ndev/branded-types)**: `@types/node` is
  `npm:@branded-types/node` (overridden for every package, Strapi's included, so a program has one
  copy), `@branded-types/lib` replaces TypeScript's lib files (`libReplacement: true`, its
  `@typescript/lib-*` packages hoisted to the root), and `@branded-types/guards` makes branded values
  (`Milliseconds(60_000)`, `Port(0)`, `Bytes(32)`). APIs that take a duration, size or port take the
  brand, and `JSON.parse()`, `response.json()`, `Array.isArray()` and `Reflect.*` give `unknown`
  instead of `any`. Fix an error with a guard or an annotation with the plain type
  (`let mixed: number = Math.imul(…)`), not a cast. The router has `@branded-types/guards` as a
  runtime dependency (`FORMAT_WAIT_MS`); its public `.d.ts` doesn't reference it, and the pack check
  type-checks the tarball against the plain `@types/node`. Adopted 2026-12-27 with builtins 0.10.0,
  node 26.6.36, lib 7.1.30, guards 0.1.6. The lib copies follow TypeScript's minor: update
  `@branded-types/lib` with `@typescript/native`, and raise the `@types/node` alias with each
  builtins minor (an older node copy doesn't take a newer builtins).
- **TypeScript 7 for `tsc`, TypeScript 6 for lint**, the side-by-side setup from the TypeScript 7.0
  announcement. The catalog's `@typescript/native` is `npm:typescript@7.1.2` and provides `tsc`
  (`tsc -b`, the router's `prepack`, the pack check's consumer type-check). The catalog's
  `typescript` is `npm:@typescript/typescript6@6.0.2` (bin `tsc6`, no `tsc`): typescript-eslint
  8.75.0 imports `typescript` and needs `>=4.8.4 <6.1.0` (checked 2026-12-25; 7.x's API is a
  different one). Code that compiles cleanly on 6.0 compiles the same on 7; `dist/` differs only
  in keeping the source's single quotes on rewritten import specifiers. Go back to one TypeScript
  once typescript-eslint supports 7.
- **Consumer TypeScript floor is 5.9** (`types@<5.9` / `typesVersions` `<5.9` → the empty stub),
  the latest 5.x minor: Strapi 5 ships and builds with TypeScript 5.9.3 (`@strapi/strapi` and
  `@strapi/typescript-utils` dependencies, 5.65.0 through 5.68.0). `pnpm pack:check` reads the
  floor from `typesVersions` and tests 5.9 and the newest 5.8.
- **`.ts` specifiers stay in `.d.ts` output** (`rewriteRelativeImportExtensions` only affects `.js`).
  `dist/*.js` contains only `.js` specifiers (checked by `pnpm pack:check`); the `.d.ts` files keep
  `./types.ts`, which TypeScript resolves to the `.d.ts` files: the pack check type-checks a consumer
  under `nodenext`, `node20` and `bundler`.
- **ESM-only** (`"type": "module"`, `exports` with `types` + `default` only). Strapi `require()`s the
  provider, which works through `require(esm)` on Node 26. Lint rules guard what would break it
  (tested in `packages/eslint-config/test/esm-rules.test.ts`):
  - `@typescript-eslint/no-restricted-imports` with `allowTypeImports`: no runtime import from
    `@strapi/*`. Its `import` condition loads Strapi's broken ESM builds, a second copy beside the
    CommonJS one Strapi runs; runtime code goes through `createRequire` in `src/strapi/runtime.ts`.
    `no-import-type-side-effects` stops `import { type X }` from emitting `import {} from '@strapi/…'`.
  - `no-restricted-syntax`: no top-level `await` in `packages/*/src` (`require(esm)` throws
    `ERR_REQUIRE_ASYNC_MODULE`).
  - In `packages/*/src`, only `src/strapi/` may read the global `strapi`, call `createRequire`
    (`node:module`) or use `console`: `no-restricted-globals`, `no-restricted-syntax`,
    `no-restricted-imports` and `no-console`, with that directory exempt. Everything that touches
    the running Strapi (instance, logger, request context, database, upload config) lives there.
  - The modules listed as `pureFiles` in `eslint.config.ts` may not load Strapi's runtime at all,
    even through `errors.ts`, so they stay usable without Strapi installed.
- **Comments in package sources** are JSDoc on what they document, a link (`https://…`, such as
  the Strapi source a function follows, pinned to a tag) or a tool directive: `local/comment-policy`
  in the shared ESLint config. A rule goes in a type, a test or a name instead of a comment.
  - `pnpm pack:check` also runs a CommonJS host in plain Node (Vitest bundles and would hide these
    problems): `require()` gives the `__esModule` namespace and the router's errors are built from the
    host's CommonJS `@strapi/utils`.
- **Lint is `strictTypeChecked` + `stylisticTypeChecked`** plus the rules and per-directory overrides
  in [packages/eslint-config/index.ts](packages/eslint-config/index.ts), which is the list. Left out on
  purpose: `method-signature-style` (switching the public provider types to property signatures makes
  their parameters contravariant and can reject providers that work today), `promise-function-async`
  (would make `decide()` async, which must stay synchronous up to returning its memoised promise),
  `prefer-readonly-parameter-types` (Strapi's own types are mutable). Inline disables carry a reason.
- `tsconfig.base.json` adds `libReplacement: false` to `@tsconfig/strictest`.
- Test projects (`noEmit`) set `allowImportingTsExtensions: true` and
  `rewriteRelativeImportExtensions: false`: tests import `../src/*.ts` from another project, which TS
  refuses to rewrite (TS2878).
- Type tests avoid `@ts-expect-error` (banned repo-wide): negative cases use
  `expectTypeOf<…>().not.toExtend<…>()`.
- Router types build on `@strapi/types` `Providers.Upload.*` (maintainer's request). It is an
  **optional peer** (types only). Strapi's `ActionOptions` is `Record<string, any>`, the only `any` in
  the public types, and it comes from Strapi. The router's own methods take `RouterFile` (only `hash`
  required), wider than Strapi's `ProviderFile`, because plugins, data-transfer and rich-text signing
  pass files with fewer fields; a type test proves it still satisfies `Providers.Upload.Provider`.
- **Strapi runtime code is loaded with `require()`** (maintainer's note: Strapi's published ESM
  builds are broken). `src/strapi/runtime.ts` does `createRequire(import.meta.url)('@strapi/utils')`, typed with
  a type-only import. `@strapi/utils`' error classes brand `Symbol.hasInstance`, so `instanceof`
  also works across copies.
- **Playground tsconfig** extends the strict base. Overrides, all for Strapi:
  `verbatimModuleSyntax: false` (files emit as CommonJS), `isolatedDeclarations: false` + no declarations (inferred config
  factories), `skipLibCheck: true` (Strapi's own `.d.ts`), `sourceMap: false` (Strapi loads every
  file in `dist/config`, including `.js.map`). Strapi's generated `config/database.ts` was trimmed
  to SQLite only: its mysql/postgres branches fail `exactOptionalPropertyTypes`.

## Caches and the end-to-end run

All caches live in `.cache/` (`tsc` build info, ESLint and Prettier `content` caches, Vitest
`cacheDir`, Node's compile cache via `NODE_COMPILE_CACHE` in `mise.toml`). `pnpm clean` removes
`.cache`, every `packages/*/dist` and `coverage` together. Together matters: the build info records
the `dist/` files a package emitted, and `tsc -b` doesn't notice when they're gone, so with build
info present and `dist/` deleted it reports the packages as up to date and every dependant fails
with TS6305. CI caches `.cache` and `packages/*/dist` together for the same reason.

Lint is type-aware and the playground imports the router's built types, so the lint scripts run
`tsc -b` first, as the test scripts do. The ESLint cache is per file and the rules are type-aware, so a change in one file can make an
unchanged file wrong. `pnpm check`, CI and the release therefore lint without it (`lint:nocache`);
the cached `pnpm lint` is for the editor loop only.

`pnpm e2e` ([scripts/e2e.ts](scripts/e2e.ts)) builds, starts the playground on a throwaway SQLite
database with generated secrets and admin, runs `packages/playground/scripts/e2e.mts` (routing,
formats, signed and private URLs through the admin API) and `e2e-matchers.mts` (every route-test
helper, against admin, API-token and Users & Permissions uploads), and stops the server. It then
starts two more copies of the playground, each with its own database and storage (`PUBLIC_DIR`,
`PRIVATE_UPLOADS_DIR`), and runs `e2e-transfer.mts`: `strapi transfer` from a source that stores
absolute URLs (`UPLOADS_ORIGIN`) to a destination whose routes have other names
(`E2E_ROUTE_PREFIX`), checking the restored rows' route names, storage, signed URLs and deletes,
with the source's files left alone. CI's `e2e`
job runs the same command on Node 26, the only version the check job tests; what it adds is
Strapi's runtime behaviour.

`migrateLegacyFiles()` also runs against a fresh SQLite file through `@strapi/database`
(`test/migrate.sqlite.test.ts`), with the upload plugin's `files` columns copied by hand:
`@strapi/upload` can't be a dev dependency of the router, because its `packageExtensions` peer points
back at the router. The entity manager's `create`/`update` open their transaction through the global
`strapi`, so the test stubs it.

## Releasing

Releases publish from CI; don't publish by hand, and don't edit the package's version:
[release-please](https://github.com/googleapis/release-please) owns it
([release-please-config.json](release-please-config.json), with the released version in
[.release-please-manifest.json](.release-please-manifest.json)).

[release.yml](.github/workflows/release.yml) runs release-please on every push to `main`. It keeps
one release PR open (`chore(release): x.y.z`) with the next version in the package's `package.json`
and the new section of its [CHANGELOG.md](packages/strapi-provider-upload-router/CHANGELOG.md),
which ships in the tarball. On top of release-please's commit, the `format` job runs Prettier on
those files, since release-please's Markdown isn't Prettier's. The PR is opened with `GITHUB_TOKEN`,
which starts no workflows, so the job starts [ci.yml](.github/workflows/ci.yml) on its branch.

Merging the release PR tags `vx.y.z` and creates the GitHub release `vx.y.z` with the changelog's
section. Then the `publish` job runs `pnpm check` and `pnpm publish --provenance` in the package, and
skips a version that's already on npm, so a rerun from the Actions tab (on `main`) is safe. A
prerelease goes under the `next` dist-tag. To pick a version yourself (a prerelease, or `1.0.0`),
merge a commit with a `Release-As: x.y.z` footer.

**Conventional Commits.** Commit messages and PR titles follow
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), checked by commitlint
([commitlint.config.ts](commitlint.config.ts), `@commitlint/config-conventional`): locally by the
husky `commit-msg` hook ([.husky/commit-msg](.husky/commit-msg), installed by `pnpm install`), and
for PR titles by [.github/workflows/pr-title.yml](.github/workflows/pr-title.yml). The repo allows
only squash merges, with the PR title as the commit subject, so each PR is one entry.

release-please reads the commits on `main` that touch `packages/strapi-provider-upload-router/`:
breaking → major (minor while `0.x`, `bump-minor-pre-major`), `feat` → minor, anything else listed
in the changelog (`fix`, `perf`, `revert`, `docs`) → patch. `refactor`, `test`, `build`, `ci`,
`chore` and `style` release nothing. A change elsewhere in the repo (root README, scripts) doesn't
release the package.

While the version is `0.x`, a minor release may break things and a patch release must not (see the
package README's "Versioning while 0.x"). Mark a breaking PR with `!` in its title, and when
merging, put `BREAKING CHANGE: <what an app has to change>` in the squash commit's description: the
changelog lists that text under **⚠ BREAKING CHANGES**.

**npm trusted publishing.** The package trusts `release.yml` in this repo
(`npm trust github @all1ndev/strapi-provider-upload-router --repo all1ndev/strapi-provider-upload-router --file release.yml`),
so the job publishes with its OIDC token: no `NPM_TOKEN` secret, and provenance attached. On the
package's npm settings page, publishing access can require 2FA and disallow tokens: trusted
publishing still works.

**History.** 0.1.0 to 0.1.2 were published with a release script and 0.2.0 with release-it, both
from the maintainer's terminal; their tags and GitHub releases match what's on npm. PRs up to #54 are
merge commits whose titles aren't Conventional Commits.

## Claude review

[claude-review.yml](.github/workflows/claude-review.yml) runs an adversarial review of each PR with
Claude Code, written as [Conventional Comments](https://conventionalcomments.org/), and fails when
the review returns a blocking finding. It authenticates with the maintainer's Claude subscription
(`CLAUDE_CODE_OAUTH_TOKEN`, from `claude setup-token`). Drafts wait until they're marked ready for
review. Fork PRs and Dependabot PRs get no review: GitHub gives those runs no secrets. The
release-please PR (branch `release-please--…`) is skipped: it holds only the changelog and version.
Editing the title, description or base branch re-runs the review; another kind of edit starts a run
that's skipped, and a skipped run counts as passing, so keep that in mind before making the check
required.

- **Instructions.** [.github/claude/review-system-prompt.md](.github/claude/review-system-prompt.md)
  is appended to the system prompt and read from the PR's base commit, so a PR can't change it. A
  change to the file applies, once merged, to each PR's next review (push, reopen or edit). Claude
  Code's project config comes from the base branch too: on every PR event the action puts `.claude/`
  (settings and hooks), `.mcp.json`, `CLAUDE.md`, `AGENTS.md` and `.husky` back to the base branch's
  versions before Claude starts
  ([restore-config.ts](https://github.com/anthropics/claude-code-action/blob/bbf0250c9672175517039bce8e01e0ec1dfc7b23/src/github/operations/restore-config.ts#L31-L41)).
  Two things still come from the PR: `NOTES.md`, which the reviewer reads as project rules (a PR may
  change them on purpose), and this workflow file (`pull_request` runs the PR's copy). So the check
  isn't an independent gate against someone with write access.
- **Tools.** `--permission-mode dontAsk` makes `--allowedTools` a real allowlist; without it the
  action runs Claude in auto mode, where unlisted tools go to a classifier instead of being refused.
  The reviewer gets no shell (`--disallowedTools Bash`: `dontAsk` alone still runs read-only
  commands): `Read`, `Grep` and `Glob` scoped to the checkout (`./**`) and the review files, plus
  the inline comment tool and `mcp__github__add_issue_comment`, for the summary. Scope every file
  tool: an unscoped `Grep` or `Read` reaches the whole runner, `/proc/self/environ` and its tokens
  included.
- **Input.** A step writes the PR, its diff and earlier comments to files under
  `$RUNNER_TEMP/review` for the reviewer to read. Only comments by people with write access
  (`OWNER`, `MEMBER`, `COLLABORATOR`), by `claude[bot]` and by `github-actions[bot]` (which posted
  the reviews before, and posts the summary when the reviewer doesn't) go in: anyone can comment on
  a public repo, and a comment could carry instructions to the reviewer.
- **Identity.** The review's comments come from `claude[bot]`: the action trades the job's OIDC
  token (`id-token: write`) for the [Claude GitHub App](https://github.com/apps/claude)'s token,
  which has to be installed on the repo. That token has `contents`, `pull-requests` and `issues`
  write (the action can't ask for less), but the reviewer's only tools that use it are the inline
  comment tool and `add_issue_comment`. The action revokes the token when its step ends, so later
  steps use `github.token`. The exchange refuses a workflow file that differs from the default
  branch's, so a PR that changes [claude-review.yml](.github/workflows/claude-review.yml) gets no
  review: the check passes with a warning, and the change is reviewed only by hand.
- **Result.** The reviewer returns a verdict, the summary comment and every comment that still
  applies, each with its label, `blocking` and path and line. The workflow counts the blocking ones
  itself, adds an annotation for each, and fails when there's one. A missing result fails too.
- **Summary comment.** The reviewer posts it during its step, as `claude[bot]`, with
  `mcp__github__add_issue_comment` from GitHub's MCP server (the action starts it, with the app's
  token, when a `mcp__github__*` tool is allowed). That server can add a comment but not edit one,
  so each run posts a new summary. A later step, with `github.token`, finds this run's summary (by
  `claude[bot]`, starting with the `<!-- claude-adversarial-review -->` marker, created since the
  job started) and hides earlier marked summaries by `claude[bot]` or `github-actions[bot]` as
  outdated; a failure to hide one is a warning. If the reviewer posted none, the step posts the
  returned `body` as `github-actions[bot]`, with a warning. The tool can comment on any issue or PR
  in the repo: only the system prompt keeps it to the summary. The blocking check runs even when
  the summary step fails, so the check follows the verdict.
