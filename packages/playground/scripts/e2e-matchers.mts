// End-to-end check of every route-test helper against a running playground. Strapi must run with
// E2E_MATCHERS_LOG set (src/e2e/matcher-probe.ts then logs what every helper returns per upload);
// this script uploads files through the admin API, an API token and a Users & Permissions user,
// and compares each logged result with the expected one.
// Usage: E2E_EMAIL=… E2E_PASSWORD=… E2E_MATCHERS_LOG=<same file> node scripts/e2e-matchers.mts [baseUrl]
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const base = process.argv[2] ?? 'http://localhost:1337';
/** What Strapi's APIs answer: untyped JSON. */
type Json = any;
type Headers = Record<string, string>;

const email = process.env['E2E_EMAIL'];
const password = process.env['E2E_PASSWORD'];
const probeLog = process.env['E2E_MATCHERS_LOG'];
if (!email || !password || !probeLog)
  throw new Error('Set E2E_EMAIL, E2E_PASSWORD and E2E_MATCHERS_LOG');
const UID = 'api::e2e-entry.e2e-entry';

// Every route-test helper the package exports must have a probe, or it ships unchecked.
const NOT_HELPERS = new Set([
  'checkRouterSetup',
  'default',
  'defineRoute',
  'defineRouter',
  'ensureFolder', // not a route test; scripts/e2e.mts checks what the playground's bootstrap() creates
  'explainRoute',
  'fakeStrapi',
  'findMisroutedFiles',
  'init',
  'migrateLegacyFiles',
  'readRouterMetadata',
  'renameRoute',
  'reportStoredRoutes',
  's3AssetOrigins', // not a route test; the playground has no S3 route, the unit tests check it
  'setApiUploadFolder', // not a route test; scripts/e2e.mts checks where Content API uploads land
  'scriptableMimeTypes', // not a route test; tests/denied-types.test.ts runs Strapi's checks on it
  'setApiUploadFolder', // not a route test; scripts/e2e.mts checks where Content API uploads land
  'uploadedFile',
]);
const probeSource = readFileSync(path.join(process.cwd(), 'src/e2e/matcher-probe.ts'), 'utf8');
const unprobed = Object.keys(await import('@all1ndev/strapi-provider-upload-router')).filter(
  (name) => !NOT_HELPERS.has(name) && !new RegExp(`\\b${name}\\(`).test(probeSource),
);
if (unprobed.length > 0) {
  throw new Error(`src/e2e/matcher-probe.ts has no probe for: ${unprobed.join(', ')}`);
}
writeFileSync(probeLog, '');

const call = async (what: string, url: string, init: RequestInit = {}): Promise<Json> => {
  const response = await fetch(`${base}${url}`, init);
  const text = await response.text();
  const body: Json = text === '' ? null : JSON.parse(text);
  if (!response.ok) throw new Error(`${what}: ${response.status} ${text}`);
  return body;
};
const jsonInit = (method: string, headers: Headers, body: unknown): RequestInit => ({
  method,
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const appRequire = createRequire(path.join(process.cwd(), 'package.json'));
const strapiRequire = createRequire(appRequire.resolve('@strapi/strapi/package.json'));
const sharp: Json = createRequire(strapiRequire.resolve('@strapi/upload/package.json'))('sharp');
const solid = (width: number, height: number): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#4a7' } })
    .png()
    .toBuffer();
const noise = (width: number, height: number): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#000',
      noise: { type: 'gaussian', mean: 128, sigma: 60 },
    },
  })
    .png()
    .toBuffer();
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

// --- setup -----------------------------------------------------------------------------------
const { data: login } = await call(
  'admin login',
  '/admin/login',
  jsonInit('POST', {}, { email, password }),
);
const admin: Headers = { authorization: `Bearer ${login.token}` };

const folders: Json[] = (
  await call('list folders', '/upload/folders?populate=parent&pageSize=1000', { headers: admin })
).data;
const folderNamed = async (name: string, parent: number | null): Promise<number> => {
  const existing = folders.find((f) => f.name === name && (f.parent?.id ?? null) === parent);
  if (existing) return existing.id;
  return (
    await call(
      `create folder ${name}`,
      '/upload/folders',
      jsonInit('POST', admin, { name, parent }),
    )
  ).data.id;
};
// The playground routes by inFolder('/private/**'), which fails uploads into folders while the
// top-level "private" folder is missing. Make sure it exists; remove it afterwards if this run made it.
const privateExisted = folders.some((f) => f.name === 'private' && (f.parent?.id ?? null) === null);
const privateFolder = await folderNamed('private', null);
const F = await folderNamed('e2e-matchers', null);
const A = await folderNamed('a', F);
const B = await folderNamed('b', A);
// Leftovers from an earlier, interrupted run.
const oldEntries: Json[] = (
  await call('list entries', `/content-manager/collection-types/${UID}`, { headers: admin })
).results;
for (const old of oldEntries)
  await call('delete old entry', `/content-manager/collection-types/${UID}/${old.documentId}`, {
    method: 'DELETE',
    headers: admin,
  });
const oldTokens: Json[] = (
  await call('list tokens', '/admin/api-tokens', { headers: admin })
).data.filter((t: Json) => t.name.startsWith('e2e-matchers-'));
for (const old of oldTokens)
  await call('delete old token', `/admin/api-tokens/${old.id}`, {
    method: 'DELETE',
    headers: admin,
  });
if (oldEntries.length + oldTokens.length > 0)
  console.log(`removed leftovers: ${oldEntries.length} entries, ${oldTokens.length} tokens`);

const entry = (
  await call(
    'create entry',
    `/content-manager/collection-types/${UID}`,
    jsonInit('POST', admin, { title: 'e2e-matchers' }),
  )
).data;

const token = (
  await call(
    'create api token',
    '/admin/api-tokens',
    jsonInit('POST', admin, {
      name: `e2e-matchers-${Date.now()}`,
      type: 'full-access',
      lifespan: null,
    }),
  )
).data;
const apiToken: Headers = { authorization: `Bearer ${token.accessKey}` };

// End user: let the Authenticated role upload (restored afterwards), then register one.
const roleList = await fetch(`${base}/users-permissions/roles`, { headers: admin });
if (roleList.status === 404) {
  throw new Error(
    'the Users & Permissions plugin is not loaded (see NOTES.md, "pnpm workarounds")',
  );
}
const authenticatedRole: Json = ((await roleList.json()) as Json).roles.find(
  (r: Json) => r.type === 'authenticated',
);
const { role } = await call('get role', `/users-permissions/roles/${authenticatedRole.id}`, {
  headers: admin,
});
const uploadPermission = role.permissions['plugin::upload'].controllers['content-api'].upload;
const uploadWasEnabled = uploadPermission.enabled;
const saveRole = (what: string): Promise<Json> =>
  call(
    what,
    `/users-permissions/roles/${authenticatedRole.id}`,
    jsonInit('PUT', admin, {
      name: role.name,
      description: role.description,
      permissions: role.permissions,
    }),
  );
uploadPermission.enabled = true;
await saveRole('grant upload');
const stamp = Date.now();
const registered = await call(
  'register end user',
  '/api/auth/local/register',
  jsonInit(
    'POST',
    {},
    {
      username: `e2ematchers${stamp}`,
      email: `e2e-matchers-${stamp}@example.com`,
      password: 'Matchers-probe-1',
    },
  ),
);
const endUser: Headers = { authorization: `Bearer ${registered.jwt}` };
// src/index.ts creates each end user's own folder when they sign up, before any upload.
const afterSignup: Json[] = (
  await call('list folders', '/upload/folders?populate=parent&pageSize=1000', { headers: admin })
).data;
if (!afterSignup.some((f) => f.name === String(registered.user.id) && f.parent?.name === 'users')) {
  throw new Error(`signing up did not create the folder /users/${registered.user.id}`);
}
console.log(`  ok  signing up created /users/${registered.user.id}`);

// An admin with the Editor role.
const adminRoles: Json[] = (await call('list admin roles', '/admin/roles', { headers: admin }))
  .data;
const editorRole: Json = adminRoles.find((r) => r.code === 'strapi-editor');
const editorEmail = `e2e-matchers-editor-${Date.now()}@example.com`;
const invited = (
  await call(
    'create editor',
    '/admin/users',
    jsonInit('POST', admin, { firstname: 'Probe', email: editorEmail, roles: [editorRole.id] }),
  )
).data;
const editorLogin = (
  await call(
    'register editor',
    '/admin/register',
    jsonInit(
      'POST',
      {},
      {
        registrationToken: invited.registrationToken,
        userInfo: { firstname: 'Probe', password: 'Matchers-editor-1' },
      },
    ),
  )
).data;
const editor: Headers = { authorization: `Bearer ${editorLogin.token}` };
// Users' own folders, named by their id, for inUserFolder(): the editor's is made here, the end
// user's by src/middlewares/own-upload-folder.ts on their first upload.
const topLevel = (name: string): boolean =>
  folders.some((f) => f.name === name && (f.parent?.id ?? null) === null);
const editorsExisted = topLevel('editors');
const usersExisted = topLevel('users');
const editorsFolder = await folderNamed('editors', null);
const editorFolder = await folderNamed(String(invited.id), editorsFolder);

// --- uploads ---------------------------------------------------------------------------------
const adminUpload = async (
  name: string,
  buffer: Buffer,
  type: string,
  folder: number | null,
  headers: Headers = admin,
): Promise<Json> => {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(buffer)], { type }), name);
  form.append('fileInfo', JSON.stringify({ name, folder }));
  return (
    await call(`admin upload ${name}`, '/upload', { method: 'POST', headers, body: form })
  )[0];
};
const apiUpload = async (
  headers: Headers,
  name: string,
  buffer: Buffer,
  type: string,
  relation?: string,
  folder?: number,
): Promise<Json> => {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(buffer)], { type }), name);
  if (folder !== undefined) form.append('folder', String(folder));
  if (relation) {
    form.append('ref', UID);
    form.append('refId', entry.documentId);
    form.append('field', relation);
  }
  return (
    await call(`api upload ${name}`, '/api/upload', { method: 'POST', headers, body: form })
  )[0];
};

/** What a helper returned for an upload, or that it threw. */
type Outcome = boolean | 'threw';
type Case = {
  via: 'admin' | 'token' | 'user';
  role?: string;
  folder: string;
  relation?: string;
  file: Json;
};
const cases: Case[] = [];
let failures = 0;
try {
  cases.push({
    via: 'admin',
    folder: 'root',
    file: await adminUpload('probe-noise.png', await noise(1200, 800), 'image/png', null),
  });
  cases.push({
    via: 'admin',
    folder: 'F',
    file: await adminUpload('Report.PDF', pdf, 'application/pdf', F),
  });
  cases.push({
    via: 'admin',
    folder: 'a',
    file: await adminUpload('probe-notes.txt', Buffer.from('notes\n'), 'text/plain', A),
  });
  cases.push({
    via: 'admin',
    folder: 'b',
    file: await adminUpload('tall.png', await solid(300, 1500), 'image/png', B),
  });
  cases.push({
    via: 'admin',
    role: 'editor',
    folder: 'own',
    file: await adminUpload(
      'editor-doc.txt',
      Buffer.from('ed\n'),
      'text/plain',
      editorFolder,
      editor,
    ),
  });
  cases.push({
    via: 'token',
    folder: 'api',
    relation: 'attachment',
    file: await apiUpload(
      apiToken,
      'api-note.txt',
      Buffer.from('hi\n'),
      'text/plain',
      'attachment',
    ),
  });
  cases.push({
    via: 'token',
    folder: 'api',
    relation: 'gallery',
    file: await apiUpload(
      apiToken,
      'probe-gallery.png',
      await solid(1500, 300),
      'image/png',
      'gallery',
    ),
  });
  // Asks for another folder: the middleware puts it into the user's own folder anyway.
  const userUpload = await apiUpload(
    endUser,
    'user-upload.txt',
    Buffer.from('mine\n'),
    'text/plain',
    undefined,
    F,
  );
  cases.push({ via: 'user', folder: 'own', file: userUpload });
  const fetched = await call('get user upload', `/upload/files/${userUpload.id}`, {
    headers: admin,
  });
  const userFile: Json = fetched.data ?? fetched; // the admin API answers with the file itself
  const ownFolders: Json[] = (
    await call('list folders', '/upload/folders?populate=parent&pageSize=1000', { headers: admin })
  ).data;
  const userFolder = ownFolders.find(
    (f) => f.name === String(registered.user.id) && f.parent?.name === 'users',
  );
  if (userFolder === undefined || userFile.folderPath !== userFolder.path) {
    failures++;
    console.log(
      `FAIL user-upload.txt: in ${userFile.folderPath}, not the user's own folder ${userFolder?.path ?? '(missing)'}`,
    );
  } else
    console.log(
      `  ok  user-upload.txt landed in /users/${registered.user.id}, not the folder it asked for`,
    );

  // --- expectations ----------------------------------------------------------------------------
  const expected = ({
    via,
    role: adminRole,
    folder,
    relation,
    file,
  }: Case): Record<string, Outcome> => {
    const bytes = file.size * 1000;
    const image = file.mime.startsWith('image/');
    const inTree = ['F', 'a', 'b'].includes(folder);
    const extPdf = file.ext.toLowerCase() === '.pdf';
    return {
      folderOnly: folder === 'F',
      folderChildren: folder === 'a',
      folderTree: inTree,
      folderTreeCached: inTree,
      folderA: folder === 'a',
      checkedFolder: inTree,
      checkedFolderPath: folder === 'a',
      // A missing folder fails uploads into any folder, including the /api-uploads folder the
      // playground's bootstrap() puts Content API uploads in (setApiUploadFolder); only admin
      // uploads at the root never look it up.
      folderMissing: folder === 'root' ? false : 'threw',
      // The editor's and the end user's uploads are in their uploader's own folder.
      userFolder: folder === 'own',
      mimeImage: image,
      mimePdf: file.mime === 'application/pdf',
      mimeAll: true,
      extPdf,
      extTxt: file.ext.toLowerCase() === '.txt',
      checkedMime: image,
      checkedMimeEssence: file.mime === 'application/pdf',
      checkedExt: file.ext.toLowerCase() === '.txt',
      checkedDottedExt: file.ext.toLowerCase() === '.txt',
      nameProbe: /^probe-/i.test(file.name),
      large: bytes > 100_000,
      small: bytes < 100_000,
      wide: (file.width ?? 0) > 1000,
      tall: (file.height ?? 0) > 1000,
      relation: relation !== undefined,
      relationAttachment: relation === 'attachment',
      relationGallery: relation === 'gallery',
      relationOther: false,
      admin: via === 'admin',
      contentApi: via !== 'admin',
      server: false,
      never: false,
      superAdmin: via === 'admin' && adminRole !== 'editor',
      editor: adminRole === 'editor',
      authenticated: via === 'user',
      apiToken: via === 'token',
      endUser: via === 'user',
      adminUser: via === 'admin',
      usersPermissionsUser: via === 'user',
      bigImage: image && bytes > 100_000,
      pdfOrTree: extPdf || inTree,
      notAdmin: via !== 'admin',
    };
  };

  const logged = new Map<string, Record<string, Outcome>>();
  for (const line of readFileSync(probeLog, 'utf8').split('\n')) {
    if (line === '') continue;
    const { name, results } = JSON.parse(line) as {
      name: string;
      results: Record<string, Outcome>;
    };
    logged.set(name, results);
  }
  if (logged.size === 0)
    throw new Error(`${probeLog} is empty: is Strapi running with E2E_MATCHERS_LOG set to it?`);

  const coverage: Record<string, Set<Outcome>> = {};
  for (const c of cases) {
    const actual = logged.get(c.file.name);
    const want = expected(c);
    if (actual === undefined) {
      failures++;
      console.log(`FAIL ${c.file.name}: no PROBE line`);
      continue;
    }
    // Both ways: a probe without an expectation is a helper nobody checked.
    const wrong = [...new Set([...Object.keys(want), ...Object.keys(actual)])].filter(
      (key) => actual[key] !== want[key],
    );
    for (const [key, value] of Object.entries(want)) (coverage[key] ??= new Set()).add(value);
    const facts = `${c.via}${c.role ? ` (${c.role})` : ''}, ${c.folder}, ${c.file.mime}, ${Math.round(c.file.size)} KB${c.file.width ? `, ${c.file.width}x${c.file.height}` : ''}${c.relation ? `, ${c.relation}` : ''}`;
    if (wrong.length === 0)
      console.log(
        `  ok  ${c.file.name} (${facts}): all ${Object.keys(want).length} matchers as expected`,
      );
    else {
      failures++;
      console.log(
        `FAIL ${c.file.name} (${facts}): ${wrong.map((k) => `${k}=${actual[k]} (want ${want[k]})`).join(', ')}`,
      );
    }
  }
  const oneSided = Object.entries(coverage)
    .filter(([, values]) => values.size < 2)
    .map(([key]) => key);
  console.log(
    `matchers seen both matching and not: ${Object.keys(coverage).length - oneSided.length}/${Object.keys(coverage).length}${oneSided.length ? ` (only one outcome: ${oneSided.join(', ')})` : ''}`,
  );
} finally {
  // --- cleanup: also after a failure, so the next run starts clean -----------------------------
  await call(
    'delete files',
    '/upload/actions/bulk-delete',
    jsonInit('POST', admin, {
      fileIds: cases.map((c) => c.file.id),
      folderIds: privateExisted ? [F] : [F, privateFolder],
    }),
  );
  // The users' own folders: the parents too if this run made them.
  const leftover: Json[] = (
    await call('list folders', '/upload/folders?populate=parent&pageSize=1000', { headers: admin })
  ).data;
  const ownFolderIds = [
    editorsExisted ? editorFolder : editorsFolder,
    ...leftover
      .filter((f) =>
        usersExisted
          ? f.name === String(registered.user.id) && f.parent?.name === 'users'
          : f.name === 'users' && (f.parent?.id ?? null) === null,
      )
      .map((f) => f.id),
  ];
  await call(
    'delete own folders',
    '/upload/actions/bulk-delete',
    jsonInit('POST', admin, { fileIds: [], folderIds: ownFolderIds }),
  );
  await call('delete editor', `/admin/users/${invited.id}`, { method: 'DELETE', headers: admin });
  await call('delete entry', `/content-manager/collection-types/${UID}/${entry.documentId}`, {
    method: 'DELETE',
    headers: admin,
  });
  await call('delete token', `/admin/api-tokens/${token.id}`, { method: 'DELETE', headers: admin });
  await call(
    'delete end user',
    `/content-manager/collection-types/plugin::users-permissions.user/${registered.user.documentId}`,
    { method: 'DELETE', headers: admin },
  );
  uploadPermission.enabled = uploadWasEnabled;
  await saveRole('restore upload permission');
}
console.log(failures === 0 ? '\ne2e-matchers passed' : `\ne2e-matchers failed: ${failures}`);
process.exitCode = failures === 0 ? 0 : 1;
