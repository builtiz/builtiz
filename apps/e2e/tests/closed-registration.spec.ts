import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 375, height: 812 } });

test('closed registration offers the launch list without sending the assistant return path to the site', async ({ page }) => {
  await page.route('**/api/sign-in-options', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), signUps: 'closed' } });
  });
  for (const path of ['/sign-in', '/create-account']) {
    await page.goto(path + '?next=%2Fassistants%2Fallow');
    const link = page.getByRole('link', { name: /Email me at launch/ });
    await expect(link).toHaveAttribute('href', E2E.siteUrl + '/pricing#early-access');
    await expect(link).toHaveAttribute('rel', /noreferrer/);
    await expect(page.getByRole('button', { name: 'Create account' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(path === '/sign-in' ? 1 : 0);
  }
  const launched = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Email me at launch/ }).click();
  const form = await launched;
  await expect(form.locator('#early-access-email')).toBeInViewport();
  await expect(page).toHaveURL(/create-account\?next=/);
  await form.close();
});
