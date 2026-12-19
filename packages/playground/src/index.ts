import { ensureFolder } from '@all1ndev/strapi-provider-upload-router';
import type { Core } from '@strapi/strapi';

export default {
  register(): void {
    // Nothing to register: the upload router is configured in config/plugins.ts.
  },
  async bootstrap({ strapi }: { strapi: Core.Strapi }): Promise<void> {
    // config/plugins.ts routes inFolder('/private/**') to the private route: create the folder on
    // a fresh install, so uploads into folders work before anyone creates it in the admin.
    await ensureFolder(strapi, '/private');
  },
};
