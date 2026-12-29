import { appendFileSync } from 'node:fs';

import type { UID } from '@strapi/types';

import {
  and,
  byExt,
  byMime,
  byName,
  byRole,
  byUploader,
  DotlessExtension,
  DottedExtension,
  FolderPath,
  FolderPattern,
  forRelation,
  fromAdmin,
  fromContentApi,
  fromServer,
  imageLargerThan,
  inFolder,
  inUserFolder,
  never,
  isAdminUploader,
  isUsersPermissionsUploader,
  largerThan,
  MimeEssence,
  MimeRange,
  not,
  or,
  type RouteTest,
  smallerThan,
} from '@all1ndev/strapi-provider-upload-router';

/** A value typed as a plain `string`, the way one read from config or the environment is. */
function configured(value: string): string {
  return value;
}

/**
 * Every helper, as scripts/e2e-matchers.mts expects them. The script uploads files whose expected
 * result for each of these it knows, and compares.
 */
const probes: Readonly<Record<string, RouteTest>> = {
  folderOnly: inFolder('/e2e-matchers'),
  folderChildren: inFolder('/e2e-matchers/*'),
  folderTree: inFolder('/e2e-matchers/**'),
  folderTreeCached: inFolder('/e2e-matchers/**', { cacheMs: 60_000 }),
  folderA: inFolder('/e2e-matchers/a'),
  folderMissing: inFolder('/no-such-folder/**'),
  // Each user's own folder by id, as in the README: scripts/e2e-matchers.mts creates the editor's,
  // src/middlewares/own-upload-folder.ts the end user's.
  userFolder: inUserFolder({
    admin: (user) => `/editors/${String(user['id'])}/**`,
    usersPermissions: (user) => `/users/${String(user['id'])}/**`,
  }),
  // Patterns typed `string` go through the guards, which check them as the helpers do.
  checkedFolder: inFolder(FolderPattern(configured('/e2e-matchers/**'))),
  checkedFolderPath: inFolder(FolderPath(configured('/e2e-matchers/a'))),
  mimeImage: byMime('image/*'),
  mimePdf: byMime('application/pdf'),
  mimeAll: byMime('*/*'),
  extPdf: byExt('pdf'),
  extTxt: byExt('.TXT'),
  checkedMime: byMime(MimeRange(configured('image/*'))),
  checkedMimeEssence: byMime(MimeEssence(configured('application/pdf'))),
  checkedExt: byExt(DotlessExtension(configured('txt'))),
  checkedDottedExt: byExt(DottedExtension(configured('.TXT'))),
  nameProbe: byName(/^probe-/i),
  large: largerThan(100_000),
  small: smallerThan(100_000),
  wide: imageLargerThan({ width: 1000 }),
  tall: imageLargerThan({ height: 1000 }),
  relation: forRelation('api::e2e-entry.e2e-entry'),
  relationAttachment: forRelation('api::e2e-entry.e2e-entry', 'attachment'),
  relationGallery: forRelation('api::e2e-entry.e2e-entry', 'gallery'),
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- a content type the app doesn't have, on purpose: never matches
  relationOther: forRelation('api::other.other' as UID.ContentType),
  admin: fromAdmin(),
  contentApi: fromContentApi(),
  // Every probed upload is an HTTP request (admin, API token, end user), so never a server upload.
  server: fromServer(),
  never: never(),
  superAdmin: byRole({ admin: ['strapi-super-admin'] }),
  editor: byRole({ admin: ['strapi-editor'] }),
  authenticated: byRole({ usersPermissions: ['authenticated'] }),
  apiToken: byUploader(({ strategy }) => strategy === 'content-api-token'),
  endUser: byUploader(
    ({ strategy, user }) => strategy === 'users-permissions' && user !== undefined,
  ),
  // The guards narrow user to the generated user types: the roles Strapi loads for the request.
  adminUser: byUploader(
    (uploader) => isAdminUploader(uploader) && (uploader.user.roles?.length ?? 0) > 0,
  ),
  usersPermissionsUser: byUploader(
    (uploader) =>
      isUsersPermissionsUploader(uploader) && uploader.user.role?.type === 'authenticated',
  ),
  bigImage: and(byMime('image/*'), largerThan(100_000)),
  pdfOrTree: or(byExt('pdf'), inFolder('/e2e-matchers/**')),
  notAdmin: not(fromAdmin()),
};

/**
 * With `E2E_MATCHERS_LOG` set, wraps a route test so every upload also runs all the helpers above
 * and appends `{ name, results }` as one JSON line to that file (`'threw'` for a helper that threw). Without it, returns the test as is.
 */
export function withMatcherProbe(test: RouteTest): RouteTest {
  const log = process.env['E2E_MATCHERS_LOG'];
  if (log === undefined || log === '') return test;
  return async (file, context) => {
    // A probe that throws (inFolder() of a missing folder) is recorded, not passed on: it must not
    // fail the upload that the other probes are checking.
    const results: Record<string, boolean | 'threw'> = {};
    for (const [key, probe] of Object.entries(probes)) {
      try {
        results[key] = await probe(file, context);
      } catch {
        results[key] = 'threw';
      }
    }
    appendFileSync(log, `${JSON.stringify({ name: file.name, results })}\n`);
    return test(file, context);
  };
}
