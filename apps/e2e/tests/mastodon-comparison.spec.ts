import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

test.use({ storageState: { cookies: [], origins: [] } });

test('compares two versions without losing edits or the measured Mastodon limit', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 844 });
  const lookups: unknown[] = [];
  await page.route('**/api/tools/mastodon-limit', async (route) => {
    const request = route.request().postDataJSON();
    const { server } = request;
    lookups.push(request);
    if (server === 'unavailable.example') {
      await route.fulfill({ status: 503, json: {} });
      return;
    }
    await route.fulfill({ json: { server, maxCharacters: server === 'mastodon.example' ? 503 : 800, stated: true } });
  });
  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  const server = page.locator('#mastodon-server');
  const mastodon = page.locator('#mastodon-post');
  const compare = page.getByRole('button', { name: 'Compare with Bluesky' });
  const bluesky = page.getByRole('textbox', { name: 'Bluesky version' });
  await expect(compare).toBeHidden();
  await server.fill('mastodon.example');
  await page.getByRole('button', { name: 'Look up', exact: true }).click();
  const original = 'a'.repeat(301);
  await mastodon.fill(original);
  await expect(page.locator('#mastodon-post-count')).toContainText('301 of 503 characters.');
  await compare.click();
  await expect(bluesky).toHaveValue(original);
  await expect(bluesky).toBeFocused();
  await expect(page.locator('#bluesky-post-count')).toContainText('Cut 1 character.');

  await bluesky.fill('A shorter version 👩‍👩‍👧‍👦');
  await expect(mastodon).toHaveValue(original);
  await page.getByRole('button', { name: 'Hide Bluesky version' }).click();
  await expect(bluesky).toBeHidden();
  await compare.click();
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('unavailable.example');
  await page.getByRole('button', { name: 'Look up', exact: true }).click();
  await expect(page.locator('#mastodon-lookup-line')).toContainText("Builtiz couldn't look that up.");
  await expect(page.locator('#mastodon-post-count')).toContainText('It fits on mastodon.example.');
  await expect(page.locator('#mastodon-post-count')).toContainText('last limit');
  await expect(mastodon).toHaveValue(original);
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('other.example');
  await page.getByRole('button', { name: 'Look up', exact: true }).click();
  await expect(page.locator('#mastodon-post-count')).toContainText('301 of 800 characters.');
  await expect(page.locator('#mastodon-post-count')).not.toContainText('last limit');
  await expect(mastodon).toHaveValue(original);
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');
  expect(lookups).toEqual([
    { server: 'mastodon.example' },
    { server: 'unavailable.example' },
    { server: 'other.example' },
  ]);
  expect(new URL(page.url()).hash).toBe('#server=other.example');
});
