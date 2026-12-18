import { randomUUID } from 'node:crypto';
import { expect, test } from './traffic.ts';

// A draft with X as its only network. The browser answers the account, draft and count requests locally.
for (const [surface, start] of [
  ['desktop preview', 'shared words'],
  ['phone preview', 'shared words'],
  ['phone accounts', 'shared words'],
  ['desktop preview', 'X image tab'],
  ['phone preview', 'shared words with an X version'],
] as const) {
  test(`omit images from X in the ${surface} from ${start} and focus the words X uses`, async ({ page }) => {
    const account = randomUUID();
    const id = randomUUID();
    const image = randomUUID();
    const version = start === 'shared words with an X version' ? 'See https://builtiz.com' : null;
    const at = new Date().toISOString();
    const draft = {
      id, title: 'Release notes', text: 'We added a calendar.', versions: version ? { x: version } : {}, socialAccountIds: [account],
      revision: 1, createdAt: at, updatedAt: at, posts: [],
      mediaChoices: start === 'X image tab' ? { x: { mode: 'chosen', mediaIds: [image] } } : {},
      media: [{ id: image, contentType: 'image/png', kind: 'image', description: 'Calendar', width: 64, height: 64, bytes: 100, url: '/sample.png' }],
    };
    const writes: unknown[] = [];
    const counts: number[] = [];
    await page.setViewportSize({ width: surface === 'desktop preview' ? 1280 : 320, height: 840 });
    await page.route('**/sample.png', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>' }));
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: [{ id: account, network: 'x', networkAccountId: '12345', handle: 'maya', name: 'Maya', state: 'connected', connectedAt: at, onHold: 0, problem: null, signInEndsAt: null, textMax: null, senderName: null, avatarUrl: null }],
      turnedOn: true, offered: ['x'], counted: ['x'], onTestNetwork: 0, images: true, videos: false,
    } }));
    await page.route(`**/api/drafts/${id}`, route => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON();
        writes.push(body);
        draft.mediaChoices = body.mediaChoices;
        draft.revision++;
      }
      return route.fulfill({ json: draft });
    });
    await page.route(`**/api/drafts/${id}/schedule-check`, route => {
      const { imageCount: count, text } = route.request().postDataJSON().places[0];
      counts.push(count);
      const linked = text.includes('https://');
      const leftOut = count || linked ? { problem: 'allowance_used', images: count ? (linked ? 'and_link' : 'alone') : undefined, until: null } : null;
      return route.fulfill({ json: { places: [{ socialAccountId: account, leftOut, uses: null }] } });
    });
    await page.goto(`/drafts/${id}`);
    if (start === 'X image tab') {
      await page.getByRole('tab', { name: 'X', exact: true }).press('Enter');
      await expect(page.getByText('Uses the shared words', { exact: true })).toBeVisible();
    }
    if (surface === 'phone accounts') await page.getByRole('button', { name: /Posting to · 1 left out/ }).press('Enter');
    if (surface === 'phone preview') await page.getByRole('button', { name: 'Preview', exact: true }).press('Enter');
    const fix = page.getByRole('button', { name: 'Post on X without images' });
    await expect(fix).toBeVisible();
    await fix.press('Enter');
    const editor = page.getByRole('textbox', { name: version ? 'X text' : 'Text', exact: true });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText(version ?? draft.text);
    await expect.poll(() => counts.at(-1)).toBe(0);
    if (version) {
      await expect(page.locator('[data-main-action]')).toBeDisabled();
      await expect(page.getByRole('checkbox', { name: /Image 1/ })).not.toBeChecked();
    } else {
      await expect(page.getByRole('button', { name: 'Schedule on X' })).toBeEnabled();
      await expect(page.getByRole('button', { name: /^Image 1 of 1/ })).toBeVisible();
    }
    await expect.poll(() => writes).toEqual([{ revision: 1, text: draft.text, title: draft.title, mediaChoices: { x: { mode: 'none' } } }]);
  });
}

for (const [surface, width, delayed, linkedInScheduled] of [
  ['desktop', 1280, false, false],
  ['phone', 320, false, false],
  ['desktop', 1280, true, false],
  ['desktop', 1280, false, true],
] as const) {
  const scenario = delayed ? ' with a delayed link check' : linkedInScheduled ? ' with LinkedIn already scheduled' : '';
  test(`fixing X's allowance by keyboard keeps LinkedIn's shared words and image on ${surface}${scenario}`, async ({ page }) => {
    const x = randomUUID();
    const linkedIn = randomUUID();
    const id = randomUUID();
    const image = randomUUID();
    const at = new Date().toISOString();
    const shared = 'We added a calendar. See https://builtiz.com';
    const edited = 'We added a calendar.';
    type Write = {
      text: string;
      versions?: Record<string, string>;
      mediaChoices?: Record<string, { mode: string }>;
      media?: unknown;
    };
    const title = 'Release notes';
    const media = [{ id: image, contentType: 'image/png', kind: 'image', description: 'Calendar', width: 64, height: 64, bytes: 100, url: '/sample.png' }];
    const posts = linkedInScheduled ? [{
      id: randomUUID(), draftId: id, title, text: shared,
      state: 'scheduled', publishAt: new Date(Date.now() + 86_400_000).toISOString(), postedAt: null,
      network: 'linkedin', socialAccount: { id: linkedIn, network: 'linkedin', handle: 'maya', name: 'Maya', state: 'connected' },
      url: null, problem: null, changed: false, scheduledBy: null, media,
    }] : [];
    // A saved choice may name only X while the existing LinkedIn post keeps its account locked.
    const draft = {
      id, title, text: delayed ? edited : shared, versions: {} as Record<string, string>,
      socialAccountIds: linkedInScheduled ? [x] : [x, linkedIn],
      revision: 1, createdAt: at, updatedAt: at, posts,
      mediaChoices: {} as Record<string, { mode: string }>,
      media,
    };
    const writes: Write[] = [];
    const checks: { socialAccountId: string; text: string; imageCount: number }[] = [];
    let releaseLinkCheck!: () => void;
    const linkCheck = new Promise<void>((resolve) => { releaseLinkCheck = resolve; });
    await page.setViewportSize({ width, height: 840 });
    await page.route('**/sample.png', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>' }));
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: [[x, 'x'], [linkedIn, 'linkedin']].map(([account, network]) => ({
        id: account, network, networkAccountId: '12345', handle: 'maya', name: 'Maya', state: 'connected',
        connectedAt: at, onHold: 0, problem: null, signInEndsAt: null, textMax: null, senderName: null, avatarUrl: null,
      })),
      turnedOn: true, offered: ['x', 'linkedin'], counted: ['x'], onTestNetwork: 0, images: true, videos: false,
    } }));
    await page.route(`**/api/drafts/${id}`, route => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Write;
        writes.push(body);
        draft.text = body.text;
        if (body.versions) draft.versions = { ...draft.versions, ...body.versions };
        if (body.mediaChoices) draft.mediaChoices = body.mediaChoices;
        draft.revision++;
      }
      return route.fulfill({ json: draft });
    });
    await page.route(`**/api/drafts/${id}/schedule-check`, async route => {
      const { places } = route.request().postDataJSON() as { places: typeof checks };
      checks.push(...places);
      if (delayed && places.some((place) => place.text === shared && place.imageCount > 0)) await linkCheck;
      return route.fulfill({ json: { places: places.map(({ socialAccountId, text, imageCount }) => {
        const linked = text.includes('https://');
        const leftOut = socialAccountId === x && (imageCount || linked)
          ? { problem: 'allowance_used', images: imageCount ? (linked ? 'and_link' : 'alone') : undefined, until: null }
          : null;
        return { socialAccountId, leftOut, uses: null };
      }) } });
    });

    await page.goto(`/drafts/${id}`);
    if (surface === 'phone') await page.getByRole('button', { name: /Posting to · 1 left out/ }).press('Enter');
    await page.getByRole('button', { name: '1 left out. Show why' }).press('Enter');
    const fix = page.getByRole('button', { name: 'Post on X without images' });
    await expect(fix).toBeVisible();
    const editor = page.getByRole('textbox', { name: 'X text', exact: true });
    try {
      if (delayed) {
        // Keep the images-alone answer visible after the person adds a link.
        expect(checks).toContainEqual({ socialAccountId: x, text: edited, imageCount: 1 });
        await page.getByRole('textbox', { name: 'Text', exact: true }).fill(shared);
      }
      await expect.poll(() => checks).toContainEqual({ socialAccountId: x, text: shared, imageCount: 1 });
      await fix.press('Enter');
      await expect(editor).toBeFocused();
    } finally {
      releaseLinkCheck();
    }
    await expect(editor).toHaveText(shared);
    await expect(page.getByRole('checkbox', { name: /Image 1/ })).not.toBeChecked();
    await editor.press('ControlOrMeta+A');
    await editor.pressSequentially(edited);

    await expect.poll(() => checks.filter((check) => check.socialAccountId === x).at(-1))
      .toMatchObject({ text: edited, imageCount: 0 });
    if (!linkedInScheduled) await expect(page.getByRole('button', { name: 'Schedule on 2 networks' })).toBeEnabled();
    await expect.poll(() => draft.versions).toEqual({ x: edited });
    expect(draft.text).toBe(shared);
    expect(draft.mediaChoices).toEqual({ x: { mode: 'none' } });
    expect(writes.every((body) => body.text === shared && body.media === undefined)).toBe(true);

    // LinkedIn still uses the shared words and the draft image. It needs no separate tab.
    await page.getByRole('tab', { name: /^Shared words\b/ }).press('Enter');
    await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toHaveText(shared);
    await expect(page.getByRole('button', { name: /^Image 1 of 1/ })).toBeVisible();
  });
}
