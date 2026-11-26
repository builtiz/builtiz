/**
 * A stand-in X for local demos. A stub from the shared base: the pull request that connects X writes it here
 * (`packages/connectors/src/testing/x-stand-in.ts`), on port 4640 by default (X_DEV_PORT), and points the
 * API and the worker at it with X_DEV_URL.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in X is for local demos only.');
console.log('X is not built yet, so it has no stand-in. Nothing was started.');
process.exit(2);
