import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [375, 1280]) {
  test(`find channels that accept photos and compare plans at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl + '/networks');
    const catalog = page.getByRole('region', { name: 'Find your networks' });
    await page.getByRole('link', { name: 'Find my network' }).click();
    await expect(catalog.getByLabel('Account type')).toBeInViewport();
    await catalog.getByLabel('Account type').selectOption('community');
    await catalog.getByLabel('Post format').selectOption('photo');
    await catalog.getByLabel('Builtiz plan').selectOption('free');
    const free = catalog.getByRole('region', { name: 'Included on Free' });
    await expect(free.getByRole('link')).toHaveCount(2);
    await expect(free.locator('a[href="/networks/discord"]')).toBeVisible();
    await expect(free.locator('a[href="/networks/telegram"]')).toBeVisible();
    await catalog.getByLabel('Builtiz plan').selectOption('paid');
    await expect(catalog.getByText('No networks match these choices')).toBeVisible();
    await catalog.getByRole('button', { name: 'Show all networks' }).click();
    await expect(free.locator('a[href="/networks/bluesky"]')).toBeVisible();
    await expect(catalog.getByRole('region', { name: 'Paid plan required' }).locator('a[href="/networks/x"]')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Builtiz test accounts only' }).locator('a[href="/networks/instagram"]')).toBeVisible();
    await catalog.getByLabel('Post format').selectOption('video');
    await catalog.getByRole('link', { name: 'See network previews' }).click();
    await expect(page.getByRole('region', { name: 'Builtiz test accounts only' })).toBeInViewport();
  });
}

test('show all setup and preview links before hydration', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(E2E.siteUrl + '/networks');
    await expect(page.getByLabel('Account type')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Included on Free' }).getByRole('link')).toHaveCount(5);
    await expect(page.getByRole('region', { name: 'Paid plan required' }).locator('a[href="/networks/x"]')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Builtiz test accounts only' }).getByRole('link')).toHaveCount(2);
  } finally {
    await context.close();
  }
});
