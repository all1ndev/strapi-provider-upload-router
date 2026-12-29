// End-to-end check of `strapi transfer` between two router apps, run by scripts/e2e.ts (`pnpm e2e`)
// with both apps started. Usage: node scripts/e2e-transfer.mts <sourceUrl> <destinationUrl>
//
// Runs in the source app's environment (its database, PUBLIC_DIR, PRIVATE_UPLOADS_DIR and
// UPLOADS_ORIGIN), so `strapi transfer` reads the source. E2E_DEST_PUBLIC_DIR and
// E2E_DEST_PRIVATE_DIR are the destination's storage, E2E_DEST_ROUTE_PREFIX its route-name prefix,
// E2E_DEST_MATCHERS_LOG the destination's matcher probe log (src/e2e/matcher-probe.ts).
// Both apps have the admin E2E_EMAIL / E2E_PASSWORD.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/** What Strapi's admin API answers: untyped JSON. */
type Json = any;

const [source, destination] = process.argv.slice(2);
const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`Set ${name}`);
  return value;
};
if (source === undefined || destination === undefined) {
  throw new Error('usage: node scripts/e2e-transfer.mts <sourceUrl> <destinationUrl>');
}
const email = required('E2E_EMAIL');
const password = required('E2E_PASSWORD');
const storage = {
  source: { public: required('PUBLIC_DIR'), private: required('PRIVATE_UPLOADS_DIR') },
  destination: {
    public: required('E2E_DEST_PUBLIC_DIR'),
    private: required('E2E_DEST_PRIVATE_DIR'),
  },
};
const destinationPrefix = required('E2E_DEST_ROUTE_PREFIX');
const destinationProbeLog = required('E2E_DEST_MATCHERS_LOG');

const appRequire = createRequire(path.join(process.cwd(), 'package.json'));
const strapiRequire = createRequire(appRequire.resolve('@strapi/strapi/package.json'));
const uploadRequire = createRequire(strapiRequire.resolve('@strapi/upload/package.json'));
const sharp: Json = uploadRequire('sharp');

const failures: string[] = [];
const check = (ok: boolean, message: string): void => {
  console.log(`${ok ? '  ok ' : '  FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

const login = async (base: string): Promise<Record<string, string>> => {
  const response = await fetch(`${base}/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const token: Json = ((await response.json()) as Json).data?.token;
  if (typeof token !== 'string') throw new Error(`admin login on ${base}: ${response.status}`);
  return { authorization: `Bearer ${token}` };
};

/** Where a stored URL's file is on disk, absolute or relative URL alike. */
const diskPath = (url: string, dirs: { public: string; private: string }): string => {
  const pathname = decodeURIComponent(new URL(url, 'http://placeholder').pathname);
  return pathname.startsWith('/uploads-private/')
    ? path.join(dirs.private, pathname.slice('/uploads-private/'.length))
    : path.join(dirs.public, pathname);
};

/** The original's and every format's URL, original first. */
const urls = (file: Json): string[] => [
  file.url,
  ...Object.values<Json>(file.formats ?? {}).map((format) => format.url),
];
/** The file's format names, sorted, to compare. */
const formatNames = (file: Json): string =>
  Object.keys(file.formats ?? {})
    .toSorted((a, b) => a.localeCompare(b))
    .join(', ');
/** The route each of a file's stored objects names, original first. */
const routes = (file: Json): string[] => [
  file.provider_metadata?.router?.primary,
  ...Object.values<Json>(file.formats ?? {}).map(
    (format) => format.provider_metadata?.router?.primary,
  ),
];

const sourceAuth = await login(source);

// Images (with their formats), so the transfer also restores formats. Noise keeps the PNGs from
// compressing to almost nothing: Strapi's transfer progress (strapi/strapi#23479, still in 5.68.0) crashes when every file of a
// provider other than `local` adds up to under 1 KB (it reads the KB `size` column as bytes).
const image = (r: number, g: number, b: number): Promise<Buffer> =>
  sharp({
    create: {
      width: 1200,
      height: 800,
      channels: 3,
      background: { r, g, b },
      noise: { type: 'gaussian', mean: 128, sigma: 30 },
    },
  })
    .png()
    .toBuffer();

const upload = async (name: string, buffer: Buffer, folder: number | null): Promise<Json> => {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), name);
  form.append('fileInfo', JSON.stringify({ name, folder }));
  const response = await fetch(`${source}/upload`, {
    method: 'POST',
    headers: sourceAuth,
    body: form,
  });
  const body: Json = await response.json();
  if (!response.ok) throw new Error(`upload ${name}: ${response.status} ${JSON.stringify(body)}`);
  return body[0];
};

// bootstrap() creates the top-level "private" folder (ensureFolder), which the private route
// matches. The transfer restores the source's folders, with the same path ids.
const folders: Json = await (
  await fetch(`${source}/upload/folders?filters[name]=private&populate=parent`, {
    headers: sourceAuth,
  })
).json();
const privateFolder: Json = folders.data.find(
  (folder: Json) => folder.name === 'private' && !folder.parent,
);
if (privateFolder === undefined) throw new Error('the source has no top-level "private" folder');

const uploaded = {
  private: await upload('transfer-private.png', await image(200, 30, 30), privateFolder.id),
  public: await upload('transfer-public.png', await image(30, 30, 200), null),
} as const;

for (const [route, file] of Object.entries(uploaded)) {
  const prefix = `${source}/${route === 'private' ? 'uploads-private' : 'uploads'}/`;
  check(
    urls(file).every((url) => url.startsWith(prefix)),
    `source: ${file.name} and its formats have absolute URLs (${file.url})`,
  );
  check(
    routes(file).every((name) => name === route),
    `source: ${file.name} and its ${urls(file).length - 1} formats were routed to "${route}"`,
  );
}

// A transfer token on the destination, which `strapi transfer --to` pushes with.
const destinationAuth = await login(destination);
const created: Json = await (
  await fetch(`${destination}/admin/transfer/tokens`, {
    method: 'POST',
    headers: { ...destinationAuth, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: `e2e-transfer-${Date.now()}`,
      description: 'scripts/e2e-transfer.mts',
      permissions: ['push'],
      lifespan: null,
    }),
  })
).json();
const transferToken: Json = created.data?.accessKey;
if (typeof transferToken !== 'string') {
  throw new Error(`creating a transfer token: ${JSON.stringify(created)}`);
}

console.log(`\n$ strapi transfer --to ${destination}/admin --to-token *** --force`);
const transfer = spawnSync(
  path.join(process.cwd(), 'node_modules/.bin/strapi'),
  ['transfer', '--to', `${destination}/admin`, '--to-token', transferToken, '--force'],
  { cwd: process.cwd(), env: process.env, encoding: 'utf8' },
);
const transferOutput = `${transfer.stdout}${transfer.stderr}`;
check(transfer.status === 0, `strapi transfer exited with ${String(transfer.status)}`);
if (transfer.status !== 0) console.error(transferOutput.split('\n').slice(-30).join('\n'));

// What the destination's route tests saw: `strapi transfer --to` pushes the files through the
// admin's WebSocket route, yet they're no admin upload, so they match fromServer() and none of the
// request-reading helpers, as the README promises.
const probed = existsSync(destinationProbeLog)
  ? readFileSync(destinationProbeLog, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line): Json => JSON.parse(line))
  : [];
for (const file of Object.values(uploaded)) {
  const seen = probed.filter((line) => line.name === file.name);
  check(seen.length > 0, `destination: the matcher probe saw ${file.name}`);
  for (const { results } of seen) {
    check(
      results.server === true &&
        results.admin === false &&
        results.contentApi === false &&
        results.apiToken === false &&
        results.notAdmin === true,
      `destination: ${file.name} matches fromServer() and not fromAdmin()/fromContentApi() (${JSON.stringify(
        { server: results.server, admin: results.admin, contentApi: results.contentApi },
      )})`,
    );
  }
}

// Rows on the destination: what its own router set, files in its own storage.
const destinationAfter = await login(destination);
const listed: Json = await (
  await fetch(`${destination}/upload/files?pageSize=100`, { headers: destinationAfter })
).json();
const restored = Object.fromEntries(
  Object.entries(uploaded).map(([route, file]) => [
    route,
    listed.results?.find((row: Json) => row.hash === file.hash),
  ]),
) as Record<keyof typeof uploaded, Json>;

for (const [route, file] of Object.entries(uploaded) as [keyof typeof uploaded, Json][]) {
  const row = restored[route];
  check(row !== undefined, `destination: ${file.name} was restored`);
  if (row === undefined) continue;
  const expected = `${destinationPrefix}${route}`;
  check(
    routes(row).every((name) => name === expected),
    `destination: ${file.name} and its formats name the destination's route "${expected}" (${routes(row).join(', ')})`,
  );
  check(
    urls(row).every((url) => !url.startsWith(source)),
    `destination: ${file.name}'s URLs are the destination's (${row.url})`,
  );
  check(
    formatNames(row) === formatNames(file),
    `destination: ${file.name} has the same formats (${formatNames(row)})`,
  );
  const pairs = urls(row).map((url, index) => ({
    destination: diskPath(url, storage.destination),
    source: diskPath(urls(file)[index] ?? '', storage.source),
  }));
  check(
    pairs.every(
      (pair) =>
        existsSync(pair.destination) &&
        readFileSync(pair.destination).equals(readFileSync(pair.source)),
    ),
    `destination: ${file.name}'s original and formats are in its own storage, same bytes as the source's`,
  );
  // The admin lists private files with a signed URL; the destination serves both.
  const served = await fetch(new URL(row.url, destination));
  check(
    served.ok &&
      Buffer.from(await served.arrayBuffer()).equals(
        readFileSync(diskPath(file.url, storage.source)),
      ),
    `destination: ${file.name} is served from ${route === 'private' ? 'its signed URL' : 'its URL'} (${served.status})`,
  );
}

// Deleting on the destination goes through its router to its own storage only.
for (const [route, row] of Object.entries(restored)) {
  if (row === undefined) continue;
  const response = await fetch(`${destination}/upload/files/${row.id}`, {
    method: 'DELETE',
    headers: destinationAfter,
  });
  check(response.ok, `destination: delete ${row.name}`);
  const file = uploaded[route as keyof typeof uploaded];
  check(
    urls(row).every((url) => !existsSync(diskPath(url, storage.destination))),
    `destination: ${row.name}'s original and formats are gone from its storage`,
  );
  check(
    urls(file).every((url) => existsSync(diskPath(url, storage.source))),
    `source: ${file.name}'s original and formats are still in its storage`,
  );
}

for (const file of Object.values(uploaded)) {
  await fetch(`${source}/upload/files/${file.id}`, { method: 'DELETE', headers: sourceAuth });
}

console.log(
  failures.length === 0 ? '\ne2e-transfer passed' : `\ne2e-transfer failed: ${failures.length}`,
);
process.exit(failures.length === 0 ? 0 : 1);
