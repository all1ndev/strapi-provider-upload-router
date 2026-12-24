import { ensureFolder } from '@all1ndev/strapi-provider-upload-router';
import type { Core } from '@strapi/strapi';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Puts every new upload by a signed-in Users & Permissions user into their own folder,
 * `/users/<id>`, creating it the first time, whatever `folder` the client sent: Strapi doesn't
 * check that a folder belongs to the uploader. src/index.ts attaches it to the upload plugin's
 * `POST /api/upload` route, where it runs after authentication. Uploads with an API token or
 * through the Public role have no user and are left alone, as are replacements (`?id=`).
 */
const ownUploadFolder: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    const state: unknown = ctx.state;
    const auth = isRecord(state) ? state['auth'] : undefined;
    const strategy = isRecord(auth) && isRecord(auth['strategy']) ? auth['strategy']['name'] : '';
    const user = isRecord(state) ? state['user'] : undefined;
    const query = ctx.query as Record<string, unknown>;
    if (strategy === 'users-permissions' && isRecord(user) && query['id'] === undefined) {
      const { id } = await ensureFolder(strapi, `/users/${String(user['id'])}`);
      const body: unknown = ctx.request.body;
      ctx.request.body = { ...(isRecord(body) ? body : {}), folder: String(id) };
    }
    await next();
  };

export default ownUploadFolder;
