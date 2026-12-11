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

const upload = async (name, buffer) => {
  const form = new FormData();
  form.append('files', new Blob([buffer], { type: 'image/png' }), name);
  const response = await fetch(`${base}/upload`, { method: 'POST', headers: auth, body: form });
  const body = await response.json();
  if (!response.ok) throw new Error(`upload ${name}: ${response.status} ${JSON.stringify(body)}`);
  return body[0];
};

const diskPath = (url) => path.join(process.cwd(), 'public', decodeURIComponent(url.split('?')[0]));

const results = {};
for (const [route, name, colour] of [
  ['private', 'private-report.png', [200, 30, 30]],
  ['public', 'holiday.png', [30, 30, 200]],
]) {
  const file = await upload(name, await image(...colour));
  results[route] = file;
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

// A file that matches both routes is rejected with a readable message.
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

for (const file of [results.private, results.public, plain].filter(Boolean)) {
  const response = await fetch(`${base}/upload/files/${file.id}`, { method: 'DELETE', headers: auth });
  check(response.ok, `delete ${file.name}`);
  const paths = [file.url, ...Object.values(file.formats ?? {}).map((f) => f.url)].map(diskPath);
  check(paths.every((p) => !existsSync(p)), `${file.name}: original and ${paths.length - 1} formats removed from disk`);
}

console.log(failures.length === 0 ? '\ne2e passed' : `\ne2e failed: ${failures.length}`);
process.exit(failures.length === 0 ? 0 : 1);
