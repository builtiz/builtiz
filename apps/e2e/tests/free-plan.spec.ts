import { expect, test } from './traffic.ts';
import { E2E } from '../ports.mjs';

test('shows the current Free limits without offering a purchase', async ({ page }) => {
  let releaseUsage!: () => void;
  const usageReady = new Promise<void>(resolve => { releaseUsage = resolve; });
  let planReads = 0;
  let paymentRequests = 0;
  await page.route((url) => url.origin === E2E.appUrl && /^\/api\/plan(?:\/|$)/.test(url.pathname), async (route) => {
    if (new URL(route.request().url()).pathname === '/api/plan' && route.request().method() === 'GET') {
      planReads++;
      return route.fulfill({ json: { plan: 'free', checkoutAvailable: false } });
    }
    if (new URL(route.request().url()).pathname === '/api/plan/usage' && route.request().method() === 'GET') {
      await usageReady;
      return route.fulfill({ json: { usage: { plan: 'free', startsAt: new Date(Date.now() - 86400000).toISOString(),
        resetsAt: new Date(Date.now() + 86400000).toISOString(), other: { used: 6, limit: 15 },
        x: { used: 0, limit: 0 }, xLinks: { used: 0, limit: 0 } } } });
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

  // Keep the label legible through the transition from loading to interactive.
  const refresh = plan.getByRole('region', { name: 'Your monthly usage' }).getByRole('button', { name: 'Refresh' });
  try {
    await expect(refresh).toBeDisabled();
    await expect(refresh).toHaveCSS('opacity', '1');
  } finally {
    releaseUsage();
  }
  await expect(refresh).toBeEnabled();
  await expect(plan.getByText('Posts outside X', { exact: true })).toBeVisible();
  await expect(plan.getByText('Your monthly usage')).toBeVisible();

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
