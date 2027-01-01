import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './traffic.ts';

const studio = { id: 'studio', network: 'bluesky', handle: 'studio.test', name: 'Studio', state: 'connected' };
const lab = { id: 'lab', network: 'bluesky', handle: 'lab.test', name: 'Lab', state: 'connected' };
const mastodon = { id: 'mastodon', network: 'mastodon', handle: 'studio@social.test', name: 'Studio', state: 'connected' };
const linkedin = { id: 'linkedin', network: 'linkedin', handle: '', name: 'Studio', state: 'connected' };

async function serveHistory(page: Page) {
  const now = Date.now();
  function delivery(id: string, title: string, socialAccount: typeof studio, hoursAgo: number) {
    return {
      id, draftId: id, title, excerpt: hoursAgo === 1 ? 'Your drafts now save as you type. Pick up where you left off on any device.'
        : 'What would make writing a post easier for you?', state: 'posted', network: socialAccount.network, socialAccount,
      publishAt: new Date(now - (hoursAgo + 1) * 3_600_000).toISOString(),
      postedAt: new Date(now - hoursAgo * 3_600_000).toISOString(),
      url: null, problem: null, changed: false, scheduledBy: null,
    };
  }
  const longTitle = 'A field guide to the work that went into gathering examples, drawing maps and writing notes';
  const posts = [
    delivery('studio-older', 'Studio notes', studio, 4),
    delivery('lab-latest', 'Lab release', lab, 2),
    delivery('studio-latest', 'Studio release', studio, 1),
    delivery('lab-older', 'Lab notes', lab, 5),
    delivery('mastodon-latest', longTitle, mastodon, 1),
    delivery('mastodon-older', 'Mastodon notes', mastodon, 2),
    delivery('linkedin-latest', 'LinkedIn release', linkedin, 1),
    delivery('linkedin-older', 'LinkedIn notes', linkedin, 2),
  ];
  await page.route((url) => url.pathname === '/api/posts/deliveries' && url.searchParams.has('from') && url.searchParams.has('to'),
    (route) => route.fulfill({ json: { posts, total: posts.length, next: null } }));
}

const selector = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const compare = (page: Page) => page.getByRole('button', { name: 'Compare posts', exact: true });
const check = (page: Page) => page.getByRole('button', { name: 'Check counts', exact: true });
const table = (page: Page) => page.getByRole('table', { name: 'Post comparison', exact: true });
const engagement = (url: URL) => /^\/api\/posts\/[^/]+\/engagement$/.test(url.pathname);
const countRead = (id: string) => `GET /api/posts/${id}/engagement`;
const countCells = (page: Page, metric: string) => table(page).getByRole('row')
  .filter({ has: page.getByRole('rowheader', { name: metric, exact: true }) }).getByRole('cell');

test('compares only two requested Bluesky deliveries from the same account', async ({ page, traffic }) => {
  await serveHistory(page);
  await page.route(engagement, (route) => route.fulfill({
    json: new URL(route.request().url()).pathname === '/api/posts/lab-latest/engagement'
      ? { status: 'available', likes: 9, replies: 0, reposts: 4, quotes: null }
      : { status: 'unavailable' },
  }));

  await page.goto('/analytics');
  const nextPost = page.getByRole('region', { name: 'Plan your next post' });
  await expect(page.locator('details summary').getByText('Studio release', { exact: true })).toBeVisible();
  await expect(nextPost.getByText('Studio release', { exact: true })).toBeVisible();
  await expect(compare(page)).toBeVisible();

  const network = selector(page, 'Network');
  await network.selectOption('linkedin');
  await expect(page.locator('details summary').getByText('LinkedIn notes', { exact: true })).toBeVisible();
  await expect(nextPost.getByText('LinkedIn release', { exact: true })).toBeVisible();
  await expect(compare(page)).toBeHidden();
  await network.selectOption('bluesky');
  await compare(page).click();

  const first = selector(page, 'First post');
  const second = selector(page, 'Second post');
  await expect(first).toHaveValue('studio-latest');
  await expect(second).toHaveValue('studio-older');
  await expect(page.getByRole('button', { name: 'Draft a follow-up to first post' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Draft a follow-up to second post' })).toBeVisible();
  await first.selectOption('lab-latest');
  await expect(second).toHaveValue('lab-older');
  await expect(second.locator('option[value="lab-latest"], option[value^="studio-"]')).toHaveCount(0);

  const reads = () => traffic.sent.filter(({ url }) => engagement(new URL(url)))
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`).sort();
  expect(reads()).toEqual([]);
  await check(page).click();

  await expect(countCells(page, 'Likes').first()).toHaveText('9');
  await expect(countCells(page, 'Replies').first()).toHaveText('0');
  await expect(countCells(page, 'Reposts').first()).toHaveText('4');
  await expect(countCells(page, 'Quotes').first()).toContainText('Unavailable');
  await expect(countCells(page, 'Replies').nth(1)).toContainText('Unavailable');
  expect(reads()).toEqual([countRead('lab-latest'), countRead('lab-older')]);

  const search = page.getByRole('searchbox', { name: 'Search titles and excerpts' });
  await search.fill('Lab release');
  await expect(table(page)).toBeHidden();
  await expect(compare(page)).toBeHidden();
  await search.clear();
  if (await first.isHidden()) await compare(page).click();
  await expect(check(page)).toBeVisible();
  await expect(table(page)).toBeHidden();
  expect(reads()).toEqual([countRead('lab-latest'), countRead('lab-older')]);
});

test('compares Mastodon counts at 320 pixels and ignores a read after changing filters', async ({ page, traffic }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await serveHistory(page);

  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reads = () => traffic.sent.filter(({ url }) => engagement(new URL(url)));
  await page.route(engagement, async (route) => {
    await gate;
    const isLatest = new URL(route.request().url()).pathname === '/api/posts/mastodon-latest/engagement';
    await route.fulfill({
      json: { status: 'available', network: 'mastodon', favourites: isLatest ? 321 : 7, replies: 0, boosts: 3, acceptedQuotes: null },
    });
  });

  await page.goto('/analytics');
  const network = selector(page, 'Network');
  await network.selectOption('mastodon');
  await compare(page).click();
  expect(reads()).toHaveLength(0);

  const lateResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/posts/mastodon-latest/engagement');
  try {
    await check(page).click();
    await expect.poll(() => reads().map(({ url }) => new URL(url).pathname).sort()).toEqual([
      '/api/posts/mastodon-latest/engagement',
      '/api/posts/mastodon-older/engagement',
    ]);
    await network.selectOption('');
    await expect(compare(page)).toBeVisible();
    await expect(table(page)).toBeHidden();
    await network.selectOption('mastodon');
    if (await selector(page, 'First post').isHidden()) await compare(page).click();
    await expect(check(page)).toBeEnabled();
  } finally {
    release();
  }

  expect(await (await lateResponse).finished()).toBeNull();
  await expect(table(page)).toBeHidden();
  expect(reads()).toHaveLength(2);
  await check(page).click();
  await expect(countCells(page, 'Favorites')).toHaveText(['321', '7']);
  await expect(countCells(page, 'Replies')).toHaveText(['0', '0']);
  await expect(countCells(page, 'Boosts')).toHaveText(['3', '3']);
  await expect(countCells(page, 'Accepted quotes').first()).toContainText('Unavailable');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(reads()).toHaveLength(4);
});

test('checks counts from an account filter and keeps a missing value distinct from a failed lookup', async ({ page }) => {
  await serveHistory(page);
  let limited = false;
  await page.route(engagement, (route) => {
    const first = new URL(route.request().url()).pathname.includes('studio-latest');
    if (limited && first) return route.fulfill({ status: 429, json: {} });
    return route.fulfill({ json: { status: 'available', likes: first ? 128 : 72, replies: first ? 8 : 21,
      reposts: first ? 5 : 0, quotes: first ? null : 2 } });
  });
  await page.goto('/analytics');
  await selector(page, 'Account').selectOption('studio');
  await compare(page).press('Enter');
  await check(page).press('Enter');
  await expect(countCells(page, 'Replies')).toHaveText(['8', '21']);
  await expect(countCells(page, 'Quotes').first()).toContainText('Unavailable');
  await expect(page.getByText('The second post has 13 more replies.')).toBeVisible();
  const directory = process.env.BUILTIZ_ANALYTICS_SCREENSHOTS;
  if (directory) {
    await mkdir(directory, { recursive: true });
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole('region', { name: 'Compare two posts' }).screenshot({
        path: join(directory, 'compare-' + width + '.png'), animations: 'disabled',
      });
    }
  }
  limited = true;
  await check(page).click();
  await expect(page.getByText(/Wait a minute before checking again/)).toBeVisible();
  await expect(countCells(page, 'Likes').first()).toContainText('Unavailable');
  await expect(countCells(page, 'Likes').last()).toHaveText('72');
  await expect(page.getByText('The second post has 13 more replies.')).toBeHidden();
  await selector(page, 'First post').selectOption('studio-older');
  await expect(table(page)).toBeHidden();
  await expect(page.getByText(/Wait a minute before checking again/)).toBeHidden();
});
