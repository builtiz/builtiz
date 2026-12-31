import { expect, test } from './traffic.ts';
import { E2E } from '../ports.mjs';

test('the demo import requires confirmation and creates only an unscheduled draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/drafts/new?from=demo');
  const paste = page.getByLabel('Copied versions');
  const save = page.getByRole('button', { name: 'Save as a new draft' });
  await paste.fill('incomplete');
  await expect(save).toBeDisabled();
  await paste.fill('--- Builtiz · draft ---\nWorkshop\n\n--- Builtiz · bluesky ---\nJoin us soon!\n\n--- Builtiz · linkedin ---\nRegistration is open');
  await expect(page.getByText('Join us soon!', { exact: true })).toBeVisible();
  await expect(page.getByText('Registration is open', { exact: true })).toBeVisible();
  const result = page.waitForResponse(response => response.url() === E2E.appUrl + '/api/drafts/with-targets' && response.request().method() === 'POST');
  await save.click();
  const draft = await (await result).json();
  expect(draft).toMatchObject({ text: 'Workshop', versions: { bluesky: 'Join us soon!', linkedin: 'Registration is open' }, socialAccountIds: [], posts: [] });
  try {
    await expect(page).toHaveURL(E2E.appUrl + '/drafts/' + draft.id);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await page.request.delete(E2E.appUrl + '/api/drafts/' + draft.id, { headers: { 'x-builtiz-client': 'web', origin: E2E.appUrl } });
  }
});

test('preferred posting times survive a phone to desktop switch without scheduling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/calendar?view=week');
  const open = page.getByRole('button', { name: 'Posting times', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Your posting times' });
  await expect(dialog.getByText('No preferred times yet.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const save = dialog.getByRole('button', { name: 'Save posting times' });
  await save.click();
  await expect(dialog.getByText('Posting times saved.')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.reload();
  await open.click();
  await dialog.getByRole('button', { name: /Remove .*09:00/ }).click();
  await save.click();
  await expect(dialog.getByText('Posting times saved.')).toBeVisible();
  await expect(dialog.getByText('No preferred times yet.')).toBeVisible();
});

test('reopening posting times waits for the latest device changes before allowing edits', async ({ page }) => {
  let preferences = { revision: 1, slots: [{ weekday: 2, time: '10:00' }], setups: [] };
  let holdRead = false;
  let releaseRead!: () => void;
  const delayedRead = new Promise<void>(resolve => { releaseRead = resolve; });
  await page.route('**/api/publishing-preferences', async route => {
    if (route.request().method() === 'PUT') {
      const update = route.request().postDataJSON();
      expect(update.revision).toBe(preferences.revision);
      preferences = { ...update, revision: update.revision + 1 };
    } else if (holdRead) {
      await delayedRead;
    }
    await route.fulfill({ json: preferences });
  });
  await page.goto('/calendar?view=week');
  const trigger = page.getByRole('button', { name: 'Posting times', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Your posting times' });
  await trigger.click();
  await expect(dialog.getByText('Tuesday 10:00')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  preferences = { ...preferences, revision: 2, slots: [...preferences.slots, { weekday: 4, time: '15:00' }] };
  holdRead = true;
  try {
    await trigger.click();
    await expect(dialog.getByText('Loading your posting times…')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  } finally {
    releaseRead();
  }
  await expect(dialog.getByText('Thursday 15:00')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save posting times' }).click();
  await expect(dialog.getByText('Posting times saved.')).toBeVisible();
  expect(preferences.slots).toEqual([
    { weekday: 1, time: '09:00' },
    { weekday: 2, time: '10:00' },
    { weekday: 4, time: '15:00' },
  ]);
});

test('a saved posting setup opens immediately even when its persisted keys are reordered', async ({ page }) => {
  const account = {
    id: '33333333-3333-4333-8333-333333333333', network: 'bluesky', networkAccountId: 'did:plc:sample',
    handle: 'paper-studio.example.test', name: 'Paper Studio', state: 'connected', problem: null, signInEndsAt: null,
    textMax: null, senderName: null, avatarUrl: null, connectedAt: '2026-12-19T15:00:00Z', onHold: 0,
  };
  const template = { id: '44444444-4444-4444-8444-444444444444', name: 'Release', text: 'A weekly release update.' };
  const group = {
    id: '55555555-5555-4555-8555-555555555555', name: 'Community', socialAccountIds: [account.id], unavailableCount: 0,
    createdAt: '2026-12-19T15:00:00Z', updatedAt: '2026-12-19T15:00:00Z',
  };
  await page.route('**/api/social-accounts', route => route.fulfill({ json: {
    accounts: [account], offered: ['bluesky'], turnedOn: true, onTestNetwork: 0, counted: [],
  } }));
  await page.route('**/api/post-templates', route => route.fulfill({ json: { templates: [template] } }));
  await page.route('**/api/saved-choices', route => route.fulfill({ json: { savedChoices: [group] } }));
  type Setup = { id: string; name: string; templateId: string; groupId: string; slots: { weekday: number; time: string }[] };
  let stored: { revision: number; slots: { weekday: number; time: string }[]; setups: Setup[] } = { revision: 0, slots: [], setups: [] };
  await page.route('**/api/publishing-preferences', async route => {
    if (route.request().method() === 'PUT') {
      const proposed = route.request().postDataJSON();
      stored = { ...proposed, revision: proposed.revision + 1 };
      return route.fulfill({ json: stored });
    }
    // A database JSON object can return its properties in a different order from the saved request.
    return route.fulfill({ json: { ...stored, setups: stored.setups.map(setup => ({
      id: setup.id, name: setup.name, slots: setup.slots.map(slot => ({ time: slot.time, weekday: slot.weekday })),
      groupId: setup.groupId, templateId: setup.templateId,
    })) } });
  });
  await page.route('**/api/drafts/with-targets', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 503, json: { message: 'Draft service unavailable in this test' } })
    : route.continue());
  await page.goto('/drafts/new');
  await page.getByRole('button', { name: 'Posting setups' }).click();
  const dialog = page.getByRole('dialog', { name: 'Posting setups' });
  await dialog.getByLabel('Setup name').fill('Weekly release');
  await dialog.getByRole('combobox', { name: 'Template', exact: true }).selectOption(template.id);
  await dialog.getByRole('combobox', { name: 'Account group', exact: true }).selectOption(group.id);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save posting setup' }).click();
  await expect(dialog.getByText('Setup saved.')).toBeVisible();
  const draftRequest = page.waitForRequest(request => request.url() === E2E.appUrl + '/api/drafts/with-targets' && request.method() === 'POST');
  await dialog.getByRole('button', { name: 'Open new draft' }).click();
  expect((await draftRequest).postDataJSON()).toMatchObject({ text: template.text, socialAccountIds: [account.id] });
});

test('a partial setup warns before opening and asks again if the unavailable count changes', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const account = {
    id: '33333333-3333-4333-8333-333333333333', network: 'bluesky', networkAccountId: 'did:plc:sample',
    handle: 'paper-studio.example.test', name: 'Paper Studio', state: 'connected', problem: null, signInEndsAt: null,
    textMax: null, senderName: null, avatarUrl: null, connectedAt: '2026-12-19T15:00:00Z', onHold: 0,
  };
  const template = { id: '44444444-4444-4444-8444-444444444444', name: 'Release', text: 'A weekly release update.' };
  const group = {
    id: '55555555-5555-4555-8555-555555555555', name: 'Community', socialAccountIds: [account.id],
    unavailableCount: 1 as number | undefined,
    createdAt: '2026-12-19T15:00:00Z', updatedAt: '2026-12-19T15:00:00Z',
  };
  await page.route('**/api/social-accounts', route => route.fulfill({ json: {
    accounts: [account], offered: ['bluesky'], turnedOn: true, onTestNetwork: 0, counted: [],
  } }));
  await page.route('**/api/post-templates', route => route.fulfill({ json: { templates: [template] } }));
  await page.route('**/api/saved-choices', route => route.fulfill({ json: { savedChoices: [group] } }));
  await page.route('**/api/publishing-preferences', route => route.fulfill({ json: {
    revision: 1, slots: [], setups: [{ id: '66666666-6666-4666-8666-666666666666', name: 'Weekly release', templateId: template.id, groupId: group.id, slots: [] }],
  } }));
  let attempts = 0;
  await page.route('**/api/drafts/with-targets', route => {
    attempts++;
    return route.fulfill({ status: 400, json: { message: 'Draft service refused this test' } });
  });
  await page.goto('/drafts/new');
  const trigger = page.getByRole('button', { name: 'Posting setups' });
  const dialog = page.getByRole('dialog', { name: 'Posting setups' });
  const select = async () => {
    await trigger.click();
    await dialog.getByRole('button', { name: 'Weekly release', exact: true }).click();
  };
  await select();
  await expect(dialog.getByText('1 saved account is unavailable and will be left out.', { exact: false })).toBeVisible();
  const open = dialog.getByRole('button', { name: 'Open with 1 account', exact: true });
  await expect(open).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Open new draft' })).toHaveCount(0);

  // Another unavailable account was added to the group, without changing the currently available IDs.
  group.unavailableCount = 2;
  await open.click();
  await expect(dialog.getByText('This setup changed. Review its latest template and accounts, then try again.')).toBeVisible();
  await expect(dialog.getByText('2 saved accounts are unavailable and will be left out.', { exact: false })).toBeVisible();
  expect(attempts).toBe(0);

  await page.setViewportSize({ width: 1280, height: 850 });
  const request = page.waitForRequest(req => req.url() === E2E.appUrl + '/api/drafts/with-targets' && req.method() === 'POST');
  await open.click();
  expect((await request).postDataJSON()).toMatchObject({ text: template.text, socialAccountIds: [account.id] });
  await expect(dialog.getByText('Could not open the setup. Check your template and account group, then try again.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Close' }).click();

  group.socialAccountIds = [];
  group.unavailableCount = 3;
  await select();
  await expect(dialog.getByText('All accounts in this group are unavailable.', { exact: false })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Open/ })).toHaveCount(0);
  expect(attempts).toBe(1);
  await dialog.getByRole('button', { name: 'Close' }).click();

  // An older API may omit the count. Never treat that as proof all accounts are available.
  group.socialAccountIds = [account.id];
  group.unavailableCount = undefined;
  await select();
  await expect(dialog.getByText("Builtiz could not check every saved account.", { exact: false })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Open/ })).toHaveCount(0);
  expect(attempts).toBe(1);
  group.unavailableCount = 0;
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.getByRole('button', { name: 'Open new draft' })).toBeVisible();
});

test('a slow preferences read still selects the preferred time when Calendar finishes first', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/publishing-preferences', async route => {
    await pending;
    await route.fulfill({ json: { revision: 1, slots: [{ weekday: 4, time: '15:17' }], setups: [] } });
  });
  const calendar = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/posts' && url.searchParams.has('from') && url.searchParams.has('to');
  });
  const clock = page.locator('input[type="time"]:visible');
  try {
    await page.goto('/drafts/new');
    await (await calendar).finished();
    await expect(clock).toBeDisabled();
  } finally {
    release();
  }
  await expect(clock).toBeEnabled();
  await expect(clock).toHaveValue('15:17');
});
