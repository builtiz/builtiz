import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { PERSON } from './person.ts';
import { expect, test } from './traffic.ts';

const RELEASE_TITLE = 'Sample release notes';
const FIELD_GUIDE_TITLE = 'Sample field guide';
const RELEASE_BLUESKY_URL = 'https://bsky.app/profile/sample-studio.test/post/sample-release';
const RELEASE_MASTODON_URL = 'https://sample-mastodon.test/@studio/123';
const RELEASE_LINKEDIN_URL = 'https://www.linkedin.com/feed/update/urn:li:share:1000/';
const GUIDE_URL = 'https://bsky.app/profile/sample-lab.test/post/sample-guide';

const studio = { id: 'sample-studio', network: 'bluesky', handle: 'sample-studio.test', name: 'Sample Studio', state: 'connected' };
const team = { id: 'sample-team', network: 'linkedin', handle: '', name: 'Sample Team', state: 'connected' };
const lab = { id: 'sample-lab', network: 'bluesky', handle: 'sample-lab.test', name: 'Sample Lab', state: 'connected' };

function samplePosts(includeMastodon = false) {
  const now = Date.now();
  function delivery(id: string, draftId: string, title: string, excerpt: string, socialAccount: typeof studio, url: string, hoursAgo: number) {
    return {
      id, draftId, title, excerpt, state: 'posted', publishAt: new Date(now - (hoursAgo + 1) * 3_600_000).toISOString(),
      postedAt: new Date(now - hoursAgo * 3_600_000).toISOString(), network: socialAccount.network, socialAccount,
      url, problem: null, changed: false, scheduledBy: null,
    };
  }

  const mastodon = { id: 'sample-mastodon', network: 'mastodon', handle: 'studio@sample-mastodon.test', name: 'Sample Studio', state: 'connected' };
  const posts = [
    delivery('sample-release-bluesky', 'sample-release', RELEASE_TITLE, 'Sample Bluesky release excerpt', studio, RELEASE_BLUESKY_URL, 2),
    delivery('sample-release-linkedin', 'sample-release', RELEASE_TITLE, 'Sample LinkedIn release excerpt', team, RELEASE_LINKEDIN_URL, 3),
    delivery('sample-guide-bluesky', 'sample-guide', FIELD_GUIDE_TITLE, 'Sample maple tree field guide', lab, GUIDE_URL, 26),
  ];
  if (includeMastodon) {
    posts.push(delivery('sample-release-mastodon', 'sample-release', RELEASE_TITLE, 'Sample Mastodon release excerpt', mastodon, RELEASE_MASTODON_URL, 4));
  }
  return posts;
}

async function servePosted(page: Page, answer: () => { status?: number; json: object }) {
  await page.route((url) => url.pathname === '/api/posts/deliveries' && url.searchParams.has('from') && url.searchParams.has('to'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill(answer());
  });
}

async function serveDeliveryDates(page: Page, deliveries: ReturnType<typeof samplePosts>) {
  await page.route((url) => url.pathname === '/api/posts/deliveries', async (route) => {
    const url = new URL(route.request().url());
    const from = Date.parse(url.searchParams.get('from') ?? '');
    const to = Date.parse(url.searchParams.get('to') ?? '');
    const posts = deliveries.filter((row) => Date.parse(row.postedAt) >= from && Date.parse(row.postedAt) < to);
    await route.fulfill({ json: { posts, total: posts.length, next: null } });
  });
}

async function screenshot(page: Page, name: string) {
  const directory = process.env.BUILTIZ_ANALYTICS_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(directory, name + '.png'), fullPage: true, animations: 'disabled' });
}

const summary = (page: Page, title: string) => page.locator('summary').filter({ hasText: title });
const csv = (page: Page) => page.getByRole('button', { name: 'Export CSV' });

test('keeps the same matching version in the totals, network chart and export', async ({ page }) => {
  await servePosted(page, () => ({ json: { posts: samplePosts(), total: 2, next: null } }));
  await page.goto('/analytics');
  await page.getByRole('searchbox', { name: 'Search titles and excerpts', exact: true }).fill('Bluesky release excerpt');
  const totals = page.locator('dl').filter({ hasText: 'Days active' });
  await expect(totals.locator('div').filter({ hasText: 'Deliveries' }).locator('dd')).toHaveText('1');
  const chart = page.locator('section').filter({ hasText: 'Deliveries by account' });
  const studioButton = chart.getByRole('button', { name: /sample-studio\.test/i });
  await expect(chart.getByRole('button')).toHaveCount(1);
  await studioButton.click();
  await expect(summary(page, RELEASE_TITLE)).toBeVisible();
  const account = page.getByRole('combobox', { name: 'Account', exact: true });
  await expect(account).toHaveValue(studio.id);
  await studioButton.click();
  await expect(account).toHaveValue('');
  const download = page.waitForEvent('download');
  await csv(page).click();
  const contents = await readFile(await (await download).path(), 'utf8');
  expect(contents).toContain(RELEASE_BLUESKY_URL);
  expect(contents).not.toContain(RELEASE_LINKEDIN_URL);
});

test('groups deliveries, shows their versions, and filters the downloaded history', async ({ page, traffic }) => {
  const posts = samplePosts();
  await servePosted(page, () => ({ json: { posts, total: 2, next: null } }));
  await page.goto('/analytics');

  await expect(page.getByRole('heading', { name: 'Analytics', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Period', exact: true })).toBeVisible();
  const release = summary(page, RELEASE_TITLE);
  const guide = summary(page, FIELD_GUIDE_TITLE);
  await expect(release).toHaveCount(1);
  await expect(guide).toBeVisible();
  await release.press('Enter');
  await expect(page.locator(`a[href="${RELEASE_BLUESKY_URL}"]`)).toBeVisible();
  await expect(page.locator(`a[href="${RELEASE_LINKEDIN_URL}"]`)).toBeVisible();
  await screenshot(page, 'analytics-desktop');

  const network = page.getByRole('combobox', { name: 'Network', exact: true });
  await network.selectOption({ label: 'LinkedIn' });
  await expect(release).toBeVisible();
  await expect(guide).toHaveCount(0);
  await network.selectOption({ label: 'Bluesky' });
  await expect(guide).toBeVisible();

  const account = page.getByRole('combobox', { name: 'Account', exact: true });
  const labOption = account.locator('option').filter({ hasText: /Sample Lab|sample-lab\.test/i });
  await expect(labOption).toHaveCount(1);
  await account.selectOption({ value: (await labOption.getAttribute('value'))! });
  await expect(release).toHaveCount(0);
  await expect(guide).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Search titles and excerpts', exact: true });
  await search.fill('release');
  await expect(guide).toHaveCount(0);
  await search.fill('maple tree');
  await expect(guide).toBeVisible();

  await page.getByRole('combobox', { name: 'Period', exact: true }).selectOption('7');
  await expect(guide).toBeVisible();
  await expect(account).toHaveValue('sample-lab');
  await expect(network).toHaveValue('bluesky');
  const download = page.waitForEvent('download');
  await csv(page).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toMatch(/\.csv$/i);
  const contents = await readFile(await saved.path(), 'utf8');
  expect(contents).toContain(FIELD_GUIDE_TITLE);
  expect(contents).toContain(GUIDE_URL);
  expect(contents).not.toContain(RELEASE_TITLE);

  const requests = traffic.sent.filter(({ url }) => /\/api\/posts\/deliveries\?/.test(url));
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'GET']);
});

test('keeps a compatible account selected across network controls and clears it on a different network', async ({ page }) => {
  await servePosted(page, () => ({ json: { posts: samplePosts(), total: 2, next: null } }));
  await page.goto('/analytics');
  const network = page.getByRole('combobox', { name: 'Network', exact: true });
  const account = page.getByRole('combobox', { name: 'Account', exact: true });
  const totals = page.locator('dl').filter({ hasText: 'Days active' });
  const deliveries = totals.locator('div').filter({ hasText: 'Deliveries' }).locator('dd');
  const chart = page.locator('section').filter({ hasText: 'Deliveries by account' });
  const studioButton = chart.getByRole('button', { name: /sample-studio\.test/i });
  const release = summary(page, RELEASE_TITLE);
  const guide = summary(page, FIELD_GUIDE_TITLE);
  const studioLink = page.locator(`a[href="${RELEASE_BLUESKY_URL}"]`);
  const labLink = page.locator(`a[href="${GUIDE_URL}"]`);
  const teamLink = page.locator(`a[href="${RELEASE_LINKEDIN_URL}"]`);

  await expect(release).toBeVisible();
  await expect(guide).toBeVisible();
  await account.selectOption(studio.id);
  await release.click();
  const studioScope = async (networkValue: string) => {
    await expect(network).toHaveValue(networkValue);
    await expect(account).toHaveValue(studio.id);
    await expect(deliveries).toHaveText('1');
    await expect(studioLink).toBeVisible();
    await expect(teamLink).toHaveCount(0);
    await expect(guide).toHaveCount(0);
  };
  await studioScope('');
  await expect(studioButton).toHaveAttribute('aria-pressed', 'true');
  await expect(chart.getByRole('button')).toHaveCount(1);
  await network.selectOption('bluesky');
  await studioScope('bluesky');
  await network.selectOption({ label: 'All networks' });
  await studioScope('');

  const studioDownload = page.waitForEvent('download');
  await csv(page).click();
  const studioCsv = await readFile(await (await studioDownload).path(), 'utf8');
  expect(studioCsv).toContain(RELEASE_BLUESKY_URL);
  expect(studioCsv).not.toContain(RELEASE_LINKEDIN_URL);
  expect(studioCsv).not.toContain(GUIDE_URL);

  await account.selectOption(lab.id);
  await expect(deliveries).toHaveText('1');
  await expect(release).toHaveCount(0);
  await guide.click();
  await expect(labLink).toBeVisible();
  await network.selectOption('bluesky');
  await expect(account).toHaveValue(lab.id);
  await expect(labLink).toBeVisible();
  const labDownload = page.waitForEvent('download');
  await csv(page).click();
  const labCsv = await readFile(await (await labDownload).path(), 'utf8');
  expect(labCsv).toContain(GUIDE_URL);
  expect(labCsv).not.toContain(RELEASE_BLUESKY_URL);
  expect(labCsv).not.toContain(RELEASE_LINKEDIN_URL);

  await network.selectOption('linkedin');
  await expect(account).toHaveValue('');
  await expect(deliveries).toHaveText('1');
  await expect(guide).toHaveCount(0);
  await release.click();
  await expect(teamLink).toBeVisible();
  await expect(studioLink).toHaveCount(0);
});

test('waits for fresh totals and export when returning to 30 days before the 7-day read finishes', async ({ page }) => {
  const requests: URL[] = [];
  let finishWeek!: () => void;
  let finishMonth!: () => void;
  let markWeekFinished!: () => void;
  const weekFinished = new Promise<void>((resolve) => { markWeekFinished = resolve; });
  const weekPending = new Promise<void>((resolve) => { finishWeek = resolve; });
  const monthPending = new Promise<void>((resolve) => { finishMonth = resolve; });
  const posts = samplePosts();
  const releaseOnly = posts.filter((post) => post.draftId === 'sample-release');
  const guideOnly = posts.filter((post) => post.draftId === 'sample-guide');

  await page.route((url) => url.pathname === '/api/posts/deliveries' && url.searchParams.has('from') && url.searchParams.has('to'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    requests.push(new URL(route.request().url()));
    if (requests.length === 1) return route.fulfill({ json: { posts, total: posts.length, next: null } });
    if (requests.length === 2) {
      await weekPending;
      // The app may have canceled the stale request by the time it is released.
      try {
        await route.fulfill({ json: { posts: releaseOnly, total: releaseOnly.length, next: null } });
      } catch {
        // A canceled request may no longer take a response.
      } finally {
        markWeekFinished();
      }
      return;
    }
    await monthPending;
    await route.fulfill({ json: { posts: guideOnly, total: guideOnly.length, next: null } });
  });

  await page.goto('/analytics');
  const period = page.getByRole('combobox', { name: 'Period', exact: true });
  const totals = page.locator('dl').filter({ hasText: 'Days active' });
  const deliveries = totals.locator('div').filter({ hasText: 'Deliveries' }).locator('dd');
  try {
    await expect(period).toHaveValue('30');
    await expect(deliveries).toHaveText('3');
    await expect(csv(page)).toBeEnabled();

    await period.selectOption('7');
    await expect.poll(() => requests.length).toBe(2);
    await expect(totals).toHaveCount(0);
    await expect(csv(page)).toBeDisabled();

    await period.selectOption('30');
    await expect.poll(() => requests.length).toBe(3);
    expect(requests[1]!.searchParams.get('from')).not.toBe(requests[0]!.searchParams.get('from'));
    expect(requests[2]!.searchParams.get('from')).toBe(requests[0]!.searchParams.get('from'));
    expect(requests[2]!.searchParams.get('to')).toBe(requests[0]!.searchParams.get('to'));
    await expect(totals).toHaveCount(0);
    await expect(csv(page)).toBeDisabled();
    await expect(summary(page, RELEASE_TITLE)).toHaveCount(0);
    await expect(summary(page, FIELD_GUIDE_TITLE)).toHaveCount(0);

    finishWeek();
    await weekFinished;
    await expect(totals).toHaveCount(0);
    await expect(csv(page)).toBeDisabled();
    finishMonth();
    await expect(deliveries).toHaveText('1');
    await expect(summary(page, FIELD_GUIDE_TITLE)).toBeVisible();
    await expect(summary(page, RELEASE_TITLE)).toHaveCount(0);
    const download = page.waitForEvent('download');
    await csv(page).click();
    const contents = await readFile(await (await download).path(), 'utf8');
    expect(contents).toContain(GUIDE_URL);
    expect(contents).not.toContain(RELEASE_BLUESKY_URL);
    expect(contents).not.toContain(RELEASE_LINKEDIN_URL);
  } finally {
    finishWeek();
    finishMonth();
  }
});

test('shows a retry on a failed read and the empty state once a read succeeds', async ({ page, traffic }) => {
  let failed = true;
  await servePosted(page, () => failed
    ? { status: 503, json: { message: 'Sample outage' } }
    : { json: { posts: [], total: 0, next: null } });

  await page.goto('/analytics');
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  const empty = page.getByText('No deliveries in this period', { exact: true });
  await expect(retry).toBeVisible();
  await expect(empty).toHaveCount(0);
  await expect(page.getByText('0', { exact: true })).toHaveCount(0);
  await expect(csv(page).and(page.locator(':enabled'))).toHaveCount(0);
  await screenshot(page, 'analytics-error');

  failed = false;
  await retry.click();
  await expect(empty).toBeVisible();
  await expect(retry).toHaveCount(0);
  await screenshot(page, 'analytics-empty');
  await expect(page.getByRole('link', { name: 'Write a post' })).toHaveAttribute('href', '/drafts/new');

  const posts = samplePosts();
  await servePosted(page, () => ({ json: { posts, total: 2, next: null } }));
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(summary(page, RELEASE_TITLE)).toBeVisible();
  expect(traffic.sent.filter(({ url }) => /\/api\/posts\/deliveries\?/.test(url))).toHaveLength(3);
});

for (const width of [375, 320]) {
  test(`fits the populated delivery list in ${width} px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 820 });
    await servePosted(page, () => ({ json: { posts: samplePosts(), total: 2, next: null } }));
    await page.goto('/analytics');

    await expect(summary(page, RELEASE_TITLE)).toBeVisible();
    await summary(page, RELEASE_TITLE).click();
    await expect(page.locator(`a[href="${RELEASE_LINKEDIN_URL}"]`)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const search = page.getByRole('searchbox', { name: 'Search titles and excerpts', exact: true });
    await expect(search).toBeVisible();
    const box = await search.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    await screenshot(page, `analytics-${width}`);
    if (width === 320) {
      const period = page.getByRole('combobox', { name: 'Period', exact: true });
      await period.selectOption('custom');
      const followingFields = [
        page.getByRole('combobox', { name: 'Network', exact: true }),
        page.getByRole('combobox', { name: 'Account', exact: true }),
        search,
        page.getByLabel('From', { exact: true }),
        page.getByLabel('Through', { exact: true }),
      ];
      // Opening a post can scroll the first field above the viewport. Compare each field to its predecessor.
      await expect(period).toBeVisible();
      const first = (await period.boundingBox())!;
      let bottom = first.y + first.height;
      for (const field of followingFields) {
        await expect(field).toBeVisible();
        const fieldBox = (await field.boundingBox())!;
        expect(fieldBox.x).toBeCloseTo(first.x, 0);
        expect(fieldBox.width).toBeCloseTo(first.width, 0);
        expect(fieldBox.y).toBeGreaterThanOrEqual(bottom);
        bottom = fieldBox.y + fieldBox.height;
      }
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    expect(traffic.sent.some(({ url }) => /\/api\/posts\/deliveries\?/.test(url))).toBe(true);
  });
}

test('asks for Bluesky counts on demand and distinguishes zero, missing and temporarily unavailable data', async ({ page }) => {
  await servePosted(page, () => ({ json: { posts: samplePosts(), total: 2, next: null } }));
  const reads: string[] = [];
  await page.route('**/api/posts/*/engagement', (route) => {
    reads.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
    if (reads.length === 1) return route.fulfill({ json: { status: 'available', likes: 27, replies: 0, reposts: 5, quotes: null } });
    if (reads.length === 2) return route.fulfill({ status: 429, json: {} });
    if (reads.length === 3) return route.fulfill({ json: { status: 'available', network: 'mastodon', favourites: 999, replies: 0, boosts: 5, acceptedQuotes: 7 } });
    return route.fulfill({ json: { status: 'unavailable' } });
  });
  await page.goto('/analytics');
  await summary(page, RELEASE_TITLE).click();
  const check = page.getByRole('button', { name: 'Show Bluesky stats', exact: true });
  await expect(check).toHaveCount(1);
  expect(reads).toHaveLength(0);
  await check.click();
  const report = page.getByRole('status').filter({ hasText: 'All-time counts on Bluesky' });
  for (const [label, count] of [['Likes', '27'], ['Replies', '0'], ['Reposts', '5'], ['Quotes', 'Unavailable']] as const) {
    await expect(report.locator('dl > div').filter({ hasText: label }).locator('dd')).toContainText(count);
  }
  await screenshot(page, 'analytics-engagement');
  const refresh = page.getByRole('button', { name: 'Refresh counts' });
  await refresh.click();
  await expect(page.getByText('Wait a minute before checking again.')).toBeVisible();
  await expect(page.getByText('Last known counts on Bluesky')).toBeVisible();
  await refresh.click();
  await expect(page.getByText('We couldn’t get the latest counts. Try again later.')).toBeVisible();
  await expect(page.getByText('Last known counts on Bluesky')).toBeVisible();
  await expect(page.getByText('999', { exact: true })).toHaveCount(0);
  await refresh.click();
  await expect(page.getByText('Bluesky counts aren’t available for this post.')).toBeVisible();
  await expect(page.getByText('Last known counts on Bluesky')).toHaveCount(0);
  expect(reads).toEqual(Array(4).fill('GET /api/posts/sample-release-bluesky/engagement'));
});

test('shows only the requested Mastodon delivery counts and keeps the last read through an outage', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await servePosted(page, () => ({ json: { posts: samplePosts(true), total: 2, next: null } }));
  const reads: string[] = [];
  const mastodon = { status: 'available', network: 'mastodon', favourites: 12, replies: 0, boosts: 3, acceptedQuotes: null };
  await page.route('**/api/posts/*/engagement', (route) => {
    reads.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
    if (reads.length === 1) return route.fulfill({ json: { status: 'available', likes: 999, replies: 1, reposts: 5, quotes: null } });
    if (reads.length === 2) return route.fulfill({ json: mastodon });
    if (reads.length === 3) return route.fulfill({ status: 503, json: {} });
    if (reads.length === 4) return route.fulfill({ json: { ...mastodon, acceptedQuotes: 2 } });
    return route.fulfill({ json: { status: 'unavailable' } });
  });

  await page.goto('/analytics');
  await summary(page, RELEASE_TITLE).click();
  const showMastodon = page.getByRole('button', { name: 'Show Mastodon stats', exact: true });
  const showBluesky = page.getByRole('button', { name: 'Show Bluesky stats', exact: true });
  const refresh = page.getByRole('button', { name: 'Refresh counts', exact: true });
  const report = page.getByRole('status').filter({ hasText: 'Current counts from your Mastodon address' });
  const previous = page.getByText('Last known counts from your Mastodon address', { exact: true });
  const unavailable = page.getByText('Mastodon counts aren’t available for this post.', { exact: true });
  const error = page.getByText('We couldn’t get the latest counts. Try again later.', { exact: true });
  await expect(showMastodon).toBeVisible();
  await expect(showBluesky).toBeVisible();
  await expect(page.getByRole('button', { name: /^Show .* stats$/ })).toHaveCount(2);
  expect(reads).toHaveLength(0);

  await showMastodon.click();
  await expect(error).toBeVisible();
  await expect(page.getByText('999', { exact: true })).toHaveCount(0);
  await expect(report).toHaveCount(0);

  await showMastodon.click();
  for (const [label, count] of [['Favorites', '12'], ['Replies', '0'], ['Boosts', '3'], ['Accepted quotes', 'Unavailable']] as const) {
    await expect(report.locator('dl > div').filter({ hasText: label }).locator('dd')).toContainText(count);
  }
  await expect(report.locator('dt')).toHaveText(['Favorites', 'Replies', 'Boosts', 'Accepted quotes']);
  await expect(page.getByText('Mastodon, @studio@sample-mastodon.test', { exact: true })).toBeVisible();
  await screenshot(page, 'analytics-mastodon-320');
  await expect(showBluesky).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await refresh.click();
  await expect(error).toBeVisible();
  await expect(previous).toBeVisible();
  await expect(unavailable).toHaveCount(0);

  await refresh.click();
  await expect(report.locator('dl > div').filter({ hasText: 'Accepted quotes' }).locator('dd')).toHaveText('2');
  await expect(error).toHaveCount(0);

  await refresh.click();
  await expect(unavailable).toBeVisible();
  await expect(previous).toHaveCount(0);
  await expect(report).toHaveCount(0);
  expect(reads).toEqual(Array(5).fill('GET /api/posts/sample-release-mastodon/engagement'));
});

test('rejects inverted custom ranges and restores the full report', async ({ page }) => {
  await servePosted(page, () => ({ json: { posts: samplePosts(), total: 2, next: null } }));
  await page.goto('/analytics');
  const period = page.getByRole('combobox', { name: 'Period' });
  await period.selectOption('custom');
  await expect(period).toHaveValue('custom');
  const from = page.getByLabel('From', { exact: true });
  const through = page.getByLabel('Through', { exact: true });
  await expect(from).toHaveValue(/\d{4}-\d{2}-\d{2}/);
  await through.fill('2000-01-01');
  await expect(page.getByText('Choose up to 90 days ending today or earlier.')).toBeVisible();
  await expect(csv(page)).toBeDisabled();
  const reset = page.getByRole('button', { name: 'Reset filters' });
  await expect(reset).toHaveAttribute('data-variant', 'ghost');
  await reset.click();
  await expect(period).toHaveValue('30');
  await expect(csv(page)).toBeEnabled();
});

test('chooses a day with deliveries from the native picker while keeping the full chart visible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  const posts = samplePosts();
  // Separate the days regardless of the runner's time zone or the hour the test runs.
  const now = Date.now();
  posts.forEach((post, index) => {
    const age = index === 2 ? 50 : 2;
    post.postedAt = new Date(now - age * 3_600_000).toISOString();
    post.publishAt = post.postedAt;
  });
  await servePosted(page, () => ({ json: { posts, total: 2, next: null } }));
  await page.goto('/analytics');
  const period = page.getByRole('combobox', { name: 'Period', exact: true });
  const picker = page.getByRole('combobox', { name: 'Activity day', exact: true });
  await period.selectOption('90');
  await page.getByRole('combobox', { name: 'Group by' }).selectOption('day');
  await expect(picker.locator('option')).toHaveText(['All days', / · 2 delivered$/, / · 1 delivered$/]);
  await expect(picker).toHaveValue('');
  await expect(page.getByRole('button', { name: /, \d+ delivered$/ })).toHaveCount(90);
  const earlier = (await picker.locator('option').last().getAttribute('value'))!;
  await picker.selectOption(earlier);
  await expect(period).toHaveValue('90');
  await expect(page.getByRole('button', { name: /, \d+ delivered$/ })).toHaveCount(90);
  await expect(picker).toHaveValue(earlier);
  await expect(summary(page, FIELD_GUIDE_TITLE)).toBeVisible();
  await expect(summary(page, RELEASE_TITLE)).toHaveCount(0);

  await page.getByRole('button', { name: 'Show all dates' }).click();
  await expect(picker).toHaveValue('');
  await expect(period).toHaveValue('90');
  await expect(summary(page, RELEASE_TITLE)).toBeVisible();
});

test('compares equal periods on request and switches between posts and deliveries', async ({ page, traffic }) => {
  const current = samplePosts();
  const earlier = current.slice(0, 2).map((post) => ({
    ...post,
    id: 'earlier-' + post.id,
    draftId: 'earlier-' + post.draftId,
    postedAt: new Date(Date.now() - 35 * 86_400_000).toISOString(),
  }));
  await serveDeliveryDates(page, [...current, ...earlier]);
  await page.goto('/analytics');
  const chart = page.getByRole('region', { name: 'Posting activity' });
  const compare = chart.getByRole('button', { name: 'Compare previous period' });
  await expect(compare).toBeVisible();
  const reads = () => traffic.sent.filter(({ url }) => new URL(url).pathname === '/api/posts/deliveries');
  expect(reads()).toHaveLength(1);
  await compare.click();
  const status = chart.getByRole('status');
  await expect(status).toContainText(/3 delivered in this period · 2 delivered in .+ \(\+1\)/);
  await chart.getByRole('combobox', { name: 'Count', exact: true }).selectOption('posts');
  await expect(status).toContainText(/2 posts in this period · 1 post in .+ \(\+1\)/);
  await chart.getByRole('combobox', { name: 'Group by' }).selectOption('week');
  await expect(chart.getByRole('combobox', { name: 'Activity week' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Network', exact: true }).selectOption('linkedin');
  await expect(status).toContainText(/1 post in this period · 1 post in .+ \(0\)/);
  expect(reads()).toHaveLength(2);
  const [first, previous] = reads().map(({ url }) => new URL(url));
  expect(previous!.searchParams.get('to')).toBe(first!.searchParams.get('from'));
});

test('explains when one post appears in multiple activity bars', async ({ page, traffic }) => {
  const [first, second] = samplePosts();
  await serveDeliveryDates(page, [first!, { ...second!, postedAt: new Date(Date.now() - 10 * 86_400_000).toISOString() }]);
  await page.goto('/analytics');
  const chart = page.getByRole('region', { name: 'Posting activity' });
  const count = chart.getByRole('combobox', { name: 'Count', exact: true });
  const note = chart.getByText(/The total counts it once/);
  await count.selectOption('posts');
  await expect(note).toContainText('once per day');
  await chart.getByRole('combobox', { name: 'Group by' }).selectOption('week');
  await expect(note).toContainText('once per week');
  await count.selectOption('deliveries');
  await expect(note).toHaveCount(0);
  expect(traffic.sent.filter(({ url }) => new URL(url).pathname === '/api/posts/deliveries')).toHaveLength(1);
});

for (const filtered of [false, true]) {
  test(filtered ? 'compares a filter with no current matches' : 'compares a period with no current deliveries', async ({ page, traffic }) => {
    if (!filtered) await page.setViewportSize({ width: 375, height: 850 });
    const current = filtered ? samplePosts() : [];
    const [example] = samplePosts();
    const prior = {
      ...example!,
      id: 'prior-only',
      draftId: 'prior-only',
      title: 'Previous release',
      postedAt: new Date(Date.now() - 35 * 86_400_000).toISOString(),
    };
    await serveDeliveryDates(page, [...current, prior]);
    await page.goto('/analytics');
    const chart = page.getByRole('region', { name: 'Posting activity' });
    const compare = chart.getByRole('button', { name: 'Compare previous period' });
    const reads = () => traffic.sent.filter(({ url }) => new URL(url).pathname === '/api/posts/deliveries');
    if (!filtered) await expect(page.getByRole('heading', { name: 'No deliveries in this period' })).toBeVisible();
    await expect(compare).toBeVisible();
    expect(reads()).toHaveLength(1);
    await compare.click();

    const status = chart.getByRole('status');
    await expect(status).toContainText(filtered ? '3 delivered in this period' : '0 delivered in this period');
    if (filtered) {
      await page.getByRole('searchbox', { name: 'Search titles and excerpts' }).fill(prior.title);
      await expect(page.getByRole('heading', { name: 'No posts match your filters' })).toBeVisible();
    }
    await expect(chart.getByRole('combobox', { name: 'Group by' })).toHaveCount(0);
    await expect(chart.getByRole('combobox', { name: 'Activity day' })).toHaveCount(0);
    await expect(status).toContainText(/0 delivered in this period · 1 delivered in .+ \(-1\)/);
    await chart.getByRole('combobox', { name: 'Count', exact: true }).selectOption('posts');
    await expect(status).toContainText(/0 posts in this period · 1 post in .+ \(-1\)/);
    const primary = page.locator('[data-slot="button"][data-variant="default"]:visible');
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveText(filtered ? 'Reset filters' : 'Open Calendar');
    if (!filtered) await expect(primary).toHaveAttribute('href', '/calendar');
    await screenshot(page, filtered ? 'empty-filter' : 'empty-month-phone');
    expect(reads()).toHaveLength(2);
  });
}

test('returns from sign-in to the exact assistant window and keeps search private on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const account = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
  const from = '2026-03-08T15:00:00.005Z';
  const to = '2026-03-08T16:00:00.000Z';
  const { accountId } = await (await page.request.get('/api/me')).json() as { accountId: string };
  const link = '/analytics?' + new URLSearchParams({ workspace: accountId.slice(-12), from, to, network: 'bluesky', account, reapplySearch: '1' });
  const rows = samplePosts().map((row) => ({
    ...row, postedAt: from, socialAccount: row.socialAccount.id === studio.id ? { ...studio, id: account } : row.socialAccount,
  }));
  const requests: URL[] = [];
  await page.route((url) => url.pathname === '/api/posts/deliveries', async (route) => {
    requests.push(new URL(route.request().url()));
    await route.fulfill({ json: { posts: rows, total: 2, next: null } });
  });
  await page.context().clearCookies();
  await page.goto(link);
  await expect(page).toHaveURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === link);
  await page.getByLabel('Email', { exact: true }).fill(PERSON.email);
  await page.getByLabel('Password', { exact: true }).fill(PERSON.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(/This link keeps your search private/)).toBeVisible();
  await expect(csv(page)).toBeDisabled();
  await expect(page.getByRole('combobox', { name: 'Account', exact: true })).toHaveValue(account);
  await expect(page.getByRole('combobox', { name: 'Network', exact: true })).toHaveValue('bluesky');
  await page.getByRole('searchbox').fill('release');
  await expect(summary(page, RELEASE_TITLE)).toBeVisible();
  await expect(summary(page, FIELD_GUIDE_TITLE)).toHaveCount(0);
  await expect(csv(page)).toBeEnabled();
  await expect(csv(page)).toHaveAttribute('data-variant', 'outline');
  await expect(page.getByRole('button', { name: 'Show full days' })).toHaveAttribute('data-variant', 'outline');
  expect(page.url()).not.toContain('release');
  expect(requests.map((url) => [url.searchParams.get('from'), url.searchParams.get('to')])).toEqual([[from, to]]);
  const compare = page.getByRole('button', { name: 'Compare previous period' });
  await expect(compare).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await screenshot(page, 'assistant-report-mobile');
  await page.getByRole('button', { name: 'Show full days' }).click();
  await expect(compare).toBeVisible();
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(page.getByRole('combobox', { name: 'Period', exact: true })).toHaveValue('30');
  await expect(page.getByRole('combobox', { name: 'Account', exact: true })).toHaveValue('');
});

test('a broken assistant link never silently opens the unfiltered report', async ({ page }) => {
  let reads = 0;
  await servePosted(page, () => { reads++; return { json: { posts: [], next: null, total: 0 } }; });
  await page.goto('/analytics?from=broken&network=unknown');
  await expect(page.getByText(/report link has dates or filters/)).toBeVisible();
  expect(reads).toBe(0);
  await page.getByRole('link', { name: 'Open the last 30 days' }).click();
  await expect(page.getByRole('button', { name: 'Compare previous period' })).toBeVisible();
  expect(reads).toBe(1);
});

test('switching accounts or failing to load never reports a false zero', async ({ page }) => {
  let reads = 0;
  await servePosted(page, () => { reads++; return { status: 500, json: {} }; });
  const { accountId } = await (await page.request.get('/api/me')).json() as { accountId: string };
  const query = new URLSearchParams({
    from: '2026-03-08T15:00:00.000Z', to: '2026-03-08T16:00:00.000Z',
    account: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', reapplySearch: '1', workspace: '000000000000',
  });
  await page.goto('/analytics?' + query);
  await expect(page.getByText(/belongs to another Builtiz account/)).toBeVisible();
  expect(reads).toBe(0);
  await screenshot(page, 'assistant-account-mismatch');
  query.set('workspace', accountId.slice(-12));
  await page.goto('/analytics?' + query);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByText('No deliveries for this account')).toHaveCount(0);
  await expect(csv(page)).toBeDisabled();
});

test('distinguishes invalid dates, capped history and an unrecognized refusal without showing false totals', async ({ page }) => {
  let code: string | undefined = 'delivery_dates_invalid';
  await servePosted(page, () => ({ status: 400, json: { code, message: 'Internal diagnostic' } }));
  await page.goto('/analytics');
  const alert = page.getByRole('alert').filter({ hasText: /Choose|couldn’t load/ });
  await expect(alert).toContainText('We couldn’t read these dates. Choose up to 90 days');
  await expect(alert).not.toContainText('2,000');
  await expect(csv(page)).toBeDisabled();
  code = 'delivery_limit_exceeded';
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(alert).toContainText('2,000 deliveries');
  code = undefined;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(alert).toContainText('We couldn’t load your posts.');
  await expect(alert).not.toContainText('Internal diagnostic');
  await expect(page.getByText('Days active')).toHaveCount(0);
  await expect(csv(page)).toBeDisabled();
});

test('explains public stats coverage when only unsupported deliveries are visible', async ({ page }) => {
  await servePosted(page, () => ({ json: { posts: samplePosts(), total: 2, next: null } }));
  await page.goto('/analytics');
  await expect(page.getByText(/at most once an hour per post/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Network', exact: true }).selectOption('linkedin');
  await expect(page.getByText(/Public stats are available only for Bluesky and Mastodon/)).toBeVisible();
  await expect(page.getByText(/at most once an hour per post/)).toHaveCount(0);
  await summary(page, RELEASE_TITLE).click();
  await expect(page.getByRole('button', { name: /^Show .* stats$/ })).toHaveCount(0);
  await expect(csv(page)).toBeEnabled();
});

test('keeps current posts and export available when the previous period exceeds the limit', async ({ page }) => {
  let previous = false;
  await servePosted(page, () => previous
    ? { status: 400, json: { code: 'delivery_limit_exceeded' } }
    : { json: { posts: samplePosts(), total: 2, next: null } });
  await page.goto('/analytics');
  await expect(summary(page, RELEASE_TITLE)).toBeVisible();
  previous = true;
  await page.getByRole('button', { name: 'Compare previous period' }).click();
  await expect(page.getByRole('region', { name: 'Posting activity' })).toContainText('The previous period has more than 2,000 deliveries.');
  await expect(summary(page, RELEASE_TITLE)).toBeVisible();
  await expect(csv(page)).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Compare previous period' })).toHaveCount(0);
  previous = false;
  await page.getByRole('combobox', { name: 'Period', exact: true }).selectOption('7');
  await expect(page.getByRole('button', { name: 'Compare previous period' })).toBeVisible();
  await expect(page.getByText(/The previous period has more/)).toHaveCount(0);
});

test('matches stats guidance to the selected day and restores it with all dates', async ({ page }) => {
  const posts = samplePosts();
  const now = Date.now();
  for (const post of posts) {
    post.postedAt = new Date(now - (post.network === 'linkedin' ? 50 : 2) * 3_600_000).toISOString();
    post.publishAt = post.postedAt;
  }
  await servePosted(page, () => ({ json: { posts, total: 2, next: null } }));
  await page.goto('/analytics');
  const picker = page.getByRole('combobox', { name: 'Activity day', exact: true });
  await expect(picker.locator('option')).toHaveCount(3);
  await picker.selectOption({ index: 2 });
  await expect(page.getByText(/Public stats are available only for Bluesky and Mastodon/)).toBeVisible();
  await page.getByRole('button', { name: 'Show all dates' }).click();
  await expect(page.getByText(/Open a Bluesky or Mastodon post/)).toBeVisible();
});

for (const width of [375, 1280]) {
  test(`keeps the main Analytics action visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 800 });
    let posts: ReturnType<typeof samplePosts> = [];
    let failed = false;
    await servePosted(page, () => failed
      ? { status: 503, json: {} }
      : { json: { posts, total: posts.length, next: null } });
    const primary = page.locator('[data-slot="button"][data-variant="default"]:visible');

    async function verifyAction(action: ReturnType<Page['getByRole']>, variant: 'default' | 'outline', state: string) {
      // The populated report uses a quiet export action; orange marks the next step for an empty view.
      await expect(action).toHaveAttribute('data-variant', variant);
      await expect(action).toBeEnabled();
      await expect(primary).toHaveCount(variant === 'default' ? 1 : 0);
      await expect(action).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await screenshot(page, `actions-${width}-${state}`);
    }

    await page.goto('/analytics');
    const calendar = page.getByRole('link', { name: 'Open Calendar', exact: true });
    await verifyAction(calendar, 'default', 'empty');
    await expect(calendar).toHaveAttribute('href', '/calendar');
    const write = page.getByRole('link', { name: 'Write a post', exact: true });
    await expect(write).toBeVisible();
    await expect(write).toHaveAttribute('data-variant', 'outline');
    await expect(write).toHaveAttribute('href', '/drafts/new');
    await expect(csv(page)).toHaveCount(0);

    posts = samplePosts();
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await verifyAction(csv(page), 'outline', 'results');
    const search = page.getByRole('searchbox', { name: 'Search titles and excerpts' });
    await search.fill('September recap');
    const reset = page.getByRole('button', { name: 'Reset filters', exact: true });
    await verifyAction(reset, 'default', 'filtered');
    await expect(csv(page)).toHaveCount(0);
    await reset.click();
    await expect(search).toHaveValue('');
    await expect(csv(page)).toBeEnabled();
    await expect(csv(page)).toHaveAttribute('data-variant', 'outline');
    await expect(primary).toHaveCount(0);

    failed = true;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeInViewport({ ratio: 1 });
    await expect(retry).toHaveAttribute('data-variant', 'outline');
    await expect(primary).toHaveCount(0);
    await expect(csv(page)).toBeDisabled();
    await screenshot(page, `actions-${width}-error`);
  });
}

test('keeps a date reset available in an empty custom report and suppresses exports during refresh', async ({ page }) => {
  let posts: ReturnType<typeof samplePosts> = [];
  let unblock = () => {};
  let pending: Promise<void> | undefined;
  await page.route((url) => url.pathname === '/api/posts/deliveries', async (route) => {
    await pending;
    await route.fulfill({ json: { posts, total: posts.length, next: null } });
  });

  await page.goto('/analytics');
  const period = page.getByRole('combobox', { name: 'Period' });
  const calendar = page.getByRole('link', { name: 'Open Calendar', exact: true });
  const write = page.getByRole('link', { name: 'Write a post', exact: true });
  await expect(calendar).toBeVisible();
  await period.selectOption('custom');
  await expect(calendar).toHaveAttribute('data-variant', 'default');
  await expect(write).toHaveAttribute('data-variant', 'outline');
  const reset = page.getByRole('button', { name: 'Reset filters' });
  await expect(reset).toHaveAttribute('data-variant', 'ghost');
  posts = samplePosts();
  await reset.click();
  await expect(period).toHaveValue('30');
  await expect(csv(page)).toBeEnabled();

  pending = new Promise<void>((resolve) => { unblock = resolve; });
  try {
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByText('Loading posts…')).toBeVisible();
    await expect(summary(page, RELEASE_TITLE)).toHaveCount(0);
    await expect(csv(page)).toBeDisabled();
    await expect(calendar).toHaveCount(0);
    await expect(write).toHaveCount(0);
    await expect(reset).toBeVisible();
  } finally {
    unblock();
  }
  await expect(csv(page)).toBeEnabled();
});
