import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

test('the delivery example shows a channel check without resending a post', async ({ browser }) => {
  // The disclosure is native HTML. Verify it works by keyboard on a narrow screen before hydration.
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 740 } });
  try {
    const page = await context.newPage();
    await page.goto(E2E.siteUrl);

    const example = page.getByRole('figure', { name: 'Sample delivery results' });
    const linkedin = example.getByRole('listitem').filter({ hasText: 'LinkedIn' });
    const discord = example.getByRole('listitem').filter({ hasText: 'Discord #crew' });
    const channel = discord.getByText('Sample Discord #crew', { exact: true });
    const check = discord.getByText('Check the sample Discord channel');
    await expect(linkedin.getByText('Posted', { exact: true })).toBeVisible();
    await expect(discord.getByText('Needs you')).toBeVisible();
    await expect(channel).toBeHidden();

    await check.focus();
    await page.keyboard.press('Enter');
    await expect(channel).toBeVisible();
    await expect(discord.getByText(/Bring the spare badges/)).toBeVisible();
    await expect(discord.getByText(/no need to send it again/)).toBeVisible();
    await expect(example.getByRole('link')).toHaveCount(0);
    await expect(linkedin.getByText('Posted', { exact: true })).toBeVisible();
    expect(await example.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(320);
    await expect(page).toHaveURL(new URL(E2E.siteUrl).href);

    await page.keyboard.press('Space');
    await expect(channel).toBeHidden();
    await expect(check).toBeFocused();
  } finally {
    await context.close();
  }
});
