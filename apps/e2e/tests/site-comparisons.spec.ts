import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [375, 1280]) {
  test(`compare plans and try the example at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(`${E2E.siteUrl}/compare`);
    const choices = page.getByRole('navigation', { name: 'Compare schedulers' });
    const filter = page.getByRole('checkbox', { name: 'Differences only' });
    const feature = (name: string) => page.locator('#features tbody').filter({ hasText: name });
    await expect(feature('AI assistant connections')).toBeVisible();
    await filter.press('Space');
    await expect(feature('AI assistant connections')).toBeHidden();
    await expect(feature('Discord')).toBeVisible();
    await filter.uncheck();
    await expect(feature('AI assistant connections')).toBeVisible();

    await choices.getByRole('link', { name: 'vs Postiz' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Builtiz vs Postiz');
    await filter.check();
    await expect(feature('Discord')).toBeHidden();
    await expect(feature('Instagram Business')).toBeVisible();
    await choices.getByRole('link', { name: 'vs Buffer' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Builtiz vs Buffer');
    await expect(feature('Discord')).toBeVisible();
    await page.getByRole('link', { name: 'Check this plan' }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/pricing?first=linkedin&second=discord#plan-fit`);
    await expect(page.getByText(/4 updates × 2 accounts = 8 posts/)).toBeVisible();
  });
}
