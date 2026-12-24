import { ensureFolder } from '@all1ndev/strapi-provider-upload-router';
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
  },
};
