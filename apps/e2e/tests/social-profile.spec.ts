import type { Page } from '@playwright/test';
import { expect, test } from './traffic.ts';

const SKY = '11111111-2222-4333-8444-555555555550';
const OLD = 'https://pictures.example.test/old.svg';
const NEW = 'https://pictures.example.test/new.svg';
const REFRESH = `/api/social-accounts/${SKY}/picture/refresh`;
const CHANNEL = 'https://discord.com/channels/222222222222222222/111111111111111111';
const POST = 'https://www.linkedin.com/feed/update/urn:li:share:123456789/';

// Use the signed-in app with local account and image responses. Never follow an external link.
async function openAccounts(page: Page, result: 'updated' | 'failed') {
  const base = {
    state: 'connected', problem: null, signInEndsAt: null, textMax: null, senderName: null,
    avatarUrl: null, connectedAt: '2026-12-12T15:00:00Z', onHold: 0, handle: '',
  };
  const accounts = [
    { ...base, id: SKY, network: 'bluesky', name: 'Studio', handle: 'studio.example.test', networkAccountId: 'did:plc:abcdefghijklmnopqrstuvwx', avatarUrl: OLD },
    { ...base, id: '11111111-2222-4333-8444-555555555551', network: 'discord', name: 'Releases', networkAccountId: '111111111111111111', channelUrl: CHANNEL },
    { ...base, id: '11111111-2222-4333-8444-555555555552', network: 'telegram', name: 'Private updates', networkAccountId: '-1001111111111' },
    { ...base, id: '11111111-2222-4333-8444-555555555553', network: 'linkedin', name: 'Sam Example', networkAccountId: 'sample', recentPostUrl: POST },
  ];
  const writes: string[] = [];
  await page.route('https://pictures.example.test/**', (route) => {
    const size = route.request().url() === NEW ? 48 : 36;
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="18" cy="18" r="18"/></svg>` });
  });
  await page.route((url) => url.pathname.startsWith('/api/social-accounts'), (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/api/social-accounts') {
      return route.fulfill({ json: { accounts, turnedOn: true, offered: accounts.map((row) => row.network), onTestNetwork: 0, counted: [] } });
    }
    writes.push(`${request.method()} ${path}`);
    if (path !== REFRESH || request.method() !== 'POST') return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ json: { socialAccount: result === 'updated' ? { id: SKY, avatarUrl: NEW } : null } });
  });

  await page.goto('/social-accounts');
  const row = page.locator(`li[data-account="${SKY}"]`);
  const image = row.locator('img[data-account-picture]');
  await expect(image).toHaveAttribute('src', OLD);
  await expect(image).toHaveJSProperty('naturalWidth', 36);
  await expect(image).toHaveCSS('opacity', '1');
  expect(writes).toEqual([]);
  return { row, image, writes };
}

test('Social accounts links only to known destinations and refreshes the selected photo', async ({ page, traffic }) => {
  const { row, image, writes } = await openAccounts(page, 'updated');
  const discord = page.locator('li[data-account]').filter({ hasText: 'Releases' });
  const telegram = page.locator('li[data-account]').filter({ hasText: 'Private updates' });
  const linkedin = page.locator('li[data-account]').filter({ hasText: 'Sam Example' });
  await expect(telegram).toBeVisible();
  await expect(telegram.getByRole('link')).toHaveCount(0);
  await expect(linkedin.getByRole('link')).toHaveText('Open recent post');
  for (const [account, href] of [[row, 'https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx'], [discord, CHANNEL], [linkedin, POST]] as const) {
    const link = account.getByRole('link');
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }

  await row.getByRole('button', { name: 'More for @studio.example.test' }).press('Enter');
  await page.getByRole('menuitem', { name: 'Refresh photo' }).click();
  await expect(page.locator('[data-sonner-toast]')).toContainText('Photo loaded.');
  await expect(image).toHaveAttribute('src', NEW);
  await expect(image).toHaveJSProperty('naturalWidth', 48);
  await expect(image).toHaveCSS('opacity', '1');
  expect(writes).toEqual([`POST ${REFRESH}`]);
  expect(traffic.sent.some((request) => request.url === NEW)).toBe(true);
  expect(traffic.sent.filter((request) => request.url === NEW && request.headers.referer)).toEqual([]);
});

test('Social accounts keeps the previous photo when a refresh fails', async ({ page, traffic }) => {
  const { row, image, writes } = await openAccounts(page, 'failed');
  await row.getByRole('button', { name: 'More for @studio.example.test' }).click();
  await page.getByRole('menuitem', { name: 'Refresh photo' }).click();
  await expect(page.locator('[data-sonner-toast]')).toContainText('Builtiz could not refresh this photo. Try again later.');
  await expect(image).toHaveAttribute('src', OLD);
  await expect(image).toHaveJSProperty('naturalWidth', 36);
  await expect(image).toHaveCSS('opacity', '1');
  expect(writes).toEqual([`POST ${REFRESH}`]);
  expect(traffic.sent.some((request) => request.url === NEW)).toBe(false);
});
