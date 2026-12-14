import { defineConfig, devices } from '@playwright/test';
import { E2E } from './ports.mjs';

/**
 * Browser tests against a production build of the web app and the API (scripts/run.mjs starts both; run them with
 * `pnpm --filter @builtiz/e2e e2e`). `set-up` creates the first account through the set-up screen and saves its
 * cookie; every other test starts signed in as that person.
 *
 * `E2E_CHROMIUM` points at a Chromium already on the machine (Playwright's own is installed in CI).
 */
export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  // One person, one database: the tests run one after another.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: E2E.appUrl,
    trace: 'off',
    launchOptions: {
      executablePath: process.env.E2E_CHROMIUM || undefined,
      // As a person's browser: PostHog drops events from one that says it is automated, which would make the checks
      // that nothing reaches PostHog pass without proving anything. builtiz.com, the public pages' host, answers from
      // the web app on this machine.
      args: ['--disable-blink-features=AutomationControlled', `--host-resolver-rules=MAP ${E2E.siteHost} 127.0.0.1:${E2E.webPort}`],
    },
  },
  projects: [
    { name: 'set-up', testMatch: /set-up\.setup\.ts/ },
    { name: 'signed-in', testMatch: /\.spec\.ts/, dependencies: ['set-up'], use: { storageState: '.auth/person.json' } },
    // With plans on (`*.billing.ts`): scripts/run.mjs starts the API again with the first account on Free, then runs
    // these alone. The account and its cookie are the ones `set-up` made in the same run.
    ...(process.env.E2E_BILLING === '1' ? [{ name: 'billing', testMatch: /\.billing\.ts/, use: { storageState: '.auth/person.json' } }] : []),
    // The public pages' pictures of the app, retaken only when asked (`pnpm --filter @builtiz/e2e captures`).
    ...(process.env.E2E_CAPTURES === '1' ? [{ name: 'captures', testMatch: /\.capture\.ts/, dependencies: ['set-up'], use: { storageState: '.auth/person.json' } }] : []),
  ],
});
