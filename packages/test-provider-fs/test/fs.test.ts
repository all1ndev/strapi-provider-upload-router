import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import fsProvider, { init } from '../src/index.ts';

let directory = '';

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'test-provider-fs-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('test-provider-fs', () => {
  test('uploads a buffer and a stream, signs when private, deletes', async () => {
    const provider = init({ directory, baseUrl: '/files', private: true });
    const a = { hash: 'a', ext: '.txt', buffer: Buffer.from('A') };
    const b = { hash: 'b', ext: '.txt', stream: Readable.from([Buffer.from('B')]) };
    await provider.upload?.(a);
    await provider.uploadStream?.(b);
    expect(await readFile(path.join(directory, 'a.txt'), 'utf8')).toBe('A');
    expect(await readFile(path.join(directory, 'b.txt'), 'utf8')).toBe('B');
    expect(a).toMatchObject({
      url: '/files/a.txt',
      provider_metadata: { directory, key: 'a.txt' },
    });
    expect(provider.isPrivate()).toBe(true);
    expect(provider.getSignedUrl(a)).toEqual({ url: '/files/a.txt?signed=1' });
    expect(provider.getSignedUrl({ hash: 'a', url: '/files/a.txt?signed=1' })).toEqual({
      url: '/files/a.txt?signed=2',
    });
    expect(provider.getSignedUrl({ hash: 'x', url: '/other/x' })).toEqual({ url: '/other/x' });
    expect(provider.getSignedUrl({ hash: 'x' })).toEqual({ url: '' });
    await provider.delete(a);
    await expect(readFile(path.join(directory, 'a.txt'))).rejects.toThrow();
    expect(provider.calls.map((call) => call.method)).toEqual([
      'upload',
      'uploadStream',
      'getSignedUrl',
      'getSignedUrl',
      'getSignedUrl',
      'getSignedUrl',
      'delete',
    ]);
  });

  test('methods option limits the upload methods; missing content throws', async () => {
    const uploadOnly = fsProvider.init({ directory, baseUrl: '/f', methods: 'upload' });
    expect(uploadOnly.uploadStream).toBeUndefined();
    await expect(uploadOnly.upload?.({ hash: 'x' })).rejects.toThrow('needs file.buffer');
    const streamOnly = init({ directory, baseUrl: '/f', methods: 'uploadStream' });
    expect(streamOnly.upload).toBeUndefined();
    expect(streamOnly.isPrivate()).toBe(false);
    await expect(streamOnly.uploadStream?.({ hash: 'x' })).rejects.toThrow('needs file.stream');
    await streamOnly.uploadStream?.({
      hash: 'web',
      stream: Readable.toWeb(Readable.from(['w'])) as unknown as NodeJS.ReadableStream,
    });
    expect(await readFile(path.join(directory, 'web'), 'utf8')).toBe('w');
  });
});
