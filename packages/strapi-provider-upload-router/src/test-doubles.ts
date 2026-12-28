import type { Core, UID } from '@strapi/types';

import { routerError } from './errors.ts';
import { isRecord } from './guards.ts';
import type { Uploader } from './strapi/request.ts';
import type { HasGeneratedTypes, MediaFieldOf, RuntimeString } from './strapi/schema.ts';
import type { RouterFile } from './types.ts';

const FOLDER_UID = 'plugin::upload.folder';

/** MIME types for common extensions, for files built without one. */
const MIME_TYPES: Readonly<Record<string, string>> = {
  '.avif': 'image/avif',
  '.csv': 'text/csv',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.webp': 'image/webp',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
};

/** A Media Library path of names (`'/private/reports'`), checked, as its names from the top. */
function folderNames(caller: string, path: unknown): readonly string[] {
  if (typeof path !== 'string' || !path.startsWith('/') || path === '/') {
    throw routerError(
      `${caller}: folders are paths of names from the top of the Media Library, such as '/private/reports'; got ${JSON.stringify(path)}.`,
    );
  }
  const names = path.slice(1).split('/');
  if (names.some((name) => name === '' || name.includes('*'))) {
    throw routerError(
      `${caller}: ${JSON.stringify(path)} isn't a folder path: no empty names, trailing "/" or wildcards.`,
    );
  }
  return names;
}

export type FakeStrapiOptions = {
  /**
   * The Media Library's folders, as paths of names: `'/private/reports'` also creates `/private`.
   * `inFolder()` finds them as it finds real ones.
   */
  readonly folders?: readonly string[];
  /** Who uploads: what `fromAdmin()`, `fromContentApi()`, `byRole()` and `byUploader()` read. */
  readonly uploader?: Uploader;
};

/**
 * A stand-in for the Strapi instance, for unit tests of a router config with `explainRoute()`:
 * it answers the folder lookups `inFolder()` makes and the request context the uploader helpers
 * read. Anything else it doesn't provide throws, naming what was read.
 *
 * Its folders' paths are made of names, not Strapi's path ids: build files with `uploadedFile()`,
 * whose `folderPath` matches.
 *
 * @example
 * const strapi = fakeStrapi({ folders: ['/private'], uploader: { api: 'admin', strategy: 'admin', user: undefined } });
 * await explainRoute(uploadRouter, uploadedFile({ name: 'a.pdf', folder: '/private' }), { strapi });
 */
export function fakeStrapi(options: FakeStrapiOptions = {}): Core.Strapi {
  if (!isRecord(options)) throw routerError('fakeStrapi(): pass { folders, uploader }.');
  const folders = new Map<string, { id: number; path: string }>();
  for (const path of options.folders ?? []) {
    let parent: number | null = null;
    let current = '';
    for (const name of folderNames('fakeStrapi()', path)) {
      current = `${current}/${name}`;
      const key = `${String(parent)}/${name}`;
      let folder = folders.get(key);
      if (folder === undefined) {
        folder = { id: folders.size + 1, path: current };
        folders.set(key, folder);
      }
      parent = folder.id;
    }
  }
  const { uploader } = options;
  const request =
    uploader === undefined
      ? undefined
      : {
          state: {
            route: { info: { type: uploader.api } },
            auth:
              uploader.strategy === undefined
                ? undefined
                : { strategy: { name: uploader.strategy } },
            user: uploader.user,
          },
        };

  const missing = (path: string): never => {
    throw new Error(`fakeStrapi() doesn't provide strapi.${path}.`);
  };
  const instance = {
    db: {
      query: (uid: string) => {
        if (uid !== FOLDER_UID) missing(`db.query('${uid}')`);
        return {
          findOne: (params: { where?: { name?: unknown; parent?: unknown } }) => {
            const { name, parent } = params.where ?? {};
            const key = `${typeof parent === 'number' ? String(parent) : 'null'}/${typeof name === 'string' ? name : ''}`;
            return Promise.resolve(folders.get(key) ?? null);
          },
        };
      },
    },
    requestContext: { get: () => request },
    log: {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      debug: () => undefined,
    },
  };
  const strapi = new Proxy(instance, {
    get: (target, key): unknown =>
      typeof key === 'symbol' || Object.hasOwn(target, key)
        ? Reflect.get(target, key)
        : missing(key),
  });
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- a stand-in for the parts of Strapi the router's helpers read; reading any other part throws
  return strapi as unknown as Core.Strapi;
}

/**
 * One entry `uploadedFile({ related })` attaches the upload to, as `forRelation()` sees it. With
 * the app's generated types, `uid` is one of its content types or components and `field` one of
 * its media fields.
 */
export type UploadedFileRelation = HasGeneratedTypes extends true
  ? {
      readonly [TUid in UID.Schema]: {
        readonly uid: TUid;
        /** The entry's id. Default 1. */
        readonly id?: number;
        readonly field?: MediaFieldOf<TUid>;
      };
    }[UID.Schema]
  : {
      readonly uid: UID.Schema;
      /** The entry's id. Default 1. */
      readonly id?: number;
      readonly field?: string;
    };

/**
 * The fields `uploadedFile()` takes.
 *
 * @template TRelation - The type of each `related` entry.
 */
export type UploadedFileFields<TRelation = UploadedFileRelation> = {
  /** The file name, with its extension: `'report.pdf'`. */
  readonly name: string;
  /** Default: from the extension for common types, else `'application/octet-stream'`. */
  readonly mime?: string;
  /** The folder it's uploaded into, as a path of names (`'/private/reports'`). Default: the root. */
  readonly folder?: string;
  /** In bytes, as `sizeInBytes`; `size` gets kilobytes, as Strapi sets it. Default 1000. */
  readonly size?: number;
  readonly width?: number;
  readonly height?: number;
  /**
   * The entries the upload attaches to (Content API uploads with `ref`, `refId` and `field`), for
   * `forRelation()`.
   */
  readonly related?: readonly TRelation[];
  /** Any other field your tests read, such as `caption`. */
  readonly [field: string]: unknown;
};

/** `uploadedFile()` with `related` uids known only at runtime (`string`s): any field is accepted. */
export function uploadedFile<TUid extends string>(
  fields: UploadedFileFields<{
    readonly uid: RuntimeString<TUid>;
    readonly id?: number;
    readonly field?: string;
  }>,
): RouterFile;
/**
 * A file as Strapi hands it to the router when it's uploaded, for unit tests with
 * `explainRoute()`: `ext`, `hash`, `size` and `sizeInBytes` are filled in the way Strapi fills
 * them, and `folder` becomes the `folderPath` that `fakeStrapi()`'s folders have. It has no
 * content (`getStream`) and no numeric `folder` id.
 *
 * @example
 * uploadedFile({ name: 'payroll.pdf', folder: '/private/hr', size: 2_000_000 })
 */
export function uploadedFile(fields: UploadedFileFields): RouterFile;
export function uploadedFile(
  fields: UploadedFileFields<{
    readonly uid: string;
    readonly id?: number;
    readonly field?: string;
  }>,
): RouterFile {
  if (!isRecord(fields) || typeof fields.name !== 'string' || fields.name === '') {
    throw routerError("uploadedFile(): pass at least a name, such as { name: 'report.pdf' }.");
  }
  const { name, mime, folder, size, related, ...rest } = fields;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[^\w-]+/g, '_');
  const bytes = size ?? 1000;
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    throw routerError('uploadedFile(): "size" must be a number of bytes.');
  }
  return {
    ...rest,
    name,
    ext,
    hash: `${base}_test`,
    mime: mime ?? MIME_TYPES[ext] ?? 'application/octet-stream',
    size: Math.round(bytes / 10) / 100,
    sizeInBytes: bytes,
    folderPath: folder === undefined ? '/' : `/${folderNames('uploadedFile()', folder).join('/')}`,
    ...(related === undefined
      ? {}
      : {
          related: related.map(({ uid, id, field }) => ({
            __type: uid,
            id: id ?? 1,
            ...(field === undefined ? {} : { __pivot: { field } }),
          })),
        }),
  };
}
