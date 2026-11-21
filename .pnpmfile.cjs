// The sign-in library (Better Auth) lists many optional companions: web frameworks, other databases, test runners.
// pnpm links every one that exists anywhere in this workspace, so left alone:
// - the API's image would carry Next.js, React and the test runner (about 600 MB more), and
// - Drizzle would be installed twice (once beside Kysely, once without), and the two copies' types do not mix.
// Builtiz uses Better Auth with Drizzle on Postgres and nothing else, so the other links are removed.
const KEPT_BY_SIGN_IN = new Set(['drizzle-orm', 'pg']);

module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'drizzle-orm') {
        delete pkg.peerDependencies?.kysely;
        delete pkg.peerDependenciesMeta?.kysely;
      }
      if (pkg.name === 'better-auth') {
        for (const name of Object.keys(pkg.peerDependenciesMeta ?? {})) {
          if (pkg.peerDependenciesMeta[name]?.optional && !KEPT_BY_SIGN_IN.has(name)) {
            delete pkg.peerDependencies?.[name];
            delete pkg.peerDependenciesMeta[name];
          }
        }
      }
      return pkg;
    },
  },
};
