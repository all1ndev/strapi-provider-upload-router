/**
 * Facts written in more than one place, checked against each other. Run with `pnpm consistency`.
 * - every catalog entry is used: as `catalog:` in a package.json, or pinned there at the same version
 * - the catalog's @strapi/* packages share one version, which is on the verified list
 * - versions pinned for catalog packages inside `packageExtensions` equal the catalog
 * - the `@strapi/design-system` pinned for `@strapi/strapi` is the one the installed `@strapi/admin`
 *   depends on
 * - the package README states the peer range and names every verified Strapi release
 * - the Node floor is the same in the root, the published package and mise.toml
 * - `minimumReleaseAge` is at least a day
 * - the packages' sources have no runtime import cycle (type-only imports are erased, so they don't count)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { verifiedStrapi } from './strapi-versions.ts';
import { catalog, entries, root, section, workspaceYaml } from './workspace.ts';

const failures: string[] = [];
function check(condition: boolean, message: string): void {
  if (condition) console.log(`  ok  ${message}`);
  else {
    console.log(`  FAIL ${message}`);
    failures.push(message);
  }
}

type Manifest = {
  readonly engines?: { readonly node?: string };
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
};
const readManifest = (directory: string): Manifest =>
  JSON.parse(readFileSync(path.join(root, directory, 'package.json'), 'utf8')) as Manifest;

const workspaceDirectories = [
  '.',
  ...['packages', 'apps', 'tooling'].flatMap((group) =>
    readdirSync(path.join(root, group))
      .map((name) => path.join(group, name))
      .filter((directory) => existsSync(path.join(root, directory, 'package.json'))),
  ),
];
const manifests = workspaceDirectories.map(readManifest);

/** Every version a package.json asks for, per dependency name. */
const requested = new Map<string, Set<string>>();
for (const manifest of manifests) {
  for (const dependencies of [manifest.dependencies, manifest.devDependencies]) {
    for (const [name, version] of Object.entries(dependencies ?? {})) {
      requested.set(name, (requested.get(name) ?? new Set()).add(version));
    }
  }
}

console.log('catalog');
for (const [name, version] of catalog) {
  const versions = [...(requested.get(name) ?? [])];
  check(
    versions.length > 0 && versions.every((each) => each === 'catalog:' || each === version),
    `${name}@${version} is used, and pinned nowhere at another version${
      versions.length === 0 ? ' (no package.json asks for it)' : ` (${versions.join(', ')})`
    }`,
  );
}

console.log('Strapi version');
const strapiVersions = new Set(
  [...catalog].filter(([name]) => name.startsWith('@strapi/')).map(([, version]) => version),
);
const [strapiVersion = ''] = strapiVersions;
check(
  strapiVersions.size === 1,
  `the catalog's @strapi/* packages share one version (${[...strapiVersions].join(', ')})`,
);
check(
  verifiedStrapi.includes(strapiVersion),
  `Strapi ${strapiVersion} is on the verified list in scripts/strapi-versions.ts (${verifiedStrapi.join(', ')})`,
);
for (const [name, version] of entries(section('packageExtensions'), 6)) {
  const expected = catalog.get(name);
  if (expected === undefined || !/^\d/.test(version)) continue;
  check(version === expected, `packageExtensions pins ${name} at the catalog's ${expected}`);
}

const designSystemPin = entries(section('packageExtensions'), 6).get('@strapi/design-system');
const strapiRequire = createRequire(
  createRequire(path.join(root, 'apps/playground/package.json')).resolve(
    '@strapi/strapi/package.json',
  ),
);
const admin = JSON.parse(
  readFileSync(strapiRequire.resolve('@strapi/admin/package.json'), 'utf8'),
) as Manifest & { readonly version: string };
const adminDesignSystem = admin.dependencies?.['@strapi/design-system'];
check(
  designSystemPin === adminDesignSystem,
  `packageExtensions pins @strapi/design-system ${designSystemPin ?? '?'} for @strapi/strapi, as @strapi/admin ${admin.version} depends on (${adminDesignSystem ?? '?'})`,
);

console.log('published package');
const routerDirectory = 'packages/strapi-provider-upload-router';
const router = readManifest(routerDirectory);
const readme = readFileSync(path.join(root, routerDirectory, 'README.md'), 'utf8');
const peerRanges = new Set(Object.values(router.peerDependencies ?? {}));
for (const range of peerRanges) {
  check(readme.includes(`\`${range}\``), `the README states the peer range ${range}`);
}
for (const version of verifiedStrapi) {
  check(readme.includes(`**${version}**`), `the README names the verified Strapi ${version}`);
}

console.log('Node and supply chain');
const nodeFloor = /^>=(\d+)$/.exec(router.engines?.node ?? '')?.[1];
const miseNode = /^node\s*=\s*"(\d+)"/m.exec(
  readFileSync(path.join(root, 'mise.toml'), 'utf8'),
)?.[1];
check(
  nodeFloor !== undefined &&
    readManifest('.').engines?.node === router.engines?.node &&
    miseNode === nodeFloor,
  `Node ${nodeFloor ?? '?'} is the floor in both package.json files and the version in mise.toml`,
);
const releaseAge = Number(/^minimumReleaseAge:\s*(\d+)\s*$/m.exec(workspaceYaml)?.[1]);
check(releaseAge >= 1440, `minimumReleaseAge is at least 1440 minutes (${String(releaseAge)})`);

console.log('import cycles');
/** Each package source's relative runtime imports, as absolute paths. */
function runtimeImports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const specifier = /^(?:import|export)(?!\s+type\b)[^'";]*?from\s+'(\.{1,2}\/[^']+)'/gm;
  return [...text.matchAll(specifier)].map((match) =>
    path.resolve(path.dirname(file), match[1] ?? ''),
  );
}
for (const directory of workspaceDirectories.filter((each) => each.startsWith('packages/'))) {
  const src = path.join(root, directory, 'src');
  if (!existsSync(src)) continue;
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => path.join(src, name));
  const graph = new Map(files.map((file) => [file, runtimeImports(file)]));
  const state = new Map<string, 'visiting' | 'done'>();
  let cycle: string[] | undefined;
  const visit = (file: string, trail: readonly string[]): void => {
    if (cycle !== undefined || state.get(file) === 'done') return;
    if (state.get(file) === 'visiting') {
      cycle = [...trail.slice(trail.indexOf(file)), file];
      return;
    }
    state.set(file, 'visiting');
    for (const next of graph.get(file) ?? []) visit(next, [...trail, file]);
    state.set(file, 'done');
  };
  for (const file of files) visit(file, []);
  check(
    cycle === undefined,
    `${directory}/src has no runtime import cycle${
      cycle === undefined ? '' : ` (${cycle.map((each) => path.relative(src, each)).join(' -> ')})`
    }`,
  );
}

if (failures.length > 0) {
  console.error(`\nconsistency failed: ${String(failures.length)} problem(s)`);
  process.exit(1);
}
console.log('\nconsistency passed');
