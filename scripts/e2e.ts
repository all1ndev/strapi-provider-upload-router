/**
 * Runs the end-to-end scripts against a real `strapi start` of the playground: `pnpm e2e`. Then
 * starts two more copies, each with its own database and storage, and runs scripts/e2e-transfer.mts:
 * `strapi transfer` from one router app to the other.
 *
 * Each run gets its own SQLite database, secrets, admin and free port, passed to Strapi through
 * the environment, so the developer's `.env` and database are left alone and nothing has to be
 * prepared by hand. The servers are always stopped.
 *
 * `--no-build` reuses the last `tsc -b` and `strapi build`. `E2E_ARTIFACTS=<dir>` writes the server
 * logs and the matcher log there instead of a temporary directory (CI uploads it after a failure).
 */
import { Bytes, Milliseconds, Port } from '@branded-types/guards';
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const app = path.join(root, 'packages/playground');
const READY_TIMEOUT_MS = 180_000;
const STOP_TIMEOUT_MS = 30_000;

const unknown = process.argv.slice(2).filter((arg) => arg !== '--no-build');
if (unknown.length > 0) {
  console.error('usage: pnpm e2e [--no-build]');
  process.exit(1);
}
const build = !process.argv.includes('--no-build');

/** Runs a command attached to this terminal; returns whether it succeeded. */
function attached(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  console.log(`\n$ ${[command, ...args].join(' ')}`);
  return spawnSync(command, args, { cwd, env, stdio: 'inherit' }).status === 0;
}

function freePort(): Promise<number> {
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  const server = createServer();
  server.once('error', reject);
  server.listen(Port(0), '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => {
      resolve(port);
    });
  });
  return promise;
}

const sleep = (ms: Milliseconds): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const hasExited = (child: ChildProcess): boolean =>
  child.exitCode !== null || child.signalCode !== null;

async function stop(child: ChildProcess): Promise<void> {
  if (hasExited(child)) return;
  child.kill('SIGTERM');
  for (let waited = 0; waited < STOP_TIMEOUT_MS && !hasExited(child); waited += 250) {
    await sleep(Milliseconds(250));
  }
  if (!hasExited(child)) {
    console.warn(`Strapi did not stop within ${String(STOP_TIMEOUT_MS / 1000)}s, killing it`);
    child.kill('SIGKILL');
  }
}

if (build) {
  if (!attached('pnpm', ['build'], root)) process.exit(1);
  if (!attached('pnpm', ['build'], app)) process.exit(1);
}

// The database path is resolved from the app's directory, so the run's files live under its
// (ignored) .tmp/.
mkdirSync(path.join(app, '.tmp'), { recursive: true });
const work = mkdtempSync(path.join(app, '.tmp/e2e-'));
const artifacts = process.env['E2E_ARTIFACTS'] ?? work;
mkdirSync(artifacts, { recursive: true });

const secret = (): string => randomBytes(Bytes(32)).toString('base64');
const email = 'e2e@example.com';
const password = `E2e-${randomBytes(Bytes(24)).toString('hex')}`;
if (process.env['GITHUB_ACTIONS'] === 'true') console.log(`::add-mask::${password}`);

/** One app of the run: its own port, secrets and database, and the same throwaway admin. */
type App = { readonly name: string; readonly baseUrl: string; readonly env: NodeJS.ProcessEnv };

async function prepareApp(name: string, extra: NodeJS.ProcessEnv = {}): Promise<App> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    APP_KEYS: `${secret()},${secret()}`,
    API_TOKEN_SALT: secret(),
    ADMIN_JWT_SECRET: secret(),
    TRANSFER_TOKEN_SALT: secret(),
    JWT_SECRET: secret(),
    ENCRYPTION_KEY: secret(),
    DATABASE_FILENAME: path.relative(app, path.join(work, `${name}.db`)),
    STRAPI_TELEMETRY_DISABLED: 'true',
    E2E_EMAIL: email,
    E2E_PASSWORD: password,
    ...extra,
  };
  const created = spawnSync(
    'pnpm',
    [
      ...['strapi', 'admin:create-user', '--email', email, '--password', password],
      ...['--firstname', 'E2E', '--lastname', 'Runner'],
    ],
    { cwd: app, env, encoding: 'utf8' },
  );
  if (created.status !== 0) {
    throw new Error(
      `${name}: strapi admin:create-user failed:\n${created.stdout}${created.stderr}`,
    );
  }
  console.log(`\n${name}: created a throwaway admin in a fresh database`);
  return { name, baseUrl: `http://127.0.0.1:${String(port)}`, env };
}

const servers: { readonly app: App; readonly child: ChildProcess; readonly log: string }[] = [];

/** Starts `strapi start` for the app and waits until it answers /_health. */
async function start(prepared: App): Promise<void> {
  const serverLog = path.join(artifacts, `${prepared.name}.log`);
  const log = openSync(serverLog, 'w');
  const child = spawn(path.join(app, 'node_modules/.bin/strapi'), ['start'], {
    cwd: app,
    env: prepared.env,
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  servers.push({ app: prepared, child, log: serverLog });

  const started = Date.now();
  for (;;) {
    if (hasExited(child)) throw new Error(`${prepared.name}: Strapi exited before it was ready`);
    if (Date.now() - started > READY_TIMEOUT_MS) {
      throw new Error(
        `${prepared.name}: Strapi was not ready within ${String(READY_TIMEOUT_MS / 1000)}s`,
      );
    }
    const healthy = await fetch(`${prepared.baseUrl}/_health`).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) break;
    await sleep(Milliseconds(500));
  }
  console.log(
    `${prepared.name}: Strapi is ready on ${prepared.baseUrl} after ${String(Date.now() - started)} ms`,
  );
}

async function stopAll(): Promise<void> {
  await Promise.all(servers.splice(0).map(({ child }) => stop(child)));
}

/** Storage of its own for an app of the transfer run (the local provider needs uploads/). */
function storage(name: string): { public: string; private: string } {
  const dirs = {
    public: path.join(work, name, 'public'),
    private: path.join(work, name, 'private'),
  };
  mkdirSync(path.join(dirs.public, 'uploads'), { recursive: true });
  return dirs;
}

const logs: string[] = [];
let passed = false;
try {
  // The playground as configured, through the admin and the Content API.
  const main = await prepareApp('strapi', {
    E2E_MATCHERS_LOG: path.join(artifacts, 'matchers.jsonl'),
    E2E_ROUTING_ERRORS: 'true',
  });
  await start(main);
  logs.push(...servers.map((server) => server.log));
  // Both scripts run even when the first one fails.
  const results = ['scripts/e2e.mts', 'scripts/e2e-matchers.mts'].map((script) =>
    attached(process.execPath, [script, main.baseUrl], app, main.env),
  );
  await stopAll();

  // `strapi transfer` from one router app to another. The source stores absolute URLs, which
  // the transfer needs to read its files; the destination names its routes differently.
  const sourceDirs = storage('source');
  const destinationDirs = storage('destination');
  const destinationPrefix = 'dest-';
  const [source, destination] = await Promise.all([
    prepareApp('source'),
    prepareApp('destination', {
      PUBLIC_DIR: destinationDirs.public,
      PRIVATE_UPLOADS_DIR: destinationDirs.private,
      E2E_ROUTE_PREFIX: destinationPrefix,
      E2E_MATCHERS_LOG: path.join(artifacts, 'transfer-matchers.jsonl'),
    }),
  ]);
  Object.assign(source.env, {
    PUBLIC_DIR: sourceDirs.public,
    PRIVATE_UPLOADS_DIR: sourceDirs.private,
    UPLOADS_ORIGIN: source.baseUrl,
  });
  await Promise.all([start(source), start(destination)]);
  logs.push(...servers.map((server) => server.log));
  results.push(
    attached(
      process.execPath,
      ['scripts/e2e-transfer.mts', source.baseUrl, destination.baseUrl],
      app,
      {
        ...source.env,
        E2E_DEST_PUBLIC_DIR: destinationDirs.public,
        E2E_DEST_PRIVATE_DIR: destinationDirs.private,
        E2E_DEST_ROUTE_PREFIX: destinationPrefix,
        E2E_DEST_MATCHERS_LOG: path.join(artifacts, 'transfer-matchers.jsonl'),
      },
    ),
  );
  passed = results.every(Boolean);
} catch (error) {
  console.error(`\ne2e: ${error instanceof Error ? error.message : String(error)}`);
  logs.push(...servers.map((server) => server.log));
} finally {
  await stopAll();
}

if (passed) {
  rmSync(work, { recursive: true, force: true });
  console.log('\ne2e passed');
} else {
  for (const serverLog of new Set(logs)) {
    try {
      console.error(`\nlast lines of ${serverLog}:`);
      console.error(readFileSync(serverLog, 'utf8').split('\n').slice(-50).join('\n'));
    } catch {
      console.error('(no server log)');
    }
  }
  console.error(`\ne2e failed; the run's databases are in ${work}`);
  process.exit(1);
}
