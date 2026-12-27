/**
 * Runs the end-to-end scripts against a real `strapi start` of the playground: `pnpm e2e`.
 *
 * Each run gets its own SQLite database, secrets, admin and free port, passed to Strapi through
 * the environment, so the developer's `.env` and database are left alone and nothing has to be
 * prepared by hand. The server is always stopped.
 *
 * `--no-build` reuses the last `tsc -b` and `strapi build`. `E2E_ARTIFACTS=<dir>` writes the server
 * log and the matcher log there instead of a temporary directory (CI uploads it after a failure).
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
const serverLog = path.join(artifacts, 'strapi.log');

const secret = (): string => randomBytes(Bytes(32)).toString('base64');
const port = await freePort();
const baseUrl = `http://127.0.0.1:${String(port)}`;
const email = 'e2e@example.com';
const password = `E2e-${randomBytes(Bytes(24)).toString('hex')}`;
if (process.env['GITHUB_ACTIONS'] === 'true') console.log(`::add-mask::${password}`);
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
  DATABASE_FILENAME: path.relative(app, path.join(work, 'data.db')),
  STRAPI_TELEMETRY_DISABLED: 'true',
  E2E_EMAIL: email,
  E2E_PASSWORD: password,
  E2E_MATCHERS_LOG: path.join(artifacts, 'matchers.jsonl'),
  E2E_ROUTING_ERRORS: 'true',
};

let passed = false;
let server: ChildProcess | undefined;
try {
  const created = spawnSync(
    'pnpm',
    [
      ...['strapi', 'admin:create-user', '--email', email, '--password', password],
      ...['--firstname', 'E2E', '--lastname', 'Runner'],
    ],
    { cwd: app, env, encoding: 'utf8' },
  );
  if (created.status !== 0) {
    throw new Error(`strapi admin:create-user failed:\n${created.stdout}${created.stderr}`);
  }
  console.log('\ncreated a throwaway admin in a fresh database');

  const log = openSync(serverLog, 'w');
  server = spawn(path.join(app, 'node_modules/.bin/strapi'), ['start'], {
    cwd: app,
    env,
    stdio: ['ignore', log, log],
  });
  closeSync(log);

  const started = Date.now();
  for (;;) {
    if (hasExited(server)) throw new Error('Strapi exited before it was ready');
    if (Date.now() - started > READY_TIMEOUT_MS) {
      throw new Error(`Strapi was not ready within ${String(READY_TIMEOUT_MS / 1000)}s`);
    }
    const healthy = await fetch(`${baseUrl}/_health`).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) break;
    await sleep(Milliseconds(500));
  }
  console.log(`Strapi is ready on ${baseUrl} after ${String(Date.now() - started)} ms`);

  // Both scripts run even when the first one fails.
  const results = ['scripts/e2e.mts', 'scripts/e2e-matchers.mts'].map((script) =>
    attached(process.execPath, [script, baseUrl], app, env),
  );
  passed = results.every(Boolean);
} catch (error) {
  console.error(`\ne2e: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (server !== undefined) await stop(server);
}

if (passed) {
  rmSync(work, { recursive: true, force: true });
  console.log('\ne2e passed');
} else {
  try {
    console.error(`\nlast lines of ${serverLog}:`);
    console.error(readFileSync(serverLog, 'utf8').split('\n').slice(-50).join('\n'));
  } catch {
    console.error('(no server log)');
  }
  console.error(`\ne2e failed; the run's database is in ${work}`);
  process.exit(1);
}
