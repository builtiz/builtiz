import { expect, test } from './traffic.ts';

const east = '2f098d95-de57-489b-b9a6-bc5ee6bf01c1';
const west = '580fb1b3-1bf7-43e8-93c9-c944fa32b04f';
const assistantId = 'd1f726aa-b392-4444-971f-9b04b99a5316';
const eastChat = '-1000000000010';
const westChat = '-1000000000020';
const chatTitle = 'Sunday volunteers';
const eastName = `${chatTitle} · Chat 1`;
const westName = `${chatTitle} · Chat 2`;
const savedLabel = 'Sunday volunteers · West branch';
const connectedAt = '2026-12-19T15:00:00Z';
const accessLink = `/settings?assistant=${assistantId}&account=${west}#ai-assistants`;

function account(id: string, chat: string, name: string, telegramLabel?: string) {
  return {
    id, network: 'telegram', networkAccountId: chat, handle: '', name, telegramChatTitle: chatTitle,
    ...(telegramLabel ? { telegramLabel } : {}),
    state: 'connected', problem: null, connectedAt, signInEndsAt: null, textMax: null, avatarUrl: null, onHold: 0,
  };
}

function list(accounts: ReturnType<typeof account>[]) {
  return { accounts, turnedOn: true, offered: ['telegram'], onTestNetwork: 0, counted: [] };
}

test('a private label follows the exact account into assistant permissions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 790 });
  let accounts = [account(east, eastChat, eastName), account(west, westChat, westName)];
  const assistant = {
    id: assistantId, name: 'Draft helper', address: 'helper.example.test', canPost: true, socialAccountIds: [east],
    connectedAt, lastUsedAt: null, postsToday: 0, disconnectedSocialAccounts: 0,
  };
  let current = assistant;
  const labels: unknown[] = [];
  const grants: unknown[] = [];
  await page.route('**/api/social-accounts', route => route.fulfill({ json: list(accounts) }));
  await page.route('**/api/social-accounts/*/name', route => {
    labels.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
    accounts = [account(east, eastChat, chatTitle), account(west, westChat, savedLabel, savedLabel)];
    return route.fulfill({ json: { id: west, name: savedLabel, telegramLabel: savedLabel, telegramChatTitle: chatTitle } });
  });
  await page.route('**/api/assistants', route => route.fulfill({ json: [current] }));
  await page.route(`**/api/assistants/${assistantId}/access`, route => {
    const request = route.request().postDataJSON();
    grants.push(request);
    current = { ...assistant, canPost: request.canPost, socialAccountIds: request.socialAccountIds };
    return route.fulfill({ json: current });
  });

  await page.goto(`/social-accounts?access=${west}`);
  await expect(page.getByRole('heading', { name: `Permissions for ${westName}` })).toBeFocused();
  await expect(page.getByText(eastName, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Set private label' }).click();
  const naming = page.getByRole('dialog', { name: 'Set a private label for this chat' });
  await expect(naming.getByText(westName, { exact: true })).toBeVisible();
  const label = naming.getByRole('textbox', { name: 'Private chat label' });
  await expect(label).toBeFocused();
  await expect(label).toHaveValue('');
  await label.fill(savedLabel);
  expect(labels).toEqual([]);
  await naming.getByRole('button', { name: 'Save label' }).click();
  await expect(naming).toHaveCount(0);
  expect(labels).toEqual([{ path: `/api/social-accounts/${west}/name`, body: { name: savedLabel } }]);

  const edit = page.getByRole('link', { name: `Edit Draft helper posting access for ${savedLabel}` });
  await expect(edit).toHaveAttribute('href', accessLink);
  await edit.click();
  const permission = page.getByRole('dialog', { name: 'Manage posting access for Draft helper' });
  const check = permission.getByRole('checkbox', { name: `Allow Draft helper to post to ${savedLabel}` });
  await expect(check).toBeFocused();
  await expect(check).not.toBeChecked();
  await expect(permission.getByRole('checkbox')).toHaveCount(1);
  await check.press('Space');
  expect(grants).toEqual([]);
  await permission.getByRole('button', { name: 'Save changes' }).click();
  await expect(permission).toHaveCount(0);
  expect(grants).toEqual([{
    canPost: true, socialAccountIds: [east, west],
    expectedAccess: { canPost: true, socialAccountIds: [east], address: assistant.address, name: assistant.name },
  }]);
});

test('the Telegram picker asks for an exact destination when private chats look identical', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 790 });
  let accounts: ReturnType<typeof account>[] = [];
  const sent: string[] = [];
  await page.route('**/api/social-accounts', route => route.fulfill({ json: list(accounts) }));
  await page.route('**/api/social-accounts/telegram/chats', route => route.fulfill({ json: {
    chats: [eastChat, westChat].map(id => ({ id, title: chatTitle, username: null, kind: 'group' })),
  } }));
  await page.route('**/api/social-accounts/telegram', route => {
    sent.push(route.request().postDataJSON().handle);
    accounts = [account(west, westChat, chatTitle)];
    return route.fulfill({ json: { account: accounts[0], scheduledAgain: 0, stillOnHold: 0, nextAt: null } });
  });

  await page.goto('/social-accounts');
  await page.getByRole('button', { name: 'Connect Telegram' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Telegram' });
  const token = ['7000000001', 'AAHfakeTestTokenNotRealX'.padEnd(35, 'x')].join(':');
  await dialog.getByLabel('Bot token', { exact: true }).fill(token);
  await dialog.getByRole('button', { name: 'Type its @name or number instead' }).click();
  const exact = dialog.getByRole('textbox', { name: 'Channel or group', exact: true });
  await exact.fill(eastChat);
  await dialog.getByRole('button', { name: 'Find my channels' }).click();
  await expect(dialog.getByText(/These private chats have matching names/)).toBeVisible();
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  await expect(dialog).not.toContainText(eastChat);
  await expect(dialog).not.toContainText(westChat);
  await expect(dialog.getByRole('button', { name: 'Choose from the list' })).toHaveCount(0);
  expect(sent).toEqual([]);
  await expect(exact).toBeFocused();
  await expect(exact).toHaveValue('');
  await expect(dialog.getByRole('link', { name: 'Open Telegram Web A' })).toHaveAttribute('href', 'https://web.telegram.org/a/');
  await exact.fill(westChat);
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([westChat]);
});
