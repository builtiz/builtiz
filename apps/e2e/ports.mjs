/**
 * The browser tests' own database, ports and made-up keys, shared by scripts/run.mjs and the tests. Nothing here is a
 * secret: the PostHog key and the Sentry address are fakes the tests catch in the browser, so no request reaches
 * either service.
 */
export const E2E = Object.freeze({
  /** The only database scripts/run.mjs will drop and create. */
  database: 'builtiz_e2e',
  apiPort: 3100,
  webPort: 3101,
  /** The stand-in for file storage (scripts/storage-stand-in.mjs): images are uploaded and read here, in memory. */
  storagePort: 3102,
  storageUrl: 'http://127.0.0.1:3102',
  apiUrl: 'http://localhost:3100',
  appUrl: 'http://localhost:3101',
  /** Served by the web app too: Chromium maps this name to the web app's port (playwright.config.ts). */
  siteHost: 'builtiz.com',
  siteUrl: 'http://builtiz.com',
  posthogKey: 'phc_e2eFakeKeyNotForUse',
  /** Nothing listens here: the tests answer Sentry's requests in the browser. */
  sentryHost: '127.0.0.1:3109',
  sentryDsn: 'http://public@127.0.0.1:3109/1',
});
