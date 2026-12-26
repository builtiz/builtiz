import { type ReviewAccessAction, type SocialNetwork } from '../../../packages/contracts/src/index.js';
import { expect, test, type Page } from '@playwright/test';
import { draftReviewCardHtml, draftReviewParts } from '../../api/src/assistant-review-card.js';

const draftId = 'a73f998f-02a2-484f-bf7b-66c98c797332';
const appUrl = 'https://app.builtiz.test';
const query = new URLSearchParams({
  assistant: '1b624f03-6582-46ab-9981-24e9f32907fb',
  mode: 'schedule',
  snapshot: 'eKUfZZmIIXjynprNO1ApBVxpfRFdUnCIUj8egK0KqxI',
});
query.append('destination', 'f0413067-79d1-46e0-8fa2-646acb0d5976');
query.append('destination', '6a8081bc-cc85-41db-813a-a4f36311340a');
query.set('at', '2026-12-22T09:30:00-08:00');
query.set('revision', '2');
query.set('scope', '0');
const draftUrl = appUrl + '/drafts/' + draftId + '/review?' + query;
const launchText = '<b>Launch 🎉</b>\nOur latest update.';
const sample = {
  draftId,
  link: draftUrl,
  title: '<img src="https://bad.test/load">',
  ready: false,
  mode: 'schedule',
  timeZone: 'America/Los_Angeles',
  publishAt: '2026-12-22T17:30:00.000Z',
  publishAtLocal: '2026-12-22T09:30:00-08:00',
  blockers: [],
  destinations: [{
    network: 'bluesky' as const,
    name: 'Builtiz',
    handle: '@builtiz.test',
    text: launchText,
    media: [{ kind: 'image', alt: 'Orange Builtiz logo' }],
    blockers: [],
  }, {
    network: 'discord' as const,
    name: 'Team notes',
    handle: '#announcements',
    text: 'New release for the team.',
    media: [],
    blockers: ['Connect this account again.'],
  }],
};

type CardFixture = Omit<typeof sample, 'destinations' | 'timeZone' | 'publishAtLocal'> & {
  revision?: number;
  timeZone: string | null;
  publishAtLocal: string | null;
  destinations: Array<Omit<(typeof sample.destinations)[number], 'network' | 'name' | 'handle' | 'text'> & {
    network: SocialNetwork | null;
    name: string | null;
    handle: string | null;
    text: string | null;
    socialAccountId?: string;
    accessActions?: ReviewAccessAction[];
    audience?: 'public' | 'members-only' | 'unlisted' | 'private' | 'Account default' | "We don't know yet";
    previewParts?: ReturnType<typeof draftReviewParts>;
    youtube?: { videoTitle?: string; visibility?: 'private' | 'public' | 'unlisted'; madeForKids?: boolean; madeWithAi?: boolean };
  }>;
};

async function showCard(page: Page, result: CardFixture, openLinks: boolean) {
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'";
  await page.route('https://sandbox.builtiz.test/card', route => route.fulfill({
    contentType: 'text/html',
    headers: { 'content-security-policy': csp },
    body: draftReviewCardHtml(appUrl),
  }));
  await page.route('https://host.builtiz.test/', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><title>Test host</title><style>body{margin:0} iframe{display:block;width:100%;border:0} p:empty{display:none}</style><p id="opened"></p><iframe title="Draft card" src="https://sandbox.builtiz.test/card" sandbox="allow-scripts allow-same-origin"></iframe>
<script>
const card = document.querySelector('iframe');
window.addEventListener('message', event => {
  if (event.source !== card.contentWindow || event.origin !== 'https://sandbox.builtiz.test') return;
  const { method, id, params } = event.data;
  const send = data => card.contentWindow.postMessage({ jsonrpc: '2.0', ...data }, event.origin);
  if (method === 'ui/initialize' && params.appInfo?.name === 'Builtiz draft review') {
    send({ id, result: { protocolVersion: '2026-01-26', hostCapabilities: ${openLinks ? '{ openLinks: {} }' : '{}'}, hostContext: { theme: 'dark' } } });
  }
  if (method === 'ui/notifications/initialized') {
    send({ method: 'ui/notifications/tool-input', params: { arguments: {} } });
    send({ method: 'ui/notifications/tool-result', params: { structuredContent: ${JSON.stringify(result).replaceAll('<', '\\u003c')} } });
  }
  if (method === 'ui/notifications/size-changed') card.style.height = params.height + 'px';
  if (method === 'ui/open-link') {
    const opened = document.getElementById('opened');
    opened.textContent = params.url;
    opened.dataset.requestId = id;
  }
});
</script>`,
  }));
  await page.goto('https://host.builtiz.test/');
  return page.frameLocator('iframe[title="Draft card"]');
}

test.use({ timezoneId: 'Asia/Tokyo' });

test('shows each destination, exact text and blocked steps and opens the Builtiz draft only when asked', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  const card = await showCard(page, sample, true);
  await expect(card.getByRole('heading', { level: 1 })).toHaveText(sample.title);
  await expect(card.locator('img, b')).toHaveCount(0);
  await expect(card.getByText('2 destinations · Needs attention')).toBeVisible();
  await expect(card.getByRole('article', { name: /^Discord/ }).getByText("Audience · We don't know yet", { exact: true })).toBeVisible();
  await expect(card.getByText(/Dec 22, 2026.*9:30:00 AM PST/)).toBeVisible();
  await expect(card.getByText('Connect this account again.')).toBeVisible();
  await card.getByRole('button', { name: 'Bluesky · Builtiz · @builtiz.test' }).click();
  await expect(card.locator('.version').first()).toHaveJSProperty('textContent', launchText);
  await expect(card.getByText('Image · Orange Builtiz logo')).toBeVisible();
  await expect(card.getByText('1 image', { exact: true })).toBeVisible();
  await expect(card.getByText(/Only descriptions appear in chat/)).toBeVisible();
  await expect(page.locator('#opened')).toHaveText('');
  await card.getByRole('button', { name: 'View media in Builtiz' }).press('Enter');
  await expect(page.locator('#opened')).toHaveText(draftUrl);
});

for (const width of [375, 1280]) {
  test(`shows conservative audiences for five networks and an unavailable account at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    const base = { ...sample.destinations[0]!, media: [], blockers: [] };
    const card = await showCard(page, {
      ...sample,
      ready: true,
      destinations: [
        { ...base, network: 'x', name: 'Maya', handle: 'maya_builds', text: 'X version', audience: 'Account default' },
        { ...base, network: 'linkedin', name: 'Library', handle: '', text: 'LinkedIn version', audience: 'public' },
        { ...base, network: 'telegram', name: 'Members', handle: '', text: 'Telegram version', audience: "We don't know yet" },
        { ...base, network: 'discord', name: 'Staff', handle: '#staff', text: 'Discord version', audience: 'members-only' },
        {
          ...base, network: 'youtube', name: 'Builtiz', handle: 'builtiz', text: 'YouTube version', audience: 'private',
          youtube: { videoTitle: 'Private walkthrough', visibility: 'private', madeForKids: false, madeWithAi: false },
        },
        { ...base, network: null, name: null, handle: null, text: null, audience: "We don't know yet" },
      ],
    }, true);

    for (const network of ['X', 'LinkedIn', 'Telegram', 'Discord', 'YouTube']) {
      await card.getByRole('button', { name: new RegExp('^' + network) }).click();
    }
    await card.getByRole('button', { name: 'Show all' }).click();
    await expect(card.getByText('Audience · Account default', { exact: true })).toHaveCount(1);
    await expect(card.getByText('Audience · public', { exact: true })).toHaveCount(1);
    await expect(card.getByText('Audience · members-only', { exact: true })).toHaveCount(0);
    await expect(card.getByText('Audience · private', { exact: true })).toHaveCount(1);
    await expect(card.getByText("Audience · We don't know yet", { exact: true })).toHaveCount(3);
    await expect(card.getByText('Check current visibility in Telegram.', { exact: true })).toBeVisible();
    await expect(card.getByText('Check who can view this channel in Discord.', { exact: true })).toBeVisible();
    expect(await card.locator('main').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  });
}

for (const openLinks of [true, false]) {
  test(`shows account-specific permission links when the host ${openLinks ? 'can' : 'cannot'} open links`, async ({ page }) => {
    const [otherAccount, socialAccountId] = query.getAll('destination') as [string, string];
    const grants = `${appUrl}/settings?assistant=${query.get('assistant')}&account=${socialAccountId}#ai-assistants`;
    const reconnect = `${appUrl}/social-accounts?access=${socialAccountId}`;
    const card = await showCard(page, { ...sample, destinations: [sample.destinations[0]!, {
      ...sample.destinations[1]!,
      socialAccountId,
      accessActions: [
        { kind: 'assistant', link: grants },
        { kind: 'social', link: reconnect },
        { kind: 'social', link: reconnect.replace(socialAccountId, otherAccount) },
        { kind: 'assistant', link: grants.replace(appUrl, 'https://bad.test') },
      ],
    }] }, openLinks);
    await expect(page.locator('#opened')).toHaveText('');
    if (openLinks) {
      await card.getByRole('button', { name: 'Manage assistant access' }).press('Enter');
      await expect(page.locator('#opened')).toHaveText(grants);
      await card.getByRole('button', { name: 'Reconnect account' }).click();
      await expect(page.locator('#opened')).toHaveText(reconnect);
    } else {
      await expect(card.getByRole('textbox', { name: 'Manage assistant access link' })).toHaveValue(grants);
      await expect(card.getByRole('textbox', { name: 'Reconnect account link' })).toHaveValue(reconnect);
    }
  });
}

test('offers the matching copy links when the host refuses requests out of order', async ({ page }) => {
  const socialAccountId = query.getAll('destination')[1]!;
  const reconnect = `${appUrl}/social-accounts?access=${socialAccountId}`;
  const card = await showCard(page, { ...sample, destinations: [sample.destinations[0]!, {
    ...sample.destinations[1]!, socialAccountId, accessActions: [{ kind: 'social', link: reconnect }],
  }] }, true);
  const opened = page.locator('#opened');
  const requestId = async (label: string, url: string) => {
    await card.getByRole('button', { name: label }).click();
    await expect(opened).toHaveText(url);
    return Number(await opened.getAttribute('data-request-id'));
  };
  const repairId = await requestId('Reconnect account', reconnect);
  const draftRequestId = await requestId('Open draft in Builtiz', draftUrl);
  const repairCopy = card.getByRole('textbox', { name: 'Reconnect account link' });
  const draftCopy = card.getByRole('textbox', { name: 'Draft link' });
  async function reply(...responses: object[]) {
    await page.evaluate(messages => {
      const frame = document.querySelector('iframe')!;
      for (const response of messages) frame.contentWindow!.postMessage({ jsonrpc: '2.0', ...response }, 'https://sandbox.builtiz.test');
    }, responses);
  }

  await reply(
    { id: repairId + 100, result: { isError: true } },
    { id: String(repairId), result: { isError: true } },
    { id: draftRequestId, result: { isError: true } },
  );
  await expect(draftCopy).toBeVisible();
  await expect(draftCopy).toHaveValue(draftUrl);
  await expect(repairCopy).toBeHidden();

  await reply({ id: repairId, error: { code: -32000, message: 'Link opening refused' } });
  await expect(repairCopy).toBeVisible();
  await expect(repairCopy).toHaveValue(reconnect);
});

test('ignores a failed stale attempt after the same link is requested again', async ({ page }) => {
  const socialAccountId = query.getAll('destination')[1]!;
  const reconnect = `${appUrl}/social-accounts?access=${socialAccountId}`;
  const card = await showCard(page, { ...sample, destinations: [sample.destinations[0]!, {
    ...sample.destinations[1]!, socialAccountId, accessActions: [{ kind: 'social', link: reconnect }],
  }] }, true);
  const opened = page.locator('#opened');
  const repair = card.getByRole('button', { name: 'Reconnect account' });
  await repair.click();
  await expect(opened).toHaveText(reconnect);
  const firstId = Number(await opened.getAttribute('data-request-id'));
  await repair.click();
  await expect(opened).not.toHaveAttribute('data-request-id', String(firstId));
  const retryId = Number(await opened.getAttribute('data-request-id'));
  await card.getByRole('button', { name: 'Open draft in Builtiz' }).click();
  await expect(opened).toHaveText(draftUrl);
  const draftRequestId = Number(await opened.getAttribute('data-request-id'));

  await page.evaluate(({ firstId, retryId, draftRequestId }) => {
    const frame = document.querySelector('iframe')!;
    for (const message of [
      { id: firstId, result: { isError: true } },
      { id: retryId, result: { isError: false } },
      { id: retryId, result: { isError: true } },
      { id: draftRequestId, error: { code: -32000, message: 'Link opening refused' } },
    ]) {
      frame.contentWindow!.postMessage({ jsonrpc: '2.0', ...message }, 'https://sandbox.builtiz.test');
    }
  }, { firstId, retryId, draftRequestId });
  await expect(card.getByRole('textbox', { name: 'Draft link' })).toBeVisible();
  await expect(card.getByRole('textbox', { name: 'Reconnect account link' })).toBeHidden();
});

test('shows a copyable link when the host cannot open links', async ({ page }) => {
  const card = await showCard(page, sample, false);
  await expect(card.getByRole('textbox', { name: 'Draft link' })).toHaveValue(draftUrl);
  await expect(card.getByRole('button', { name: 'View media in Builtiz' })).toHaveCount(0);
});

test('leaves an outside link unopened even when the host can open links', async ({ page }) => {
  const card = await showCard(page, { ...sample, link: draftUrl.replace(appUrl, 'https://bad.test') }, true);
  await expect(card.getByText('2 destinations · Needs attention')).toBeVisible();
  await expect(card.getByRole('button', { name: 'View media in Builtiz' })).toHaveCount(0);
  await expect(page.locator('#opened')).toHaveText('');
});

test('shows the proposed Post now action without offering to send it', async ({ page }) => {
  const immediateUrl = new URL(draftUrl);
  immediateUrl.searchParams.set('mode', 'now');
  immediateUrl.searchParams.delete('at');
  const now = { ...sample, link: immediateUrl.href, mode: 'now', ready: true };
  const card = await showCard(page, now, true);
  await expect(card.getByText('Post now', { exact: true })).toBeVisible();
  await expect(card.getByText(/5-minute wait/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'Post now' })).toHaveCount(0);
});

for (const visibility of ['private', 'public'] as const) {
  test(`shows YouTube video settings for a ${visibility} video`, async ({ page }) => {
    const isPublic = visibility === 'public';
    const card = await showCard(page, {
      ...sample,
      destinations: [sample.destinations[0]!, {
        network: 'youtube', name: 'Builtiz', handle: 'builtiz', text: 'Video description',
        media: [{ kind: 'video', alt: '' }], blockers: [],
        youtube: { videoTitle: '  Builtiz walkthrough  ', visibility, madeForKids: isPublic, ...(isPublic ? { madeWithAi: true } : {}) },
      }],
    }, true);
    const channel = card.getByRole('article', { name: /YouTube/ });
    await card.getByRole('button', { name: /YouTube · Builtiz/ }).press('Enter');
    await expect(card.getByRole('heading', { name: 'Video settings' })).toHaveCount(1);
    await expect(channel.getByText('Video · No description')).toBeVisible();
    await expect(channel.locator('img, video, source')).toHaveCount(0);
    await expect(channel.getByRole('heading', { name: 'Builtiz walkthrough' })).toBeVisible();
    await expect(channel.getByText('Builtiz walkthrough', { exact: true })).toHaveCount(1);
    await expect(channel.getByText('@builtiz', { exact: true })).toBeVisible();
    await expect(channel.locator('dd')).toHaveText([isPublic ? 'Public' : 'Private', isPublic ? 'Yes' : 'No', isPublic ? 'Yes' : 'No']);
  });
}

test('shows an explicit prompt when the YouTube video title is missing', async ({ page }) => {
  const card = await showCard(page, {
    ...sample,
    destinations: [{ ...sample.destinations[0]!, network: 'youtube', youtube: { videoTitle: '   ' } }],
  }, true);
  await expect(card.getByRole('heading', { name: 'Video title missing' })).toBeVisible();
});

test('keeps a text-only draft review free of media hints', async ({ page }) => {
  const card = await showCard(page, { ...sample, destinations: [{ ...sample.destinations[0]!, media: [] }] }, true);
  await expect(card.getByRole('button', { name: 'Open draft in Builtiz' })).toBeVisible();
  await expect(card.locator('.attachments')).toHaveCount(0);
});

test('labels the Builtiz link for the previews currently visible', async ({ page }) => {
  const card = await showCard(page, sample, true);
  const draftButton = card.getByRole('button', { name: 'Open draft in Builtiz' });
  const mediaButton = card.getByRole('button', { name: 'View media in Builtiz' });
  const bluesky = card.getByRole('button', { name: /^Bluesky/ });
  const discord = card.getByRole('button', { name: /^Discord/ });
  await expect(draftButton).toBeVisible();
  await bluesky.press('Enter');
  await expect(bluesky).toBeFocused();
  await expect(mediaButton).toBeVisible();
  await discord.press('Enter');
  await expect(draftButton).toBeVisible();
  await card.getByRole('button', { name: 'Show all' }).click();
  await expect(mediaButton).toBeVisible();
  await card.getByRole('button', { name: 'Show one' }).click();
  await expect(draftButton).toBeVisible();
  await draftButton.press('Enter');
  await expect(page.locator('#opened')).toHaveText(draftUrl);

  await bluesky.click();
  await expect(mediaButton).toBeVisible();
  await page.evaluate((result) => {
    document.querySelector('iframe')!.contentWindow!.postMessage({
      jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: result },
    }, 'https://sandbox.builtiz.test');
  }, { ...sample, title: 'Updated draft' });
  await expect(card.getByRole('heading', { level: 1 })).toHaveText('Updated draft');
  await expect(discord).toHaveAttribute('aria-pressed', 'true');
  await expect(draftButton).toBeVisible();
});

test('ignores an older draft revision result across interleaved drafts', async ({ page }) => {
  const card = await showCard(page, sample, true);
  const newerUrl = new URL(draftUrl);
  newerUrl.searchParams.set('revision', '3');
  newerUrl.searchParams.set('snapshot', 'n'.repeat(43));
  const newer = {
    ...sample,
    title: 'Newest saved draft',
    link: newerUrl.href,
    destinations: [{ ...sample.destinations[0]!, text: 'Newest saved Bluesky version.' }, sample.destinations[1]!],
  };
  const otherDraftId = '49e04c0c-9366-44de-85eb-27a6342cb425';
  const otherUrl = new URL(draftUrl);
  otherUrl.pathname = `/drafts/${otherDraftId}/review`;
  otherUrl.searchParams.set('revision', '1');
  otherUrl.searchParams.set('snapshot', 'o'.repeat(43));
  const other = {
    ...sample,
    draftId: otherDraftId,
    title: 'Other current draft',
    link: otherUrl.href,
    destinations: [{ ...sample.destinations[0]!, text: 'Other draft Bluesky version.' }, sample.destinations[1]!],
  };
  await page.evaluate(([latest, current, stale]) => {
    const frame = document.querySelector('iframe')!;
    for (const result of [latest, current, stale]) {
      frame.contentWindow!.postMessage({
        jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: result },
      }, 'https://sandbox.builtiz.test');
    }
  }, [newer, other, sample]);
  await expect(card.getByRole('heading', { level: 1 })).toHaveText('Other current draft');
  await card.getByRole('button', { name: /^Bluesky/ }).click();
  await expect(card.locator('.version').first()).toHaveJSProperty('textContent', 'Other draft Bluesky version.');
  await card.getByRole('button', { name: 'View media in Builtiz' }).click();
  await expect(page.locator('#opened')).toHaveText(otherUrl.href);
});

// A ping after each notification lets assertions run after the card handled that message.
async function notifyCard(page: Page, message: { method: string; params?: unknown } | { id: number; result: unknown }) {
  await page.evaluate(async payload => {
    const frame = document.querySelector('iframe')!;
    const origin = 'https://sandbox.builtiz.test';
    const send = (value: object) => frame.contentWindow!.postMessage({ jsonrpc: '2.0', ...value }, origin);
    await new Promise<void>(resolve => {
      function onReply(event: MessageEvent) {
        if (event.source !== frame.contentWindow || event.origin !== origin || event.data?.id !== 1001) return;
        window.removeEventListener('message', onReply);
        resolve();
      }
      window.addEventListener('message', onReply);
      send(payload);
      send({ id: 1001, method: 'ping' });
    });
  }, message);
}

test('tracks the saved revision when the link has no requested revision', async ({ page }) => {
  const unpinned = new URL(draftUrl);
  unpinned.searchParams.delete('revision');
  const newest = { ...sample, revision: 3, link: unpinned.href, title: 'Latest saved draft' };
  const card = await showCard(page, newest, true);
  await expect(card.getByRole('heading', { level: 1 })).toHaveText(newest.title);
  const older = { ...sample, revision: 2, link: unpinned.href, title: 'Earlier saved draft' };
  await notifyCard(page, { method: 'ui/notifications/tool-result', params: { structuredContent: older } });
  await expect(card.getByRole('heading', { level: 1 })).toHaveText(newest.title);
  const rechecked = { ...newest, title: 'Rechecked latest draft', ready: true, destinations: [{ ...sample.destinations[0]!, media: [] }] };
  await notifyCard(page, { method: 'ui/notifications/tool-result', params: { structuredContent: rechecked } });
  await expect(card.getByRole('heading', { level: 1 })).toHaveText('Rechecked latest draft');
  await expect(card.getByText('1 destination · Ready to review')).toBeVisible();
  // A late result without a requested revision must still leave the latest review intact.
  await notifyCard(page, { method: 'ui/notifications/tool-result', params: { structuredContent: older } });
  await card.getByRole('button', { name: 'Open draft in Builtiz' }).click();
  await expect(page.locator('#opened')).toHaveText(unpinned.href);
  await expect(card.getByRole('heading', { level: 1 })).toHaveText('Rechecked latest draft');
});

test('uses the returned saved revision for a blocked response to an older request', async ({ page }) => {
  const currentUrl = new URL(draftUrl);
  currentUrl.searchParams.set('revision', '3');
  const card = await showCard(page, { ...sample, link: currentUrl.href, revision: 3, title: 'Prior review', ready: true }, true);
  await expect(card.getByRole('heading', { level: 1 })).toHaveText('Prior review');
  // The link still contains the requested revision (2), but the server read saved revision 4.
  const blocked = { ...sample, revision: 4, title: 'Changed draft', blockers: ['This draft changed. Review the latest version.'] };
  await notifyCard(page, { method: 'ui/notifications/tool-result', params: { structuredContent: blocked } });
  await expect(card.getByRole('heading', { level: 1 })).toHaveText(blocked.title);
  await expect(card.getByText(blocked.blockers[0]!)).toBeVisible();
  await expect(card.getByText('2 destinations · Needs attention')).toBeVisible();
});

for (const notification of [
  { name: 'cancelled review', message: { method: 'ui/notifications/tool-cancelled' } },
  { name: 'missing result', message: { method: 'ui/notifications/tool-result', params: {} } },
  { name: 'malformed result', message: { method: 'ui/notifications/tool-result', params: { structuredContent: { draftId, link: draftUrl, title: 'Incomplete review' } } } },
  { name: 'result with an invalid saved revision', message: { method: 'ui/notifications/tool-result', params: { structuredContent: { ...sample, revision: 0 } } } },
]) {
  test(`clears a previous review after a ${notification.name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const card = await showCard(page, sample, true);
    await expect(card.getByText('2 destinations · Needs attention')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Open draft in Builtiz' })).toBeVisible();
    await card.getByRole('button', { name: 'Open draft in Builtiz' }).click();
    await expect(page.locator('#opened')).toHaveText(draftUrl);
    await notifyCard(page, notification.message);
    await expect(card.getByRole('heading', { level: 1 })).toHaveText('Review draft');
    await expect(card.getByText('Draft review unavailable. Check the reply in this chat.')).toBeVisible();
    await expect(card.locator('#review')).toBeEmpty();
    await expect(card.locator('#link-box')).toBeHidden();
    await expect(card.locator('#draft-link')).toHaveValue('');
    const requestId = Number(await page.locator('#opened').getAttribute('data-request-id'));
    await notifyCard(page, { id: requestId, result: { isError: true } });
    await expect(card.locator('#link-status')).toBeEmpty();
    await expect(card.getByRole('button', { name: 'Open draft in Builtiz' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('falls back to UTC when the account has no time zone', async ({ page }) => {
  const card = await showCard(page, { ...sample, timeZone: null, publishAtLocal: null }, true);
  await expect(card.getByText(/Dec 22, 2026.*5:30:00 PM UTC/)).toBeVisible();
});

test('keeps blocked accounts visible and switches previews without changing the selected destinations', async ({page}) => {
  await page.setViewportSize({width: 320, height: 740});
  const card = await showCard(page, sample, true);
  await expect(card.getByRole('img', {name: 'Builtiz'})).toBeVisible();
  await expect(card.getByRole('button', {name: /^Discord/})).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByRole('article')).toHaveCount(1);
  await card.getByRole('button', {name: /^Bluesky/}).press('Enter');
  await expect(card.getByRole('button', {name: /Discord.*Needs attention/})).toBeVisible();
  await card.getByRole('button', {name: 'Show all'}).click();
  await expect(card.getByRole('article')).toHaveCount(2);
  await card.getByRole('button', {name: 'Show one'}).click();
  await expect(card.getByRole('article', {name: /^Bluesky/})).toBeVisible();
  await expect(card.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(card.locator('#open')).toHaveCSS('background-color', 'rgb(255, 79, 0)');
  await card.locator('#open').click();
  await expect(page.locator('#opened')).toHaveText(draftUrl);
});

test('distinguishes duplicate handles and reveals the entire folded caption', async ({page}) => {
  await page.setViewportSize({width: 320, height: 720});
  const text = 'Our Sunday schedule is changing. '.repeat(10) + '#ToolLibrary';
  const account = {...sample.destinations[0]!, network: 'instagram' as const, text};
  const card = await showCard(page, {...sample, ready: true, destinations: [
    account, {...account, handle: '@second.place', text: 'Second photo'},
  ]}, true);
  await expect(card.locator('.account svg')).toHaveCount(2);
  await expect(card.locator('.version').first()).not.toHaveText(text);
  await card.getByRole('button', {name:'See more'}).click();
  await expect(card.locator('.version').first()).toHaveJSProperty('textContent', text);
  await expect(card.getByText('#ToolLibrary')).toBeVisible();
  await card.getByRole('button', {name: /second.place/}).click();
  await expect(card.getByText('Second photo')).toBeVisible();
  expect(await card.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(page.locator('#opened')).toHaveText('');
});

test('shows network formatting and identifies where the post goes', async ({ page }) => {
  const words = '**Hours** and *details* <b>literal</b>';
  const destination = { ...sample.destinations[0]!, text: words };
  const card = await showCard(page, {
    ...sample,
    destinations: [
      { ...destination, network: 'telegram', name: 'Members', handle: '', previewParts: draftReviewParts('telegram', words, true) },
      { ...destination, network: 'telegram', name: 'Updates', handle: 'updates', previewParts: draftReviewParts('telegram', words, false) },
      { ...destination, network: 'discord', name: 'Announcements', handle: '#announcements', previewParts: draftReviewParts('discord', words, false) },
      { ...destination, network: 'linkedin', name: 'Library', handle: '' },
      { ...destination, network: 'bluesky', name: '', handle: 'library.bsky.social' },
    ],
  }, true);
  await card.getByRole('button', { name: 'Show all' }).click();
  const privateChannel = card.getByRole('article', { name: 'Telegram · Members · Saved as private preview' });
  await expect(privateChannel.getByText('Saved as private', { exact: true })).toBeVisible();
  const publicChannel = card.getByRole('article', { name: 'Telegram · Updates · @updates preview' });
  await expect(publicChannel.locator('.version')).toHaveText(words);
  for (const channel of [privateChannel, publicChannel]) {
    await expect(channel.getByText("Audience · We don't know yet", { exact: true })).toBeVisible();
    await expect(channel.getByText('Check current visibility in Telegram.', { exact: true })).toBeVisible();
  }
  for (const preview of [privateChannel, card.getByRole('article', { name: 'Discord · Announcements · #announcements preview' })]) {
    await expect(preview.locator('.version strong')).toHaveText('Hours');
    await expect(preview.locator('.version em')).toHaveText('details');
    await expect(preview.locator('.version')).toHaveText('Hours and details <b>literal</b>');
    await expect(preview.locator('.version b')).toHaveCount(0);
  }
  await expect(card.getByRole('article', { name: 'LinkedIn · Library · Personal profile preview' }).getByText('Personal profile', { exact: true })).toBeVisible();
  await expect(card.getByRole('article', { name: 'Bluesky · @library.bsky.social preview' }).getByText('@library.bsky.social', { exact: true })).toBeVisible();
});
