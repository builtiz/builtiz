import { expect, test } from './traffic.ts';

const assistantId = 'd1f726aa-b392-4444-971f-9b04b99a5316';
const accountId = '2f098d95-de57-489b-b9a6-bc5ee6bf01c1';
const otherId = '580fb1b3-1bf7-43e8-93c9-c944fa32b04f';
const tiktokId = 'a83f82d0-454d-4f78-b166-ae68c06a68e7';
const link = (id: string) => `/settings?assistant=${assistantId}&account=${id}#ai-assistants`;
const assistant = {
  id: assistantId, name: 'Draft helper', address: 'helper.example.test', canPost: true, socialAccountIds: [otherId],
  connectedAt: '2026-12-19T15:00:00Z', lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0,
};

test('the permission link focuses one account and saves only after an explicit change', async ({ page }) => {
  const accounts = [accountId, otherId].map((id, index) => ({
    id, network: 'bluesky', networkAccountId: `fixture-${index}`, handle: `studio${index}.example.test`, name: 'Studio',
    state: 'connected', problem: null, signInEndsAt: null, textMax: null, senderName: null,
    avatarUrl: null, connectedAt: assistant.connectedAt, onHold: 0,
  }));
  accounts.push({ ...accounts[0]!, id: tiktokId, network: 'tiktok', handle: 'studio-tiktok' });
  await page.route('**/api/social-accounts', route => route.fulfill({ json: {
    accounts, turnedOn: true, offered: ['bluesky', 'tiktok'], onTestNetwork: 0, counted: [],
  } }));
  const writes: unknown[] = [];
  let current = assistant;
  let changedElsewhere = false;
  await page.route('**/api/assistants', route => route.fulfill({ json: [current] }));
  await page.route(`**/api/assistants/${assistantId}/access`, route => {
    writes.push(route.request().postDataJSON());
    if (changedElsewhere) {
      current = { ...current, socialAccountIds: [] };
      return route.fulfill({ status: 409, json: { message: 'Assistant access changed.' } });
    }
    const { canPost, socialAccountIds } = route.request().postDataJSON();
    current = { ...assistant, canPost, socialAccountIds };
    return route.fulfill({ json: current });
  });

  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(`/social-accounts?access=${accountId}`);
  const panelHeading = page.getByRole('heading', { name: 'Permissions for @studio0.example.test' });
  const edit = page.getByRole('link', { name: 'Edit Draft helper posting access for @studio0.example.test' });
  await expect(panelHeading).toBeFocused();
  await expect(edit).toHaveAttribute('href', link(accountId));
  const evidence = process.env.BUILTIZ_ACCESS_EVIDENCE;
  if (evidence) await page.screenshot({ animations: 'disabled', path: `${evidence}/network-account-375.png` });
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Manage posting access for Draft helper' });
  const permission = dialog.getByRole('checkbox', { name: 'Allow Draft helper to post to @studio0.example.test' });
  const save = dialog.getByRole('button', { name: 'Save changes' });
  await expect(permission).toBeFocused();
  await expect(permission).not.toBeChecked();
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole('link', { name: 'View Calendar' })).toHaveAttribute('href', '/calendar');
  expect(writes).toEqual([]);
  if (evidence) await page.screenshot({ animations: 'disabled', path: `${evidence}/assistant-account-375.png` });
  await dialog.getByRole('link', { name: 'View account permissions' }).click();
  await expect(panelHeading).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  if (evidence) await page.screenshot({ animations: 'disabled', path: `${evidence}/network-account-1280.png` });
  await edit.click();
  await expect(permission).toBeFocused();
  if (evidence) await page.screenshot({ animations: 'disabled', path: `${evidence}/assistant-account-1280.png` });
  await permission.press('Space');
  await expect(permission).toBeChecked();
  await expect(dialog.getByText(/can’t check what you agreed to/)).toBeVisible();
  expect(writes).toEqual([]);
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL('/settings#ai-assistants');
  await expect(page.locator('#ai-assistants')).toBeFocused();
  expect(writes).toEqual([{
    canPost: true, socialAccountIds: [otherId, accountId],
    expectedAccess: { canPost: true, socialAccountIds: [otherId], address: assistant.address, name: assistant.name },
  }]);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Change what Draft helper may do' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.goto(link(accountId));
  await expect(permission).toBeChecked();

  const withRef = link(accountId).replace('#', '&ref=permissions#');
  await page.goto(withRef);
  await expect(permission).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep as it is' }).click();
  await expect(page).toHaveURL('/settings?ref=permissions#ai-assistants');
  await expect(page.locator('#ai-assistants')).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await page.goto(withRef);
  await expect(permission).toBeFocused();
  expect(writes).toHaveLength(1);

  await page.goto(link('53bc2961-6498-4e9c-8336-2f398875bacd'));
  await expect(page.getByText('This permission link is unavailable.', { exact: false })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(1);

  await page.goto(link(accountId));
  await expect(permission).toBeChecked();
  changedElsewhere = true;
  await permission.press('Space');
  await save.click();
  await expect(dialog.getByText('Assistant access changed. Review the current permissions before saving.')).toBeVisible();
  await expect(permission).not.toBeChecked();
  await expect(save).toBeDisabled();
  expect(writes).toHaveLength(2);
  expect(current.socialAccountIds).toEqual([]);

  await page.goto(link(tiktokId));
  await expect(dialog.getByText('helper.example.test', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Schedule TikTok posts in Builtiz.')).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toBeDisabled();
  await expect(save).toBeDisabled();
  expect(writes).toHaveLength(2);
});

for (const scoped of [false, true]) {
  test(`identity changes require a fresh review in the ${scoped ? 'account' : 'general'} permission dialog`, async ({ page }) => {
    const next = { ...assistant, name: 'New helper', address: 'new-helper.example.test' };
    let current = assistant;
    let writes = 0;
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts: [{
        id: otherId, network: 'bluesky', networkAccountId: 'fixture-other', handle: 'studio1.example.test', name: 'Studio',
        state: 'connected', problem: null, signInEndsAt: null, textMax: null, senderName: null,
        avatarUrl: null, connectedAt: assistant.connectedAt, onHold: 0,
      }],
      turnedOn: true, offered: ['bluesky'], onTestNetwork: 0, counted: [],
    } }));
    await page.route('**/api/assistants', route => route.fulfill({ json: [current] }));
    await page.route(`**/api/assistants/${assistantId}/access`, route => {
      writes += 1;
      current = next;
      return route.fulfill({ status: 409, json: { message: 'Assistant access changed.' } });
    });
    await page.goto(scoped ? link(otherId) : '/settings#ai-assistants');
    if (!scoped) await page.getByRole('button', { name: 'Change what Draft helper may do' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(assistant.address, { exact: true })).toBeVisible();
    await expect(dialog.getByText(/can’t check what you agreed to/)).toBeVisible();
    if (scoped) await dialog.getByRole('checkbox').uncheck();
    else await dialog.getByRole('radio', { name: /Drafts only/ }).check();
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL('/settings#ai-assistants');
    if (scoped) await expect(page.locator('#ai-assistants')).toBeFocused();
    await expect(page.getByText('This assistant’s identity changed. Reopen its settings and check its name and address before changing access.')).toBeVisible();
    expect(writes).toBe(1);
    await page.getByRole('button', { name: 'Change what New helper may do' }).click();
    await expect(dialog.getByText(next.address, { exact: true })).toBeVisible();
    await expect(dialog.getByText(assistant.address, { exact: true })).toHaveCount(0);
    expect(writes).toBe(1);
  });
}

test('an account load failure blocks granting posting and still allows revoking it', async ({ page }) => {
  let current = { ...assistant, canPost: false };
  const writes: unknown[] = [];
  await page.route('**/api/social-accounts', route => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/assistants', route => route.fulfill({ json: [current] }));
  await page.route(`**/api/assistants/${assistantId}/access`, route => {
    writes.push(route.request().postDataJSON());
    current = { ...current, canPost: false };
    return route.fulfill({ json: current });
  });

  await page.goto('/settings#ai-assistants');
  await page.getByRole('button', { name: 'Change what Draft helper may do' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: /Schedule after you confirm/ }).check();
  await expect(dialog.getByText(/Builtiz couldn't load your social accounts/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await dialog.getByRole('radio', { name: /Schedule after you confirm/ }).press('Enter');
  expect(writes).toEqual([]);

  current = assistant;
  await page.reload();
  await page.getByRole('button', { name: 'Change what Draft helper may do' }).click();
  await dialog.getByRole('radio', { name: /Drafts only/ }).check();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([{
    canPost: false,
    expectedAccess: { canPost: true, socialAccountIds: [otherId], address: assistant.address, name: assistant.name },
  }]);
});


test('an older API cannot receive the editor’s change through the legacy route', async ({ page }) => {
  const guardedWrites: unknown[] = [];
  const legacyWrites: unknown[] = [];
  await page.route('**/api/social-accounts', route => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/assistants', route => route.fulfill({ json: [assistant] }));
  await page.route(`**/api/assistants/${assistantId}/access`, route => {
    guardedWrites.push(route.request().postDataJSON());
    return route.fulfill({ status: 404, json: { statusCode: 404, message: 'Cannot PATCH the requested address' } });
  });
  await page.route(`**/api/assistants/${assistantId}`, route => {
    legacyWrites.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...assistant, canPost: false } });
  });
  await page.goto('/settings#ai-assistants');
  await page.getByRole('button', { name: 'Change what Draft helper may do' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: /Drafts only/ }).check();
  const save = dialog.getByRole('button', { name: 'Save changes' });
  await save.click();
  await expect(dialog.getByText('Reload to check access and try again if needed.', { exact: false })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Reload page' })).toBeVisible();
  await expect(save).toBeDisabled();
  expect(guardedWrites).toEqual([{
    canPost: false,
    expectedAccess: { canPost: true, socialAccountIds: [otherId], address: assistant.address, name: assistant.name },
  }]);
  expect(legacyWrites).toEqual([]);
});
