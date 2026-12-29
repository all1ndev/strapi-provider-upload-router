import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import * as api from '../src/index.ts';

const dist = path.join(import.meta.dirname, '../dist');
/** The modules whose declarations `index.d.ts` re-exports: together, the published types. */
const DECLARATIONS = [
  'index',
  'test-doubles',
  'types',
  'check-setup',
  'decide',
  'ensure-folder',
  'api-upload-folder',
  'metadata',
  's3-origins',
  'scriptable-types',
  'migrate',
  'misrouted',
  'rename-route',
  'report-routes',
  'matchers/combine',
  'matchers/file',
  'matchers/folder',
  'matchers/uploader',
  'strapi/request',
  'strapi/schema',
  'patterns',
];

/** A declaration file without its doc comments and blank lines: the signatures alone. */
function signatures(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*\*[\s\S]*?\*\/\n?/g, '')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .join('\n');
}

/**
 * The public API, pinned. A change here is a change for users of the package: update the snapshot
 * (`pnpm vitest run -u`) in the same pull request, on purpose.
 */
describe('public API', () => {
  test('runtime exports', () => {
    expect(Object.keys(api).sort((a, b) => a.localeCompare(b))).toMatchInlineSnapshot(`
      [
        "and",
        "byExt",
        "byMime",
        "byName",
        "byRole",
        "byUploader",
        "checkRouterSetup",
        "default",
        "defineRoute",
        "defineRouter",
        "DotlessExtension",
        "DottedExtension",
        "ensureFolder",
        "explainRoute",
        "fakeStrapi",
        "findMisroutedFiles",
        "FolderPath",
        "FolderPattern",
        "forRelation",
        "fromAdmin",
        "fromContentApi",
        "fromServer",
        "imageLargerThan",
        "inFolder",
        "init",
        "inUserFolder",
        "isAdminUploader",
        "isUsersPermissionsUploader",
        "largerThan",
        "migrateLegacyFiles",
        "MimeEssence",
        "MimeRange",
        "never",
        "not",
        "or",
        "readRouterMetadata",
        "renameRoute",
        "reportStoredRoutes",
        "s3AssetOrigins",
        "setApiUploadFolder",
        "scriptableMimeTypes",
        "setApiUploadFolder",
        "smallerThan",
        "uploadedFile",
      ]
    `);
  });

  test.each(DECLARATIONS)('declarations of %s (built by tsc -b)', async (name) => {
    await expect(signatures(path.join(dist, `${name}.d.ts`))).toMatchFileSnapshot(
      `./api/${name}.d.ts.snap`,
    );
  });
});
