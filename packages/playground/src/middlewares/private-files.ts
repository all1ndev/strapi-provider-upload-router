import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

import type { Core } from '@strapi/strapi';

import { isValidSignature, privateBaseUrl, privateDirectory } from '../private-files/signing';

const prefix = `${privateBaseUrl}/`;

/**
 * Serves the private route's files (`/uploads-private/<name>`) only with a valid signature from
 * `signPrivateUrl()`; anything else under that prefix is refused with 403.
 */
const privateFiles: Core.MiddlewareFactory = () => async (ctx, next) => {
  if (!ctx.path.startsWith(prefix)) {
    await next();
    return;
  }
  const name = ctx.path.slice(prefix.length);
  const query = ctx.query as Record<string, unknown>;
  const expires = typeof query['expires'] === 'string' ? query['expires'] : undefined;
  const signature = typeof query['signature'] === 'string' ? query['signature'] : undefined;
  if (
    (ctx.method !== 'GET' && ctx.method !== 'HEAD') ||
    // Only plain file names: the provider writes every file directly into the directory.
    name === '' ||
    name !== path.basename(name) ||
    !isValidSignature(ctx.path, expires, signature)
  ) {
    ctx.status = 403;
    ctx.body = 'Forbidden';
    return;
  }
  const file = path.join(privateDirectory, name);
  const stats = await stat(file).catch(() => undefined);
  if (stats?.isFile() !== true) {
    ctx.status = 404;
    ctx.body = 'Not Found';
    return;
  }
  ctx.status = 200;
  ctx.set('Cache-Control', 'private, no-store');
  ctx.type = path.extname(name);
  ctx.length = stats.size;
  if (ctx.method === 'GET') ctx.body = createReadStream(file);
};

export default privateFiles;
