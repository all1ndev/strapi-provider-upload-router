import { createWriteStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Options of {@link init}. */
export type FsProviderOptions = {
  /** Directory the files are written to. Created if missing. */
  readonly directory: string;
  /** Public URL prefix of `directory`, e.g. `/uploads-private`. */
  readonly baseUrl: string;
  /** Answer of `isPrivate()`. Signed URLs get a `?signed=<n>` query. */
  readonly private?: boolean;
  /** Which upload methods to expose, to test the router's stream/buffer conversion. */
  readonly methods?: 'both' | 'upload' | 'uploadStream';
};

/** The file fields this provider reads and sets. */
export type FsFile = {
  hash: string;
  ext?: string | undefined;
  url?: string | undefined;
  stream?: Readable | NodeJS.ReadableStream | undefined;
  buffer?: Uint8Array | undefined;
  provider_metadata?: Record<string, unknown> | null | undefined;
};

/** One recorded call, for tests. */
export type FsCall = {
  readonly method: string;
  readonly hash: string;
  readonly options: unknown;
  readonly providerMetadata: unknown;
};

/** The instance {@link init} returns. */
export type FsProvider = {
  readonly calls: FsCall[];
  readonly directory: string;
  upload?(file: FsFile, options?: unknown): Promise<void>;
  uploadStream?(file: FsFile, options?: unknown): Promise<void>;
  delete(file: FsFile, options?: unknown): Promise<void>;
  getSignedUrl(file: FsFile, options?: unknown): { url: string };
  isPrivate(): boolean;
};

function fileName(file: FsFile): string {
  return `${file.hash}${file.ext ?? ''}`;
}

/**
 * A tiny upload provider that writes files to a directory, records its calls and stores
 * `{ directory, key }` as its `provider_metadata`.
 */
export function init(options: FsProviderOptions): FsProvider {
  const { directory, baseUrl, methods = 'both' } = options;
  const isPrivate = options.private === true;
  const calls: FsCall[] = [];
  let signCount = 0;

  const record = (method: string, file: FsFile, callOptions: unknown): void => {
    calls.push({
      method,
      hash: file.hash,
      options: callOptions,
      providerMetadata: file.provider_metadata,
    });
  };

  const finish = (file: FsFile): void => {
    file.url = `${baseUrl}/${fileName(file)}`;
    file.provider_metadata = { directory, key: fileName(file) };
  };

  const provider: FsProvider = {
    calls,
    directory,
    async delete(file, callOptions) {
      record('delete', file, callOptions);
      await rm(path.join(directory, fileName(file)), { force: true });
    },
    getSignedUrl(file, callOptions) {
      record('getSignedUrl', file, callOptions);
      // Strapi 5.65.0 signs list results twice, passing the already-signed URL the second
      // time; sign from the bare URL so the result stays valid (as real providers do).
      const url = (file.url ?? '').split('?')[0] ?? '';
      if (!url.startsWith(`${baseUrl}/`)) return { url: file.url ?? '' };
      signCount += 1;
      return { url: `${url}?signed=${String(signCount)}` };
    },
    isPrivate() {
      return isPrivate;
    },
  };

  if (methods !== 'uploadStream') {
    provider.upload = async (file, callOptions) => {
      record('upload', file, callOptions);
      if (file.buffer === undefined)
        throw new Error('test-provider-fs: upload() needs file.buffer');
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, fileName(file)), file.buffer);
      finish(file);
    };
  }
  if (methods !== 'upload') {
    provider.uploadStream = async (file, callOptions) => {
      record('uploadStream', file, callOptions);
      if (file.stream === undefined) {
        throw new Error('test-provider-fs: uploadStream() needs file.stream');
      }
      await mkdir(directory, { recursive: true });
      const source = file.stream instanceof Readable ? file.stream : Readable.from(file.stream);
      await pipeline(source, createWriteStream(path.join(directory, fileName(file))));
      finish(file);
    };
  }
  return provider;
}

const fsProviderModule: { readonly init: typeof init } = { init };
export default fsProviderModule;
