// The sign-in library brings Kysely with it, and Drizzle lists Kysely as an optional companion.
// Left alone, pnpm then installs Drizzle twice (once beside Kysely, once without), and the two
// copies' types do not mix. Builtiz never uses Drizzle with Kysely, so that link is removed
// and every package shares one Drizzle.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'drizzle-orm') {
        delete pkg.peerDependencies?.kysely;
        delete pkg.peerDependenciesMeta?.kysely;
      }
      return pkg;
    },
  },
};
