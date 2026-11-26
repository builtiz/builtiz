/**
 * A stand-in Mastodon for local demos. A stub from the shared base: the pull request that connects Mastodon writes it here
 * (`packages/connectors/src/testing/mastodon-stand-in.ts`), on port 4650 by default (MASTODON_DEV_PORT), and points the
 * API and the worker at it with MASTODON_DEV_URL.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in Mastodon is for local demos only.');
console.log('Mastodon is not built yet, so it has no stand-in. Nothing was started.');
process.exit(2);
