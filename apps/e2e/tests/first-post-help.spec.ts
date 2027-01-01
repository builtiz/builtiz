import type { Page } from '@playwright/test';
import { expect, test } from './traffic.ts';

async function showEmptyWorkspace(page: Page, posted = 0) {
  // Exercise the first-run UI with the signed-in test account, without deleting the suite's drafts or posts.
  await page.route((url) => url.pathname === '/api/drafts', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({ json: { drafts: [], total: 0, next: null, approvals: 0 } });
  });
  await page.route((url) => url.pathname === '/api/posts/counts', (route) =>
    route.fulfill({ json: { scheduled: 0, posted, failed: 0 } }));
}

for (const width of [390, 1280]) {
  test(`first-post examples are optional and keep the draft untouched at ${width} px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 840 });
    await showEmptyWorkspace(page);
    await page.goto('/drafts/new');
    const editor = page.getByRole('textbox', { name: 'Text', exact: true });
    const help = page.getByRole('region', { name: 'First post guidance' });
    await expect(editor).toBeVisible();
    await expect(editor).toBeFocused();
    await expect(help).toBeVisible();
    await help.getByRole('button', { name: 'Skip for now' }).click();
    const reopen = help.getByRole('button', { name: 'First post examples' });
    // The lazy editor replacing the temporary text box must not take focus back.
    await expect(editor.and(page.locator('[contenteditable=true]'))).toBeVisible();
    await expect(reopen).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await reopen.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Find your first post idea' });
    const text = dialog.getByRole('textbox', { name: 'Your starter text' });
    await expect(dialog).toBeVisible();
    const personal = dialog.getByRole('radio', { name: /^My own content/ });
    await expect(personal).toBeFocused();
    await expect(personal).toBeChecked();
    await expect(text).toHaveValue(/balcony garden/);
    await expect(text).toBeEditable();
    const comparison = dialog.getByText('See the same idea on two networks');
    await comparison.click();
    await expect(dialog.getByText('Bluesky', { exact: true })).toBeVisible();
    await expect(dialog.getByText('LinkedIn', { exact: true })).toBeVisible();
    await expect(text).toHaveValue(/balcony garden/);
    await comparison.click();
    await text.fill('My personal announcement: a useful new guide.');
    await dialog.getByRole('radio', { name: /^My business/ }).check();
    await expect(text).toHaveValue(/paper lantern workshop/);
    await text.fill('Our new class starts on Saturday.');
    await personal.check();
    await expect(text).toHaveValue('My personal announcement: a useful new guide.');
    await dialog.getByRole('radio', { name: /^My business/ }).check();
    await expect(text).toHaveValue('Our new class starts on Saturday.');
    await dialog.getByRole('radio', { name: /^Client work/ }).check();
    await expect(text).toHaveValue(/Fern & Finch Bookshop/);
    await expect(dialog.getByText(/only the accounts you have permission to post to/)).toBeVisible();

    // A denied clipboard still lets the visitor select and copy the whole starter.
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { async writeText() { throw new Error('clipboard denied'); } },
      configurable: true,
    }));
    await dialog.getByRole('button', { name: 'Copy starter' }).click();
    await expect(text).toBeFocused();
    await expect(dialog.getByRole('status')).toHaveText('Copy the selected starter text.');
    expect(await text.evaluate((element: HTMLTextAreaElement) =>
      element.value.slice(element.selectionStart, element.selectionEnd))).toBe(await text.inputValue());
    await dialog.getByRole('button', { name: 'Back to my draft' }).click();
    await expect(dialog).toBeHidden();
    await expect(editor).toBeFocused();
    expect(traffic.sent.filter(({ method, url }) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && new URL(url).pathname.startsWith('/api/drafts'))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    // The panel remains available and the choice is retained while this draft is open.
    await reopen.click();
    await expect(dialog.getByRole('radio', { name: /^Client work/ })).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(reopen).toBeFocused();
  });
}

test('the dashboard examples shortcut opens the chooser without saving a draft', async ({ page, traffic }) => {
  await showEmptyWorkspace(page);
  await page.goto('/drafts/new?examples=1');
  const dialog = page.getByRole('dialog', { name: 'Find your first post idea' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeEmpty();
  expect(traffic.sent.filter(({ method, url }) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && new URL(url).pathname.startsWith('/api/drafts'))).toEqual([]);
});

test('a user with a prior post goes straight to the editor', async ({ page }) => {
  await showEmptyWorkspace(page, 1);
  const counts = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/posts/counts');
  await page.goto('/drafts/new');
  await counts;
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'First post guidance' })).toHaveCount(0);
});

test('a chosen starter goes into the editor only on request', async ({ page }) => {
  await showEmptyWorkspace(page);
  await page.goto('/drafts/new');
  await page.getByRole('button', { name: 'Choose a starting point' }).click();
  await page.getByRole('radio', { name: /^My business/ }).check();
  const draft = page.getByRole('textbox', { name: 'Your starter text' });
  const starter = 'Our new class starts on Saturday. Registration is open.';
  await draft.fill(starter);
  await expect(page.getByRole('textbox', { name: 'Text', exact: true, includeHidden: true })).toBeEmpty();
  await page.getByRole('button', { name: 'Use in draft' }).click();
  const editor = page.getByRole('textbox', { name: 'Text', exact: true });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText(starter);
});
