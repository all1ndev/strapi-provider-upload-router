import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'test-provider-fs',
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
