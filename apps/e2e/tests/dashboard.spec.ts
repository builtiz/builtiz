import { expect, test } from './traffic.ts';

for (const width of [368, 375, 390, 1366]) {
  test(`dashboard preserves the last successful counts until retry at ${width}px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 844 });
    let counts: number | null = 2;
    await page.route(url => url.pathname === '/api/posts/counts', route =>
      counts === null
        ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
        : route.fulfill({ json: { scheduled: counts, posted: 1, failed: 0 } }));
    await page.goto('/dashboard');
    const scheduled = page.getByRole('region', { name: 'All posts and drafts' }).getByRole('link', { name: '2 Scheduled', exact: true });
    await expect(scheduled).toHaveAttribute('href', '/?view=scheduled');
    await page.evaluate(() => document.fonts.ready);
    const label = scheduled.getByText('Scheduled', { exact: true });
    expect(await label.evaluate(element => element.getClientRects().length)).toBe(1);
    expect(await scheduled.evaluate(link => link.scrollWidth <= link.clientWidth)).toBe(true);
    await expect(page.getByRole('region', { name: 'All posts and drafts' }).getByRole('link', { name: '1 Posted', exact: true })).toHaveAttribute('href', '/?view=posted');
    counts = null;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByText(/Counts may be out of date/)).toBeVisible();
    await expect(scheduled).toBeVisible();
    counts = 3;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('region', { name: 'All posts and drafts' }).getByRole('link', { name: '3 Scheduled', exact: true })).toBeVisible();
    await expect(page.getByText(/Counts may be out of date/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(traffic.sent.some(({ method, url }) =>
      method !== 'GET' && new URL(url).pathname.startsWith('/api/posts'))).toBe(false);
  });
}

for (const width of [390, 1366]) {
  test(`account setup works when the first overview read fails at ${width}px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: [], turnedOn: true, offered: ['bluesky', 'linkedin'], onTestNetwork: 0, counted: [], images: false, videos: false,
    } }));
    await page.route(url => url.pathname === '/api/posts/counts', route => route.fulfill({ status: 503, json: {} }));
    await page.goto('/dashboard');
    await expect(page.getByText('Builtiz couldn’t load your overview.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Scheduled.*unavailable/ })).toBeVisible();
    await page.getByRole('button', { name: 'Connect Bluesky Profile', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Connect Bluesky' });
    await expect(form.getByRole('textbox', { name: 'Handle' })).toBeVisible();
    await form.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(form).toBeHidden();
    await expect(page.getByRole('button', { name: 'Connect LinkedIn Personal profile', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New post' })).toHaveAttribute('href', '/drafts/new');
    expect(traffic.sent.filter(({ method, url }) => method !== 'GET' && new URL(url).pathname.startsWith('/api/posts'))).toEqual([]);
  });
}

for (const settled of ['posted', 'failed'] as const) {
  test(`a due post that becomes ${settled} updates both the week and delivery summary`, async ({ page, traffic }) => {
    const now = new Date();
    await page.clock.install({ time: now });
    let state: 'scheduled' | 'posted' | 'failed' = 'scheduled';
    const title = 'Sample delivery in progress';
    let scheduledReads = 0;
    await page.route(url => url.pathname === '/api/drafts' && !url.searchParams.has('q'), route => route.fulfill({ json: { drafts: [], total: 0, next: null, approvals: 0 } }));
    await page.route(url => url.pathname === '/api/posts/counts', route => route.fulfill({ json: {
      scheduled: state === 'scheduled' ? 1 : 0, posted: state === 'posted' ? 1 : 0, failed: state === 'failed' ? 1 : 0,
    } }));
    await page.route(url => url.pathname === '/api/posts', route => {
      const row = {
        id: '10000000-0000-4000-8000-000000000001', draftId: '10000000-0000-4000-8000-000000000002',
        title, excerpt: 'The words being delivered.', state, publishAt: now.toISOString(),
        postedAt: state === 'posted' ? new Date(now.getTime() + 1_000).toISOString() : null,
        network: 'test', socialAccount: null, problem: null, url: null, changed: false, scheduledBy: null,
      };
      const query = new URL(route.request().url()).searchParams;
      if (query.has('from') && query.has('to')) return route.fulfill({ json: { posts: [row], complete: true } });
      const view = query.get('view');
      if (view === 'scheduled') scheduledReads += 1;
      const posts = view === state ? [row] : [];
      return route.fulfill({ json: { posts, total: posts.length, next: null } });
    });
    await page.goto('/dashboard');
    const week = page.getByRole('region', { name: 'This week' });
    const comingUp = page.getByRole('region', { name: 'Coming up' });
    await expect(week.getByText('1 scheduled', { exact: true })).toBeVisible();
    await expect(week.getByRole('link', { name: /, 1 scheduled/ })).toHaveAccessibleName(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d{1,2}\s*, [A-Z][a-z]+ \d{4}, 1 scheduled/);
    await expect(comingUp.getByText(title)).toBeVisible();
    await expect(page.getByRole('region', { name: 'All posts and drafts' }).getByRole('link', { name: '1 Scheduled' })).toBeVisible();
    const reads = scheduledReads;
    const draftReads = traffic.sent.filter(({method, url}) => method === 'GET' && new URL(url).pathname === '/api/drafts').length;
    state = settled;
    await page.clock.fastForward(16_000);
    await expect(week.getByText(`1 ${settled}`, { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'All posts and drafts' }).getByRole('link', { name: '0 Scheduled' })).toBeVisible();
    await expect(comingUp.getByText(title)).toHaveCount(0);
    if (settled === 'posted') {
      await expect(page.getByRole('region', { name: 'All posts and drafts' }).getByRole('link', { name: '1 Posted' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Recently posted' }).getByText(title)).toBeVisible();
    } else {
      await expect(page.getByRole('region', { name: 'All posts and drafts' }).getByRole('link', { name: 'Review delivery' })).toHaveAttribute('href', '/drafts/10000000-0000-4000-8000-000000000002?view=failed');
    }
    expect(scheduledReads).toBeGreaterThan(reads);
    expect(traffic.sent.filter(({method, url}) => method === 'GET' && new URL(url).pathname === '/api/drafts')).toHaveLength(draftReads);
    const afterSettlement = scheduledReads;
    await page.clock.fastForward(60_000);
    expect(scheduledReads).toBe(afterSettlement);
  });
}

for (const width of [320, 390, 1366]) {
  test(`an empty workspace with a connected profile offers the first post at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: [{
        id: '10000000-0000-4000-8000-000000000003', network: 'bluesky', networkAccountId: 'sample-studio',
        name: 'Sample Studio', handle: 'studio.example', state: 'connected', problem: null, signInEndsAt: null,
        connectedAt: new Date().toISOString(), avatarUrl: null, textMax: null, onHold: 0,
      }], turnedOn: true, offered: ['bluesky', 'linkedin'], onTestNetwork: 0, counted: [],
    } }));
    await page.route('**/api/assistants', route => route.fulfill({ json: [] }));
    await page.route(url => url.pathname === '/api/drafts', route => route.fulfill({ json: { drafts: [], total: 0, next: null, approvals: 0 } }));
    await page.route(url => url.pathname === '/api/posts/counts', route => route.fulfill({ json: { scheduled: 0, posted: 0, failed: 0 } }));
    await page.route(url => url.pathname === '/api/posts', route => route.fulfill({ json: { posts: [], total: 0, next: null } }));
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: 'You’re ready to post' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Write your first post' })).toHaveAttribute('href', '/drafts/new');
    await expect(page.getByRole('link', { name: 'See examples' })).toHaveAttribute('href', '/drafts/new?examples=1');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await page.goto('/social-accounts');
    const next = page.getByRole('region', { name: 'Next step' });
    await expect(next.getByRole('link', { name: 'Write your first post' })).toHaveAttribute('href', '/drafts/new');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    const onlyDraft = '10000000-0000-4000-8000-000000000004';
    await page.route(url => url.pathname === '/api/drafts', route => route.fulfill({ json: {
      drafts: [{ id: onlyDraft, title: 'Finish this', excerpt: 'My original draft', updatedAt: new Date().toISOString() }],
      total: 1, next: null, approvals: 0,
    } }));
    await page.reload();
    await expect(next.getByRole('link', { name: 'Continue your draft' })).toHaveAttribute('href', '/drafts/' + onlyDraft);
    await expect(next.getByRole('link', { name: 'Write your first post' })).toHaveCount(0);
  });
}

for (const width of [320, 820, 1280]) {
  test(`the first dashboard offers an assistant draft as connections change at ${width}px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 844 });
    const at = new Date();
    await page.clock.setFixedTime(at);
    let connected = false;
    let assistants: 'unavailable' | 'connected' | 'none' = 'unavailable';
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: connected ? [{
        id: '10000000-0000-4000-8000-000000000003', network: 'bluesky', networkAccountId: 'sample-studio',
        name: 'Sample Studio', handle: 'studio.example', state: 'connected', problem: null, signInEndsAt: null,
        connectedAt: at.toISOString(), avatarUrl: null, textMax: null, onHold: 0,
      }] : [], turnedOn: true, offered: ['bluesky', 'linkedin'], onTestNetwork: 0, counted: [],
    } }));
    await page.route('**/api/assistants', route => assistants === 'unavailable'
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: assistants === 'connected' ? [{
        id: 'assistant', name: 'Claude', address: 'claude.ai', canPost: false, socialAccountIds: [],
        connectedAt: at.toISOString(), lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0,
      }] : [] }));
    await page.route(url => url.pathname === '/api/drafts', route => route.fulfill({ json: { drafts: [], total: 0, next: null, approvals: 0 } }));
    await page.route(url => url.pathname === '/api/posts/counts', route => route.fulfill({ json: { scheduled: 0, posted: 0, failed: 0 } }));
    await page.route(url => url.pathname === '/api/posts', route => route.fulfill({ json: { posts: [], total: 0, next: null } }));

    const failedRead = page.waitForResponse(response => new URL(response.url()).pathname === '/api/assistants' && response.status() === 503);
    await page.goto('/dashboard');
    await failedRead;
    const chat = page.getByRole('link', { name: 'Start a draft in chat' });
    await expect(page.getByRole('link', { name: 'New post', exact: true })).toHaveAttribute('href', '/drafts/new');
    await expect(page.getByRole('link', { name: 'See examples' })).toHaveAttribute('href', '/drafts/new?examples=1');
    await expect(chat).toHaveCount(0);

    assistants = 'connected';
    await page.clock.setFixedTime(new Date(at.getTime() + 3_000));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(chat).toHaveAttribute('href', '/approvals');
    await expect(page.getByText(/Connect social accounts when you’re ready/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect Bluesky Profile', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New post', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    connected = true;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'You’re ready to post' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Write your first post' })).toHaveAttribute('href', '/drafts/new');
    await expect(page.getByText(/Review each version before posting/)).toBeVisible();
    await expect(chat).toHaveAttribute('href', '/approvals');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    assistants = 'none';
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('link', { name: 'See examples' })).toBeVisible();
    await expect(chat).toHaveCount(0);
    expect(traffic.sent.filter(({ method, url }) => method !== 'GET' && /\/api\/(assistants|drafts|posts)/.test(new URL(url).pathname))).toEqual([]);
  });
}

test('dashboard gives the next draft and accounts show upcoming posts affected by a sign-in ending', async ({ page, traffic }) => {
  const now = new Date();
  await page.clock.setFixedTime(now);
  await page.setViewportSize({ width: 390, height: 844 });
  const accountId = '10000000-0000-4000-8000-000000000003';
  const draftId = '10000000-0000-4000-8000-000000000004';
  const plannedId = '10000000-0000-4000-8000-000000000005';
  const soon = new Date(now.getTime() + 60_000).toISOString();
  const later = new Date(now.getTime() + 120_000).toISOString();
  const social = { id: accountId, network: 'linkedin', handle: '', name: 'Sample Studio', state: 'connected' };
  const row = {
    id: '10000000-0000-4000-8000-000000000006', draftId: plannedId, title: 'Next update', excerpt: 'A future update',
    state: 'scheduled', publishAt: later, postedAt: null, network: 'linkedin', socialAccount: social,
    problem: null, url: null, changed: false, scheduledBy: null,
  };
  await page.route('**/api/social-accounts', route => route.fulfill({ json: {
    accounts: [{ ...social, networkAccountId: 'sample-studio', problem: null, signInEndsAt: soon,
      connectedAt: now.toISOString(), avatarUrl: null, textMax: null, onHold: 0 }],
    turnedOn: true, offered: ['linkedin'], onTestNetwork: 0, counted: [],
  } }));
  await page.route(url => url.pathname === '/api/drafts', route => route.fulfill({ json: {
    drafts: [{ id: draftId, title: 'Finish this draft', excerpt: 'Original draft', updatedAt: now.toISOString() }],
    total: 1, next: null, approvals: 0,
  } }));
  await page.route('**/api/posts/counts', route => route.fulfill({ json: { scheduled: 1, posted: 0, failed: 0 } }));
  await page.route(url => url.pathname === '/api/posts', route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has('from') && query.has('to')) return route.fulfill({ json: { posts: [row], complete: true } });
    return route.fulfill({ json: { posts: query.get('view') === 'scheduled' ? [row] : [], total: query.get('view') === 'scheduled' ? 1 : 0, next: null } });
  });
  await page.goto('/dashboard');
  await expect(page.getByRole('link', { name: 'Continue writing', exact: true })).toHaveAttribute('href', '/drafts/' + draftId);
  await expect(page.getByRole('region', { name: 'All posts and drafts' }).getByRole('heading', { name: 'Finish this draft' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Sample Studio.*Reconnect soon.*1 upcoming post scheduled after sign-in ends/ })).toHaveAttribute('href', '/social-accounts?reconnect=' + accountId);
  await page.goto('/social-accounts');
  const affected = page.getByRole('link', { name: '1 upcoming post scheduled after sign-in ends' });
  await expect(affected).toHaveAttribute('href', '/drafts/' + plannedId + '?view=scheduled');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(traffic.sent.some(({ method, url }) =>
    method !== 'GET' && new URL(url).pathname.startsWith('/api/posts'))).toBe(false);
});

for (const width of [390, 820, 1366]) {
  test(`closed network testing keeps expired sign-ins repairable and explains disconnected profiles at ${width}px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 844 });
    const gone = '10000000-0000-4000-8000-000000000021';
    const expired = '10000000-0000-4000-8000-000000000022';
    const shared = { network: 'threads', signInEndsAt: null, connectedAt: new Date().toISOString(), avatarUrl: null, textMax: null, onHold: 1 };
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: [
        { ...shared, id: gone, networkAccountId: 'library', name: 'Library', handle: 'library', state: 'disconnected', problem: null },
        { ...shared, id: expired, networkAccountId: 'reading', name: 'Reading', handle: 'reading', state: 'needs_reconnecting', problem: 'needs_reconnecting' },
      ],
      turnedOn: true, offered: ['bluesky'], onTestNetwork: 0, counted: ['threads'],
    } }));
    await page.goto('/dashboard');
    const accounts = page.getByRole('list', { name: 'Your social accounts' });
    await expect(accounts.getByRole('link', { name: /@library/ })).toHaveAttribute('href', '/social-accounts');
    await expect(accounts.getByRole('link', { name: /@reading/ })).toHaveAttribute('href', '/social-accounts?reconnect=' + expired);
    await expect(page.getByRole('button', { name: /Connect Threads/ })).toHaveCount(0);
    await page.goto('/social-accounts?reconnect=' + gone);
    await expect(page.locator(`[data-account="${gone}"]`)).toBeFocused();
    await expect(page.getByText('New Threads connections are unavailable for this workspace.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect again @library' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reconnect @reading', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/social-accounts$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(traffic.sent.some(({ url }) => new URL(url).pathname.endsWith('/threads/start'))).toBe(false);
  });
}
