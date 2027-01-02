import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

async function openDraft(page: Page, width: number, selected = true) {
  const at = new Date().toISOString();
  const account = (network: 'bluesky' | 'linkedin', handle: string, name: string, textMax: number | null) => ({
    id: randomUUID(), network, handle, name, textMax, networkAccountId: 'sample-' + name,
    state: 'connected', connectedAt: at, avatarUrl: null, signInEndsAt: null, problem: null, onHold: 0,
  });
  const accounts = [
    account('bluesky', 'studio.example', 'Studio', null),
    account('bluesky', 'personal.example', 'Personal', 10),
    account('linkedin', '', 'Sam Example', null),
  ];
  const shared = 'The release is ready to try.';
  const tailored = 'Release notes for the Bluesky community.';
  const id = randomUUID();
  const draft = {
    id, title: 'Release notes', text: shared, versions: { bluesky: tailored }, revision: 1, createdAt: at, updatedAt: at,
    socialAccountIds: selected ? accounts.map(({ id }) => id) : [], posts: [], media: [], mediaChoices: {},
  };
  const writes: unknown[] = [];
  await page.setViewportSize({ width, height: 820 });
  await page.route('**/api/social-accounts', (route) => route.fulfill({ json: {
    accounts, turnedOn: true, offered: ['bluesky', 'linkedin'], counted: [], onTestNetwork: 0, images: true, videos: false,
  } }));
  await page.route(`**/api/drafts/${id}`, (route) => {
    if (route.request().method() === 'PATCH') writes.push(route.request().postDataJSON());
    return route.fulfill({ json: draft });
  });
  await page.goto(`/drafts/${id}`);
  const open = () => width < 832
    ? page.getByRole('button', { name: 'Preview', exact: true }).press('Enter')
    : page.getByRole('tab', { name: 'Preview', exact: true }).press('Enter');
  await open();
  return { shared, tailored, writes, open };
}

for (const width of [320, 1280]) {
  test(`checks two accounts on one network from Preview at ${width}px`, async ({ page }) => {
    const { tailored, shared, writes, open } = await openDraft(page, width);
    const expander = page.getByText('Selected accounts', { exact: true });
    await expect(expander).toBeVisible();
    await page.getByRole('group', { name: 'Preview on' }).getByRole('button', { name: /^Bluesky/ }).click();
    const chooser = page.getByLabel('Preview account');
    await expect(chooser).toBeVisible();
    await chooser.selectOption({ label: '@personal.example' });
    await expect(page.getByRole('article', { name: 'Bluesky preview' })).toContainText('@personal.example');
    await expander.click();
    const list = page.getByRole('list', { name: 'Account versions' });
    const studio = list.getByRole('listitem').filter({ hasText: '@studio.example' });
    const personal = list.getByRole('listitem').filter({ hasText: '@personal.example' });
    const linkedin = list.getByRole('listitem').filter({ hasText: 'Sam Example' });
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await expect(studio).toContainText('Tailored words');
    await expect(studio).toContainText(tailored);
    await expect(studio).not.toContainText('characters over');
    await expect(personal).toContainText('characters over');
    await expect(linkedin).toContainText('Personal profile');
    await expect(linkedin).toContainText('Shared words');
    await expect(linkedin).toContainText(shared);
    await expect.poll(() => list.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBeTruthy();

    await personal.getByRole('button', { name: /Edit tailored words for @personal/ }).press('Enter');
    const networkWords = page.getByRole('textbox', { name: 'Bluesky text', exact: true });
    await expect(networkWords).toHaveText(tailored);
    await expect(networkWords).toBeFocused();
    await expect(networkWords.locator('.decoration-dotted')).toHaveText(tailored.slice(10));
    if (width < 832) await open();
    if (await list.isHidden()) await expander.click();
    await linkedin.getByRole('button', { name: /Edit shared words for Sam/ }).press('Enter');
    const sharedWords = page.getByRole('textbox', { name: 'Text', exact: true });
    await expect(sharedWords).toHaveText(shared);
    await expect(sharedWords).toBeFocused();
    expect(writes).toEqual([]);
  });
}

test('keeps the empty preview action when no accounts are selected', async ({ page }) => {
  await openDraft(page, 320, false);
  await expect(page.getByRole('button', { name: 'Choose in Posting to' })).toBeVisible();
  await expect(page.getByText('Selected accounts', { exact: true })).toHaveCount(0);
});
