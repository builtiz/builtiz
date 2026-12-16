import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PERSON } from './person.ts';

// Model a copy that sends email. Leave the real first account for the no-mail setup below.
test('only a missing set-up code sends the installer back for another code', async ({ page }) => {
  await page.route('**/api/sign-in-options', (route) => route.fulfill({ json: { signUps: 'set_up', networks: [], email: true } }));
  await page.route('**/api/auth/sign-up/start', (route) =>
    route.request().postDataJSON().email === "o'brien@builtiz.test"
      ? route.fulfill({ status: 400, json: { message: 'Unsupported email' } })
      : route.fulfill({ status: 403, json: { code: 'needs_setup_code' } }),
  );
  await page.goto('/create-account?next=%2Fdrafts');
  const submit = page.getByRole('button', { name: 'Continue with email' });
  const problem = page.locator('form').getByRole('alert');
  const retry = page.getByRole('link', { name: 'Enter the set-up code' });
  await page.getByLabel('Email').fill("o'brien@builtiz.test");
  await submit.click();
  await expect(problem).toContainText('letters a to z');
  await expect(retry).toHaveCount(0);

  await page.getByLabel('Email').fill(PERSON.email);
  await submit.click();
  await expect(problem).toContainText('The set-up code has run out');
  await expect(retry).toHaveAttribute('href', '/set-up?next=%2Fdrafts');
});

test('a copy without email also offers a fresh set-up code when required', async ({ page }) => {
  await page.route('**/api/sign-in-options', (route) => route.fulfill({ json: { signUps: 'set_up', networks: [], email: false } }));
  await page.route('**/api/auth/sign-up/email', (route) => route.fulfill({ status: 403, json: { code: 'needs_setup_code' } }));
  await page.goto('/create-account?next=%2Fdrafts');
  await page.getByLabel('Email').fill(PERSON.email);
  await page.getByLabel('Password', { exact: true }).fill(PERSON.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('form').getByRole('alert')).toContainText('The set-up code has run out');
  await expect(page.getByRole('link', { name: 'Enter the set-up code' })).toHaveAttribute('href', '/set-up?next=%2Fdrafts');
});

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
