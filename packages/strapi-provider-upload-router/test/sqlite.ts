// A real SQLite files table behind Strapi's own query engine (@strapi/database, the layer behind
// `strapi.db.query()`), for the helpers that page through stored files: the `select`, `where`,
// `orderBy` and `limit` shapes and the JSON columns are checked by Strapi, not by a fake.
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Core } from '@strapi/types';
import type * as StrapiDatabase from '@strapi/database';
import type { Database, Model } from '@strapi/database';
import { afterEach, beforeEach, vi } from 'vitest';

// Through its CommonJS entry, like Strapi itself (see src/strapi/runtime.ts).
const strapiDatabase = createRequire(import.meta.url)('@strapi/database') as typeof StrapiDatabase;

export const ROUTER = '@all1ndev/strapi-provider-upload-router';
export const FILE_UID = 'plugin::upload.file';

/**
 * The scalar columns of the upload plugin's `plugin::upload.file` content type
 * (@strapi/upload 5.66.0, server/src/content-types/file/schema.ts), as @strapi/core turns them
 * into a database model (transformContentTypesToModels adds `id` and `documentId`). The
 * `related` and `folder` relations are left out: the helpers don't read them.
 */
const fileModel: Model = {
  uid: FILE_UID,
  singularName: 'file',
  tableName: 'files',
  attributes: {
    id: { type: 'increments' },
    documentId: { type: 'string' },
    name: { type: 'string' },
    alternativeText: { type: 'text' },
    caption: { type: 'text' },
    focalPoint: { type: 'json' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    formats: { type: 'json' },
    hash: { type: 'string' },
    ext: { type: 'string' },
    mime: { type: 'string' },
    size: { type: 'decimal' },
    url: { type: 'text' },
    previewUrl: { type: 'text' },
    provider: { type: 'string' },
    provider_metadata: { type: 'json' },
    folderPath: { type: 'string' },
    createdAt: { type: 'datetime' },
    updatedAt: { type: 'datetime' },
    publishedAt: { type: 'datetime' },
  },
};

export type Seed = {
  readonly provider: string | null;
  readonly provider_metadata?: unknown;
  readonly formats?: unknown;
  readonly name?: string;
  readonly ext?: string;
  readonly mime?: string;
  readonly size?: number;
  readonly folderPath?: string;
};

export type FileRow = {
  readonly id: number;
  readonly hash: string;
  readonly provider: string | null;
  readonly provider_metadata: unknown;
  readonly formats: unknown;
};

/**
 * A fresh SQLite database with the files table for each test. Returns a getter, since the
 * database only exists once `beforeEach` has run.
 */
export function useFilesDatabase(): () => Database {
  let dir: string;
  let db: Database | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upload-router-files-'));
    db = new strapiDatabase.Database({
      connection: {
        client: 'sqlite',
        connection: { filename: path.join(dir, 'data.db') },
        useNullAsDefault: true,
      },
      settings: { migrations: { dir: path.join(dir, 'migrations') }, runMigrations: false },
      logger: { info: () => undefined, debug: () => undefined, warn: vi.fn(), error: vi.fn() },
    });
    await db.init({ models: [fileModel] });
    await db.schema.sync();
    // The entity manager's create/update open their transaction through the global `strapi`, as
    // in a running Strapi.
    vi.stubGlobal('strapi', { db });
  });
  afterEach(async () => {
    await db?.destroy();
    db = undefined;
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  });
  return () => {
    if (db === undefined) throw new Error('the files database exists only inside a test');
    return db;
  };
}

/** The Strapi pieces the helpers use, with the real database behind `db`. */
export function strapiWith(
  database: Pick<Database, 'query'>,
  providerOptions: Readonly<Record<string, unknown>> = {
    routes: [{ name: 'archive' }, { name: 'public' }],
  },
): Core.Strapi {
  const strapi = {
    config: {
      get: (key: string) =>
        key === 'plugin::upload' ? { provider: ROUTER, providerOptions } : undefined,
    },
    log: { info: vi.fn(), warn: vi.fn() },
    db: database,
  };
  return strapi as unknown as Core.Strapi;
}

export async function seed(db: Database, files: readonly Seed[]): Promise<void> {
  let index = 0;
  for (const file of files) {
    index += 1;
    const ext = file.ext ?? '.png';
    await db.query(FILE_UID).create({
      data: {
        name: file.name ?? `file-${String(index)}${ext}`,
        hash: `file_${String(index)}`,
        ext,
        mime: file.mime ?? 'image/png',
        size: file.size ?? 1.5,
        url: `/uploads/file_${String(index)}${ext}`,
        folderPath: file.folderPath ?? '/',
        provider: file.provider,
        provider_metadata: file.provider_metadata ?? null,
        formats: file.formats ?? null,
      },
    });
  }
}

export async function readRows(db: Database): Promise<FileRow[]> {
  return (await db.query(FILE_UID).findMany({
    select: ['id', 'hash', 'provider', 'provider_metadata', 'formats'],
    orderBy: { id: 'asc' },
  })) as FileRow[];
}

/** Router metadata naming `route`, as the router stores it for a file or format. */
export function storedBy(route: string, child: unknown = null): unknown {
  return { router: { v: 1, primary: route, targets: { [route]: { provider_metadata: child } } } };
}

/**
 * The files table of `db`, plus a Media Library with these top-level folders (by name): folder
 * `n` (from 1) has path `/n`. The files table holds files only, so folder lookups are answered here.
 */
export function withFolders(db: Database, folders: readonly string[]): Pick<Database, 'query'> {
  return {
    query: (uid) =>
      uid === 'plugin::upload.folder'
        ? ({
            findOne: (params: { where: { name: string; parent: number | null } }) => {
              const index = folders.indexOf(params.where.name);
              return Promise.resolve(
                index === -1 || params.where.parent !== null
                  ? null
                  : { id: index + 1, path: `/${String(index + 1)}` },
              );
            },
          } as never)
        : db.query(uid),
  };
}
