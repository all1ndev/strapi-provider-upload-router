/**
 * Packs the router like `pnpm publish` would, installs the tarball into a throwaway app and checks:
 * - the tarball holds only package.json, README.md, LICENSE, CHANGELOG.md, dist/ and the
 *   TypeScript < 5.9 stub
 * - dist/*.js only uses `.js` relative specifiers (tsc rewrote every `.ts`)
 * - the @strapi/* peer ranges are one `^X.Y.Z` range that the pnpm catalog's versions satisfy
 * - the package loads with `require()` (how Strapi loads providers) and with `import`
 * - its .d.ts files type-check in a consumer for `nodenext`, `node20` and `bundler` resolution,
 *   with `skipLibCheck: false`
 * - the TypeScript floor (the `typesVersions` key `<X.Y`, matched by the `types@<X.Y` export
 *   condition) holds: TypeScript X.Y type-checks the consumer with no errors in the package's own
 *   files, and the newest version below X.Y resolves to the stub instead of dist/
 * Steps 3-6 run twice: with the oldest Strapi the peer range allows, and with the catalog's.
 *
 * Run with `pnpm pack:check` (after `tsc -b`).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { catalogVersion, packageExtensionsYaml, root } from './workspace.ts';

const packageDir = path.join(root, 'packages/strapi-provider-upload-router');
const packageName = '@all1ndev/strapi-provider-upload-router';
const typesStub = 'ts-version-unsupported.d.ts';
const work = mkdtempSync(path.join(tmpdir(), 'router-pack-check-'));
const failures: string[] = [];

function run(command: string, args: readonly string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// A failed command's output, so a tsc that never ran (exit with only stderr) can't pass as clean.
function failureOutput(error: unknown): string {
  const { stdout, stderr } = error as { stdout?: string; stderr?: string };
  const output = `${stdout ?? ''}${stderr ?? ''}`;
  return output === '' ? String(error) : output;
}

function check(condition: boolean, message: string): void {
  if (condition) console.log(`  ok  ${message}`);
  else {
    console.log(`  FAIL ${message}`);
    failures.push(message);
  }
}

try {
  console.log(`pack-check in ${work}`);

  // 1. Pack.
  const packed = run('pnpm', ['pack', '--pack-destination', work, '--json'], packageDir);
  const { filename, files } = JSON.parse(packed) as {
    filename: string;
    files: readonly { path: string }[];
  };
  const tarball = path.isAbsolute(filename) ? filename : path.join(work, path.basename(filename));
  const paths = files.map((file) => file.path).sort((a, b) => a.localeCompare(b));
  const allowed = (file: string): boolean =>
    file === 'package.json' ||
    file === 'README.md' ||
    file === 'LICENSE' ||
    file === 'CHANGELOG.md' ||
    file === typesStub ||
    file.startsWith('dist/');
  check(
    paths.every(allowed),
    `tarball holds only package.json, README.md, LICENSE, CHANGELOG.md, ${typesStub}, dist/ (${String(paths.length)} files)`,
  );
  for (const required of [
    'package.json',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
    'dist/index.js',
    'dist/index.d.ts',
    typesStub,
  ]) {
    check(paths.includes(required), `tarball contains ${required}`);
  }
  check(
    !paths.some(
      (file) =>
        /(^|\/)(test|tests|__tests__)\//.test(file) ||
        /\.(test|spec)\.[cm]?[jt]s$/.test(file) ||
        file.endsWith('.tsbuildinfo'),
    ),
    'no tests or build info in the tarball',
  );

  // 2. Specifiers in the emitted JavaScript.
  const distDir = path.join(packageDir, 'dist');
  const specifier = /(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
  const bad: string[] = [];
  const distFiles = readdirSync(distDir, { recursive: true, encoding: 'utf8' });
  for (const file of distFiles.filter((name) => name.endsWith('.js'))) {
    for (const match of readFileSync(path.join(distDir, file), 'utf8').matchAll(specifier)) {
      const spec = match[1] ?? '';
      if (!spec.endsWith('.js')) bad.push(`${file}: ${spec}`);
    }
  }
  check(
    bad.length === 0,
    `dist/*.js only uses .js relative specifiers${bad.length > 0 ? ` (${bad.join(', ')})` : ''}`,
  );

  // 3. The peer range: one `^X.Y.Z` for every @strapi/* peer, satisfied by the catalog.
  const routerPackage = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8')) as {
    peerDependencies: Record<string, string>;
    exports: { '.': Record<string, string> };
    typesVersions?: Record<string, Record<string, readonly string[]>>;
  };
  const parseVersion = (version: string): readonly number[] | undefined =>
    /^\d+\.\d+\.\d+$/.test(version) ? version.split('.').map(Number) : undefined;
  const peerNames = Object.keys(routerPackage.peerDependencies);
  const ranges = new Set(Object.values(routerPackage.peerDependencies));
  const [range = ''] = ranges;
  const floor = range.startsWith('^') ? range.slice(1) : '';
  const floorParts = parseVersion(floor);
  check(
    ranges.size === 1 && floorParts !== undefined && floorParts[0] !== 0,
    `peers share one ^X.Y.Z range (${[...ranges].join(', ')})`,
  );
  for (const name of peerNames) {
    const catalog = catalogVersion(name);
    const parts = parseVersion(catalog);
    // `^X.Y.Z` (X > 0): same major, and not older than X.Y.Z.
    const firstDifference = parts?.findIndex((part, index) => part !== floorParts?.[index]) ?? -1;
    const satisfies =
      floorParts !== undefined &&
      parts !== undefined &&
      parts[0] === floorParts[0] &&
      (firstDifference === -1 ||
        (parts[firstDifference] ?? 0) > (floorParts[firstDifference] ?? 0));
    check(satisfies, `catalog ${name}@${catalog} satisfies the peer range ${range}`);
  }

  // The TypeScript floor: one `typesVersions` entry `<X.Y` sending everything to the stub, and the
  // same `types@<X.Y` condition first in the export (node16/nodenext/bundler ignore typesVersions).
  const [tsGate = ''] = Object.keys(routerPackage.typesVersions ?? {});
  const tsFloor = /^<(\d+\.\d+)$/.exec(tsGate)?.[1] ?? '';
  check(
    Object.keys(routerPackage.typesVersions ?? {}).length === 1 &&
      tsFloor !== '' &&
      routerPackage.typesVersions?.[tsGate]?.['*']?.join() === typesStub,
    `typesVersions sends TypeScript ${tsGate} to ${typesStub}`,
  );
  check(
    Object.keys(routerPackage.exports['.'])[0] === `types@${tsGate}` &&
      routerPackage.exports['.'][`types@${tsGate}`] === `./${typesStub}`,
    `the export's first condition sends types@${tsGate} to ${typesStub}`,
  );

  // The oldest Strapi the range allows, then the catalog's (what the repo develops against).
  const strapiVersions = [
    ...new Set([...(floorParts === undefined ? [] : [floor]), catalogVersion(peerNames[0] ?? '')]),
  ];
  const typesNode = catalogVersion('@types/node');
  const plainTypesNodeMajor = /^npm:@branded-types\/node@(\d+)\./.exec(typesNode)?.[1] ?? typesNode;
  for (const strapiVersion of strapiVersions) {
    console.log(`\nwith @strapi/* ${strapiVersion}`);
    const app = path.join(work, `app-${strapiVersion}`);
    // Install into a throwaway app, outside the workspace.
    run('mkdir', ['-p', app], work);
    writeFileSync(
      path.join(app, 'package.json'),
      `${JSON.stringify(
        {
          name: 'pack-check-app',
          private: true,
          type: 'module',
          dependencies: {
            [packageName]: `file:${tarball}`,
            ...Object.fromEntries(peerNames.map((name) => [name, strapiVersion])),
            // Consumers get the plain @types/node of the same major: the published .d.ts must not
            // need the repo's branded copy (npm:@branded-types/node@X.Y.Z).
            '@types/node': plainTypesNodeMajor,
            // The floor's newest patch, and the newest release below it.
            'typescript-floor': `npm:typescript@~${tsFloor}.0`,
            'typescript-below-floor': `npm:typescript@<${tsFloor}`,
          },
        },
        null,
        2,
      )}\n`,
    );
    writeFileSync(
      path.join(app, 'pnpm-workspace.yaml'),
      // Same extensions as the repo, so @strapi/* declarations type-check with skipLibCheck: false.
      packageExtensionsYaml(),
    );
    run('pnpm', ['install'], app);
    check(true, `tarball installs into a fresh app (@strapi/* ${strapiVersion})`);

    // 4. require() and import, from the app.
    const appRequire = createRequire(path.join(app, 'index.js'));
    const required = appRequire(packageName) as { init?: unknown; default?: { init?: unknown } };
    check(
      typeof required.init === 'function',
      'require() gives a module with init() (what Strapi reads)',
    );
    check(typeof required.default?.init === 'function', 'require() gives default.init too');
    const imported = (await import(appRequire.resolve(packageName))) as {
      init?: unknown;
      default?: { init?: unknown };
    };
    check(imported.init === required.init, 'import gives the same init as require()');

    // 5. A CommonJS host in plain Node, as Strapi loads providers: the router's errors must be built
    // from the same CommonJS @strapi/utils copy (not Strapi's ESM build, a second copy).
    writeFileSync(
      path.join(app, 'host.cjs'),
      `const utils = require('@strapi/utils');
  const router = require('${packageName}');
  let error;
  try { router.init({}); } catch (thrown) { error = thrown; }
  const sameCopy = Object.getPrototypeOf(error) === utils.errors.ApplicationError.prototype;
  console.log(JSON.stringify({ esModule: router.__esModule === true, sameCopy }));
  `,
    );
    const host = JSON.parse(run(process.execPath, ['host.cjs'], app)) as {
      esModule: boolean;
      sameCopy: boolean;
    };
    check(host.esModule, 'require() from a CommonJS host gives the ESM namespace (__esModule)');
    check(host.sameCopy, "the router's errors come from the host's CommonJS @strapi/utils");

    // 6. Type-check a consumer with both TypeScript versions.
    writeFileSync(
      path.join(app, 'consumer.ts'),
      `import { defineRoute, defineRouter, init, renameRoute, type RouterProviderOptions, type ProviderFile } from '${packageName}';
  const local = { init: (_options: { dir: string }) => ({ upload(file: ProviderFile) { file.url = '/x'; }, delete() {} }) };
  const options = defineRouter({
    routes: [defineRoute({ name: 'a', test: (file) => file.mime === 'application/pdf', provider: local, providerOptions: { dir: 'x' } })],
    fallback: 'a',
  }) satisfies RouterProviderOptions;
  export const provider = init(options);
  declare module '${packageName}' {
    interface Register { router: typeof options }
  }
  export const rename = (strapi: Parameters<typeof renameRoute>[0]) => [
    renameRoute(strapi, 'old', 'a'),
    // @ts-expect-error the registered router has no route "b"
    renameRoute(strapi, 'old', 'b'),
  ];
  `,
    );
    // TypeScript 7 (`@typescript/native`); `typescript` is the TypeScript 6 API for typescript-eslint.
    const tsc = path.join(root, 'node_modules/@typescript/native/bin/tsc');
    const modes = [
      ['nodenext', 'nodenext'],
      ['node20', 'nodenext'],
      ['esnext', 'bundler'],
    ] as const;
    for (const [module, resolution] of modes) {
      let output = '';
      try {
        run(
          process.execPath,
          [
            tsc,
            '--noEmit',
            '--strict',
            '--exactOptionalPropertyTypes',
            '--skipLibCheck',
            'false',
            '--module',
            module,
            '--moduleResolution',
            resolution,
            '--types',
            'node',
            'consumer.ts',
          ],
          app,
        );
      } catch (error) {
        output = failureOutput(error);
      }
      check(
        output === '',
        `consumer type-checks (${module}/${resolution})${output === '' ? '' : `\n${output}`}`,
      );
    }

    // 7. The TypeScript floor. Only errors in the consumer or this package count: with
    // skipLibCheck: false, @types/node and @strapi/* declarations need newer versions of their own.
    const typescriptAt = (alias: string): { tsc: string; version: string } => {
      const dir = path.join(app, 'node_modules', alias);
      const { version } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
        version: string;
      };
      return { tsc: path.join(dir, 'bin/tsc'), version };
    };
    const tscOutput = (tscPath: string, args: readonly string[]): string => {
      try {
        return run(process.execPath, [tscPath, ...args], app);
      } catch (error) {
        const output = failureOutput(error);
        // Only type errors are filtered below; anything else (tsc missing, a crash) is a failure.
        if (!output.includes('error TS')) {
          throw new Error(`${tscPath} failed without type errors:\n${output}`, { cause: error });
        }
        return output;
      }
    };
    const floorTypescript = typescriptAt('typescript-floor');
    const ours = (line: string): boolean =>
      line.startsWith('consumer.ts') || line.includes(`${packageName}/`);
    for (const [module, resolution] of [
      ['nodenext', 'nodenext'],
      ['node16', 'node16'],
      ['esnext', 'bundler'],
    ] as const) {
      const errors = tscOutput(floorTypescript.tsc, [
        '--noEmit',
        '--strict',
        '--exactOptionalPropertyTypes',
        '--skipLibCheck',
        'false',
        '--target',
        'es2022',
        '--module',
        module,
        '--moduleResolution',
        resolution,
        '--types',
        'node',
        'consumer.ts',
      ])
        .split('\n')
        .filter((line) => line.includes('error TS') && ours(line));
      check(
        errors.length === 0,
        `consumer type-checks with TypeScript ${floorTypescript.version} (${module}/${resolution})${
          errors.length === 0 ? '' : `\n${errors.join('\n')}`
        }`,
      );
    }
    const below = typescriptAt('typescript-below-floor');
    for (const [module, resolution] of [
      ['commonjs', 'node'],
      ['nodenext', 'nodenext'],
    ] as const) {
      const listed = tscOutput(below.tsc, [
        '--noEmit',
        '--listFilesOnly',
        '--module',
        module,
        '--moduleResolution',
        resolution,
        '--types',
        'node',
        'consumer.ts',
      ]);
      check(
        listed.includes(`${packageName}/${typesStub}`) && !listed.includes(`${packageName}/dist/`),
        `TypeScript ${below.version} gets ${typesStub}, not dist/ (${module}/${resolution})`,
      );
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\npack-check failed: ${String(failures.length)} problem(s)`);
  process.exit(1);
}
console.log('\npack-check passed');
