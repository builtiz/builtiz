import type { Page } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, test, watchErrors } from './traffic.ts';

/**
 * "Email me at launch" and every "Leave your email" put the cursor in the email field when they arrive at the form
 * (`#early-access`), so a keyboard or screen-reader visitor can type at once (the 13 Dec site audit: from a page with no
 * form, the field was 23 presses of Tab away at 1280 px). Each way of arriving is checked with real keys, and real
 * characters must land in the field. Before launch only: this copy is built with sign-ups at their default.
 */
const sizes = [
  { name: 'wide', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
];

/** Presses Tab until `name` has the focus, at most `limit` times; fails loudly if it never does. */
async function tabTo(page: Page, name: string | RegExp, limit = 40) {
  for (let presses = 0; presses < limit; presses++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
    if (typeof name === 'string' ? focused === name : name.test(focused)) return;
  }
  throw new Error(`Tab never reached "${name}" in ${limit} presses.`);
}

/** The field has the cursor, and what is typed goes into it. */
async function typesInField(page: Page) {
  const field = page.locator('#early-access-email');
  await expect(field).toBeFocused();
  await page.keyboard.type('maker@example.com');
  await expect(field).toHaveValue('maker@example.com');
}

for (const size of sizes) {
  test.describe(`at ${size.width} px`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('the bar\'s "Email me at launch", pressed on a page with no form, puts the cursor in the field on the home page', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(`${E2E.siteUrl}/networks`);
      await expect(page.locator('#early-access-email')).toHaveCount(0);
      await tabTo(page, 'Email me at launch');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/#early-access$/);
      await typesInField(page);
      expect(errors).toEqual([]);
    });

    test('"Leave your email" under a page\'s header puts the cursor in the field on the home page', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/networks/bluesky`);
      await tabTo(page, 'Leave your email');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/#early-access$/);
      await typesInField(page);
    });

    test('opening the form\'s own address puts the cursor in the field once the page has loaded', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/#early-access`);
      await typesInField(page);
    });

    test('pricing\'s "Leave your email", a link on the same page, puts the cursor in the field', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/pricing`);
      await tabTo(page, 'Leave your email');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/pricing#early-access$/);
      await typesInField(page);
    });
  });
}

test('the home page opened at its top leaves the cursor where it was', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/`);
  await expect(page.locator('#early-access-email')).not.toBeFocused();
});
