import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

test.use({ storageState: { cookies: [], origins: [] } });

test('the bare checkout address explains how to check a payment without opening Paddle', async ({ page }) => {
  let calls = 0;
  await page.route('https://*.paddle.com/**', (route) => {
    calls += 1;
    return route.abort();
  });
  await page.goto('/pay');
  await expect(page.getByText('New payments are currently unavailable.')).toBeVisible();
  const about = page.getByRole('navigation', { name: 'About Builtiz' });
  for (const label of ['Pricing', 'Terms', 'Privacy', 'Refunds', 'Support']) {
    const link = about.getByRole('link', { name: label });
    await expect(link).toHaveAttribute('href', E2E.siteUrl + '/' + label.toLowerCase());
    await expect(link).toHaveAttribute('rel', /noreferrer/);
  }
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(about).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  const plan = page.getByRole('link', { name: 'Check my plan' });
  await expect(plan).toHaveAttribute('href', '/settings/plan');
  await expect(plan).toHaveAttribute('referrerpolicy', 'no-referrer');
  await plan.focus();
  await plan.press('Enter');
  await expect(page).toHaveURL(/\/sign-in\?/);
  expect(calls).toBe(0);
});
