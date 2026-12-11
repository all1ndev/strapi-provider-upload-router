import path from 'node:path';

import type { Core } from '@strapi/strapi';

// The playground only runs on SQLite. (Strapi's generated file also had mysql/postgres branches,
// which don't pass the repo's exactOptionalPropertyTypes.)
const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Database => ({
  connection: {
    client: 'sqlite',
    connection: {
      filename: path.join(process.cwd(), env('DATABASE_FILENAME', '.tmp/data.db')),
    },
    useNullAsDefault: true,
  },
});

export default config;
