import { ensureFolder, setApiUploadFolder } from '@all1ndev/strapi-provider-upload-router';
import type { Core } from '@strapi/strapi';

export default {
  register({ strapi }: { strapi: Core.Strapi }): void {
    // The upload router is configured in config/plugins.ts. Here, end users' uploads are put into
    // their own folder (src/middlewares/own-upload-folder.ts), which inUserFolder() then matches.
    const routers = strapi.plugin('upload').routes;
    const contentApi = Array.isArray(routers) ? undefined : routers['content-api'];
    const route = contentApi?.routes.find(
      (candidate) => candidate.method === 'POST' && candidate.path === '/',
    );
    if (route === undefined)
      throw new Error("Strapi's upload plugin has no POST /api/upload route.");
    route.config = {
      ...route.config,
      middlewares: [...(route.config?.middlewares ?? []), 'global::own-upload-folder'],
    };
  },
  async bootstrap({ strapi }: { strapi: Core.Strapi }): Promise<void> {
    // config/plugins.ts routes inFolder('/private/**') to the private route: create the folder on
    // a fresh install, so uploads into folders work before anyone creates it in the admin.
    await ensureFolder(strapi, '/private');
    // Content API uploads that name no folder go to /api-uploads instead of Strapi's "API Uploads"
    // (scripts/e2e.mts checks it). It's outside /private, so they stay on the public route.
    await setApiUploadFolder(strapi, '/api-uploads');
    // Each end user's own folder, as soon as they sign up: their first uploads then find it, rather
    // than racing to create it in the upload middleware (src/middlewares/own-upload-folder.ts,
    // which still creates it for users who signed up before this hook).
    strapi.db.lifecycles.subscribe({
      models: ['plugin::users-permissions.user'],
      async afterCreate(event) {
        const result: unknown = event.result;
        const id: unknown =
          typeof result === 'object' && result !== null ? Reflect.get(result, 'id') : null;
        if (typeof id !== 'number') return;
        try {
          await ensureFolder(strapi, `/users/${String(id)}`);
        } catch (error) {
          // Signing up must not fail over the folder: the upload middleware creates it later.
          strapi.log.warn(`could not create the folder of user ${String(id)}: ${String(error)}`);
        }
      },
    });
  },
};
