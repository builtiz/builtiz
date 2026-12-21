import type { Page } from '@playwright/test';
import { expect, test } from './traffic.ts';

const SKY = '11111111-2222-4333-8444-555555555550';
const OLD = 'https://pictures.example.test/old.svg';
const NEW = 'https://pictures.example.test/new.svg';
const REFRESH = `/api/social-accounts/${SKY}/picture/refresh`;
const CHANNEL = 'https://discord.com/channels/222222222222222222/111111111111111111';
const POST = 'https://www.linkedin.com/feed/update/urn:li:share:123456789/';

const THREADS = { id: '11111111-2222-4333-8444-555555555554', network: 'threads', networkAccountId: '23456', handle: 'studio.sample' };
const TIKTOK = '11111111-2222-4333-8444-555555555556';
const CHECK = `/api/social-accounts/${THREADS.id}/profile/check`;
const THREADS_URL = 'https://www.threads.com/@studio.sample';

function reachesThreads({ url }: { url: string }): boolean {
  const { hostname } = new URL(url);
  return hostname === 'threads.com' || hostname.endsWith('.threads.com');
}

// All accounts, images and navigation responses are local fixtures.
async function openAccounts(page: Page, result: 'updated' | 'failed' | 'limited', checked: typeof THREADS | null = null) {
  const base = {
    state: 'connected', problem: null, signInEndsAt: null, textMax: null, senderName: null,
    avatarUrl: null, connectedAt: '2026-12-12T15:00:00Z', onHold: 0, handle: '',
  };
  const accounts = [
    { ...base, id: SKY, network: 'bluesky', name: 'Studio', handle: 'studio.example.test', networkAccountId: 'did:plc:abcdefghijklmnopqrstuvwx', avatarUrl: OLD },
    { ...base, id: '11111111-2222-4333-8444-555555555551', network: 'discord', name: 'Releases', networkAccountId: '111111111111111111', channelUrl: CHANNEL },
    { ...base, id: '11111111-2222-4333-8444-555555555552', network: 'telegram', name: 'Private updates', networkAccountId: '-1001111111111' },
    { ...base, id: '11111111-2222-4333-8444-555555555553', network: 'linkedin', name: 'Sam Example', networkAccountId: 'sample', recentPostUrl: POST },
    { ...base, id: TIKTOK, network: 'tiktok', handle: 'sample_tiktok', networkAccountId: 'fixture-user', name: 'Studio on TikTok' },
    { ...base, ...THREADS, name: 'Studio notes' },
    { ...base, id: '11111111-2222-4333-8444-555555555555', network: 'x', name: 'Studio on X', handle: 'sample_x',
      networkAccountId: '234567', recentPostUrl: 'https://x.com/i/web/status/7654321' },
    { ...base, id: '11111111-2222-4333-8444-555555555557', network: 'discord', name: 'Team updates', networkAccountId: '333333333333333333' },
    { ...base, id: '11111111-2222-4333-8444-555555555558', network: 'linkedin', name: 'Alex Example', networkAccountId: 'sample_two' },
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
      return route.fulfill({ json: { accounts, turnedOn: true, offered: [...new Set(accounts.map((row) => row.network))], onTestNetwork: 0, counted: [] } });
    }
    writes.push(`${request.method()} ${path}`);
    if (path === CHECK && request.method() === 'POST') return route.fulfill({ json: { profile: checked } });
    if (path === `/api/social-accounts/${TIKTOK}/picture/refresh` && request.method() === 'POST') {
      return route.fulfill({ json: { socialAccount: null } });
    }
    if (path !== REFRESH || request.method() !== 'POST') return route.fulfill({ status: 404, json: {} });
    if (result === 'limited') return route.fulfill({ json: { socialAccount: null, retryAfterSeconds: 61 } });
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

test('Discord has one channel link and LinkedIn explains why only a post can open', async ({ page }) => {
  const { writes } = await openAccounts(page, 'updated');
  const row = (name: string) => page.locator('li[data-account]').filter({ hasText: name });
  const discord = row('Releases');
  const channel = discord.getByRole('link', { name: 'Releases Discord · Open channel in a new tab' });
  await expect(discord.getByRole('link')).toHaveCount(1);
  await expect(channel.getByText('Releases', { exact: true })).toBeVisible();
  await expect(channel.getByText('Discord · Open channel', { exact: true })).toBeVisible();
  await expect(channel).toHaveAttribute('href', CHANNEL);
  await channel.focus();
  await page.keyboard.press('Tab');
  await expect(discord.getByRole('button', { name: 'Permissions for Releases' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(discord.getByRole('button', { name: 'More for Releases' })).toBeFocused();
  await expect(row('Team updates').getByRole('link')).toHaveCount(0);
  await expect(row('Team updates')).not.toContainText('Open channel');

  for (const person of ['Sam Example', 'Alex Example']) {
    await expect(row(person).getByText('You post as yourself. LinkedIn doesn’t share your profile link here.')).toBeVisible();
  }
  await expect(row('Sam Example').getByRole('link')).toHaveAttribute('href', POST);
  await expect(row('Alex Example').getByRole('link')).toHaveCount(0);
  expect(writes).toEqual([]);
});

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

test('TikTok photo failure explains how to recover after a rename', async ({ page }) => {
  const { writes } = await openAccounts(page, 'failed');
  const row = page.locator(`li[data-account="${TIKTOK}"]`);
  await row.locator('[data-account-menu]').press('Enter');
  await page.getByRole('menuitem', { name: 'Refresh photo' }).click();
  await expect(page.locator('[data-sonner-toast]')).toContainText('If your TikTok username changed, reconnect this account.');
  expect(writes).toEqual([`POST /api/social-accounts/${TIKTOK}/picture/refresh`]);
});

test('a mismatched reply stops navigation and a recent X post never uses the old handle', async ({ page, traffic }) => {
  const { writes } = await openAccounts(page, 'updated', { ...THREADS, handle: 'somebody_else' });
  const account = page.locator(`li[data-account="${THREADS.id}"]`);
  const x = page.locator('li[data-account]').filter({ hasText: 'sample_x' });
  await expect(x.getByRole('link')).toHaveAttribute('href', 'https://x.com/i/web/status/7654321');
  await expect(account.getByRole('link')).toHaveCount(0);
  const button = account.getByRole('button', { name: /^Open .*Threads/ });
  await button.hover();
  await button.focus();
  expect(writes).toEqual([]);
  await button.press('Enter');
  await expect(page.locator('[data-sonner-toast]')).toContainText('Reconnect this account to confirm its profile.');
  expect(writes).toEqual([`POST ${CHECK}`]);
  await expect(page).toHaveURL(/\/social-accounts$/);
  expect(traffic.sent.some(reachesThreads)).toBe(false);
});

test('only a confirmed profile opens after the person asks', async ({ page, traffic }) => {
  const { writes } = await openAccounts(page, 'updated', THREADS);
  await page.route(THREADS_URL, (route) => route.fulfill({ contentType: 'text/plain', body: 'Example profile' }));
  const account = page.locator(`li[data-account="${THREADS.id}"]`);
  await account.getByRole('button', { name: /^Open .*Threads/ }).click();
  await expect(page).toHaveURL(THREADS_URL);
  expect(writes).toEqual([`POST ${CHECK}`]);
  const opened = traffic.sent.filter(({ url }) => url === THREADS_URL);
  expect(opened).toHaveLength(1);
  expect(opened[0]!.headers.referer).toBeUndefined();
});

test('a provider that cannot confirm a saved name leaves the person in Builtiz', async ({ page, traffic }) => {
  const { writes } = await openAccounts(page, 'updated', null);
  const account = page.locator(`li[data-account="${THREADS.id}"]`);
  await account.getByRole('button', { name: /^Open .*Threads/ }).click();
  await expect(page.locator('[data-sonner-toast]')).toContainText('Builtiz could not confirm this profile.');
  await expect(page).toHaveURL(/\/social-accounts$/);
  expect(writes).toEqual([`POST ${CHECK}`]);
  expect(traffic.sent.some(reachesThreads)).toBe(false);
});

test('a slow profile response cannot replace a disconnect dialog', async ({ page, traffic }) => {
  await openAccounts(page, 'updated');
  const account = page.locator(`li[data-account="${THREADS.id}"]`);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === CHECK, async (route) => {
    await held;
    await route.fulfill({ json: { profile: THREADS } });
  });
  const requested = page.waitForRequest((request) => new URL(request.url()).pathname === CHECK);
  const button = account.getByRole('button', { name: /^Open .*Threads/ });
  await button.click();
  await requested;
  try {
    await account.getByRole('button', { name: /^More for/ }).click();
    await page.getByRole('menuitem', { name: 'Disconnect', exact: true }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
  } finally {
    release();
  }
  await expect(account.locator('button[aria-label^="Open "][aria-busy="false"]')).toHaveCount(1);
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expect(page).toHaveURL(/\/social-accounts$/);
  expect(traffic.sent.some(reachesThreads)).toBe(false);
});

test('a limited photo refresh keeps the previous image and explains when to retry', async ({ page }) => {
  const { row, image, writes } = await openAccounts(page, 'limited');
  await row.locator('[data-account-menu]').press('Enter');
  await page.getByRole('menuitem', { name: 'Refresh photo' }).click();
  await expect(page.locator('[data-sonner-toast]')).toContainText('You can refresh this photo again in 2 minutes.');
  await expect(image).toHaveAttribute('src', OLD);
  expect(writes).toEqual([`POST ${REFRESH}`]);
});
