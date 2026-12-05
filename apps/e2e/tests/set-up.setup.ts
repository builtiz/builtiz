import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

export const PERSON = { email: 'first-person@example.com', password: 'e2e-password-not-secret' };

/**
 * The first account on a new copy, made as its owner makes it: the set-up screen asks for the code the API wrote to
 * its log (scripts/run.mjs reads it), then the account is created and signed in. The cookie is saved for the tests.
 */
test('create the first account with the set-up code', async ({ page }) => {
  const code = process.env.E2E_SETUP_CODE;
  if (!code) throw new Error('E2E_SETUP_CODE is not set: run the tests with `pnpm --filter @builtiz/e2e e2e`.');

  // Signed out, the app sends the browser to sign-in before any of its code is sent.
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in/);
  await page.goto('/set-up');
  await expect(page.getByRole('heading', { name: 'Set up Builtiz' })).toBeVisible();
  await page.getByLabel('Set-up code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'Create the first account' })).toBeVisible();
  await page.getByLabel('Email').fill(PERSON.email);
  await page.getByLabel('Password', { exact: true }).fill(PERSON.password);
  await page.getByRole('button', { name: 'Create account' }).click();

  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  mkdirSync('.auth', { recursive: true });
  await page.context().storageState({ path: '.auth/person.json' });
});
