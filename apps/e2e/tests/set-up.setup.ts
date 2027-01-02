import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PERSON } from './person.ts';
import { E2E } from '../ports.mjs';

test('the app root explains Builtiz and links to its public pages before sign-in', async ({ page }) => {
  const response = await page.request.get('/', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('schedule posts across your social accounts');
  expect(response.headers()['cache-control']).toContain('no-store');

  await page.goto('/');
  await expect(page).toHaveURL(url => url.pathname === '/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Write once, shaped for each network.');
  await expect(page.getByText('Builtiz is not open to new accounts yet.', { exact: true })).toBeVisible();
  const signIn = page.getByRole('link', { name: 'Sign in', exact: true });
  await expect(signIn).toHaveAccessibleDescription('Builtiz is not open to new accounts yet. Existing accounts can still sign in.');
  await expect(page.getByRole('link', { name: 'Explore Builtiz' })).toHaveAttribute('href', E2E.siteUrl);
  for (const label of ['Pricing', 'Terms', 'Privacy', 'Refunds']) {
    await expect(page.getByRole('link', { name: label })).toHaveAttribute('href', `${E2E.siteUrl}/${label.toLowerCase()}`);
  }
  const supportLink = page.getByRole('link', { name: 'Support' });
  await expect(supportLink).toHaveAttribute('href', `${E2E.siteUrl}/support`);
  const [support] = await Promise.all([page.context().waitForEvent('page'), supportLink.click()]);
  await expect(support).toHaveURL(`${E2E.siteUrl}/support`);
  await expect(support.getByRole('heading', { level: 1, name: 'Support' })).toBeVisible();
  await expect(support.getByRole('main').getByRole('link', { name: 'hello@builtiz.com' })).toHaveAttribute('href', 'mailto:hello@builtiz.com');
  await support.close();

  await signIn.click();
  await expect(page).toHaveURL(url => url.pathname === '/sign-in');
});

for (const width of [375, 1280]) {
  test(`a password reset offers private recovery steps and returns to sign-in at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const resetRequests: string[] = [];
    await page.route('**/api/sign-in-options', (route) => route.fulfill({ json: { signUps: 'closed', networks: ['google'], email: true } }));
    await page.route('**/api/auth/request-password-reset', (route) => {
      resetRequests.push(route.request().postDataJSON().email);
      return route.fulfill({ json: { ok: true } });
    });

    await page.goto('/forgot-password?next=%2Fcalendar');
    const email = page.getByRole('textbox', { name: 'Email' });
    const entered = 'reader@example.com';
    await email.fill(entered);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    const result = page.getByRole('status').filter({ hasText: 'has a Builtiz account' });
    await expect(result).toContainText(`If ${entered} has a Builtiz account, look for a password reset link.`);
    await expect(result).toBeFocused();
    await expect(page.getByText(/Check your spam folder and wait a few minutes/)).toBeVisible();
    await expect(page.getByText(/If you usually sign in with another service/)).toBeVisible();
    const support = page.getByRole('link', { name: 'Contact support' });
    await expect(support).toHaveAttribute('href', 'mailto:hello@builtiz.com');
    const back = page.getByRole('link', { name: 'Back to sign in' });
    await expect(back).toHaveAttribute('href', '/sign-in?next=%2Fcalendar');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(resetRequests).toEqual([entered]);

    await page.keyboard.press('Tab');
    const resend = page.getByRole('button', { name: 'Change email or try again' });
    await expect(resend).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(email).toHaveValue(entered);
    await expect(email).toBeFocused();
    expect(resetRequests).toEqual([entered]);

    // The request does not expose whether either address has an account. A person can correct the address and try again.
    const corrected = 'different@example.com';
    await email.fill(corrected);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(result).toContainText(`If ${corrected} has a Builtiz account, look for a password reset link.`);
    expect(resetRequests).toEqual([entered, corrected]);
    await back.click();
    await expect(page).toHaveURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === '/calendar');
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  });
}

test('an assistant review link keeps its draft when sign-in is needed', async ({ page }) => {
  const path = '/approvals?draft=01234567-89ab-4cde-8012-3456789abcde';
  await page.goto(path);
  await expect(page).toHaveURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === path);
});

test('signed-out recovery links preserve the selected Write view through sign-in', async ({ page }) => {
  for (const view of ['failed', 'scheduled', 'posted']) {
    const path = `/?view=${view}`;
    await page.goto(path);
    await expect(page).toHaveURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === path);
  }
});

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

// The real API of this copy, which has no email: Create account without the code makes nobody, and the screen says so.
test('a copy without email also offers a fresh set-up code when required', async ({ page }) => {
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

  await page.goto('/calendar');
  await expect(page).toHaveURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === '/calendar');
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
