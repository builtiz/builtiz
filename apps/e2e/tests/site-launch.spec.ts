import type { Page } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, test, watchErrors } from './traffic.ts';

/**
 * The sticky "Email me at launch" action puts the cursor in the email field when they arrive at the form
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

    test('the bar\'s "Email me at launch", pressed on a page with no form, puts the cursor in the field on the home page', async ({ page, traffic }) => {
      // Observe real navigation errors with the same local analytics stand-in as the other public pages.
      void traffic;
      const errors = watchErrors(page);
      await page.goto(`${E2E.siteUrl}/networks`);
      await expect(page.locator('#early-access-email')).toHaveCount(0);
      await tabTo(page, 'Email me at launch');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/#early-access$/);
      await typesInField(page);
      expect(errors).toEqual([]);
    });

    test('the single launch link on a network guide puts the cursor in the field on the home page', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/networks/bluesky`);
      await expect(page.getByRole('link', { name: 'Leave your email' })).toHaveCount(0);
      await tabTo(page, 'Email me at launch');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/#early-access$/);
      await typesInField(page);
    });

    test('opening the form\'s own address puts the cursor in the field once the page has loaded', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/#early-access`);
      await typesInField(page);
    });

    test('pricing\'s sticky launch link puts the cursor in the field', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/pricing`);
      await expect(page.getByRole('link', { name: 'Leave your email' })).toHaveCount(0);
      await tabTo(page, 'Email me at launch');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/pricing#early-access$/);
      await typesInField(page);
    });

    test('pricing\'s sticky launch link pressed when the address already ends in #early-access still puts the cursor in the field', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/pricing`);
      // The bar's button sets the address without a `hashchange`; then the visitor scrolls up and presses the link.
      await tabTo(page, 'Email me at launch');
      await page.keyboard.press('Enter');
      await expect(page.locator('#early-access-email')).toBeFocused();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.getByRole('link', { name: 'Email me at launch' }).click();
      await typesInField(page);
      // And a second press of the link, with the cursor moved away.
      await page.locator('#early-access-email').fill('');
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.getByRole('link', { name: 'Email me at launch' }).click();
      await typesInField(page);
    });

    test('a reload at the form\'s address puts the cursor in the field only if the field is on screen', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/#early-access`);
      await expect(page.locator('#early-access-email')).toBeFocused();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.reload();
      await expect(page.locator('form button[type=submit]')).toBeEnabled();
      // A browser may bring the form back into view on a reload, or keep the top: either way the rule holds, so Space
      // still scrolls a page whose field is off screen.
      const state = await page.locator('#early-access-email').evaluate((field) => {
        const box = field.getBoundingClientRect();
        return { onScreen: box.bottom > 0 && box.top < window.innerHeight, focused: document.activeElement === field };
      });
      expect(state.focused).toBe(state.onScreen);
    });
  });
}

test('the home page opened at its top leaves the cursor where it was', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/`);
  // Once the form's code has run (its button is pressable from then), so a focus that came late would show.
  await expect(page.locator('form button[type=submit]')).toBeEnabled();
  await expect(page.locator('#early-access-email')).not.toBeFocused();
});

test.describe('Registration on a narrow screen', () => {
  test.use({ viewport: { width: 320, height: 700 } });

  test('the keyboard reaches Sign in before the launch form', async ({ page }) => {
    await page.goto(`${E2E.siteUrl}/pricing`);
    const bar = page.getByRole('banner');
    const signIn = bar.getByRole('link', { name: 'Sign in', exact: true });
    await expect(signIn).toBeInViewport();
    await expect(signIn).toHaveAttribute('href', `${E2E.appUrl}/sign-in`);
    await tabTo(page, 'Sign in');
    await expect(signIn).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(bar.getByRole('link', { name: 'Email me at launch' })).toBeFocused();
    await page.keyboard.press('Enter');
    await typesInField(page);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('closed registration keeps a usable link when scripts cannot run', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/pricing`);
      const bar = page.getByRole('banner');
      await expect(bar.getByRole('link', { name: 'Sign in', exact: true })).toBeInViewport();
      await expect(bar.getByRole('link', { name: 'Start free' })).toHaveCount(0);
      const launch = bar.getByRole('link', { name: 'Email me at launch' });
      await expect(launch).toBeInViewport();
      await launch.click();
      await expect(page).toHaveURL(`${E2E.siteUrl}/#early-access`);
      await expect(page.locator('#early-access-email')).toBeInViewport();
    });
  });
});

test('the waitlist confirms only the submitted address when a response is delayed', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/#early-access`);
  const pending = await page.evaluateHandle(() => {
    const original = window.fetch.bind(window);
    const requests: { body: unknown; finish: () => void }[] = [];
    window.fetch = (input, init) => {
      if (input !== '/api/early-access') return original(input, init);
      return new Promise<Response>((resolve) => {
        requests.push({
          body: JSON.parse(String(init?.body)),
          finish: () => resolve(new Response(JSON.stringify({ saved: true }), { status: 200 })),
        });
      });
    };
    return requests;
  });
  const form = page.getByRole('form', { name: 'Email me at launch' });
  const field = form.getByLabel('Your email');
  const submit = form.getByRole('button', { name: 'Email me at launch' });
  const first = 'original@example.com';
  const second = 'changed@example.com';
  await field.fill(first);
  await field.press('Enter');
  await expect(form.getByRole('button', { name: 'Saving…' })).toBeVisible();
  await expect(field).toHaveJSProperty('readOnly', true);
  await expect.poll(() => pending.evaluate((requests) => requests.map((request) => request.body))).toEqual([{ email: first }]);
  await field.press('End');
  await field.press('x');
  await expect(field).toHaveValue(first);

  // If the field changes despite the read-only state (for example, autofill), the old answer must not confirm it.
  await field.evaluate((input: HTMLInputElement, value) => { input.value = value; }, second);
  await pending.evaluate((requests) => requests[0]!.finish());
  await expect(submit).toBeEnabled();
  await expect(field).toHaveValue(second);
  await expect(field).toHaveJSProperty('readOnly', false);
  await expect(form.getByText("You're on the list.")).toHaveCount(0);

  await field.press('Enter');
  await expect.poll(() => pending.evaluate((requests) => requests.map((request) => request.body))).toEqual([
    { email: first },
    { email: second },
  ]);
  await pending.evaluate((requests) => requests[1]!.finish());
  await expect(form.getByRole('status')).toHaveText("You're on the list.");
  await expect(field).toHaveValue(second);
  await expect(field).toHaveJSProperty('readOnly', false);
});
