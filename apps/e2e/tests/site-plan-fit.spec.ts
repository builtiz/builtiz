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
    const table = page.getByRole('table', { name: 'What each plan costs and includes' });

    await expect(trigger).toBeVisible();
    await expect(updates).toBeHidden();
    await trigger.press('Enter');
    await expect(updates).toBeVisible();
    await expect(result).toContainText('Free fits this estimate');
    await expect(result).toContainText('8 posts outside X per month.');
    await expect(result).toContainText('Builtiz is not open to new accounts yet.');
    await expect(xLinks).toBeHidden();
    await expect(x).toBeHidden();
    await expect(result).toContainText('4 updates × 2 accounts = 8 posts outside X per month.');
    await expect(result).toContainText('Free covers 7 complete updates a month to these 2 accounts.');
    await expect(table.getByRole('columnheader', { name: /^Free/ })).toContainText('Your estimate');
    const resultTop = await result.evaluate((element) => element.getBoundingClientRect().top);
    if (width === 375) expect(resultTop).toBeLessThan(await updates.evaluate((element) => element.getBoundingClientRect().top));

    await updates.fill('7');
    await expect(result).toContainText('14 posts outside X per month.');
    await expect(result).toContainText('Free fits this estimate');
    await updates.fill('8');
    await expect(result).toContainText('16 posts outside X per month.');
    await expect(result).toContainText('Builder fits this estimate');
    await expect(result).toContainText('$29');
    await expect(result).toContainText('billed monthly');
    await expect(table.getByRole('columnheader', { name: /^Builder/ })).toContainText('Your estimate');
    await calculator.getByRole('button', { name: 'Show yearly price' }).click();
    await expect(page.getByRole('radio', { name: /^Yearly/ })).toBeChecked();
    await expect(result).toContainText('$290');
    await expect(result).toContainText('billed once a year');
    await calculator.getByRole('button', { name: 'Show monthly price' }).click();
    await expect(page.getByRole('radio', { name: 'Monthly' })).toBeChecked();
    await expect(result).toContainText('Paid plans aren’t available yet.');
    await expect(page.getByRole('link', { name: /Choose (Builder|Pro)/ })).toHaveCount(0);
    await expect(linkedin).toHaveValue('1');
    await expect(discord).toHaveValue('1');
    await linkedin.fill('2');
    await expect(result).toContainText('Enter 0 or 1 for your LinkedIn profile.');
    await linkedin.fill('1');

    await calculator.getByRole('button', { name: 'Add another network' }).click();
    await expect(x).toBeVisible();
    await x.fill('2');
    await expect(x).toHaveValue('2');
    await updates.fill('70');
    await calculator.getByRole('button', { name: 'Hide unused networks' }).click();
    await expect(x).toBeVisible();
    await expect(xLinks).toBeVisible();
    await xLinks.fill('25');
    await expect(result).toContainText('140 on X, including 25 with links or images.');
    await expect(result).toContainText('Each X draft can go to one X account.');
    await expect(result).toContainText('This estimate assumes different posts for each X account.');
    await expect(result).toContainText('Builder fits this estimate');
    await xLinks.fill('26');
    await expect(result).toContainText('Pro fits this estimate');
    await expect(result).toContainText('X posts with links or images (26 of 25 a month)');
    await expect(result).toContainText('$49');
    await expect(result).toContainText('billed monthly');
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
    await expect(table.getByText('Your estimate')).toHaveCount(0);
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

test('pricing remembers the yearly term, opened estimate and counts after reading refunds', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/pricing?first=bluesky&second=x#plan-fit`);
  const calculator = page.locator('#plan-fit');
  const updates = calculator.getByRole('spinbutton', { name: 'Updates per month' });
  const x = calculator.getByRole('spinbutton', { name: /^X\s*Paid plans$/ });
  const bluesky = calculator.getByRole('spinbutton', { name: 'Bluesky', exact: true });
  const linkedin = calculator.getByRole('spinbutton', { name: /^LinkedIn/ });
  const xLinks = calculator.getByRole('spinbutton', { name: 'X posts with links or images' });
  const yearly = page.getByRole('radio', { name: /^Yearly/ });
  await expect(updates).toBeVisible();
  await expect(bluesky).toHaveValue('1');
  await expect(x).toHaveValue('1');
  await expect(linkedin).toBeHidden();
  await calculator.getByRole('button', { name: 'Add another network' }).click();
  await expect(linkedin).toHaveValue('0');
  await yearly.check();
  await updates.fill('30');
  await x.fill('2');
  await xLinks.fill('26');
  await expect(calculator.getByRole('status')).toContainText('Pro fits this estimate');
  await page.getByRole('link', { name: 'Read the refund policy' }).click();
  await expect(page).toHaveURL(/\/refunds$/);
  await page.goBack();
  await expect(yearly).toBeChecked();
  await expect(updates).toHaveValue('30');
  await expect(x).toHaveValue('2');
  await expect(xLinks).toHaveValue('26');
  await expect(calculator.getByRole('status')).toContainText('Pro fits this estimate');
  await expect(calculator.getByRole('status')).toContainText('$490');
  await expect(calculator.getByRole('button', { name: 'Hide unused networks' })).toBeVisible();
});

test('the plan shortcut opens the estimate and a closed estimate stays closed after Back', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/pricing`);
  const calculator = page.locator('#plan-fit');
  await page.getByRole('link', { name: 'Check my plan' }).click();
  const updates = calculator.getByRole('spinbutton', { name: 'Updates per month' });
  await expect(updates).toBeVisible();
  await updates.fill('8');
  await calculator.getByText('Check which plan fits your posting', { exact: true }).click();
  await expect(updates).toBeHidden();
  await expect(page.getByRole('columnheader', { name: /^Builder/ })).toContainText('Your estimate');
  await expect(page).toHaveURL(/\/pricing$/);
  await page.getByRole('link', { name: 'Read the refund policy' }).click();
  await page.goBack();
  await expect(updates).toBeHidden();
  await calculator.getByText('Check which plan fits your posting', { exact: true }).click();
  await expect(updates).toHaveValue('8');
});
