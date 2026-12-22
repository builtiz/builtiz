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
    if (server === 'refused.example') {
      await route.fulfill({ status: 422, json: { message: 'That Mastodon server address is not supported.' } });
      return;
    }
    const legacy = server === 'legacy.example';
    await route.fulfill({ json: { server, maxCharacters: legacy ? 500 : server === 'mastodon.example' ? 503 : 800, stated: !legacy } });
  });
  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  const server = page.locator('#mastodon-server');
  const mastodon = page.locator('#mastodon-post');
  const compare = page.getByRole('button', { name: 'Compare with Bluesky' });
  const bluesky = page.getByRole('textbox', { name: 'Bluesky version' });
  await expect(compare).toBeHidden();
  const lookup = page.getByRole('button', { name: 'Look up', exact: true });
  await server.fill('mastodon.example');
  await lookup.focus();
  await lookup.press('Enter');
  const original = 'a'.repeat(301);
  await mastodon.fill(original);
  await expect(page.locator('#mastodon-post-count')).toContainText('301 of 503 characters.');
  await compare.focus();
  await compare.press('Enter');
  await expect(bluesky).toHaveValue(original);
  await expect(bluesky).toBeFocused();
  await expect(page.locator('#bluesky-post-count')).toContainText('Cut 1 character.');

  await bluesky.fill('A shorter version 👩‍👩‍👧‍👦');
  await expect(mastodon).toHaveValue(original);
  const hide = page.getByRole('button', { name: 'Hide Bluesky version' });
  await hide.focus();
  await hide.press('Enter');
  await expect(bluesky).toBeHidden();
  await expect(compare).toBeFocused();
  await compare.press('Enter');
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('');
  await lookup.focus();
  await lookup.press('Enter');
  await expect(server).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#mastodon-lookup-line')).toContainText('Type a Mastodon server');
  await expect(server).toBeFocused();
  await expect(page.locator('#mastodon-post-count')).toContainText('It fits on mastodon.example.');
  await expect(page.locator('#mastodon-post-count')).toContainText('last result Builtiz showed for Mastodon');
  await expect(mastodon).toHaveValue(original);
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('refused.example');
  await lookup.focus();
  await lookup.press('Enter');
  await expect(page.locator('#mastodon-lookup-line')).toContainText('not supported');
  await expect(server).toBeFocused();
  await expect(mastodon).toHaveValue(original);
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('legacy.example');
  await lookup.focus();
  await lookup.press('Enter');
  await expect(page.getByText(/doesn't say its limit/)).toBeVisible();

  await server.fill('unavailable.example');
  await page.getByRole('button', { name: 'Look up', exact: true }).click();
  await expect(page.locator('#mastodon-lookup-line')).toContainText("Builtiz couldn't look that up.");
  await expect(page.locator('#mastodon-post-count')).toContainText('It fits on legacy.example.');
  await expect(page.locator('#mastodon-post-count')).toContainText("doesn't say its limit");
  await expect(page.locator('#mastodon-post-count')).toContainText('last result Builtiz showed for Mastodon');
  await expect(page.locator('#mastodon-post-count')).not.toContainText('limit Builtiz read');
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
    { server: 'refused.example' },
    { server: 'legacy.example' },
    { server: 'unavailable.example' },
    { server: 'other.example' },
  ]);
  expect(new URL(page.url()).hash).toBe('#server=other.example');
  const phoneWidths = await page.locator('html').evaluate((html) => ({ client: html.clientWidth, scroll: html.scrollWidth }));
  expect(phoneWidths.scroll).toBeLessThanOrEqual(phoneWidths.client + 1);
});


test('reflows long RTL labels at 200% zoom and keeps the comparison keyboard reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const longServer = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(61)}`;
  await page.route('**/api/tools/mastodon-limit', async (route) => {
    await route.fulfill({ json: { server: longServer, maxCharacters: 500, stated: true } });
  });
  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  await page.locator('html').evaluate((html) => { html.setAttribute('dir', 'rtl'); });
  await page.locator('body').evaluate((body) => { body.setAttribute('style', 'zoom: 2'); });

  const server = page.locator('#mastodon-server');
  const lookup = page.getByRole('button', { name: 'Look up', exact: true });
  await server.fill(longServer);
  await lookup.focus();
  await lookup.press('Enter');
  await expect(page.getByText(`characters in a post on ${longServer}`)).toBeVisible();

  await page.locator('#mastodon-post').fill('A long Mastodon draft');
  const compare = page.getByRole('button', { name: 'Compare with Bluesky' });
  await compare.focus();
  await compare.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Bluesky version' })).toBeFocused();

  const widths = await page.locator('html').evaluate((html) => ({ client: html.clientWidth, scroll: html.scrollWidth }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client + 1);
});
