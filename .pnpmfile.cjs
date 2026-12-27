// @branded-types/* are declaration-only packages, but each declares a `typescript` peer. Here
// `typescript` is TypeScript 6 (for typescript-eslint) and Strapi brings its own 5.9.3, so pnpm
// would install one copy of each per TypeScript, and two copies of @branded-types/builtins have
// incompatible brands. Without the peer there is one copy, checked by TypeScript 7 (`tsc`).
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name?.startsWith('@branded-types/') && pkg.peerDependencies?.typescript) {
        delete pkg.peerDependencies.typescript;
      }
      return pkg;
    },
  },
};
