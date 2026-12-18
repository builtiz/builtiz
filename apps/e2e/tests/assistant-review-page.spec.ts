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
          formatted: false, media: [], youtube: null, blockers: [] },
        { socialAccountId: socialAccountIds[1], name: '#updates on Sample Studio', handle: '', network: 'discord',
          text: 'We added post comparisons! Open Analytics, pick two posts and tell us what you learn.',
          formatted: false, media: [], youtube: null, blockers: mode === 'blocked' ? ['Reconnect Discord in Social accounts.'] : [] },
      ],
    };
    if (mode !== 'blocked') {
      for (const [network, handle, text] of [
        ['linkedin', '', 'We just added side-by-side post comparisons. Choose two posts from the same account to see what got people talking.'],
        ['mastodon', 'studio@example.social', 'Our new comparison view keeps replies, favourites and boosts separate. What would you compare first?'],
        ['threads', 'sample.studio', 'Two posts. One audience. Which one started a conversation? You can compare them in Builtiz now.'],
      ] as const) {
        review.destinations.push({ ...review.destinations[0]!, socialAccountId: socialAccountIds[review.destinations.length], network, handle, text });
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
