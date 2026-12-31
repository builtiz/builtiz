import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [375, 1280]) {
  test(`pricing examples open the matching estimate at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${E2E.siteUrl}/pricing`);
    const examples = page.getByRole('region', { name: 'A plan for your work' });
    const calculator = page.locator('#plan-fit');
    const result = calculator.getByRole('status');

    await examples.getByRole('link', { name: 'Try Maya’s estimate' }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/pricing?scenario=maya#plan-fit`);
    await expect(calculator.getByRole('spinbutton', { name: 'Discord', exact: true })).toHaveValue('1');
    await expect(calculator.getByRole('spinbutton', { name: 'Bluesky', exact: true })).toHaveValue('1');
    await expect(result).toContainText('Free fits this estimate');
    await expect(result).toContainText('8 posts outside X per month.');
    await calculator.getByRole('spinbutton', { name: 'Updates per month' }).fill('8');
    await expect(result).toContainText('Builder fits this estimate');

    await examples.getByRole('link', { name: 'Try Arun’s estimate' }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/pricing?scenario=arun#plan-fit`);
    await expect(calculator.getByRole('spinbutton', { name: 'Telegram', exact: true })).toHaveValue('1');
    await expect(calculator.getByRole('spinbutton', { name: 'Updates per month' })).toHaveValue('12');
    await expect(result).toContainText('Builder fits this estimate');
    await expect(result).toContainText('24 posts outside X per month.');

    await calculator.getByRole('button', { name: 'Show yearly price' }).click();
    await examples.getByRole('link', { name: 'Try Lea’s estimate' }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/pricing?scenario=lea#plan-fit`);
    await expect(calculator.getByRole('spinbutton', { name: 'Bluesky', exact: true })).toHaveValue('1');
    await expect(calculator.getByRole('spinbutton', { name: /^X\s*Paid plans$/ })).toHaveValue('1');
    await expect(calculator.getByRole('spinbutton', { name: 'Updates per month' })).toHaveValue('35');
    await expect(calculator.getByRole('spinbutton', { name: 'X posts with links or images' })).toHaveValue('30');
    await expect(result).toContainText('Pro fits this estimate');
    await expect(result).toContainText('$490');
    await expect(result).toContainText('billed once a year');

    await calculator.getByRole('spinbutton', { name: 'Updates per month' }).fill('42');
    await examples.getByRole('link', { name: 'Try Lea’s estimate' }).click();
    await expect(calculator.getByRole('spinbutton', { name: 'Updates per month' })).toHaveValue('35');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}
