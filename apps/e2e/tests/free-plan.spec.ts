import { expect, test } from './traffic.ts';
import { E2E } from '../ports.mjs';

test('shows the current Free limits without offering a purchase', async ({ page }) => {
  let planReads = 0;
  let paymentRequests = 0;
  await page.route((url) => url.origin === E2E.appUrl && /^\/api\/plan(?:\/|$)/.test(url.pathname), (route) => {
    if (new URL(route.request().url()).pathname === '/api/plan' && route.request().method() === 'GET') {
      planReads++;
      return route.fulfill({ json: { plan: 'free', checkoutAvailable: false } });
    }
    paymentRequests++;
    return route.abort();
  });
  await page.route((url) => url.hostname === 'paddle.com' || url.hostname.endsWith('.paddle.com'), (route) => {
    paymentRequests++;
    return route.abort();
  });

  await page.goto('/settings');
  const planLink = page.getByRole('link', { name: 'Plan & billing' });
  await expect(planLink).toHaveAttribute('href', '/settings/plan');
  await planLink.click();

  const plan = page.getByRole('region', { name: 'Your Free plan' });
  await expect(plan.getByRole('heading', { name: 'Your Free plan' })).toBeVisible();
  await expect(plan).toContainText(/15 posts (?:a|per) month/i);
  await expect(plan).toContainText(/one account per supported network/i);
  await expect(plan).toContainText(/\bX\b/i);

  // A bookmarked upgrade choice still displays the current read-only plan.
  await page.goto('/settings/plan?plan=pro&interval=year');
  await expect(plan).toBeVisible();
  await expect(plan.getByRole('button', { name: /checkout|pay|upgrade/i })).toHaveCount(0);
  await expect(plan.getByRole('link', { name: /checkout|pay|upgrade|paddle/i })).toHaveCount(0);
  await expect(plan.getByRole('radio')).toHaveCount(0);
  await expect(plan.getByRole('link', { name: 'Back to Write' })).toHaveAttribute('href', '/');
  expect(planReads).toBeGreaterThanOrEqual(3);
  expect(paymentRequests).toBe(0);
});
