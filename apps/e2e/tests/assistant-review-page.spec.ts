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
    const socialAccountIds = Array.from({ length: 5 }, () => randomUUID());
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
          formatted: false, media: [], youtube: null, blockers: [] },
        { socialAccountId: socialAccountIds[1], name: '#updates on Sample Studio', handle: '', network: 'discord',
          text: 'We added post comparisons! Open Analytics, pick two posts and tell us what you learn.',
          formatted: false, media: [], youtube: null, blockers: mode === 'blocked' ? ['This assistant needs permission to post to this account. Check AI assistants in Builtiz Settings.'] : [],
          accessActions: mode === 'blocked' ? [{ kind: 'assistant' as const, link: `/settings?assistant=${assistant}&account=${socialAccountIds[1]}#ai-assistants` }] : undefined },
      ],
    };
    for (const [network, handle, text] of [
        ['linkedin', '', 'We just added side-by-side post comparisons. Choose two posts from the same account to see what got people talking.'],
        ['mastodon', 'studio@example.social', 'Our new comparison view keeps replies, favourites and boosts separate. What would you compare first?'],
        ['threads', 'sample.studio', 'Two posts. One audience. Which one started a conversation? You can compare them in Builtiz now.'],
    ] as const) {
      review.destinations.push({ ...review.destinations[0]!, socialAccountId: socialAccountIds[review.destinations.length], network, handle, text });
    }
    const submissions: unknown[] = [];
    const accessWrites: unknown[] = [];
    if (mode === 'blocked') {
      const connectedAt = '2026-12-25T18:00:00Z';
      await page.route('**/api/social-accounts', route => route.fulfill({ json: {
        accounts: [{
          id: socialAccountIds[1], network: 'discord', networkAccountId: 'fixture-discord',
          handle: 'updates', name: 'Sample Studio', state: 'connected', problem: null,
          signInEndsAt: null, textMax: null, senderName: null, avatarUrl: null, connectedAt, onHold: 0,
        }],
        turnedOn: true, offered: ['discord'], onTestNetwork: 0, counted: [],
      } }));
      await page.route('**/api/assistants', route => route.fulfill({ json: [{
        id: assistant, name: 'Review helper', address: 'review-helper.example.test', canPost: true,
        socialAccountIds: socialAccountIds.filter(id => id !== socialAccountIds[1]),
        connectedAt, lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0,
      }] }));
      await page.route(`**/api/assistants/${assistant}/access`, route => {
        accessWrites.push(route.request().postDataJSON());
        return route.fulfill({ status: 409, json: { message: 'Assistant access changed.' } });
      });
    }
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
    const reviewUrl = page.url();
    for (const d of review.destinations) await expect(page.getByText(d.text, { exact: true }).first()).toBeVisible();
    expect(submissions).toHaveLength(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.BUILTIZ_ANALYTICS_SCREENSHOTS && mode !== 'expired') {
      await page.screenshot({ path: join(process.env.BUILTIZ_ANALYTICS_SCREENSHOTS, 'review-' + width + '.png'), fullPage: true });
    }
    const confirm = page.getByRole('button', { name: 'Confirm and post' });
    if (mode === 'blocked') {
      await expect(confirm).toHaveCount(0);
      await expect(page.getByText('This assistant needs permission to post to this account. Check AI assistants in Builtiz Settings.')).toBeVisible();
      await expect(page.getByText('5 accounts · Post after a 5-minute undo period')).toBeVisible();
      const repair = page.getByRole('link', { name: 'Manage assistant access' });
      const repairUrl = `/settings?assistant=${assistant}&account=${socialAccountIds[1]}#ai-assistants`;
      await expect(repair).toHaveAttribute('href', repairUrl);
      await repair.click();
      await expect(page).toHaveURL(repairUrl);
      const dialog = page.getByRole('dialog', { name: 'Manage posting access for Review helper' });
      const permission = dialog.getByRole('checkbox');
      await expect(permission).toBeFocused();
      await expect(permission).not.toBeChecked();
      await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
      expect(accessWrites).toEqual([]);

      await page.goBack();
      await expect(page).toHaveURL(reviewUrl);
      for (const destination of review.destinations) {
        await expect(page.getByText(destination.text, { exact: true }).first()).toBeVisible();
      }
      await expect(page.getByText('5 accounts · Post after a 5-minute undo period')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Manage assistant access' })).toHaveAttribute('href', repairUrl);
      await expect(page.getByRole('button', { name: 'Confirm and post' })).toHaveCount(0);
      expect(submissions).toEqual([]);
      expect(accessWrites).toEqual([]);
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
      formatted: false, blockers: [], youtube: null,
      media: [{ id: second, kind: 'image', alt: 'A blue logo' }, { id: first, kind: 'image', alt: 'A red logo' }] },
    { socialAccountId: video, network: 'youtube', name: 'Studio', handle: '@studio', text: 'The video description.',
      formatted: false, blockers: [], youtube: { videoTitle: 'The video', visibility: 'private', madeForKids: false },
      media: [{ id: still, kind: 'video', alt: 'The first frame' }] },
    { socialAccountId: threads, network: 'threads', name: 'Studio', handle: '@studio', text: 'The short update.',
      formatted: false, blockers: [], youtube: null,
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
