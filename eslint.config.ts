import { createConfig } from 'eslint-config';

export default createConfig({
  tsconfigRootDir: import.meta.dirname,
  ignores: ['apps/playground/**', 'coverage/**'],
});
