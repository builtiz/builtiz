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
    const publishAt = '2027-01-04T17:00:00.000Z';
    const reviewMode = mode === 'expired' ? 'schedule' as const : 'now' as const;
    const input = { draftId, assistant, mode: reviewMode, snapshot, socialAccountIds, revision: 3 };
    const resolvedInput = mode === 'expired' ? { ...input, publishAt } : input;
    const params = new URLSearchParams({ assistant, mode: input.mode, snapshot, revision: '3' });
    for (const id of socialAccountIds) params.append('destination', id);
    const review = {
      draftId, snapshot, mode: input.mode, title: 'A new way to compare posts', revision: 3,
      ready: mode !== 'blocked', confirmation: mode === 'blocked' ? undefined : 'signed-review',
      timeZone: 'America/Los_Angeles', publishAt: mode === 'expired' ? publishAt : null, blockers: [],
      destinations: [
        { socialAccountId: socialAccountIds[0], name: 'Sample Studio', handle: 'studio.example', network: 'bluesky',
          text: 'Which update got more replies? Compare two posts side by side in Builtiz.',
          formatted: false, media: [], youtube: null, audience: 'public', blockers: [], accessActions: undefined as { kind: 'assistant'; link: string }[] | undefined },
        { socialAccountId: socialAccountIds[1], name: '#updates on Sample Studio', handle: '', network: 'discord',
          text: 'We added post comparisons! Open Analytics, pick two posts and tell us what you learn.',
          formatted: false, media: [], youtube: null, audience: "We don't know yet",
          blockers: mode === 'blocked' ? ['This assistant needs permission to post to this account. Check AI assistants in Builtiz Settings.'] : [],
          accessActions: mode === 'blocked' ? [{ kind: 'assistant' as const, link: `/settings?assistant=${assistant}&account=${socialAccountIds[1]}#ai-assistants` }] : undefined },
      ],
    };
    for (const [network, handle, text] of [
        ['linkedin', '', 'We just added side-by-side post comparisons. Choose two posts from the same account to see what got people talking.'],
        ['mastodon', 'studio@example.social', 'Our new comparison view keeps replies, favourites and boosts separate. What would you compare first?'],
        ['x', 'maya_builds', 'X update: compare two saved versions without changing the other accounts.'],
    ] as const) {
      review.destinations.push({ ...review.destinations[0]!, socialAccountId: socialAccountIds[review.destinations.length], network, handle, text, audience: network === 'linkedin' ? 'public' : 'Account default' });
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
    const reviewRequests: unknown[] = [];
    const refreshedTitle = 'Latest comparison update';
    const refreshedXText = 'X update: the latest saved wording replaced the expired review.';
    const refreshedImage = randomUUID();
    const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4n6EAAAPxAYjnvl66AAAAAElFTkSuQmCC', 'base64');
    await page.route(`**/api/media/${refreshedImage}/small`, route =>
      route.fulfill({ contentType: 'image/png', body: tinyPng }),
    );
    const freshReview = {
      ...review,
      title: refreshedTitle,
      destinations: review.destinations.map(destination => destination.network === 'x'
        ? { ...destination, text: refreshedXText, media: [{ id: refreshedImage, kind: 'image' as const, alt: 'Updated comparison card' }] }
        : destination),
      snapshot: 'd'.repeat(43), revision: 4, confirmation: 'fresh-signed-review',
    };
    await page.route('**/api/assistants/review', async route => {
      const body = route.request().postDataJSON();
      reviewRequests.push(body);
      if (mode === 'expired' && (reviewRequests.length === 2 || reviewRequests.length === 3)) {
        const { snapshot: _snapshot, revision: _revision, ...fresh } = resolvedInput;
        expect(body).toEqual(fresh);
        await route.fulfill({ json: reviewRequests.length === 2
          ? { ...freshReview, publishAt: '2027-01-04T18:00:00.000Z' }
          : { ...freshReview, publishAt: '2027-01-04T09:00:00-08:00' } });
        return;
      }
      expect(body).toEqual(input);
      await route.fulfill({ json: review });
    });
    await page.route('**/api/assistants/confirm-review', async route => {
      submissions.push(route.request().postDataJSON());
      await route.fulfill(mode === 'expired' && submissions.length === 1
        ? { status: 409, json: { message: 'This review has expired.' } }
        : { json: { sentence: 'Scheduled for five accounts.' } });
    });
    await page.goto('/drafts/' + draftId + '/review?' + params);
    const reviewUrl = page.url();
    for (const d of review.destinations) await expect(page.getByText(d.text, { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Audience · public', { exact: true })).toHaveCount(2);
    await expect(page.getByText('Audience · members-only', { exact: true })).toHaveCount(0);
    await expect(page.getByText("Audience · We don't know yet", { exact: true })).toHaveCount(1);
    await expect(page.getByText('Check who can view this channel in Discord.', { exact: true })).toBeVisible();
    await expect(page.getByText('Audience · Account default', { exact: true })).toHaveCount(2);
    expect(submissions).toHaveLength(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.BUILTIZ_ANALYTICS_SCREENSHOTS && mode !== 'expired') {
      await page.screenshot({ path: join(process.env.BUILTIZ_ANALYTICS_SCREENSHOTS, 'review-' + width + '.png'), fullPage: true });
    }
    const confirmationName = mode === 'expired' ? 'Confirm schedule' : 'Confirm and post';
    const confirm = page.getByRole('button', { name: confirmationName });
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
    expect(submissions).toEqual([{ ...resolvedInput, snapshot: 'signed-review' }]);
    if (mode === 'expired') {
      await expect(confirm).toHaveCount(0);
      const again = page.getByRole('button', { name: 'Review again' });
      for (const recoveryWidth of [375, 1280]) {
        await page.setViewportSize({ width: recoveryWidth, height: 960 });
        await expect(again).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(recoveryWidth);
      }
      await again.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByText('This review could not load. Open the draft to check it.')).toBeVisible();
      await expect(again).toBeVisible();
      expect(reviewRequests).toHaveLength(2);
      await again.click();
      const freshConfirm = page.getByRole('button', { name: confirmationName });
      await expect(freshConfirm).toBeVisible();
      await expect(page).toHaveURL(url => url.searchParams.get('snapshot') === freshReview.snapshot &&
        url.searchParams.get('revision') === '4' && url.searchParams.get('at') === publishAt);
      await expect(page.getByText('Review updated. Check the latest version before confirming.')).toBeVisible();
      await expect(page.getByRole('heading', { name: refreshedTitle })).toBeFocused();
      await expect(page.getByRole('heading', { name: 'A new way to compare posts' })).toHaveCount(0);
      await expect(page.getByText('X update: compare two saved versions without changing the other accounts.', { exact: true })).toHaveCount(0);
      await expect(page.getByText(refreshedXText, { exact: true })).toBeVisible();
      for (const destination of review.destinations.filter(destination => destination.network !== 'x')) {
        await expect(page.getByText(destination.text, { exact: true }).first()).toBeVisible();
      }
      await expect(page.getByRole('img', { name: 'Updated comparison card' })).toHaveAttribute('src', `/api/media/${refreshedImage}/small`);
      expect(submissions).toHaveLength(1);
      await freshConfirm.click();
      await expect.poll(() => submissions.length).toBe(2);
      expect(submissions[1]).toEqual({ ...resolvedInput, revision: 4, snapshot: 'fresh-signed-review' });
      await expect(page.getByText('Scheduled for five accounts.')).toBeVisible();
      await expect(freshConfirm).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Review again' })).toHaveCount(0);
    } else {
      await expect(confirm).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Review again' })).toHaveCount(0);
    }
  });
}

test('a scheduled review with no time shows its blocker', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const draftId = randomUUID();
  const assistant = randomUUID();
  const socialAccountId = randomUUID();
  const snapshot = '9'.repeat(43);
  const input = { draftId, assistant, mode: 'schedule' as const, snapshot, socialAccountIds: [socialAccountId] };
  const params = new URLSearchParams({ assistant, mode: input.mode, snapshot, destination: socialAccountId });
  await page.route('**/api/assistants/review', async route => {
    expect(route.request().postDataJSON()).toEqual(input);
    await route.fulfill({ json: {
      draftId, snapshot, mode: input.mode, title: 'Untimed update', revision: 1, ready: false,
      timeZone: 'America/Los_Angeles', publishAt: null, confirmation: undefined,
      blockers: ['Choose a time for this post.'],
      destinations: [{
        socialAccountId, name: 'Sample Studio', handle: 'studio.example', network: 'bluesky',
        text: 'The saved update.', formatted: false, media: [], youtube: null, blockers: [],
      }],
    } });
  });
  await page.goto('/drafts/' + draftId + '/review?' + params);
  await expect(page.getByText('Choose a time for this post.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm schedule' })).toHaveCount(0);
  await expect(page).toHaveURL(url => !url.searchParams.has('at'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('an expired review without a time binds the recovered time before confirmation', async ({ page }) => {
  const draftId = randomUUID();
  const assistant = randomUUID();
  const socialAccountId = randomUUID();
  const snapshot = 'a'.repeat(43);
  const publishAt = '2027-01-04T17:00:00.000Z';
  const params = new URLSearchParams({ assistant, mode: 'schedule', snapshot, revision: '1', destination: socialAccountId });
  const review = {
    draftId, snapshot: 'b'.repeat(43), mode: 'schedule', title: 'Saved update', revision: 2, ready: true,
    confirmation: 'signed-recovery', timeZone: 'America/Los_Angeles', publishAt, blockers: [],
    destinations: [{
      socialAccountId, name: 'Sample Studio', handle: 'studio.example', network: 'bluesky',
      text: 'The saved update.', formatted: false, media: [], youtube: null, blockers: [],
    }],
  };
  const inputs: unknown[] = [];
  await page.route('**/api/assistants/review', async route => {
    inputs.push(route.request().postDataJSON());
    await route.fulfill(inputs.length === 1
      ? { status: 409, json: { message: 'This review has expired.' } }
      : { json: review });
  });
  const submissions: unknown[] = [];
  await page.route('**/api/assistants/confirm-review', async route => {
    submissions.push(route.request().postDataJSON());
    await route.fulfill({ json: { sentence: 'Scheduled for one account.' } });
  });

  await page.goto('/drafts/' + draftId + '/review?' + params);
  await expect(page.getByText('This review has expired.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm schedule' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Review again' }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('at') === publishAt);
  expect(inputs[1]).toEqual({ assistant, draftId, mode: 'schedule', socialAccountIds: [socialAccountId] });
  expect(submissions).toHaveLength(0);
  await page.getByRole('button', { name: 'Confirm schedule' }).click();
  await expect(page.getByText('Scheduled for one account.')).toBeVisible();
  expect(submissions).toEqual([{
    assistant, draftId, mode: 'schedule', socialAccountIds: [socialAccountId], publishAt,
    revision: 2, snapshot: review.confirmation,
  }]);
});

test('leaving during recovery keeps the destination address', async ({ page }) => {
  const draftId = randomUUID();
  const assistant = randomUUID();
  const socialAccountId = randomUUID();
  const snapshot = 'e'.repeat(43);
  const input = { draftId, assistant, mode: 'now' as const, snapshot, socialAccountIds: [socialAccountId], revision: 1 };
  const params = new URLSearchParams({ assistant, mode: input.mode, snapshot, revision: '1', destination: socialAccountId });
  const review = {
    draftId, snapshot, mode: input.mode, title: 'Original review', revision: 1, ready: true,
    confirmation: 'signed-review', timeZone: 'America/Los_Angeles', publishAt: null, blockers: [],
    destinations: [{
      socialAccountId, name: 'Sample Studio', handle: 'studio.example', network: 'bluesky',
      text: 'The saved update.', formatted: false, media: [], youtube: null, blockers: [],
    }],
  };
  let releaseRecovery!: () => void;
  let finishRecovery!: () => void;
  const recoveryMayFinish = new Promise<void>(resolve => { releaseRecovery = resolve; });
  const recoveryFinished = new Promise<void>(resolve => { finishRecovery = resolve; });
  let reviews = 0;
  await page.route('**/api/assistants/review', async route => {
    reviews += 1;
    if (reviews === 1) {
      await route.fulfill({ json: review });
      return;
    }
    await recoveryMayFinish;
    try {
      await route.fulfill({ json: {
        ...review, title: 'Latest review', revision: 2, snapshot: 'f'.repeat(43), confirmation: 'fresh-review',
      } });
    } finally {
      finishRecovery();
    }
  });
  await page.route('**/api/assistants/confirm-review', route =>
    route.fulfill({ status: 409, json: { message: 'This review has expired.' } }),
  );

  await page.goto('/drafts/' + draftId + '/review?' + params);
  await page.getByRole('button', { name: 'Confirm and post' }).click();
  await expect(page.getByText('This review has expired.')).toBeVisible();
  await page.getByRole('button', { name: 'Review again' }).click();
  await expect.poll(() => reviews).toBe(2);
  await page.getByRole('link', { name: 'View Calendar' }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  releaseRecovery();
  await recoveryFinished;
  await expect(page).toHaveURL(/\/calendar$/);
});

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
