/**
 * The Mastodon live check: runs the Mastodon connector against a real account, the way the worker uses it, and says what
 * real Mastodon answers. A stub from the shared base: the pull request that connects Mastodon writes it here, and its
 * script is already in package.json (`pnpm --filter @builtiz/api run mastodon-live-check`).
 */
console.log('Mastodon is not built yet, so there is nothing to check. Nothing was posted.');
process.exit(2);
