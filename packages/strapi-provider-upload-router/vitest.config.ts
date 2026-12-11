import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'strapi-provider-upload-router',
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
