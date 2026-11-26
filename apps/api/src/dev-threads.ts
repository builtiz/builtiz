/**
 * A stand-in Threads for local demos. A stub from the shared base: the pull request that connects Threads writes it here
 * (`packages/connectors/src/testing/threads-stand-in.ts`), on port 4660 by default (THREADS_DEV_PORT), and points the
 * API and the worker at it with THREADS_DEV_URL.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in Threads is for local demos only.');
console.log('Threads is not built yet, so it has no stand-in. Nothing was started.');
process.exit(2);
