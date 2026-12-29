// End-to-end check of the router against a running playground (`pnpm start`), through the same
// admin API the Media Library uses. Usage: node scripts/e2e.mts [baseUrl]
// Needs E2E_EMAIL / E2E_PASSWORD of an admin (create one with `pnpm strapi admin:create-user`).
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { Data } from '@strapi/types';

const base = process.argv[2] ?? 'http://localhost:1337';
/** What Strapi's admin API answers: untyped JSON. */
type Json = any;

const email = process.env['E2E_EMAIL'];
const password = process.env['E2E_PASSWORD'];
if (!email || !password) throw new Error('Set E2E_EMAIL and E2E_PASSWORD');

// sharp, from Strapi's own tree (loaded with require(), like all Strapi runtime code).
const appRequire = createRequire(path.join(process.cwd(), 'package.json'));
const strapiRequire = createRequire(appRequire.resolve('@strapi/strapi/package.json'));
const uploadRequire = createRequire(strapiRequire.resolve('@strapi/upload/package.json'));
const sharp: Json = uploadRequire('sharp');

const failures: string[] = [];
const check = (ok: boolean, message: string): void => {
  console.log(`${ok ? '  ok ' : '  FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

const login = await fetch(`${base}/admin/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
const token: Json = ((await login.json()) as Json).data?.token;
check(typeof token === 'string', 'admin login');
const auth = { authorization: `Bearer ${token}` };

const image = (r: number, g: number, b: number): Promise<Buffer> =>
  sharp({ create: { width: 1200, height: 800, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer();

// Uploads into a Media Library folder (id), like dropping a file into an open folder in the admin.
const upload = async (
  name: string,
  buffer: Buffer,
  folder: number | null = null,
): Promise<Json> => {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), name);
  form.append('fileInfo', JSON.stringify({ name, folder }));
  const response = await fetch(`${base}/upload`, { method: 'POST', headers: auth, body: form });
  const body: Json = await response.json();
  if (!response.ok) throw new Error(`upload ${name}: ${response.status} ${JSON.stringify(body)}`);
  return body[0];
};

const createFolder = async (name: string, parent: number | null = null): Promise<Json> => {
  const response = await fetch(`${base}/upload/folders`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name, parent }),
  });
  const body: Json = await response.json();
  if (!response.ok)
    throw new Error(`create folder ${name}: ${response.status} ${JSON.stringify(body)}`);
  return body.data;
};

// The config routes the top-level "private" folder (and its subfolders) to the private route.
// The playground's bootstrap() creates it with ensureFolder(); if it is missing anyway, create it
// so the rest of the run can go on, and remove it afterwards.
const rootFolders: Json = await (
  await fetch(`${base}/upload/folders?filters[name]=private&populate=parent`, { headers: auth })
).json();
const existingPrivate = rootFolders.data.find((f: Json) => f.name === 'private' && !f.parent);
check(existingPrivate !== undefined, 'bootstrap() created the top-level "private" folder');
const privateFolder = existingPrivate ?? (await createFolder('private'));
const run = `e2e-${Date.now()}`;
const nestedPrivate = await createFolder(run, privateFolder.id); // /private/e2e-…
const other = await createFolder(run); // /e2e-…
const decoy = await createFolder('private', other.id); // /e2e-…/private: not top-level
const createdFolders = [nestedPrivate, other, ...(existingPrivate ? [] : [privateFolder])];

// Public files live under public/; the private route stores outside it, in .tmp/uploads-private.
const diskPath = (url: string): string => {
  const pathname = decodeURIComponent(url.split('?')[0] ?? '');
  return path.join(
    process.cwd(),
    pathname.startsWith('/uploads-private/') ? '.tmp' : 'public',
    pathname,
  );
};

const results = {} as Record<'private' | 'nested' | 'public' | 'decoy', Json>;
for (const [key, route, name, folder, colour] of [
  ['private', 'private', 'in-private.png', privateFolder.id, [200, 30, 30]],
  ['nested', 'private', 'in-private-subfolder.png', nestedPrivate.id, [200, 120, 30]],
  ['public', 'public', 'at-root.png', null, [30, 30, 200]],
  ['decoy', 'public', 'in-nested-private.png', decoy.id, [30, 150, 200]],
] as const) {
  const file = await upload(name, await image(colour[0], colour[1], colour[2]), folder);
  results[key] = file;
  const formats: [string, Json][] = Object.entries(file.formats ?? {});
  const prefix = route === 'private' ? '/uploads-private/' : '/uploads/';
  check(file.url.startsWith(prefix), `${name}: original stored by route "${route}" (${file.url})`);
  check(
    file.provider_metadata?.router?.primary === route,
    `${name}: router metadata says "${route}"`,
  );
  check(
    formats.length >= 3,
    `${name}: ${formats.length} formats generated (${formats.map(([k]) => k).join(', ')})`,
  );
  for (const [formatKey, format] of formats) {
    check(
      format.url.startsWith(prefix),
      `${name}: format "${formatKey}" stored with its original (${format.url})`,
    );
    check(
      format.provider_metadata?.router?.primary === route,
      `${name}: format "${formatKey}" has router metadata`,
    );
    check(existsSync(diskPath(format.url)), `${name}: format "${formatKey}" exists on disk`);
  }
  check(existsSync(diskPath(file.url)), `${name}: original exists on disk`);
}

// The admin lists files with signed URLs for private routes.
const listed: Json = await (
  await fetch(`${base}/upload/files?pageSize=100`, { headers: auth })
).json();
const privateListed: Json = listed.results.find((f: Json) => f.id === results.private.id);
const publicListed: Json = listed.results.find((f: Json) => f.id === results.public.id);
const signedPattern = /^\/uploads-private\/[^?]+\?expires=\d+&signature=[0-9a-f]{64}$/;
check(
  signedPattern.test(privateListed?.url ?? ''),
  `private file is listed with a signed URL (${privateListed?.url})`,
);
check(
  publicListed?.url === results.public.url,
  `public file is listed with its plain URL (${publicListed?.url})`,
);

// Private files are readable only through a valid signed URL (checked by the playground's
// global::private-files middleware); the bare URL must be refused.
const get = async (url: string): Promise<{ status: number; type: string | null; body: Buffer }> => {
  const response = await fetch(`${base}${url}`);
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    body: Buffer.from(await response.arrayBuffer()),
  };
};
const signedUrl: string = privateListed?.url ?? '';
const signed = await get(signedUrl);
check(
  signed.status === 200 &&
    signed.type === 'image/png' &&
    signed.body.equals(readFileSync(diskPath(signedUrl))),
  `private file: signed URL serves it (${signed.status}, ${signed.type}, ${signed.body.length} bytes)`,
);
const refused = (status: number): boolean => status === 403 || status === 404;
// Strapi signs the upload response too, so strip the query to get the bare URL.
const unsigned = (url: string): string => url.split('?')[0] ?? '';
const bare = await get(unsigned(results.private.url));
check(refused(bare.status), `private file: bare URL refused (${bare.status})`);
const tampered = await get(
  signedUrl.replace(/signature=(.)/, (_match, c: string) => `signature=${c === '0' ? '1' : '0'}`),
);
check(refused(tampered.status), `private file: tampered signature refused (${tampered.status})`);
const otherFile = await get(signedUrl.replace(/^[^?]+/, unsigned(results.nested.url)));
check(
  refused(otherFile.status),
  `private file: signature of another file refused (${otherFile.status})`,
);
const expired = await get(signedUrl.replace(/expires=\d+/, 'expires=1'));
check(refused(expired.status), `private file: expired signature refused (${expired.status})`);
for (const [key, format] of Object.entries<Json>(results.private.formats ?? {})) {
  const response = await get(unsigned(format.url));
  check(
    refused(response.status),
    `private file: format "${key}" bare URL refused (${response.status})`,
  );
}
const nestedListed: Json = listed.results.find((f: Json) => f.id === results.nested.id);
for (const [key, format] of Object.entries<Json>(nestedListed?.formats ?? {})) {
  const response = await get(format.url);
  check(
    response.status === 200 && signedPattern.test(format.url),
    `nested private file: format "${key}" signed URL serves it (${response.status})`,
  );
}
const publicFile = await get(results.public.url);
check(publicFile.status === 200, `public file: plain URL serves it (${publicFile.status})`);

// A non-image upload with no folder information at all goes to the public route.
const both = await fetch(`${base}/upload`, {
  method: 'POST',
  headers: auth,
  body: (() => {
    const form = new FormData();
    form.append('files', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
    return form;
  })(),
});
check(both.ok, 'a plain text file uploads (public route)');
const plain: Json = both.ok ? ((await both.json()) as Json)[0] : undefined;

for (const file of [...Object.values(results), plain].filter(Boolean)) {
  const response = await fetch(`${base}/upload/files/${file.id}`, {
    method: 'DELETE',
    headers: auth,
  });
  check(response.ok, `delete ${file.name}`);
  const paths = [file.url, ...Object.values<Json>(file.formats ?? {}).map((f) => f.url)].map(
    diskPath,
  );
  check(
    paths.every((p) => !existsSync(p)),
    `${file.name}: original and ${paths.length - 1} formats removed from disk`,
  );
}

const removed = await fetch(`${base}/upload/actions/bulk-delete`, {
  method: 'POST',
  headers: { ...auth, 'content-type': 'application/json' },
  body: JSON.stringify({ fileIds: [], folderIds: createdFolders.map((f: Json) => f.id) }),
});
check(removed.ok, `remove the ${createdFolders.length} folders this run created`);

const renameFolder = async (id: Data.ID, name: string): Promise<void> => {
  const response = await fetch(`${base}/upload/folders/${id}`, {
    method: 'PUT',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!response.ok)
    throw new Error(`rename folder ${id} to ${name}: ${response.status} ${await response.text()}`);
};

// With the "private" folder renamed, inFolder('/private/**') can't tell private uploads from
// public ones: an upload into any folder fails instead of going to the public route. Root uploads
// don't look the folder up. The folder gets its name back afterwards.
if (existingPrivate) await renameFolder(existingPrivate.id, `${run}-renamed-private`);
try {
  const elsewhere = await createFolder(`${run}-no-private`);
  const form = new FormData();
  form.append('files', new Blob(['x'], { type: 'text/plain' }), 'while-private-is-missing.txt');
  form.append(
    'fileInfo',
    JSON.stringify({ name: 'while-private-is-missing.txt', folder: elsewhere.id }),
  );
  const response = await fetch(`${base}/upload`, { method: 'POST', headers: auth, body: form });
  const message: string = ((await response.json()) as Json).error?.message ?? '';
  check(
    response.status === 400 && message.includes('the Media Library has no folder "/private"'),
    `with no "private" folder, an upload into another folder fails (${response.status}: ${message})`,
  );
  const rootUpload = await upload('at-root-while-private-is-missing.png', await image(10, 10, 10));
  check(
    rootUpload.provider_metadata?.router?.primary === 'public',
    'a root upload still goes to the public route',
  );
  await fetch(`${base}/upload/files/${rootUpload.id}`, { method: 'DELETE', headers: auth });
  await fetch(`${base}/upload/actions/bulk-delete`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ fileIds: [], folderIds: [elsewhere.id] }),
  });
} finally {
  if (existingPrivate) await renameFolder(existingPrivate.id, 'private');
}

// A routing error: the admin sees the router's full message, a Content API client a generic one
// (the full message names the routes and can carry a route test's own error). The playground has
// a conflicting route only when Strapi runs with E2E_ROUTING_ERRORS=true (pnpm e2e sets it).
if (process.env['E2E_ROUTING_ERRORS'] === 'true') {
  const conflictForm = (): FormData => {
    const form = new FormData();
    form.append('files', new Blob(['x'], { type: 'text/plain' }), 'e2e-conflict-a.txt');
    return form;
  };
  const viaAdmin = await fetch(`${base}/upload`, {
    method: 'POST',
    headers: auth,
    body: conflictForm(),
  });
  const adminMessage: string = ((await viaAdmin.json()) as Json).error?.message ?? '';
  check(
    viaAdmin.status === 400 &&
      adminMessage ===
        'Upload router: "e2e-conflict-a.txt" matched 2 routes (public, conflict); exactly one is required.',
    `a routing error: the admin gets the full message (${viaAdmin.status}: ${adminMessage})`,
  );

  const created: Json = await (
    await fetch(`${base}/admin/api-tokens`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `e2e-routing-${Date.now()}`,
        type: 'full-access',
        lifespan: null,
      }),
    })
  ).json();
  try {
    const viaApi = await fetch(`${base}/api/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${created.data.accessKey}` },
      body: conflictForm(),
    });
    const apiMessage: string = ((await viaApi.json()) as Json).error?.message ?? '';
    check(
      viaApi.status === 400 &&
        apiMessage ===
          'Upload router: this file could not be uploaded. The server log has the details.',
      `a routing error: a Content API client gets the generic message (${viaApi.status}: ${apiMessage})`,
    );
  } finally {
    await fetch(`${base}/admin/api-tokens/${created.data.id}`, { method: 'DELETE', headers: auth });
  }
}

// bootstrap() points Content API uploads without a folder at /api-uploads (setApiUploadFolder).
// Its own API token, so the check runs however the playground was started.
const apiToken: Json = await (
  await fetch(`${base}/admin/api-tokens`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: `e2e-api-folder-${Date.now()}`,
      type: 'full-access',
      lifespan: null,
    }),
  })
).json();
try {
  const apiFolders: Json = await (
    await fetch(`${base}/upload/folders?filters[name]=api-uploads&populate=parent`, {
      headers: auth,
    })
  ).json();
  const apiFolder: Json = apiFolders.data.find((f: Json) => f.name === 'api-uploads' && !f.parent);
  const noFolderForm = new FormData();
  noFolderForm.append('files', new Blob(['x'], { type: 'text/plain' }), 'e2e-no-folder.txt');
  const noFolder: Json = await (
    await fetch(`${base}/api/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiToken.data.accessKey}` },
      body: noFolderForm,
    })
  ).json();
  const noFolderFile: Json = Array.isArray(noFolder) ? noFolder[0] : undefined;
  // The Content API leaves folderPath out of its response; the admin API has it.
  const stored: Json =
    noFolderFile === undefined
      ? undefined
      : await (await fetch(`${base}/upload/files/${noFolderFile.id}`, { headers: auth })).json();
  check(
    apiFolder !== undefined && stored?.folderPath === apiFolder.path,
    `a Content API upload without a folder lands in /api-uploads (${stored?.folderPath}, want ${apiFolder?.path})`,
  );
  if (noFolderFile !== undefined)
    await fetch(`${base}/upload/files/${noFolderFile.id}`, { method: 'DELETE', headers: auth });
} finally {
  await fetch(`${base}/admin/api-tokens/${apiToken.data.id}`, { method: 'DELETE', headers: auth });
}

console.log(failures.length === 0 ? '\ne2e passed' : `\ne2e failed: ${failures.length}`);
process.exit(failures.length === 0 ? 0 : 1);
