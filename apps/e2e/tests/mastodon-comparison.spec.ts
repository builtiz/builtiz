import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

test.use({ storageState: { cookies: [], origins: [] } });

test('compares two versions without losing edits or the measured Mastodon limit', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 844 });
  const lookups: unknown[] = [];
  await page.route('**/api/tools/mastodon-limit', async (route) => {
    const request = route.request().postDataJSON();
    const { server } = request;
    lookups.push(request);
    if (server === 'unavailable.example') {
      await route.fulfill({ status: 503, json: {} });
      return;
    }
    if (server === 'refused.example') {
      await route.fulfill({ status: 422, json: { message: 'That Mastodon server address is not supported.' } });
      return;
    }
    const legacy = server === 'legacy.example';
    await route.fulfill({ json: { server, maxCharacters: legacy ? 500 : server === 'mastodon.example' ? 503 : 800, stated: !legacy } });
  });
  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  const server = page.locator('#mastodon-server');
  const mastodon = page.locator('#mastodon-post');
  const compare = page.getByRole('button', { name: 'Compare with Bluesky' });
  const bluesky = page.getByRole('textbox', { name: 'Bluesky version' });
  await expect(compare).toBeHidden();
  const lookup = page.getByRole('button', { name: 'Look up', exact: true });
  await server.fill('mastodon.example');
  await lookup.focus();
  await lookup.press('Enter');
  const original = 'a'.repeat(301);
  await mastodon.fill(original);
  await expect(page.locator('#mastodon-post-count')).toContainText('301 of 503 characters.');
  await compare.focus();
  await compare.press('Enter');
  await expect(bluesky).toHaveValue(original);
  await expect(bluesky).toBeFocused();
  await expect(page.locator('#bluesky-post-count')).toContainText('Cut 1 character.');

  await bluesky.fill('A shorter version 👩‍👩‍👧‍👦');
  await expect(mastodon).toHaveValue(original);
  const hide = page.getByRole('button', { name: 'Hide Bluesky version' });
  await hide.focus();
  await hide.press('Enter');
  await expect(bluesky).toBeHidden();
  await expect(compare).toBeFocused();
  await compare.press('Enter');
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('');
  await lookup.focus();
  await lookup.press('Enter');
  await expect(server).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#mastodon-lookup-line')).toContainText('Type a Mastodon server');
  await expect(server).toBeFocused();
  await expect(page.locator('#mastodon-post-count')).toContainText('It fits on mastodon.example.');
  await expect(page.locator('#mastodon-post-count')).toContainText('last result Builtiz showed for Mastodon');
  await expect(mastodon).toHaveValue(original);
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('refused.example');
  await lookup.focus();
  await lookup.press('Enter');
  await expect(page.locator('#mastodon-lookup-line')).toContainText('not supported');
  await expect(server).toBeFocused();
  await expect(mastodon).toHaveValue(original);
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('legacy.example');
  await lookup.focus();
  await lookup.press('Enter');
  await expect(page.getByText(/doesn't say its limit/)).toBeVisible();

  await server.fill('unavailable.example');
  await page.getByRole('button', { name: 'Look up', exact: true }).click();
  await expect(page.locator('#mastodon-lookup-line')).toContainText("Builtiz couldn't look that up.");
  await expect(page.locator('#mastodon-post-count')).toContainText('It fits on legacy.example.');
  await expect(page.locator('#mastodon-post-count')).toContainText("doesn't say its limit");
  await expect(page.locator('#mastodon-post-count')).toContainText('last result Builtiz showed for Mastodon');
  await expect(page.locator('#mastodon-post-count')).not.toContainText('limit Builtiz read');
  await expect(mastodon).toHaveValue(original);
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');

  await server.fill('other.example');
  await page.getByRole('button', { name: 'Look up', exact: true }).click();
  await expect(page.locator('#mastodon-post-count')).toContainText('301 of 800 characters.');
  await expect(page.locator('#mastodon-post-count')).not.toContainText('last limit');
  await expect(mastodon).toHaveValue(original);
  await expect(bluesky).toHaveValue('A shorter version 👩‍👩‍👧‍👦');
  expect(lookups).toEqual([
    { server: 'mastodon.example' },
    { server: 'refused.example' },
    { server: 'legacy.example' },
    { server: 'unavailable.example' },
    { server: 'other.example' },
  ]);
  expect(new URL(page.url()).hash).toBe('#server=other.example');
  const phoneWidths = await page.locator('html').evaluate((html) => ({ client: html.clientWidth, scroll: html.scrollWidth }));
  expect(phoneWidths.scroll).toBeLessThanOrEqual(phoneWidths.client + 1);
});


test('reflows long RTL labels at 200% zoom and keeps the comparison keyboard reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const longServer = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(61)}`;
  await page.route('**/api/tools/mastodon-limit', async (route) => {
    await route.fulfill({ json: { server: longServer, maxCharacters: 500, stated: true } });
  });
  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  await page.locator('html').evaluate((html) => { html.setAttribute('dir', 'rtl'); });
  await page.locator('body').evaluate((body) => { body.setAttribute('style', 'zoom: 2'); });

  const server = page.locator('#mastodon-server');
  const lookup = page.getByRole('button', { name: 'Look up', exact: true });
  await server.fill(longServer);
  await lookup.focus();
  await lookup.press('Enter');
  await expect(page.getByText(`characters in a post on ${longServer}`)).toBeVisible();

  await page.locator('#mastodon-post').fill('A long Mastodon draft');
  const compare = page.getByRole('button', { name: 'Compare with Bluesky' });
  await compare.focus();
  await compare.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Bluesky version' })).toBeFocused();

  const widths = await page.locator('html').evaluate((html) => ({ client: html.clientWidth, scroll: html.scrollWidth }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client + 1);
});

for (const width of [375, 1280]) {
  test(`post editors follow their text direction at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 844 : 800 });
    await page.route('**/api/tools/mastodon-limit', async (route) => {
      await route.fulfill({ json: { server: 'mastodon.example', maxCharacters: 500, stated: true } });
    });
    await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);

    const server = page.locator('#mastodon-server');
    const lookup = page.getByRole('button', { name: 'Look up', exact: true });
    const mastodon = page.locator('#mastodon-post');
    const compare = page.getByRole('button', { name: 'Compare with Bluesky' });
    const bluesky = page.getByRole('textbox', { name: 'Bluesky version' });
    const arabic = 'مرحبا بالعالم — إطلاق جديد مع تفاصيل واضحة وخطوات تالية غدا.';

    await server.fill('mastodon.example');
    await lookup.focus();
    await lookup.press('Enter');
    await mastodon.fill(arabic);
    await expect(mastodon).toHaveCSS('direction', 'rtl');
    await compare.focus();
    await compare.press('Enter');
    await expect(bluesky).toHaveValue(arabic);
    await expect(bluesky).toHaveCSS('direction', 'rtl');

    for (const leftToRight of [
      'Passeios fotográficos comunitários gratuitos todos os domingos, com instruções claras para participantes iniciantes.',
      'नए सदस्यों के लिए स्पष्ट निर्देशों के साथ रविवार को निःशुल्क सामुदायिक फोटो वॉक।',
      '初心者向けのわかりやすい案内付きで、毎週日曜日に無料の地域写真ウォークを開催します。',
    ]) {
      await mastodon.fill(leftToRight);
      await bluesky.fill(leftToRight);
      await expect(mastodon).toHaveCSS('direction', 'ltr');
      await expect(bluesky).toHaveCSS('direction', 'ltr');
    }

    await bluesky.fill(arabic);
    const hide = page.getByRole('button', { name: 'Hide Bluesky version' });
    await hide.focus();
    await hide.press('Enter');
    await expect(bluesky).toBeHidden();
    await compare.press('Enter');
    await expect(bluesky).toHaveValue(arabic);
    await expect(bluesky).toHaveCSS('direction', 'rtl');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}


test("keeps this entry's private drafts through delayed and hash lookups, then starts a fresh visit clean", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 844 });
  const traffic: { url: string; body: string | null }[] = [];
  let releaseLookup!: () => void;
  let markLookupStarted!: () => void;
  const lookupReleased = new Promise<void>((resolve) => { releaseLookup = resolve; });
  const lookupStarted = new Promise<void>((resolve) => { markLookupStarted = resolve; });
  page.on('request', (request) => traffic.push({ url: request.url(), body: request.postData() }));
  await page.route('**/api/tools/mastodon-limit', async (route) => {
    const { server } = route.request().postDataJSON();
    if (server === 'return-check.example') {
      markLookupStarted();
      await lookupReleased;
    }
    await route.fulfill({ json: { server, maxCharacters: 650, stated: true } });
  });

  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  const server = page.locator('#mastodon-server');
  const mastodon = page.locator('#mastodon-post');
  const lookup = page.getByRole('button', { name: 'Look up', exact: true });
  const delayedServer = 'return-check.example';
  const finalServer = 'hash-change.example';
  const privateDraft = 'عودة آمنة لمسودة طويلة باسم Community Photography Collective — final';
  const privateBluesky = 'Separate Bluesky copy for a very long community name — final';

  await server.fill(delayedServer);
  await lookup.focus();
  await lookup.press('Enter');
  await lookupStarted;
  await mastodon.fill(privateDraft.slice(0, -1));
  await mastodon.pressSequentially(privateDraft.at(-1)!);
  const compare = page.getByRole('button', { name: 'Compare with Bluesky' });
  await compare.focus();
  await compare.press('Enter');
  const bluesky = page.getByRole('textbox', { name: 'Bluesky version' });
  await bluesky.fill(privateBluesky.slice(0, -1));
  await bluesky.pressSequentially(privateBluesky.at(-1)!);
  const entryState = await page.evaluate(() => JSON.stringify(window.history.state));
  expect(entryState).not.toContain(privateDraft);
  expect(entryState).not.toContain(privateBluesky);
  releaseLookup();
  await expect(page.getByText(`characters in a post on ${delayedServer}`)).toBeVisible();

  await page.evaluate((hash) => { window.location.hash = hash; }, `server=${finalServer}`);
  await expect(server).toHaveValue(finalServer);
  await expect(page.getByText(`characters in a post on ${finalServer}`)).toBeVisible();
  await expect(mastodon).toHaveValue(privateDraft);
  await expect(bluesky).toHaveValue(privateBluesky);

  await page.getByRole('link', { name: 'Builtiz, home' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  await page.goBack();
  expect(new URL(page.url()).hash).toBe(`#server=${finalServer}`);
  await expect(server).toHaveValue(finalServer);
  await expect(mastodon).toHaveValue(privateDraft);
  await expect(mastodon).toHaveCSS('direction', 'rtl');
  await expect(bluesky).toHaveValue(privateBluesky);
  await expect(bluesky).toBeVisible();
  await expect(page.locator('#mastodon-post-count')).toContainText('650 characters');

  await page.goForward();
  await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  await page.goBack();
  await expect(mastodon).toHaveValue(privateDraft);
  await expect(bluesky).toHaveValue(privateBluesky);

  await page.getByRole('link', { name: 'Builtiz, home' }).click();
  const menu = page.getByRole('banner').locator('details').filter({
    has: page.locator('summary').getByText('Menu', { exact: true }),
  });
  await menu.locator('summary').click();
  await menu.getByRole('button', { name: 'Free tools', exact: true }).click();
  await menu.getByRole('link', { name: 'Mastodon character limit' }).click();
  await expect(page).toHaveURL(new RegExp('/tools/mastodon-character-limit$'));
  await expect(server).not.toHaveValue(finalServer);
  await expect(mastodon).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Compare with Bluesky' })).toBeHidden();

  for (const request of traffic) {
    expect(request.url).not.toContain(encodeURIComponent(privateDraft));
    expect(request.url).not.toContain(encodeURIComponent(privateBluesky));
    expect(request.body ?? '').not.toContain(privateDraft);
    expect(request.body ?? '').not.toContain(privateBluesky);
  }
});


test('keeps the newer server address when a lookup finishes in a browser without navigation or randomUUID', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
    Object.defineProperty(window.crypto, 'randomUUID', { configurable: true, value: undefined });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let releaseLookup!: () => void;
  let markLookupStarted!: () => void;
  const lookupReleased = new Promise<void>(resolve => { releaseLookup = resolve; });
  const lookupStarted = new Promise<void>(resolve => { markLookupStarted = resolve; });
  await page.route('**/api/tools/mastodon-limit', async route => {
    const { server } = route.request().postDataJSON();
    if (server === 'slow.example') {
      markLookupStarted();
      await lookupReleased;
    }
    await route.fulfill({ json: { server, maxCharacters: server === 'slow.example' ? 650 : 800, stated: true } });
  });
  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  const server = page.locator('#mastodon-server');
  const mastodon = page.locator('#mastodon-post');
  const count = page.locator('#mastodon-post-count');
  const lookup = page.getByRole('button', { name: 'Look up', exact: true });
  await mastodon.fill('My private post');
  await server.fill('slow.example');
  await lookup.click();
  await lookupStarted;
  try {
    await server.fill('newer.example');
    const data = await page.evaluate(() => window.history.state);
    expect(data.builtizMastodonToolEntry).toMatch(/^mastodon:[a-f0-9]{32}$/);
    expect(JSON.stringify(data)).not.toContain('My private post');
  } finally {
    releaseLookup();
  }
  await expect(page.getByText('characters in a post on slow.example')).toBeVisible();
  await expect(count).toContainText('slow.example');
  await expect(server).toHaveValue('newer.example');
  await page.getByRole('link', { name: 'Builtiz, home' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  await page.goBack();
  await expect(server).toHaveValue('newer.example');
  await expect(mastodon).toHaveValue('My private post');
  await expect(count).toContainText('slow.example');
  await lookup.click();
  await expect(page.getByText('characters in a post on newer.example')).toBeVisible();
  await expect(count).toContainText('800 characters');
  await expect(count).toContainText('newer.example');
  expect(errors).toEqual([]);
});


test('keeps editing and lookup usable when a client denies the tool address write', async ({ page }) => {
  await page.addInitScript(() => {
    const replace = window.history.replaceState.bind(window.history);
    window.history.replaceState = (state, title, url) => {
      if (typeof url === 'string' && url.includes('#server=denied.example')) {
        throw new DOMException('Denied', 'SecurityError');
      }
      return replace(state, title, url);
    };
  });
  await page.route('**/api/tools/mastodon-limit', async (route) => {
    await route.fulfill({ json: { server: 'denied.example', maxCharacters: 650, stated: true } });
  });
  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  const mastodon = page.locator('#mastodon-post');
  await mastodon.fill('Draft survives a denied history write');
  await page.locator('#mastodon-server').fill('denied.example');
  await page.getByRole('button', { name: 'Look up', exact: true }).click();
  await expect(page.getByText('characters in a post on denied.example')).toBeVisible();
  await expect(mastodon).toHaveValue('Draft survives a denied history write');
  await page.getByRole('button', { name: 'Compare with Bluesky' }).click();
  await expect(page.getByRole('textbox', { name: 'Bluesky version' })).toHaveValue('Draft survives a denied history write');
});

test('resumes an interrupted shared lookup without losing the previous entry', async ({ page }) => {
  const server = 'shared.example';
  let notifyStarted!: () => void;
  let releaseFirst!: () => void;
  const started = new Promise<void>(resolve => { notifyStarted = resolve; });
  const first = new Promise<void>(resolve => { releaseFirst = resolve; });
  let sharedRequests = 0;
  await page.route('**/api/tools/mastodon-limit', async route => {
    expect(route.request().postDataJSON()).toEqual({ server });
    if (++sharedRequests === 1) {
      notifyStarted();
      await first;
    }
    await route.fulfill({ json: { server, maxCharacters: 650, stated: true } });
  });

  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit#server=${server}`);
  await started;
  try {
    await page.locator('#mastodon-post').fill('A private post for Mastodon');
    await page.getByRole('link', { name: 'Builtiz, home' }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  } finally { releaseFirst(); }
  await page.goBack();
  await expect(page.locator('#mastodon-post')).toHaveValue('A private post for Mastodon');
  await expect(page.getByText('characters in a post on shared.example')).toBeVisible();
  await expect(page.locator('#mastodon-post-count')).toContainText('650 characters');
  expect(sharedRequests).toBe(2);
});

test('keeps the prior count and retry action after an interrupted or failed typed lookup', async ({ page }) => {
  let notifyStarted!: () => void;
  let releaseLookup!: () => void;
  const started = new Promise<void>(resolve => { notifyStarted = resolve; });
  const held = new Promise<void>(resolve => { releaseLookup = resolve; });
  let typedRequests = 0;
  await page.route('**/api/tools/mastodon-limit', async route => {
    const { server } = route.request().postDataJSON();
    if (server === 'first.example') return route.fulfill({ json: { server, maxCharacters: 650, stated: true } });
    if (++typedRequests === 1) {
      notifyStarted();
      await held;
    }
    await route.fulfill({ status: 429, json: { message: 'Please wait 1 minute before looking up another server.' } });
  });
  await page.goto(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  const server = page.locator('#mastodon-server');
  const count = page.locator('#mastodon-post-count');
  const lookup = page.getByRole('button', { name: 'Look up', exact: true });
  const leave = async () => {
    await page.getByRole('link', { name: 'Builtiz, home' }).click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/`);
  };
  await page.locator('#mastodon-post').fill('My private draft');
  await server.fill('first.example');
  await lookup.click();
  await expect(count).toContainText('650 characters');
  const typed = '@member@another.example';
  await server.fill(typed);
  await lookup.click();
  await started;
  try { await leave(); } finally { releaseLookup(); }
  await page.goBack();
  await expect(server).toHaveValue(typed);
  await expect(page.getByText('The lookup stopped when you left. Look up the server again.')).toBeVisible();
  await expect(count).toContainText('650 characters');
  await expect(count).toContainText('This uses the last result Builtiz showed for Mastodon.');
  expect(typedRequests).toBe(1);
  await lookup.click();
  const refusal = 'Please wait 1 minute before looking up another server.';
  await expect(page.getByText(refusal)).toBeVisible();
  await leave();
  await page.goBack();
  await expect(page.getByText(refusal)).toBeVisible();
  await expect(count).toContainText('650 characters');
  await expect(page.locator('#mastodon-post')).toHaveValue('My private draft');
  expect(typedRequests).toBe(2);
});
