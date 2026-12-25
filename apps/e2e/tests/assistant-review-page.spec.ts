import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test } from './traffic.ts';

for (const mode of ['ready', 'blocked', 'expired'] as const) {
  test('Assistant review opens without posting and respects the saved version · ' + mode, async ({ page }) => {
    const width = mode === 'blocked' ? 375 : 1280;
    await page.setViewportSize({ width, height: 960 });
    const draftId = randomUUID();
    const assistant = randomUUID();
    const snapshot = 'a'.repeat(43);
    const socialAccountIds = Array.from({ length: mode === 'blocked' ? 2 : 5 }, () => randomUUID());
    const input = { draftId, assistant, mode: 'now', snapshot, socialAccountIds, revision: 3 };
    const params = new URLSearchParams({ assistant, mode: input.mode, snapshot, revision: '3' });
    for (const id of socialAccountIds) params.append('destination', id);
    const review = {
      draftId, snapshot, mode: input.mode, title: 'A new way to compare posts', revision: 3,
      ready: mode !== 'blocked', confirmation: mode === 'blocked' ? undefined : 'signed-review',
      timeZone: 'America/Los_Angeles', publishAt: null, blockers: [],
      destinations: [
        { socialAccountId: socialAccountIds[0], name: 'Sample Studio', handle: 'studio.example', network: 'bluesky',
          text: 'Which update got more replies? Compare two posts side by side in Builtiz.',
          formatted: false, media: [], youtube: null, audience: 'public', blockers: [] },
        { socialAccountId: socialAccountIds[1], name: '#updates on Sample Studio', handle: '', network: 'discord',
          text: 'We added post comparisons! Open Analytics, pick two posts and tell us what you learn.',
          formatted: false, media: [], youtube: null, audience: 'members-only', blockers: mode === 'blocked' ? ['Reconnect Discord in Social accounts.'] : [] },
      ],
    };
    if (mode !== 'blocked') {
      for (const [network, handle, text] of [
        ['linkedin', '', 'We just added side-by-side post comparisons. Choose two posts from the same account to see what got people talking.'],
        ['mastodon', 'studio@example.social', 'Our new comparison view keeps replies, favourites and boosts separate. What would you compare first?'],
        ['x', 'maya_builds', 'X update: compare two saved versions without changing the other accounts.'],
      ] as const) {
        const audience = network === 'linkedin' ? 'public' : 'Account default';
        review.destinations.push({ ...review.destinations[0]!, socialAccountId: socialAccountIds[review.destinations.length], network, handle, text, audience });
      }
    }
    const submissions: unknown[] = [];
    await page.route('**/api/assistants/review', async route => {
      expect(route.request().postDataJSON()).toEqual(input);
      await route.fulfill({ json: review });
    });
    await page.route('**/api/assistants/confirm-review', async route => {
      submissions.push(route.request().postDataJSON());
      await route.fulfill(mode === 'expired' ? { status: 409, json: { message: 'This review has expired.' } } :
        { json: { sentence: 'Scheduled for five accounts.' } });
    });
    await page.goto('/drafts/' + draftId + '/review?' + params);
    for (const d of review.destinations) await expect(page.getByText(d.text, { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Audience · public', { exact: true })).toHaveCount(mode === 'blocked' ? 1 : 2);
    await expect(page.getByText('Audience · members-only', { exact: true })).toHaveCount(0);
    await expect(page.getByText("Audience · We don't know yet", { exact: true })).toHaveCount(1);
    await expect(page.getByText('Check who can view this channel in Discord.', { exact: true })).toBeVisible();
    if (mode !== 'blocked') await expect(page.getByText('Audience · Account default', { exact: true })).toHaveCount(2);
    expect(submissions).toHaveLength(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.BUILTIZ_ANALYTICS_SCREENSHOTS && mode !== 'expired') {
      await page.screenshot({ path: join(process.env.BUILTIZ_ANALYTICS_SCREENSHOTS, 'review-' + width + '.png'), fullPage: true });
    }
    const confirm = page.getByRole('button', { name: 'Confirm and post' });
    if (mode === 'blocked') {
      await expect(confirm).toHaveCount(0);
      await expect(page.getByText('Reconnect Discord in Social accounts.')).toBeVisible();
      return;
    }
    await confirm.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText(mode === 'expired' ? 'This review has expired.' : 'Scheduled for five accounts.')).toBeVisible();
    await expect(confirm).toHaveCount(0);
    expect(submissions).toEqual([{ ...input, snapshot: 'signed-review' }]);
  });
}

test('Review shows the end of long posts and the audience for a video before approval', async ({ page }) => {
  const draftId = randomUUID();
  const snapshot = 'b'.repeat(43);
  const params = new URLSearchParams({ assistant: randomUUID(), mode: 'now', snapshot });
  const destinations = ['linkedin', 'mastodon', 'youtube'].map(network => ({
    socialAccountId: randomUUID(), network, name: 'Studio', handle: '', formatted: false,
    text: network === 'youtube' ? 'A video walkthrough' : 'An update. '.repeat(50) + 'Final line on ' + network,
    media: network === 'youtube' ? [{ kind: 'video', id: randomUUID() }] : [],
    youtube: network === 'youtube' ? { videoTitle: 'A quick tour', madeForKids: false, madeWithAi: true, visibility: 'public' } : null,
    audience: network === 'youtube' || network === 'linkedin' ? 'public' : 'Account default',
    blockers: [],
  }));
  for (const row of destinations) params.append('destination', row.socialAccountId);
  await page.route('**/api/assistants/review', route => route.fulfill({ json: {
    draftId, snapshot, destinations, title: 'Video release', mode: 'now', timeZone: null, revision: 1,
    ready: true, blockers: [], publishAt: null, confirmation: 'sample-review',
  } }));
  await page.goto('/drafts/' + draftId + '/review?' + params);
  for (const network of ['linkedin', 'mastodon']) {
    await expect(page.getByText('Final line on ' + network)).toBeVisible();
  }
  await expect(page.locator('.line-through')).toHaveCount(0);
  await expect(page.getByText('A quick tour')).toBeVisible();
  await expect(page.getByRole('definition')).toHaveText(['public', 'No', 'Yes']);
});


test('signed-in review shows ordered attachment previews and keeps a file link when a small copy is missing', async ({ page }) => {
  const draftId = randomUUID();
  const snapshot = 'c'.repeat(43);
  const assistant = randomUUID();
  const sky = randomUUID();
  const video = randomUUID();
  const threads = randomUUID();
  const first = randomUUID();
  const second = randomUUID();
  const movie = randomUUID();
  const still = randomUUID();
  const params = new URLSearchParams({ assistant, mode: 'now', snapshot });
  params.append('destination', sky);
  params.append('destination', video);
  params.append('destination', threads);
  const destinations = [
    { socialAccountId: sky, network: 'bluesky', name: 'Studio', handle: 'studio.example', text: 'The full announcement.',
      formatted: false, blockers: [], youtube: null, audience: 'public',
      media: [{ id: second, kind: 'image', alt: 'A blue logo' }, { id: first, kind: 'image', alt: 'A red logo' }] },
    { socialAccountId: video, network: 'youtube', name: 'Studio', handle: '@studio', text: 'The video description.',
      formatted: false, blockers: [], youtube: { videoTitle: 'The video', visibility: 'private', madeForKids: false }, audience: 'private',
      media: [{ id: still, kind: 'video', alt: 'The first frame' }] },
    { socialAccountId: threads, network: 'threads', name: 'Studio', handle: '@studio', text: 'The short update.',
      formatted: false, blockers: [], youtube: null, audience: 'Account default',
      media: [{ id: movie, kind: 'video', alt: 'A video without a poster' }] },
  ];
  await page.route('**/api/assistants/review', route => route.fulfill({ json: {
    draftId, snapshot, destinations, title: 'Launch', mode: 'now', timeZone: null, revision: 1,
    ready: true, blockers: [], publishAt: null, confirmation: 'sample-review',
  } }));
  const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4n6EAAAPxAYjnvl66AAAAAElFTkSuQmCC', 'base64');
  await page.route('**/api/media/*/small', route =>
    route.request().url().endsWith(`/${movie}/small`)
      ? route.fulfill({ status: 404 })
      : route.fulfill({ contentType: 'image/png', body: tinyPng }),
  );
  const originalFileRequests: string[] = [];
  page.on('request', request => {
    if (/\/api\/media\/[^/]+\/file$/.test(request.url())) originalFileRequests.push(request.url());
  });
  await page.goto('/drafts/' + draftId + '/review?' + params);
  const lists = page.getByRole('list', { name: 'Attachments' });
  const images = lists.nth(0).getByRole('img');
  await expect(images.nth(0)).toHaveAttribute('alt', 'A blue logo');
  await expect(images.nth(1)).toHaveAttribute('alt', 'A red logo');
  await expect(images.nth(0)).toHaveAttribute('src', `/api/media/${second}/small`);
  await expect(images.nth(1)).toHaveAttribute('src', `/api/media/${first}/small`);
  await expect(images.nth(0)).toHaveJSProperty('naturalWidth', 1);
  await expect(images.nth(1)).toHaveJSProperty('naturalWidth', 1);
  const poster = lists.nth(1).getByRole('img', { name: 'The first frame' });
  await poster.scrollIntoViewIfNeeded();
  await expect(poster).toHaveJSProperty('naturalWidth', 1);
  const missing = lists.nth(2);
  await missing.scrollIntoViewIfNeeded();
  await expect(missing.getByText('Preview unavailable')).toBeVisible();
  await expect(missing.getByText('A video without a poster')).toBeVisible();
  await expect(missing.getByRole('link', { name: 'Video 1' })).toHaveAttribute('href', `/api/media/${movie}/file`);
  expect(originalFileRequests).toEqual([]);
  await expect(page.getByText('The full announcement.')).toBeVisible();
  await expect(page.getByText('The video description.')).toBeVisible();
  await expect(page.getByText('private', { exact: true })).toBeVisible();
});

test('distinguishes saved channel connections from their current audiences', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const draftId = randomUUID();
  const assistant = randomUUID();
  const snapshot = 'a'.repeat(43);
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const params = new URLSearchParams({ assistant, mode: 'now', snapshot });
  for (const id of ids) params.append('destination', id);
  const destinations = [
    { socialAccountId: ids[0], network: 'telegram', name: 'Staff', handle: null, audience: 'members-only' },
    { socialAccountId: ids[1], network: 'telegram', name: 'Updates', handle: 'updates', audience: 'public' },
    { socialAccountId: ids[2], network: 'discord', name: 'Planning', handle: '#planning', audience: 'members-only' },
  ].map(destination => ({
    ...destination, text: 'Library news', formatted: false, media: [], youtube: null, blockers: [],
  }));
  await page.route('**/api/assistants/review', route => route.fulfill({ json: {
    draftId, snapshot, destinations, title: 'Library news', mode: 'now', timeZone: null, revision: 1,
    ready: true, blockers: [], publishAt: null, confirmation: 'sample-review',
  } }));
  await page.goto('/drafts/' + draftId + '/review?' + params);
  await expect(page.getByRole('heading', { name: /Staff.*Saved as private/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Telegram · @updates', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Discord.*#planning/ })).toBeVisible();
  await expect(page.getByText("Audience · We don't know yet", { exact: true })).toHaveCount(3);
  await expect(page.getByText('Check current visibility in Telegram.', { exact: true })).toHaveCount(2);
  await expect(page.getByText('Check who can view this channel in Discord.', { exact: true })).toBeVisible();
  await expect(page.getByText('Audience · members-only', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Audience · public', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
