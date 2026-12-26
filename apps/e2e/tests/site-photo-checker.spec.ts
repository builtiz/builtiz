import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';
import type { Page } from '@playwright/test';

const PNG_NAME = 'private-image-name-capture-check.png';
const ALT_TEXT = 'private-alt-text-capture-check';

async function png(page: Page, width: number, height: number) {
  const data = await page.evaluate(({ width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ff4f00';
    context.fillRect(0, 0, width, height);
    return canvas.toDataURL('image/png').split(',')[1]!;
  }, { width, height });
  return { name: PNG_NAME, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

test('a phone visitor checks a real file and alt text without sharing either', async ({ page, traffic }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${E2E.siteUrl}/tools/social-image-checker`);
  await expect(page.getByRole('button', { name: 'Choose photo' })).toBeEnabled();
  const file = page.getByLabel('Photo file');
  await file.setInputFiles(await png(page, 120, 100));
  await expect(page.getByRole('img', { name: 'Your selected photo' })).toBeVisible();
  await expect(page.getByText('120 × 100', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Photo checked' })).toHaveText('Photo checked. Review the results for five networks below.');
  const alt = page.getByRole('textbox', { name: 'Image description' });
  await alt.fill(ALT_TEXT);
  const discord = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Discord', exact: true }) });
  await expect(discord.getByText(`${ALT_TEXT.length} of 1,024 characters`)).toBeVisible();
  await alt.fill('a'.repeat(1025));
  await expect(discord.getByText('Shorten by 1 character.')).toBeVisible();
  await file.setInputFiles(await png(page, 100, 2101));
  const telegram = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Telegram', exact: true }) });
  await expect(telegram.getByText('Crop the long side to at most 20 times the short side.')).toBeVisible();
  await expect(telegram.getByText(/1,024-character caption/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await file.setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('this file is not a PNG') });
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Choose a JPG or PNG file.');
  await expect(page.getByText('100 × 2,101', { exact: true })).toBeVisible();
  await expect(alt).toHaveValue('a'.repeat(1025));
  await alt.fill(ALT_TEXT);
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await expect(page.getByRole('img', { name: 'Your selected photo' })).toHaveCount(0);
  await expect(alt).toHaveValue(ALT_TEXT);
  expect(JSON.stringify(traffic.sent)).not.toContain(PNG_NAME);
  expect(JSON.stringify(traffic.sent)).not.toContain(ALT_TEXT);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state]))).not.toContain(ALT_TEXT);
  await page.reload();
  await expect(alt).toHaveValue('');
  await expect(page.getByRole('img', { name: 'Your selected photo' })).toHaveCount(0);
});

test('canceling a photo replacement keeps the current picture and description', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/tools/social-image-checker`);
  await expect(page.getByRole('button', { name: 'Choose photo' })).toBeEnabled();
  const file = page.getByLabel('Photo file');
  await file.setInputFiles(await png(page, 120, 100));
  await expect(page.getByText('120 × 100', { exact: true })).toBeVisible();
  const description = page.getByRole('textbox', { name: 'Image description' });
  await description.fill(ALT_TEXT);

  // Keep the browser decoder pending until after the visitor cancels the new selection.
  await page.evaluate(() => {
    const decode = globalThis.createImageBitmap.bind(globalThis);
    globalThis.createImageBitmap = async (source: ImageBitmapSource) => {
      const image = await decode(source);
      await new Promise<void>(resolve => {
        document.addEventListener('finish-test-photo-decode', () => resolve(), { once: true });
        document.documentElement.dataset.testPhotoPending = 'yes';
      });
      document.documentElement.dataset.testPhotoFinished = 'yes';
      return image;
    };
  });
  await file.setInputFiles(await png(page, 20, 30));
  await expect(page.getByRole('button', { name: 'Checking photo…' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-test-photo-pending', 'yes');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('120 × 100', { exact: true })).toBeVisible();
  await expect(description).toHaveValue(ALT_TEXT);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('finish-test-photo-decode'));
  });
  await expect(page.locator('html')).toHaveAttribute('data-test-photo-finished', 'yes');
  await expect(page.getByRole('button', { name: 'Change photo' })).toBeEnabled();
  await expect(page.getByText('120 × 100', { exact: true })).toBeVisible();
});

test('a visitor can open a guide or the post checker and keep the photo in its tab', async ({ page, context }) => {
  const url = `${E2E.siteUrl}/tools/social-image-checker`;
  await page.goto(url);
  await expect(page.getByRole('button', { name: 'Choose photo' })).toBeEnabled();
  await page.getByLabel('Photo file').setInputFiles(await png(page, 120, 100));
  await expect(page.getByText('120 × 100', { exact: true })).toBeVisible();
  const description = page.getByRole('textbox', { name: 'Image description' });
  await description.fill(ALT_TEXT);

  const mastodon = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Mastodon', exact: true }) });
  for (const [link, path] of [
    [mastodon.getByRole('link', { name: 'Mastodon', exact: true }), '/networks/mastodon'],
    [page.getByRole('link', { name: 'Compare post lengths', exact: true }), '/tools/social-post-checker'],
  ] as const) {
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toHaveAccessibleDescription('The network guides and post checker open in a new tab to keep your work here.');
    const [related] = await Promise.all([context.waitForEvent('page'), link.click()]);
    try {
      await expect(related).toHaveURL(`${E2E.siteUrl}${path}`);
      await expect(related.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await related.evaluate(() => window.opener)).toBeNull();
    } finally {
      await related.close();
    }
    await expect(page).toHaveURL(url);
    await expect(description).toHaveValue(ALT_TEXT);
    await expect(page.getByText('120 × 100', { exact: true })).toBeVisible();
  }
});
