// End-to-end check of the router against a running playground (`pnpm start`), through the same
// admin API the Media Library uses. Usage: node scripts/e2e.mjs [baseUrl]
// Needs E2E_EMAIL / E2E_PASSWORD of an admin (create one with `pnpm strapi admin:create-user`).
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const base = process.argv[2] ?? 'http://localhost:1337';
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
if (!email || !password) throw new Error('Set E2E_EMAIL and E2E_PASSWORD');

// sharp, from Strapi's own tree (loaded with require(), like all Strapi runtime code).
const appRequire = createRequire(path.join(process.cwd(), 'package.json'));
const strapiRequire = createRequire(appRequire.resolve('@strapi/strapi/package.json'));
const uploadRequire = createRequire(strapiRequire.resolve('@strapi/upload/package.json'));
const sharp = uploadRequire('sharp');

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? '  ok ' : '  FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

const login = await fetch(`${base}/admin/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
const token = (await login.json()).data?.token;
check(typeof token === 'string', 'admin login');
const auth = { authorization: `Bearer ${token}` };

const image = (r, g, b) =>
  sharp({ create: { width: 1200, height: 800, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer();

// Uploads into a Media Library folder (id), like dropping a file into an open folder in the admin.
const upload = async (name, buffer, folder = null) => {
  const form = new FormData();
  form.append('files', new Blob([buffer], { type: 'image/png' }), name);
  form.append('fileInfo', JSON.stringify({ name, folder }));
  const response = await fetch(`${base}/upload`, { method: 'POST', headers: auth, body: form });
  const body = await response.json();
  if (!response.ok) throw new Error(`upload ${name}: ${response.status} ${JSON.stringify(body)}`);
  return body[0];
};

const createFolder = async (name, parent = null) => {
  const response = await fetch(`${base}/upload/folders`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name, parent }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`create folder ${name}: ${response.status} ${JSON.stringify(body)}`);
  return body.data;
};

// The config routes the top-level "private" folder (and its subfolders) to the private route.
// Reuse it if it exists; otherwise create it and remove it afterwards.
const rootFolders = await (
  await fetch(`${base}/upload/folders?filters[name]=private&populate=parent`, { headers: auth })
).json();
const existingPrivate = rootFolders.data.find((f) => f.name === 'private' && !f.parent);
const privateFolder = existingPrivate ?? (await createFolder('private'));
const run = `e2e-${Date.now()}`;
const nestedPrivate = await createFolder(run, privateFolder.id); // /private/e2e-…
const other = await createFolder(run); // /e2e-…
const decoy = await createFolder('private', other.id); // /e2e-…/private: not top-level
const createdFolders = [nestedPrivate, other, ...(existingPrivate ? [] : [privateFolder])];

const diskPath = (url) => path.join(process.cwd(), 'public', decodeURIComponent(url.split('?')[0]));

const results = {};
for (const [key, route, name, folder, colour] of [
  ['private', 'private', 'in-private.png', privateFolder.id, [200, 30, 30]],
  ['nested', 'private', 'in-private-subfolder.png', nestedPrivate.id, [200, 120, 30]],
  ['public', 'public', 'at-root.png', null, [30, 30, 200]],
  ['decoy', 'public', 'in-nested-private.png', decoy.id, [30, 150, 200]],
]) {
  const file = await upload(name, await image(...colour), folder);
  results[key] = file;
  const formats = Object.entries(file.formats ?? {});
  const prefix = route === 'private' ? '/uploads-private/' : '/uploads/';
  check(file.url.startsWith(prefix), `${name}: original stored by route "${route}" (${file.url})`);
  check(file.provider_metadata?.router?.primary === route, `${name}: router metadata says "${route}"`);
  check(formats.length >= 3, `${name}: ${formats.length} formats generated (${formats.map(([k]) => k).join(', ')})`);
  for (const [key, format] of formats) {
    check(format.url.startsWith(prefix), `${name}: format "${key}" stored with its original (${format.url})`);
    check(format.provider_metadata?.router?.primary === route, `${name}: format "${key}" has router metadata`);
    check(existsSync(diskPath(format.url)), `${name}: format "${key}" exists on disk`);
  }
  check(existsSync(diskPath(file.url)), `${name}: original exists on disk`);
}

// The admin lists files with signed URLs for private routes.
const listed = await (await fetch(`${base}/upload/files?pageSize=100`, { headers: auth })).json();
const privateListed = listed.results.find((f) => f.id === results.private.id);
const publicListed = listed.results.find((f) => f.id === results.public.id);
check(/^[^?]*\?signed=\d+$/.test(privateListed?.url ?? ''), `private file is listed with a signed URL (${privateListed?.url})`);
check(publicListed?.url === results.public.url, `public file is listed with its plain URL (${publicListed?.url})`);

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
const plain = both.ok ? (await both.json())[0] : undefined;

for (const file of [...Object.values(results), plain].filter(Boolean)) {
  const response = await fetch(`${base}/upload/files/${file.id}`, { method: 'DELETE', headers: auth });
  check(response.ok, `delete ${file.name}`);
  const paths = [file.url, ...Object.values(file.formats ?? {}).map((f) => f.url)].map(diskPath);
  check(paths.every((p) => !existsSync(p)), `${file.name}: original and ${paths.length - 1} formats removed from disk`);
}

const removed = await fetch(`${base}/upload/actions/bulk-delete`, {
  method: 'POST',
  headers: { ...auth, 'content-type': 'application/json' },
  body: JSON.stringify({ fileIds: [], folderIds: createdFolders.map((f) => f.id) }),
});
check(removed.ok, `remove the ${createdFolders.length} folders this run created`);

console.log(failures.length === 0 ? '\ne2e passed' : `\ne2e failed: ${failures.length}`);
process.exit(failures.length === 0 ? 0 : 1);
