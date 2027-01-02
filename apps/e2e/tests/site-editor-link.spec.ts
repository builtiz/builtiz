import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E } from '../ports.mjs';

/** The editor's title sits below the sticky bar, as it does on a direct visit, and the first thing to use is in view. */
async function expectAtEditor(page: Page, firstControl: Locator) {
  const title = page.locator('#example').getByRole('heading', { level: 1 });
  await expect(async () => {
    const bar = await page.getByRole('banner').boundingBox();
    const box = await title.boundingBox();
    const gap = bar && box ? box.y - (bar.y + bar.height) : -Infinity;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(40);
  }).toPass({ timeout: 10_000 });
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect(firstControl).toBeInViewport();
}

const editor = (page: Page) => page.getByRole('textbox', { name: 'Type your own post' });

for (const [width, height] of [[375, 812], [1280, 800]] as const) {
  test.describe(`Links to the home editor at ${width} px`, () => {
    test.use({ viewport: { width, height } });

    test('the footer link opens the editor from another page, again from home, and after Back and Forward', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/pricing`);
      const link = page.getByRole('contentinfo').getByRole('link', { name: 'Try the editor' });
      await link.click();
      await expect(page).toHaveURL(`${E2E.siteUrl}/#write`);
      await expectAtEditor(page, editor(page));

      await page.goBack();
      await expect(page).toHaveURL(`${E2E.siteUrl}/pricing`);
      await expect(link).toBeInViewport();
      await page.goForward();
      await expect(page).toHaveURL(`${E2E.siteUrl}/#write`);
      await expectAtEditor(page, editor(page));

      // With the editor already open, the browser goes to the text box itself, a little below the title.
      await link.click();
      await expect(editor(page)).toBeInViewport({ ratio: 1 });
    });

    test('a network’s link opens the editor on that network', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/networks/mastodon`);
      await page.getByRole('main').locator('a[href="/#write-mastodon"]').first().click();
      await expect(page).toHaveURL(`${E2E.siteUrl}/#write-mastodon`);
      await expectAtEditor(page, editor(page));
      await expect(page.getByRole('combobox', { name: 'First network' })).toHaveValue('mastodon');
    });

    test('a guide’s link opens the assistant example', async ({ page }) => {
      await page.goto(`${E2E.siteUrl}/assistants/chatgpt`);
      const link = page.getByRole('navigation', { name: 'Related guides' }).getByRole('link', { name: 'Preview with ChatGPT' });
      // The link is near the top, so scroll a little first: the home page must not keep that distance.
      await page.mouse.move(width / 2, height / 2);
      await page.mouse.wheel(0, 60);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(40);
      await link.click();
      await expect(page).toHaveURL(`${E2E.siteUrl}/#example`);
      await expectAtEditor(page, page.getByRole('button', { name: 'Use an AI assistant', pressed: true }));
    });
  });
}
