// TypeScript older than 5.0 resolves this package's types to this empty file instead of dist/
// (see the "types@<5.0" export condition and "typesVersions" in package.json), because the real
// declarations use TypeScript 5.0 syntax that older versions can't parse. Upgrade TypeScript to
// 5.0 or newer to get the types.
export {};
