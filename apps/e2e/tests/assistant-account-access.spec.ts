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

test('the access editor keeps decisions visible while reviewing a long account list', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const current = {
    ...assistant, name: 'Reading room newsletter and community events planning assistant',
    address: 'reading-room-helper-with-a-long-provider-address.example.test',
    canPost: false, socialAccountIds: [], canReadSavedContent: false,
  };
  const accounts = Array.from({ length: 12 }, (_, index) => ({
    id: `2f098d95-de57-489b-b9a6-bc5ee6bf01c${index.toString(16)}`, network: 'bluesky', networkAccountId: `fixture-${index}`,
    handle: `studio${index}.example.test`, name: 'Studio', state: 'connected', problem: null, signInEndsAt: null,
    textMax: null, senderName: null, avatarUrl: null, connectedAt: assistant.connectedAt, onHold: 0,
  }));
  await page.route('**/api/social-accounts', route => route.fulfill({ json: {
    accounts, turnedOn: true, offered: ['bluesky'], onTestNetwork: 0, counted: [],
  } }));
  await page.route('**/api/assistants', route => route.fulfill({ json: [current] }));
  let writes = 0;
  await page.route(`**/api/assistants/${assistantId}/access`, route => {
    writes++;
    return route.fulfill({ status: 409, json: { message: 'Assistant access changed.' } });
  });
  await page.goto('/settings#ai-assistants');
  const open = page.getByRole('button', { name: `Change what ${current.name} may do` });
  await open.click();
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: 'Save changes' });
  const cancel = dialog.getByRole('button', { name: 'Keep as it is' });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await expect(save).toBeDisabled();
  const posting = dialog.getByRole('radio', { name: /Allow scheduling/ });
  await posting.check();
  await expect(save).toBeDisabled();
  await dialog.getByRole('button', { name: 'Select all' }).click();
  await expect(save).toBeEnabled();
  for (let i = 0; i < accounts.length; i++) await page.keyboard.press('Tab');
  const last = dialog.getByRole('checkbox', { name: /studio9\.example\.test/ });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Tab'); // Saved templates and groups
  await page.keyboard.press('Tab'); // Calendar
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('alert').locator('..')).toBeFocused();
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole('radio', { name: /Drafts only/ })).toBeChecked();
  await cancel.click();
  await expect(open).toBeFocused();
  expect(writes).toBe(1);
});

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
  await dialog.getByRole('radio', { name: /Allow scheduling/ }).check();
  await expect(dialog.getByText(/Builtiz couldn't load your social accounts/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await dialog.getByRole('radio', { name: /Allow scheduling/ }).press('Enter');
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

for (const width of [375, 1280]) {
  test(`saved-content access can be granted, revoked and reviewed after a conflict at ${width}px`, async ({ page }) => {
    const viewer = {
      accountId: 'c065e18a-89ed-4d0f-98b3-d8ea5bbd0556',
      user: { id: '0dfc7121-c5a2-4527-b895-c5962645120e', email: 'reviewer@example.test', name: 'Reviewer' },
      timeZone: 'America/Los_Angeles',
      assistantPostEmails: true,
    };
    let current = { ...assistant, canReadSavedContent: false };
    const writes: { canReadSavedContent?: boolean; expectedAccess: { canReadSavedContent?: boolean } }[] = [];
    await page.route('**/api/me', route => route.fulfill({ json: viewer }));
    // This permission can change without resending a posting selection, even if account data is unavailable.
    await page.route('**/api/social-accounts', route => route.fulfill({ status: 503, json: {} }));
    await page.route('**/api/assistants', route => route.fulfill({ json: [current] }));
    await page.route(`**/api/assistants/${assistantId}/access`, route => {
      const body = route.request().postDataJSON() as (typeof writes)[number];
      writes.push(body);
      if (body.expectedAccess.canReadSavedContent !== current.canReadSavedContent) {
        return route.fulfill({ status: 409, json: { message: 'Assistant access changed.' } });
      }
      current = { ...current, canReadSavedContent: body.canReadSavedContent === true };
      return route.fulfill({ json: current });
    });

    await page.setViewportSize({ width, height: 800 });
    await page.goto('/settings#ai-assistants');
    const open = page.getByRole('button', { name: 'Change what Draft helper may do' });
    const dialog = page.getByRole('dialog', { name: 'Change what Draft helper may do' });
    const permission = dialog.getByRole('checkbox', { name: /Allow access to saved templates and groups/ });
    const save = dialog.getByRole('button', { name: 'Save changes' });
    const grantLabel = page.getByText('Can read saved templates and account groups', { exact: true });
    const expectedWrite = (before: boolean, after: boolean) => ({
      canReadSavedContent: after,
      expectedAccess: {
        canPost: assistant.canPost, socialAccountIds: assistant.socialAccountIds,
        address: assistant.address, name: assistant.name, canReadSavedContent: before,
      },
    });

    await open.click();
    await expect(permission).not.toBeChecked();
    await permission.press('Space');
    await expect(permission).toBeChecked();
    expect(writes).toEqual([]);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(grantLabel).toBeVisible();
    expect(writes).toEqual([expectedWrite(false, true)]);

    await page.reload();
    await open.click();
    await expect(permission).toBeChecked();
    await permission.press('Space');
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(grantLabel).toHaveCount(0);
    expect(writes).toEqual([expectedWrite(false, true), expectedWrite(true, false)]);

    await open.click();
    await expect(permission).not.toBeChecked();
    // Another tab has changed the setting since the dialog last read it.
    current = { ...current, canReadSavedContent: true };
    await permission.press('Space');
    await save.click();
    await expect(dialog.getByText('Assistant access changed. Review the current permissions before saving.')).toBeVisible();
    await expect(permission).toBeChecked();
    expect(writes).toEqual([expectedWrite(false, true), expectedWrite(true, false), expectedWrite(false, true)]);
    // No automatic retry or posting access change. Saving again requires the newly reviewed state.
    await permission.press('Space');
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(grantLabel).toHaveCount(0);
    expect(writes).toEqual([expectedWrite(false, true), expectedWrite(true, false), expectedWrite(false, true), expectedWrite(true, false)]);
    expect(current.canPost).toBe(assistant.canPost);
    expect(current.socialAccountIds).toEqual(assistant.socialAccountIds);
  });
}

for (const width of [375, 1280]) {
  test(`general assistant setup copies the address and account check at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.route('**/api/me', route => route.fulfill({ json: {
      accountId, user: { id: otherId, email: 'reviewer@example.test', name: 'Reviewer' },
      timeZone: 'America/Los_Angeles', assistantPostEmails: true,
    } }));
    await page.route('**/api/social-accounts', route => route.fulfill({ json: [] }));
    await page.route('**/api/assistants', route => route.fulfill({ json: [] }));
    await page.goto('/settings#ai-assistants');
    const copies = await page.evaluateHandle(() => {
      const messages: string[] = [];
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { messages.push(text); } } });
      return messages;
    });
    await expect(page.getByRole('heading', { name: 'Connect an AI assistant', exact: true })).toBeVisible();
    const picker = page.getByRole('group', { name: 'Which assistant do you use?' });
    if (await picker.count()) {
      await expect.poll(() => picker.getByRole('button').evaluateAll(buttons => buttons.every(button => {
        const icon = button.querySelector('svg, img');
        return icon && icon.getBoundingClientRect().width > 0 && (!(icon instanceof HTMLImageElement) || icon.naturalWidth > 0);
      }))).toBe(true);
      const code = picker.getByRole('button', { name: 'Claude Code', exact: true });
      if (await code.count()) {
        await code.click();
        await expect(code).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByText(/Already connected in Claude/)).toBeVisible();
        await expect(page.getByRole('link', { name: 'Official setup guide for Claude Code' })).toHaveAttribute('href', /^https:\/\/code\.claude\.com\//);
        const terminal = page.getByText('Use the terminal instead', { exact: true });
        if (await terminal.count()) await terminal.click();
        await expect(page.getByRole('button', { name: 'Copy command 2' })).toBeVisible();
      }
      await picker.getByRole('button', { name: 'Another assistant' }).click();
      await expect(page.getByText('Follow your assistant’s own connection guide.', { exact: false })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Copy command 2' })).toHaveCount(0);
    }
    const address = page.getByRole('button', { name: 'Copy the address', exact: true });
    await expect(address).toBeVisible();
    await address.click();
    await page.getByRole('button', { name: 'Copy the question', exact: true }).click();
    const [url, question] = await copies.jsonValue();
    expect(url).toMatch(/^https?:\/\/.+\/mcp$/);
    expect(question).toBe('Which social accounts do I have connected to Builtiz?');
    await page.locator('summary').filter({ hasText: 'Use a JSON file' }).click();
    await page.getByRole('button', { name: 'Copy the mcpServers example' }).click();
    expect(JSON.parse((await copies.jsonValue())[2]!)).toEqual({ mcpServers: { builtiz: { url } } });
    const format = page.getByRole('combobox', { name: 'Settings format' });
    const alternatives = [
      ['servers', { servers: { builtiz: { type: 'http', url } } }],
      ['context_servers', { context_servers: { builtiz: { url } } }],
      ['mcpServers (httpUrl)', { mcpServers: { builtiz: { httpUrl: url } } }],
      ['mcp', { mcp: { builtiz: { type: 'remote', url } } }],
      ['mcp.servers', { mcp: { servers: { builtiz: { type: 'remote', url } } } }],
    ] as const;
    for (const [key, expected] of alternatives) {
      await format.selectOption(key);
      await page.getByRole('button', { name: `Copy the ${key} example`, exact: true }).click();
      expect(JSON.parse((await copies.jsonValue()).at(-1)!)).toEqual(expected);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    const chat = picker.getByRole('button', { name: 'ChatGPT', exact: true });
    if (url === 'https://app.builtiz.com/mcp' && await chat.count()) {
      await chat.click();
      const open = page.getByRole('link', { name: /Copy address and open ChatGPT/ });
      await expect(open).toHaveAttribute('href', 'https://chatgpt.com/plugins');
      // Exercise the browser gesture without leaving the local test app.
      await open.evaluate(element => element.addEventListener('click', event => event.preventDefault()));
      await open.click();
      await expect(page.getByText(/Address copied. Paste it into the custom MCP/)).toBeVisible();
      expect((await copies.jsonValue()).at(-1)).toBe(url);
      await page.evaluate(() => {
        navigator.clipboard.writeText = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
      });
      await open.click();
      await expect(page.getByText(/Copy didn’t work. Select the address/)).toBeVisible();
      await expect(address).toBeVisible();
      await picker.getByRole('button', { name: 'Another assistant' }).click();
      await expect(page.getByText(/Copy didn’t work/)).toHaveCount(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

for (const outcome of ['applied', 'unchanged', 'unknown'] as const) {
  test(`a lost permission reply checks access without a second change (${outcome})`, async ({ page }) => {
    let writes = 0;
    await page.route('**/api/social-accounts', route => route.fulfill({ status: 503, json: {} }));
    await page.route('**/api/assistants', route => {
      if (writes && outcome === 'unknown') return route.fulfill({ status: 503, json: {} });
      const applied = writes && outcome === 'applied';
      return route.fulfill({ json: [applied ? { ...assistant, canPost: false, socialAccountIds: [] } : assistant] });
    });
    await page.route(`**/api/assistants/${assistantId}/access`, route => {
      writes++;
      return outcome === 'applied' ? route.abort() : route.fulfill({ status: 504, json: {} });
    });
    await page.goto('/settings#ai-assistants');
    await page.getByRole('button', { name: 'Change what Draft helper may do' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Drafts only/ }).check();
    const save = dialog.getByRole('button', { name: 'Save changes' });
    await save.click();
    if (outcome === 'unknown') {
      await expect(dialog.getByRole('button', { name: 'Reload page' })).toBeVisible();
    } else {
      await expect(dialog.getByText(/Review the current permissions/)).toBeVisible();
      await expect(dialog.getByRole('radio', { name: outcome === 'applied' ? /Drafts only/ : /Allow scheduling/ })).toBeChecked();
    }
    await expect(save).toBeDisabled();
    await dialog.getByRole('button', { name: 'Keep as it is' }).click();
    expect(writes).toBe(1);
  });
}

test('a lost disconnect reply checks whether the assistant is still connected', async ({ page }) => {
  let deletes = 0;
  await page.route('**/api/assistants', route => route.fulfill({ json: deletes ? [] : [assistant] }));
  await page.route(`**/api/assistants/${assistantId}`, route => {
    expect(route.request().method()).toBe('DELETE');
    deletes++;
    return route.abort();
  });
  await page.goto('/settings#ai-assistants');
  const more = page.getByRole('button', { name: 'More for Draft helper' });
  await more.click();
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(more).toHaveCount(0);
  await expect(page.locator('#ai-assistants')).toBeFocused();
  expect(deletes).toBe(1);
});

for (const result of ['reply lost', 'removed', 'already gone'] as const) {
  test(`disconnect reports another connection with the same name (${result})`, async ({ page }) => {
    let deletes = 0;
    const replacement = { ...assistant, id: 'd1f726aa-b392-4444-971f-9b04b99a5317', canPost: false, socialAccountIds: [] };
    await page.route('**/api/assistants', route => route.fulfill({ json:
      deletes ? [replacement] : result === 'reply lost' ? [assistant] : [assistant, replacement],
    }));
    await page.route('**/api/assistants/*', route => {
      expect(route.request().url()).toContain(`/api/assistants/${assistantId}`);
      expect(route.request().method()).toBe('DELETE');
      deletes++;
      return result === 'reply lost' ? route.abort() : route.fulfill({ status: result === 'removed' ? 204 : 404 });
    });
    await page.goto('/settings#ai-assistants');
    const more = page.getByRole('button', { name: 'More for Draft helper' });
    await more.first().click();
    await page.getByRole('menuitem', { name: 'Disconnect' }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(page.locator('[data-sonner-toast]').last()).toContainText('Another connection named Draft helper is still listed.');
    await expect(more).toHaveCount(1);
    await expect(page.locator('#ai-assistants')).toBeFocused();
    expect(deletes).toBe(1);
  });
}

test('the disconnect review identifies the connection and keeps both decisions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const current = {
    ...assistant, name: 'Reading room newsletter and community events planning assistant',
    address: 'reading-room-helper-with-a-long-provider-address.example.test',
  };
  let deletes = 0;
  await page.route('**/api/assistants', route => route.fulfill({ json: [current] }));
  await page.route(`**/api/assistants/${assistantId}`, route => {
    deletes++;
    return route.abort();
  });
  await page.goto('/settings#ai-assistants');
  const more = page.getByRole('button', { name: `More for ${current.name}` });
  await more.click();
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText(current.address, { exact: true })).toBeVisible();
  await expect(dialog.getByText(/^Connected /)).toBeVisible();
  const cancel = dialog.getByRole('button', { name: 'Keep connected' });
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Disconnect', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await cancel.press('Enter');
  await expect(more).toBeFocused();
  expect(deletes).toBe(0);
});

for (const width of [375, 1280]) {
  test('assistant setup explains X review only for available X accounts at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const base = {
      id: accountId, network: 'x', handle: 'studio-example', name: 'Studio',
      state: 'connected', problem: null, signInEndsAt: null, textMax: null, senderName: null,
      avatarUrl: null, connectedAt: assistant.connectedAt, onHold: 0,
    };
    let accounts = [{ ...base, network: 'bluesky' }, { ...base, id: otherId, state: 'disconnected' }];
    const writes: string[] = [];
    await page.route('**/api/assistants', route => {
      if (route.request().method() !== 'GET') writes.push('assistant');
      return route.fulfill({ json: [] });
    });
    await page.route('**/api/social-accounts', route => {
      if (route.request().method() !== 'GET') writes.push('account');
      return route.fulfill({ json: { accounts, turnedOn: true, offered: ['bluesky', 'x'], onTestNetwork: 0, counted: [] } });
    });
    await page.goto('/settings#ai-assistants');
    const section = page.getByRole('region', { name: 'AI assistants' });
    const picker = section.getByRole('group', { name: 'Which assistant do you use?' });
    const first = picker.getByRole('button').first();
    await first.focus();
    await page.keyboard.press('Space');
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    const notice = section.getByText('Assistants see a private label for each X account. If you include X, review and confirm all destinations in Builtiz.', { exact: true });
    await expect(section.getByText('2. Approve access', { exact: true })).toBeVisible();
    await expect(notice).toHaveCount(0);
    const refresh = section.getByRole('button', { name: 'Check connections' });
    accounts = [base, { ...base, id: otherId, state: 'needs_reconnecting' }];
    await refresh.click();
    await expect(notice).toBeVisible();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(section).not.toContainText(base.handle);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const dir = process.env.LABEL_CAPTURE_DIR;
    if (dir) await section.screenshot({ path: `${dir}/x-setup-${width}.png`, animations: 'disabled' });
    await picker.getByRole('button', { name: 'Another assistant' }).click();
    await expect(notice).toBeVisible();
    accounts = [];
    await refresh.click();
    await expect(notice).toHaveCount(0);
    await expect(section.getByText('3. Check your connection')).toBeVisible();
    expect(writes).toEqual([]);
  });
}
