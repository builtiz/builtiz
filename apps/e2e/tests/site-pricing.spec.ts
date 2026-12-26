import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

test.describe('Comparing prices before paid plans open', () => {
  test.use({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false });

  test('a signed-out visitor can reach the X guide from posting limits by keyboard', async ({ page }) => {
    await page.context().clearCookies();
    await page.goto(`${E2E.siteUrl}/pricing`);
    const limits = page.getByRole('region', { name: 'How posting limits work' });
    const guide = limits.getByRole('link', { name: 'Posting on X', exact: true });
    await page.getByRole('radio', { name: 'Monthly' }).press('Tab');
    await expect(guide).toBeFocused();
    await expect(guide).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${E2E.siteUrl}/networks/x`);
  });

  test('the keyboard switches the displayed prices and the launch form is the next step', async ({ page }) => {
    await page.goto(`${E2E.siteUrl}/pricing`);
    await expect(page.getByText('Paid plans aren’t available yet.', { exact: true })).toBeVisible();
    const plans = page.getByRole('table', { name: 'What each plan costs and includes' });
    const column = (name: string) => plans.getByRole('columnheader').filter({
      has: page.getByText(name, { exact: true }),
    });
    const price = (name: string, amount: string) => column(name).getByText(amount, { exact: true }).filter({ visible: true });
    const monthly = page.getByRole('radio', { name: 'Monthly', exact: true });
    const yearly = page.getByRole('radio', { name: /^Yearly/ });

    await expect(page.getByRole('table')).toHaveCount(1);
    await expect(plans.getByRole('rowheader', { name: 'Good for' })).toBeVisible();
    await expect(monthly).toBeChecked();
    await expect(price('Builder', '$29')).toBeVisible();
    await expect(column('Builder').getByText('a month', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(price('Pro', '$49')).toBeVisible();
    await expect(column('Pro').getByText('a month', { exact: true }).filter({ visible: true })).toBeVisible();

    await monthly.press('ArrowRight');
    await expect(yearly).toBeFocused();
    await expect(yearly).toBeChecked();
    await expect(price('Free', '$0')).toBeVisible();
    await expect(column('Free').getByText('No card', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(price('Builder', '$290')).toBeVisible();
    await expect(column('Builder').getByText('a year', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(price('Pro', '$490')).toBeVisible();
    await expect(column('Pro').getByText('a year', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(plans.getByRole('link')).toHaveCount(0);
    await expect(plans.getByRole('button')).toHaveCount(0);

    await expect(page.getByRole('link', { name: 'Leave your email' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Email me at launch' }).click();
    // With scripts off the shared header falls back to the form on the homepage.
    await expect(page).toHaveURL(`${E2E.siteUrl}/#early-access`);
    await expect(page.locator('#early-access-email')).toBeInViewport();
  });
});


test.describe('Cancellation route', () => {
  test.use({ viewport: { width: 375, height: 844 } });

  test('a signed-out visitor can use the exact plan route and return to the same answer by keyboard', async ({ page }) => {
    await page.context().clearCookies();
    await page.goto(`${E2E.siteUrl}/pricing#cancel-plan`);

    const question = page.locator('#cancel-plan summary');
    await question.focus();
    await page.keyboard.press('Enter');

    const plan = page.locator('#cancel-plan a[href$="/settings/plan"]');
    await expect(plan).toHaveAttribute('href', `${E2E.appUrl}/settings/plan`);
    await expect(plan).toBeInViewport();
    await plan.focus();
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(`${E2E.appUrl}/sign-in?next=%2Fsettings%2Fplan`);
    await page.goBack();
    await expect(page).toHaveURL(`${E2E.siteUrl}/pricing#cancel-plan`);
    await expect(question).toBeInViewport();
    if (!await page.locator('#cancel-plan details').evaluate((element) => element instanceof HTMLDetailsElement && element.open)) {
      await question.press('Enter');
    }
    await expect(plan).toBeVisible();
  });


  test('keeps the expanded answer readable on a phone and desktop', async ({ page }, testInfo) => {
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${E2E.siteUrl}/pricing#cancel-plan`);
      const answer = page.locator('#cancel-plan');
      if (!await answer.locator('details').evaluate((element) => element instanceof HTMLDetailsElement && element.open)) {
        await answer.locator('summary').click();
      }
      await expect(answer).toBeInViewport();
      await expect(answer.locator('a[href$="/settings/plan"]')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      const screenshot = await page.screenshot({ fullPage: true });
      await testInfo.attach(`cancel-plan-${width}`, {
        body: screenshot,
        contentType: 'image/png',
      });
      console.log(`PR341_SCREENSHOT_${width}:${screenshot.toString('base64')}`);
    }
  });
});
