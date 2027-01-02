import { expect, test } from './traffic.ts';
import { PERSON } from './person.ts';

test.use({ storageState: { cookies: [], origins: [] } });

// The test app sends no mail. Only the link and email options below are fixtures.
for (const [code, title] of [
  ['no_session', 'Your account is made'],
  ['lost', 'Check your account'],
  ['account_exists', 'You already have an account'],
  ['sign_ups_closed', 'Registration is closed'],
] as const) {
  test('public email link offers sign-in instead of another signup after ' + code, async ({ page, traffic }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.route('**/api/sign-in-options', route => route.fulfill({ json: { signUps: 'open', networks: [], email: true } }));
    await page.route('**/api/auth/sign-up/peek', route => route.fulfill({ json: { email: PERSON.email } }));
    await page.route('**/api/auth/sign-up/finish', route => {
      if (code === 'lost') return route.abort();
      if (code === 'no_session') return route.fulfill({ json: { ok: true } });
      return route.fulfill({ status: 403, json: { code } });
    });
    await page.goto('/choose-password?token=sample-link');
    await page.locator('[name=password]').fill(PERSON.password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.locator('[name=password]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reload this page' })).toHaveCount(code === 'lost' ? 1 : 0);
    const next = page.getByRole('link', { name: 'Sign in', exact: true });
    await expect(next).toBeFocused();
    await expect(next).toHaveAttribute('href', '/sign-in');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await next.click();
    await expect(page).toHaveURL(url => url.pathname === '/sign-in' && !url.search);
    expect(traffic.sent.filter(request => request.url.endsWith('/api/auth/sign-up/finish'))).toHaveLength(1);
  });
}

test('a different account signing in on another tab cannot finish the invitation', async ({ page, context, traffic }) => {
  await page.route('**/api/auth/sign-up/peek', route => route.fulfill({ json: { email: 'another@example.test' } }));
  await page.goto('/choose-password?token=private.sample-link');
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  const other = await context.newPage();
  await other.goto('/sign-in');
  await other.locator('[name=email]').fill(PERSON.email);
  await other.locator('[name=password]').fill(PERSON.password);
  await other.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(other).toHaveURL(url => url.pathname === '/');
  await expect(page.getByRole('heading', { name: 'This link is for another account' })).toBeVisible();
  await expect(page.locator('[name=password]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Go to Builtiz' })).toHaveAttribute('href', '/');
  expect(traffic.sent.some(request => request.url.endsWith('/api/auth/sign-up/finish'))).toBe(false);
});

test('a public link waits for an account check before offering a password', async ({ page, traffic }) => {
  await page.route('**/api/sign-in-options', route => route.fulfill({ json: { signUps: 'open', networks: [], email: true } }));
  await page.route('**/api/auth/sign-up/peek', route => route.fulfill({ json: { email: PERSON.email } }));
  await page.route('**/api/me', route => route.fulfill({ status: 503, body: '' }));
  await page.goto('/choose-password?token=sample-link');
  const reload = page.getByRole('button', { name: 'Reload this page' });
  await expect(reload).toBeVisible();
  await expect(page.locator('[name=password]')).toHaveCount(0);
  await page.unroute('**/api/me');
  await reload.click();
  await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  expect(traffic.sent.some(request => request.url.endsWith('/api/auth/sign-up/finish'))).toBe(false);
});
