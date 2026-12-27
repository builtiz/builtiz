import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [1280, 375]) {
  test(`pricing estimates the selected accounts and both X allowances at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.context().clearCookies();
    await page.goto(`${E2E.siteUrl}/pricing`);

    const trigger = page.getByText('Check which plan fits your posting', { exact: true });
    const calculator = page.locator('details').filter({ has: trigger });
    const updates = calculator.getByRole('spinbutton', { name: 'Updates per month' });
    const linkedin = calculator.getByRole('spinbutton', { name: /^LinkedIn/ });
    const discord = calculator.getByRole('spinbutton', { name: 'Discord', exact: true });
    const x = calculator.getByRole('spinbutton', { name: /^X\s*Paid plans$/ });
    const xLinks = calculator.getByRole('spinbutton', { name: 'X posts with links or images' });
    const result = calculator.getByRole('status');

    await expect(trigger).toBeVisible();
    await expect(updates).toBeHidden();
    await trigger.press('Enter');
    await expect(updates).toBeVisible();
    await expect(result).toContainText('Free fits this estimate');
    await expect(result).toContainText('8 posts outside X per month.');
    await expect(result).toContainText('Builtiz is not open to new accounts yet.');
    await expect(xLinks).toBeHidden();

    await updates.fill('7');
    await expect(result).toContainText('14 posts outside X per month.');
    await expect(result).toContainText('Free fits this estimate');
    await updates.fill('8');
    await expect(result).toContainText('16 posts outside X per month.');
    await expect(result).toContainText('Builder fits this estimate');
    await expect(result).toContainText('$29 billed monthly or $290 billed once a year.');
    await expect(result).toContainText('Paid plans aren’t available yet.');
    await expect(page.getByRole('link', { name: /Choose (Builder|Pro)/ })).toHaveCount(0);
    await expect(linkedin).toHaveValue('1');
    await expect(discord).toHaveValue('1');
    await linkedin.fill('2');
    await expect(result).toContainText('Enter 0 or 1 for your LinkedIn profile.');
    await linkedin.fill('1');

    await x.fill('2');
    await updates.fill('70');
    await xLinks.fill('25');
    await expect(result).toContainText('140 on X, including 25 with links or images.');
    await expect(result).toContainText('Each X draft can go to one X account.');
    await expect(result).toContainText('This estimate assumes different posts for each X account.');
    await expect(result).toContainText('Builder fits this estimate');
    await xLinks.fill('26');
    await expect(result).toContainText('Pro fits this estimate');
    await expect(result).toContainText('X posts with links or images (26 of 25 a month)');
    await expect(result).toContainText('$49 billed monthly or $490 billed once a year.');
    await expect(result).toContainText('Paid plans aren’t available yet.');

    await updates.fill('76');
    await expect(x).toHaveValue('2');
    await expect(xLinks).toHaveValue('26');
    await xLinks.fill('25');
    await expect(result).toContainText('152 on X, including 25 with links or images.');
    await expect(result).toContainText('Pro fits this estimate');
    await expect(result).toContainText('X posts (152 of 150 a month)');

    await updates.fill('151');
    await expect(result).toContainText('No plan fits this estimate');
    await expect(result).toContainText('X posts (302 of 300 a month)');
    await expect(result).toContainText('Try fewer accounts or posts to see what fits.');
    expect(await calculator.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test.describe('Pricing with JavaScript disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('keeps the comparison available without an inactive calculator', async ({ page }) => {
    await page.goto(`${E2E.siteUrl}/pricing`);
    await expect(page.getByRole('table', { name: 'What each plan costs and includes' })).toBeVisible();
    await expect(page.getByText('Check which plan fits your posting', { exact: true })).toBeHidden();
  });
});
