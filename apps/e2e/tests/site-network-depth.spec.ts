import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

const guides = {
  linkedin: 'Saturday photo walk',
  bluesky: 'Plain text export release',
  mastodon: 'Weekly newsletter',
  x: 'Saturday café hours',
  telegram: 'Sunday garden planting',
  discord: 'Saturday repair workshop',
  instagram: 'Puffin sketch reveal',
  youtube: 'A short writing tutorial',
} as const;

for (const width of [375, 1280]) {
  test(`all guide examples switch by keyboard and keep previews separate at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const [slug, story] of Object.entries(guides)) {
      await page.goto(E2E.siteUrl + '/networks/' + slug);
      const options = page.locator('#try-sample').getByRole('radio');
      await expect(options).toHaveCount(2);
      await expect(options.first()).toBeChecked();
      await options.first().press('ArrowRight');
      await expect(options.last()).toBeChecked();
      await expect(page.locator(`#${slug}-example-format-1`)).toBeVisible();
      await expect(page.locator(`#${slug}-example-format-0`)).toBeHidden();
      expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width);
      const preview = ['instagram', 'youtube'].includes(slug);
      await expect(page.locator('#journey')).toHaveCount(preview ? 0 : 1);
      await expect(page.locator('#example').getByText(story, { exact: false }).first()).toBeVisible();
      const edit = page.getByRole('link', { name: 'Edit both versions' });
      if (preview) {
        await expect(edit).toHaveCount(0);
        await expect(page.locator('#steps details')).not.toHaveAttribute('open');
      } else {
        await expect(edit).toHaveAttribute('href', '/tools/social-post-checker#guide-' + slug);
        await expect(page.locator('#journey').getByRole('heading', { name: story, exact: true })).toBeVisible();
        const examplePosts = await page.locator('#example blockquote').allTextContents();
        for (const post of examplePosts) await expect(page.locator('#journey').getByText(post, { exact: true })).toBeVisible();
      }
    }
  });

  test(`follow a guide from example to delivery and editable text at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl + '/networks/linkedin');
    const journey = page.locator('#journey');
    await journey.getByRole('button', { name: /Preview a schedule/ }).click();
    await expect(journey.getByText('Scheduled', { exact: true })).toHaveCount(2);
    await journey.getByRole('button', { name: /See delivery results/ }).click();
    await expect(journey.getByText(/LinkedIn confirmed delivery. Check Discord/)).toBeVisible();
    await journey.locator('summary').click();
    await expect(journey.getByRole('link', { name: 'contact support' })).toHaveAttribute('href', '/support#before-writing');
    await page.getByRole('link', { name: 'Try the example' }).click();
    await expect(page.getByRole('radio', { name: 'Full post' })).toBeChecked();
    await page.getByRole('link', { name: 'Edit both versions' }).click();
    const original = page.locator('#post-check-source');
    await expect(original).toHaveValue(/Curious about street photography/);
    await original.fill('My next photo walk');
    await page.goto(E2E.siteUrl + '/tools/social-post-checker#guide-discord');
    await expect(original).toHaveValue('My next photo walk');
  });
}

test('network samples work without scripts', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(E2E.siteUrl + '/networks/telegram');
  await page.locator('#try-sample label').last().click();
  await expect(page.locator('#telegram-example-format-1')).toBeVisible();
  await expect(page.locator('#telegram-example-format-1')).toContainText('339 over');
  await page.close();
});
