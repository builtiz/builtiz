import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

test('a phone visitor can check a shared link and copy the finished post without sending their text', async ({ page, traffic }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const url = 'https://sharing.example.com/a-long-news-update?utm_source=PRIVATE_LINK_MARKER';
  const message = 'PRIVATE_MESSAGE_MARKER';
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (value: string) => {
        document.documentElement.dataset.copied = value;
        return Promise.resolve();
      } },
    });
  });
  await page.goto(`${E2E.siteUrl}/tools/social-link-checker`);
  await expect(page.getByRole('heading', { name: 'Compare networks' })).toBeVisible();
  await page.getByLabel('Link to share').fill(url);
  await page.getByLabel('Message (optional)').fill(message);
  await expect(page.getByText('sharing.example.com', { exact: true })).toBeVisible();
  const x = page.getByRole('listitem', { name: 'X', exact: true });
  const mastodon = page.getByRole('listitem', { name: 'Mastodon', exact: true });
  const bluesky = page.getByRole('listitem', { name: 'Bluesky', exact: true });
  const linkedin = page.getByRole('listitem', { name: 'LinkedIn', exact: true });
  await expect(x.getByText('23 for link')).toBeVisible();
  await expect(mastodon.getByText('23 for link')).toBeVisible();
  await expect(bluesky.getByText(`${url.length} for link`)).toBeVisible();
  await expect(linkedin.getByText(`${url.length} for link`)).toBeVisible();

  await page.getByLabel('Message (optional)').fill('a'.repeat(280));
  await expect(x.getByText('24 over')).toBeVisible();
  await expect(linkedin.getByText(/left$/)).toBeVisible();
  await page.getByLabel('Message (optional)').fill(message);
  const finished = `${message}\n${url}`;
  await expect(page.getByLabel('Post ready to copy')).toHaveValue(finished);
  await page.getByRole('button', { name: 'Copy post' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-copied', finished);
  await expect(page.getByText('Copied', { exact: true })).toBeVisible();

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  expect(await page.evaluate(() => JSON.stringify([location.href, history.state, localStorage, sessionStorage]))).not.toMatch(/PRIVATE_(LINK|MESSAGE)_MARKER/);
  expect(traffic.sent.map(({ url }) => new URL(url).hostname)).not.toContain(new URL(url).hostname);
  expect(JSON.stringify(traffic.sent)).not.toMatch(/sharing\.example\.com|PRIVATE_(LINK|MESSAGE)_MARKER/);
});

test('private-token links never produce a copyable post and the visitor can fix the address', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/tools/social-link-checker`);
  const link = page.getByLabel('Link to share');
  await link.fill('https://example.com/reset?token=private');
  await expect(link).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(/Use a public share link/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy post' })).toHaveCount(0);

  await link.fill('https://example.com/news');
  await expect(link).toHaveAttribute('aria-invalid', 'false');
  const message = page.getByLabel('Message (optional)');
  await message.fill('Visit https://example.com/news and https://example.com/reset?token=private');
  await expect(message).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(/Check the link in your message/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy post' })).toHaveCount(0);
  await message.fill('A public update');
  await expect(page.getByRole('button', { name: 'Copy post' })).toBeVisible();
  await page.getByRole('link', { name: 'Look up your Mastodon limit' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  await page.goBack();
  await expect(link).toHaveValue('https://example.com/news');
  await expect(page.getByLabel('Message (optional)')).toHaveValue('A public update');
  await expect(page.getByLabel('Post ready to copy')).toHaveValue('A public update\nhttps://example.com/news');
});

test('clipboard denial leaves the finished post selected for manual copying', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('clipboard denied')) },
    });
  });
  await page.goto(`${E2E.siteUrl}/tools/social-link-checker`);
  await page.getByLabel('Link to share').fill('https://example.com/news');
  await page.getByRole('button', { name: 'Copy post' }).click();
  await expect(page.getByText('Copy the selected text.')).toBeVisible();
  const result = page.getByLabel('Post ready to copy');
  await expect(result).toBeFocused();
  expect(await result.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe('https://example.com/news');
});
