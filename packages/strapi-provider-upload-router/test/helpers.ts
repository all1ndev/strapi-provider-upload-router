import { Readable } from 'node:stream';
import { buffer as readStream } from 'node:stream/consumers';

import type { MethodName } from '../src/child.ts';
import type { RouterFile, RouterProvider, UploadProviderInstance } from '../src/index.ts';

export type Call = {
  readonly method: string;
  readonly hash: string;
  /** The second argument: action options, or the old file for replace. */
  readonly arg: unknown;
  /** The third argument: the action options of replace and replaceStream. */
  readonly options?: unknown;
  readonly providerMetadata: unknown;
  readonly hadStream: boolean;
  readonly hadBuffer: boolean;
  readonly content?: string;
};

export type FakeMethod = Exclude<MethodName, 'delete'>;

export type FakeOptions = {
  readonly id: string;
  readonly private?: boolean;
  readonly methods?: readonly FakeMethod[];
};

export type FakeInstance = {
  readonly id: string;
  readonly calls: Call[];
  readonly options: FakeOptions;
};

const DEFAULT_METHODS: readonly FakeMethod[] = [
  'upload',
  'uploadStream',
  'getSignedUrl',
  'isPrivate',
];

/** A fake provider module whose instances record every call. */
export function fakeModule(): {
  readonly instances: FakeInstance[];
  init(options: FakeOptions): UploadProviderInstance;
} {
  const instances: FakeInstance[] = [];
  return {
    instances,
    init(options: FakeOptions): UploadProviderInstance {
      const calls: Call[] = [];
      instances.push({ id: options.id, calls, options });
      const methods = new Set(options.methods ?? DEFAULT_METHODS);

      const record = async (
        method: string,
        file: RouterFile,
        arg: unknown,
        ...rest: readonly unknown[]
      ): Promise<void> => {
        let content: string | undefined;
        if (file.stream !== undefined) content = (await readStream(file.stream)).toString();
        else if (file.buffer !== undefined) content = Buffer.from(file.buffer).toString();
        calls.push({
          method,
          hash: file.hash,
          arg,
          ...(rest.length === 0 ? {} : { options: rest[0] }),
          providerMetadata: file.provider_metadata,
          hadStream: file.stream !== undefined,
          hadBuffer: file.buffer !== undefined,
          ...(content === undefined ? {} : { content }),
        });
      };
      const store = (file: RouterFile): void => {
        file.url = `https://${options.id}.example/${file.hash}${file.ext ?? ''}`;
        file.provider_metadata = { store: options.id, key: file.hash };
        file['childField'] = options.id;
      };

      const instance: Record<string, unknown> = {
        async delete(file: RouterFile, arg: unknown) {
          await record('delete', file, arg);
        },
      };
      if (methods.has('upload')) {
        instance['upload'] = async (file: RouterFile, arg: unknown) => {
          await record('upload', file, arg);
          store(file);
        };
      }
      if (methods.has('uploadStream')) {
        instance['uploadStream'] = async (file: RouterFile, arg: unknown) => {
          await record('uploadStream', file, arg);
          store(file);
        };
      }
      if (methods.has('replace')) {
        instance['replace'] = async (
          file: RouterFile,
          oldFile: RouterFile,
          actionOptions?: unknown,
        ) => {
          await record('replace', file, oldFile, actionOptions);
          store(file);
        };
      }
      if (methods.has('replaceStream')) {
        instance['replaceStream'] = async (
          file: RouterFile,
          oldFile: RouterFile,
          actionOptions?: unknown,
        ) => {
          await record('replaceStream', file, oldFile, actionOptions);
          store(file);
        };
      }
      if (methods.has('checkFileSize')) {
        instance['checkFileSize'] = async (file: RouterFile, arg: unknown) => {
          await record('checkFileSize', file, arg);
        };
      }
      if (methods.has('getSignedUrl')) {
        instance['getSignedUrl'] = async (file: RouterFile, arg: unknown) => {
          await record('getSignedUrl', file, arg);
          const url = file.url ?? '';
          return { url: url.startsWith(`https://${options.id}.example/`) ? `${url}?sig=1` : url };
        };
      }
      if (methods.has('isPrivate')) {
        instance['isPrivate'] = () => options.private === true;
      }
      // Built member by member to test every combination; the router checks it at runtime.
      return instance as unknown as UploadProviderInstance;
    },
  };
}

let counter = 0;

/** An original file as Strapi's `formatFileInfo` builds it. */
export function original(overrides: Partial<RouterFile> = {}): RouterFile {
  counter += 1;
  const content = `content-${String(counter)}`;
  return {
    name: `file-${String(counter)}.png`,
    hash: `file_${String(counter)}_abcdef0123`,
    ext: '.png',
    mime: 'image/png',
    size: 1.5,
    sizeInBytes: 1500,
    folder: undefined,
    folderPath: '/',
    getStream: () => Readable.from([Buffer.from(content)]),
    ...overrides,
  };
}

/** An image format as Strapi's `resizeFileTo` builds it (no folder fields). */
export function format(key: string, of: RouterFile): RouterFile {
  const content = `${key}-of-${of.hash}`;
  return {
    name: `${key}_${of.name ?? ''}`,
    hash: `${key}_${of.hash}`,
    ext: of.ext,
    mime: of.mime,
    path: null,
    width: 100,
    height: 100,
    size: 1,
    sizeInBytes: 1000,
    getStream: () => Readable.from([Buffer.from(content)]),
  };
}

/** Uploads like Strapi's provider service: https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/provider.ts#L12-L34 */
export async function strapiUpload(router: RouterProvider, file: RouterFile): Promise<void> {
  const getStream = file['getStream'];
  if (typeof getStream !== 'function') throw new Error('test file has no getStream');
  const stream: unknown = Reflect.apply(getStream, file, []);
  if (!(stream instanceof Readable)) throw new Error('getStream must return a Readable');
  // The router always has uploadStream, so Strapi always takes this branch.
  file.stream = stream;
  await router.uploadStream(file);
  delete file.stream;
}

/** Uploads an image like Strapi's `uploadImage`: original first, formats concurrently. */
export async function strapiUploadImage(
  router: RouterProvider,
  file: RouterFile,
  keys: readonly string[] = ['thumbnail', 'large', 'small'],
): Promise<RouterFile[]> {
  const formats = keys.map((key) => format(key, file));
  const pending = [strapiUpload(router, file), ...formats.map((f) => strapiUpload(router, f))];
  await Promise.all(pending);
  return formats;
}

/** Replaces like Strapi's provider service: https://github.com/strapi/strapi/blob/v5.65.0/packages/core/upload/server/src/services/provider.ts#L36-L66 */
export async function strapiReplace(
  router: RouterProvider,
  newFile: RouterFile,
  oldFile: RouterFile,
): Promise<void> {
  if (router.replaceStream !== undefined) {
    const getStream = newFile['getStream'];
    if (typeof getStream !== 'function') throw new Error('test file has no getStream');
    const stream: unknown = Reflect.apply(getStream, newFile, []);
    if (!(stream instanceof Readable)) throw new Error('getStream must return a Readable');
    newFile.stream = stream;
    await router.replaceStream(newFile, oldFile);
    delete newFile.stream;
    return;
  }
  await router.delete(oldFile);
  await strapiUpload(router, newFile);
}

/** A stored copy of a file, as Strapi reads it back from the database. */
export function stored(file: RouterFile): RouterFile {
  const copy: RouterFile = structuredClone({
    ...file,
    getStream: undefined,
    stream: undefined,
    buffer: undefined,
  });
  delete copy['getStream'];
  delete copy.stream;
  delete copy.buffer;
  return copy;
}

export function callsOf(instance: FakeInstance | undefined): readonly Call[] {
  if (instance === undefined) throw new Error('no such instance');
  return instance.calls;
}

/**
 * `value` typed as a plain `string`, as a value read from config or the environment is: no
 * literal check applies to it. Not a guard: it checks nothing.
 */
export function asPlainString(value: string): string {
  return value;
}

/**
 * `value` as a type it may not have: for tests of the runtime checks behind the literal checks, such
 * as `byMime(pretend<MimePattern>('pdf'))`.
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the point: the caller names the type to bypass
export function pretend<T>(value: unknown): T {
  return value as T;
}
