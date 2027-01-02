import type { Page } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

const accountId = '0e64f9e2-a1e3-4311-913b-72fb7c775a0b';
const assistantId = '166c5881-5d76-44cf-b3bd-c71a34ff2f3f';
const firstId = '1cba90bc-ef3a-438c-9832-85e57947273d';
const secondId = '39b7a233-7fb8-4128-b7df-0a03c553e139';
const connectedAt = '2026-12-19T15:00:00Z';
const userCode = 'ABCD2345';
const browserQuery = 'request=fictional-consent-request';
const completed = '/fictional-consent-complete';
const me = {
  accountId,
  user: { id: '56def162-8d78-4556-859b-f01f0581413f', email: 'consent-review@example.test', name: 'Consent reviewer' },
  timeZone: 'America/Los_Angeles',
  assistantPostEmails: true,
};
const socialAccounts = [firstId, secondId].map((id, index) => ({
  id, network: 'bluesky', handle: `consent-${index}.example.test`, name: '', avatarUrl: null, state: 'connected',
  problem: null, connectedAt, signInEndsAt: null, textMax: null, onHold: 0,
}));

const tiktok = { ...socialAccounts[0]!, id: 'd3f8ae60-cd7f-4b7c-adab-d153fdd9dbe9', network: 'tiktok', handle: 'review-tiktok' };

const flows = [
  {
    label: 'browser', view: `/assistants/allow?${browserQuery}`, endpoint: '/api/assistants/allow',
    deny: '/api/assistants/deny', input: { request: browserQuery },
    client: { name: 'Fixture assistant', address: 'consent-old.example.test' },
    refreshedClient: { name: 'Updated fixture assistant', address: 'consent-new.example.test' },
    posting: /Allow scheduling/,
  },
  {
    label: 'terminal', view: '/assistants/code', endpoint: '/api/assistants/code',
    deny: '/api/assistants/code/deny', input: { userCode },
    client: { name: 'Builtiz command line', address: 'builtiz login, in a terminal' },
    refreshedClient: { name: 'Builtiz command line', address: 'builtiz login, in a terminal' },
    posting: /Schedule when you say so/,
  },
] as const;

type Flow = (typeof flows)[number];
type Scenario = 'saved content' | 'new connection' | 'offline list' | 'stale' | 'older description' | 'missing reviewed route';

async function consentFixture(page: Page, flow: Flow, scenario: Scenario, draftsOnlySignIn = false) {
  const connected = {
    id: assistantId, ...flow.client, canPost: true, socialAccountIds: [firstId],
    ...(scenario === 'saved content' ? { canReadSavedContent: true } : {}),
    connectedAt, lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0,
  };
  const expectedAccess = {
    id: connected.id, name: connected.name, address: connected.address,
    canPost: connected.canPost, socialAccountIds: connected.socialAccountIds,
    ...(connected.canReadSavedContent === undefined ? {} : { canReadSavedContent: connected.canReadSavedContent }),
  };
  let stale = false;
  let descriptions = 0;
  const reviewedWrites: unknown[] = [];
  const legacyWrites: unknown[] = [];
  const denials: unknown[] = [];
  const redirect = { url: `${E2E.appUrl}${completed}` };
  await page.route(`**${completed}`, route => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Fixture consent closed</h1>' }));
  await page.route('**/api/me', route => route.fulfill({ json: me }));
  await page.route('**/api/social-accounts', route => route.fulfill({
    json: { accounts: [...socialAccounts, tiktok], turnedOn: true, offered: ['bluesky', 'tiktok'], onTestNetwork: 0, counted: [] },
  }));
  if (scenario === 'offline list') {
    await page.route('**/api/social-accounts', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  }
  await page.route(url => url.pathname === flow.endpoint, route => {
    if (route.request().method() === 'POST') {
      legacyWrites.push(route.request().postDataJSON());
      return route.fulfill({ status: 500, json: { message: 'Unexpected legacy consent submission.' } });
    }
    descriptions += 1;
    const identity = stale ? flow.refreshedClient : flow.client;
    const fresh = stale || scenario === 'new connection';
    const reviewed = scenario === 'older description' ? {} : {
      accountId,
      accessVersion: fresh ? 'absent:fixture' : 'active:fixture',
    };
    return route.fulfill({ json: { ...identity, connected: fresh ? null : connected, ...reviewed, ...(draftsOnlySignIn ? { draftsOnlySignIn } : {}) } });
  });
  if (draftsOnlySignIn) {
    // A previous API can accept the older reviewed route but cannot preserve these destination choices.
    await page.route(`**${flow.endpoint}/reviewed`, route => {
      legacyWrites.push(route.request().postDataJSON());
      return route.fulfill({ json: redirect });
    });
  }
  const reviewedRoute = draftsOnlySignIn ? 'drafts-reviewed' : 'reviewed';
  await page.route(`**${flow.endpoint}/${reviewedRoute}`, route => {
    reviewedWrites.push(route.request().postDataJSON());
    if (scenario === 'missing reviewed route') {
      return route.fulfill({ status: 404, json: { message: 'Review is unavailable.' } });
    }
    if (scenario === 'stale' && !stale) {
      stale = true;
      return route.fulfill({ status: 409, json: { message: 'Assistant access changed.' } });
    }
    return route.fulfill({ json: flow.label === 'terminal' ? { allowed: true } : redirect });
  });
  await page.route(`**${flow.deny}`, route => {
    denials.push(route.request().postDataJSON());
    return route.fulfill({ json: flow.label === 'terminal' ? { allowed: false } : redirect });
  });
  await page.goto(flow.view);
  if (flow.label === 'terminal') {
    await page.getByRole('textbox', { name: 'Code' }).fill('ABCD-2345');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: `Allow ${flow.client.name} to use Builtiz?` })).toBeVisible();
  return { reviewedWrites, legacyWrites, denials, expectedAccess, descriptions: () => descriptions };
}

for (const scenario of ['new connection', 'saved content', 'stale'] as const) {
  test(`drafts-only browser request keeps posting settings separate · ${scenario}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let accountReads = 0;
    page.on('request', request => { if (new URL(request.url()).pathname === '/api/social-accounts') accountReads++; });
    const flow = flows[0];
    const fixture = await consentFixture(page, flow, scenario, true);
    const allow = page.getByRole('button', { name: 'Allow', exact: true });
    const kept = page.getByText('Other sign-ins keep their existing posting access.');
    await expect(page.getByRole('heading', { name: 'Drafts only' })).toBeVisible();
    await expect(page.getByText(/schedule or post with this sign-in/)).toBeVisible();
    await expect(page.getByText('Assistants see a private label for each X account.')).toBeVisible();
    await expect(page.getByText('When your assistant checks stats on Bluesky or Mastodon, Builtiz can save the public counts and time.')).toBeVisible();
    if (scenario === 'new connection') {
      await expect(allow).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: 'Not now' })).toBeInViewport({ ratio: 1 });
    }
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(kept).toHaveCount(scenario === 'new connection' ? 0 : 1);
    await expect(page.getByText(/Allowing again turns off/)).toHaveCount(scenario === 'saved content' ? 1 : 0);
    expect(accountReads).toBe(0);
    expect(fixture.reviewedWrites).toHaveLength(0);
    await allow.click();
    await expect.poll(() => fixture.reviewedWrites.length).toBe(1);
    const fresh = scenario === 'new connection';
    expect(fixture.reviewedWrites[0]).toEqual({
      ...flow.input, expectedAccountId: accountId, expectedClient: flow.client, expectedVersion: fresh ? 'absent:fixture' : 'active:fixture',
      expectedAccess: fresh ? null : fixture.expectedAccess, canPost: !fresh, socialAccountIds: fresh ? [] : [firstId],
    });
    expect(fixture.legacyWrites).toEqual([]);
    if (scenario === 'stale') {
      await expect(page.getByText(/Assistant access changed/)).toBeVisible();
      await expect(kept).toHaveCount(0);
      await expect(page.getByRole('radio')).toHaveCount(0);
      await page.getByRole('button', { name: 'Not now' }).click();
      await expect.poll(() => fixture.denials.length).toBe(1);
      expect(fixture.reviewedWrites).toHaveLength(1);
    }
  });
}

test('drafts-only browser consent requires the dedicated route and never falls back', async ({ page, traffic }) => {
  const flow = flows[0];
  const fixture = await consentFixture(page, flow, 'missing reviewed route', true);
  const allow = page.getByRole('button', { name: 'Allow', exact: true });
  await allow.click();
  await expect(allow).toBeDisabled();
  await expect(page.getByText(/couldn't confirm this permission review/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload page' })).toBeVisible();
  expect(fixture.reviewedWrites).toHaveLength(1);
  expect(fixture.legacyWrites).toEqual([]);
  expect(traffic.sent.filter(sent => sent.method === 'POST' && new URL(sent.url).pathname.startsWith(flow.endpoint)).map(sent => new URL(sent.url).pathname)).toEqual([
    `${flow.endpoint}/drafts-reviewed`,
  ]);
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(page).toHaveURL(completed);
  expect(fixture.denials).toEqual([flow.input]);
});

for (const flow of flows) {
  test(`${flow.label} consent starts a new connection with Drafts only`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 840 });
    const fixture = await consentFixture(page, flow, 'new connection');
    const allow = page.getByRole('button', { name: 'Allow', exact: true });
    const posting = page.getByRole('radio', { name: flow.posting });
    const drafts = page.getByRole('radio', { name: /Drafts only/ });
    const first = page.getByRole('checkbox', { name: /consent-0\.example\.test/ });
    const second = page.getByRole('checkbox', { name: /consent-1\.example\.test/ });

    await expect(drafts).toBeChecked();
    const statsNotice = page.getByText(/save the public counts and time/);
    await expect(statsNotice).toHaveCount(flow.label === 'browser' ? 1 : 0);
    await expect(first).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Select all', exact: true })).toHaveCount(0);
    await posting.check();
    await expect(statsNotice).toHaveCount(flow.label === 'browser' ? 1 : 0);
    await expect(first).not.toBeChecked();
    await expect(second).not.toBeChecked();
    await first.check();
    await drafts.check();
    await expect(first).toHaveCount(0);
    expect(fixture.reviewedWrites).toHaveLength(0);

    await allow.click();
    await expect.poll(() => fixture.reviewedWrites.length).toBe(1);
    expect(fixture.reviewedWrites[0]).toEqual({
      ...flow.input, expectedAccountId: accountId, expectedVersion: 'absent:fixture',
      expectedClient: flow.client, expectedAccess: null, canPost: false, socialAccountIds: [],
    });
    expect(fixture.legacyWrites).toEqual([]);
  });

  test(`${flow.label} discloses that allowing again turns off previously enabled saved-content access`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 840 });
    const fixture = await consentFixture(page, flow, 'saved content');
    await expect(page.getByText(/Allowing again turns off access to saved templates and account groups/)).toBeVisible();
    await page.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => fixture.reviewedWrites.length).toBe(1);
    expect(fixture.reviewedWrites[0]).toMatchObject({ expectedAccess: { canReadSavedContent: true } });
  });

  test(`${flow.label} exposes an empty posting selection and keeps keyboard focus in view`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await consentFixture(page, flow, 'stale');
    const heading = page.getByRole('heading', { name: `Allow ${flow.client.name} to use Builtiz?` });
    const posting = page.getByRole('radio', { name: flow.posting });
    const first = page.getByRole('checkbox', { name: /consent-0\.example\.test/ });
    const second = page.getByRole('checkbox', { name: /consent-1\.example\.test/ });
    const selectAll = page.getByRole('button', { name: 'Select all', exact: true });
    const clearAll = page.getByRole('button', { name: 'Clear all', exact: true });
    const emails = page.getByRole('checkbox', { name: /Email me before an AI assistant posts/ });
    const allow = page.getByRole('button', { name: 'Allow', exact: true });
    const decline = page.getByRole('button', { name: 'Not now', exact: true });
    const warning = page.locator('#assistant-no-destinations');
    const words = "It can't post until you choose a social account for it.";

    await expect(warning).toHaveAttribute('role', 'status');
    await expect(warning).toHaveAttribute('aria-live', 'polite');
    await expect(warning).toHaveAttribute('aria-atomic', 'true');
    await expect(warning).toBeEmpty();
    const initialRegion = await warning.elementHandle();
    await expect(heading).toBeFocused();
    await expect(first).toBeChecked();
    await expect(second).not.toBeChecked();
    await expect(emails).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /review-tiktok/ })).toHaveCount(0);

    await page.keyboard.press('Tab');
    await expect(posting).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(selectAll).toBeFocused();
    await expect(selectAll).toHaveAttribute('type', 'button');
    await expect(clearAll).toHaveCount(0);
    const bulkButton = await selectAll.elementHandle();

    await page.keyboard.press('Space');
    await expect(clearAll).toBeFocused();
    await expect(selectAll).toHaveCount(0);
    expect(await clearAll.evaluate((button, initial) => button === initial, bulkButton)).toBe(true);
    await expect(first).toBeChecked();
    await expect(second).toBeChecked();
    await expect(warning).toBeEmpty();
    await expect(emails).toBeChecked();

    await page.keyboard.press('Enter');
    await expect(selectAll).toBeFocused();
    await expect(clearAll).toHaveCount(0);
    expect(await selectAll.evaluate((button, initial) => button === initial, bulkButton)).toBe(true);
    await expect(first).not.toBeChecked();
    await expect(second).not.toBeChecked();
    await expect(posting).toBeChecked();
    await expect(warning).toHaveText(words);
    await expect(emails).toBeChecked();
    expect(fixture.legacyWrites).toEqual([]);
    expect(fixture.reviewedWrites).toEqual([]);
    expect(fixture.denials).toEqual([]);

    // Restore the original partial selection, then exercise the individual checkbox.
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await page.keyboard.press('Space');
    await expect(first).toBeChecked();
    await expect(second).not.toBeChecked();
    await expect(warning).toBeEmpty();
    await page.keyboard.press('Space');
    await expect(first).not.toBeChecked();
    await expect(warning).toHaveText(words);
    await expect(allow).toHaveAccessibleDescription(words);
    expect(await warning.evaluate((region, initial) => region === initial, initialRegion)).toBe(true);

    await page.keyboard.press('Space');
    await expect(first).toBeChecked();
    await expect(warning).toBeEmpty();
    await expect(allow).toHaveAccessibleDescription('');
    expect(await warning.evaluate((region, initial) => region === initial, initialRegion)).toBe(true);
    await page.keyboard.press('Tab');
    await expect(second).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(emails).toBeFocused();
    for (const button of [allow, decline]) {
      await page.keyboard.press('Tab');
      await expect(button).toBeFocused();
      const room = await button.evaluate(element => {
        const rect = element.getBoundingClientRect();
        return Math.min(rect.top, rect.left, innerHeight - rect.bottom, innerWidth - rect.right);
      });
      expect(room).toBeGreaterThanOrEqual(4); // 2px outline with a 2px offset
    }
    expect(fixture.legacyWrites).toEqual([]);
    expect(fixture.reviewedWrites).toEqual([]);
    expect(fixture.denials).toEqual([]);
  });

  test(`${flow.label} consent drops stale choices and waits for a fresh Allow`, async ({ page, traffic }) => {
    await page.setViewportSize({ width: 390, height: 840 });
    const fixture = await consentFixture(page, flow, 'stale');
    const allow = page.getByRole('button', { name: 'Allow', exact: true });
    const first = page.getByRole('checkbox', { name: /consent-0\.example\.test/ });
    const second = page.getByRole('checkbox', { name: /consent-1\.example\.test/ });
    const emails = page.getByRole('checkbox', { name: /Email me before an AI assistant posts/ });
    const posting = page.getByRole('radio', { name: flow.posting });
    const drafts = page.getByRole('radio', { name: /Drafts only/ });

    await expect(first).toBeChecked();
    await expect(page.getByText('Post or schedule TikTok drafts in Builtiz.')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /review-tiktok/ })).toHaveCount(0);
    await second.check();
    await emails.uncheck();
    await allow.click();
    await expect(page.getByText('Assistant access changed. Review the current permissions before allowing access.')).toBeVisible();
    await expect(page.getByRole('heading', { name: `Allow ${flow.refreshedClient.name} to use Builtiz?` })).toBeVisible();
    if (flow.label === 'browser') {
      await expect(page.getByText(flow.refreshedClient.address, { exact: true })).toBeVisible();
      await expect(page.getByText(flow.client.address, { exact: true })).toHaveCount(0);
    }
    await expect(drafts).toBeChecked();
    await expect(first).toHaveCount(0);
    await expect(second).toHaveCount(0);
    const evidence = process.env.BUILTIZ_ACCESS_EVIDENCE;
    if (evidence) await page.screenshot({ animations: 'disabled', path: `${evidence}/consent-${flow.label}-stale.png` });

    await posting.check();
    await expect(first).not.toBeChecked();
    await expect(second).not.toBeChecked();
    await expect(emails).toBeChecked();
    await second.check();
    await posting.press('Enter');
    expect(fixture.descriptions()).toBeGreaterThanOrEqual(2);
    expect(fixture.reviewedWrites).toEqual([{
      ...flow.input, expectedAccountId: accountId, expectedVersion: 'active:fixture',
      expectedClient: flow.client, expectedAccess: fixture.expectedAccess,
      canPost: true, socialAccountIds: [firstId, secondId], assistantPostEmails: false,
    }]);

    await allow.click();
    if (flow.label === 'terminal') {
      await expect(page.getByRole('heading', { name: `You allowed ${flow.refreshedClient.name}` })).toBeVisible();
    } else {
      await expect(page).toHaveURL(completed);
    }
    expect(fixture.reviewedWrites[1]).toEqual({
      ...flow.input, expectedAccountId: accountId, expectedVersion: 'absent:fixture',
      expectedClient: flow.refreshedClient, expectedAccess: null,
      canPost: true, socialAccountIds: [secondId],
    });
    expect(fixture.reviewedWrites).toHaveLength(2);
    expect(fixture.legacyWrites).toEqual([]);
    expect(fixture.denials).toEqual([]);
    expect(traffic.sent.filter(sent => sent.method === 'POST' && new URL(sent.url).pathname === flow.endpoint)).toHaveLength(0);
  });

  for (const recovery of ['load accounts', 'drafts only'] as const) {
    test(`${flow.label} cannot approve hidden destinations after a failed read and can choose to ${recovery}`, async ({ page }) => {
      const fixture = await consentFixture(page, flow, 'offline list');
      const allow = page.getByRole('button', { name: 'Allow', exact: true });
      await expect(allow).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Not now', exact: true })).toBeEnabled();
      if (recovery === 'load accounts') {
        await page.getByRole('button', { name: 'Try again', exact: true }).click();
        const first = page.getByRole('checkbox', { name: /consent-0\.example\.test/ });
        await expect(first).toBeVisible();
        await expect(allow).toBeEnabled();
        const transitioning = await allow.evaluate(element => getComputedStyle(element).transitionProperty.split(',').map(property => property.trim()));
        expect(transitioning).not.toContain('opacity');
        expect(transitioning).not.toContain('all');
        await first.check();
      } else {
        await page.getByRole('radio', { name: /Drafts only/ }).check();
      }
      await expect(allow).toBeEnabled();
      expect(fixture.reviewedWrites).toHaveLength(0);
      await allow.click();
      await expect.poll(() => fixture.reviewedWrites.length).toBe(1);
      expect(fixture.reviewedWrites[0]).toMatchObject({
        canPost: recovery === 'load accounts',
        socialAccountIds: recovery === 'load accounts' ? [firstId] : [],
      });
      expect(fixture.legacyWrites).toEqual([]);
    });
  }

  for (const scenario of ['older description', 'missing reviewed route'] as const) {
    test(`${flow.label} consent can decline after an API compatibility failure (${scenario})`, async ({ page, traffic }) => {
      const fixture = await consentFixture(page, flow, scenario);
      const allow = page.getByRole('button', { name: 'Allow', exact: true });
      if (scenario === 'missing reviewed route') await allow.click();
      await expect(allow).toBeDisabled();
      await expect(page.getByText(/couldn't confirm this permission review/i)).toBeVisible();
      expect(fixture.reviewedWrites).toHaveLength(scenario === 'missing reviewed route' ? 1 : 0);
      await page.getByRole('button', { name: 'Not now', exact: true }).click();
      if (flow.label === 'terminal') {
        await expect(page.getByRole('heading', { name: 'Nothing was connected' })).toBeVisible();
      } else {
        await expect(page).toHaveURL(completed);
      }
      expect(fixture.denials).toEqual([flow.input]);
      expect(fixture.legacyWrites).toEqual([]);
      expect(traffic.sent.filter(sent => sent.method === 'POST' && new URL(sent.url).pathname === flow.endpoint)).toHaveLength(0);
    });
  }
}

test('terminal code error is associated with the field and clears on correction', async ({ page }) => {
  await page.route('**/api/me', route => route.fulfill({ json: me }));
  await page.goto('/assistants/code');
  const code = page.getByRole('textbox', { name: 'Code' });
  const words = 'Type the 8 letters and numbers your terminal shows, like ABCD-EFGH.';

  await expect(code).toBeFocused();
  await code.fill('XYZ');
  await code.press('Enter');
  await expect(page.getByText(words, { exact: true })).toBeVisible();
  await expect(code).toBeFocused();
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expect(code).toHaveAccessibleDescription(words);

  await code.fill('ABCD-2345');
  await expect(page.getByText(words, { exact: true })).toHaveCount(0);
  await expect(code).not.toHaveAttribute('aria-invalid', 'true');
  await expect(code).toHaveAccessibleDescription('');
});
