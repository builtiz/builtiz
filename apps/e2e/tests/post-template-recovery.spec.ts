import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { waitForRequestWindow } from './shared-request-window.ts';

test.beforeEach(async ({}, info) => waitForRequestWindow(info));

async function openTemplates(page: Page, width: number, templates: { id: string; name: string; text: string }[] = [], loseResponses = false) {
  const at = new Date().toISOString();
  const id = randomUUID();
  const original = 'Original draft that must stay intact.';
  const draft = {
    id, title: 'Original draft', text: original, versions: {}, revision: 1, createdAt: at, updatedAt: at,
    socialAccountIds: [], posts: [], media: [], mediaChoices: {},
  };
  const writes: { id: string; title: string; text: string }[] = [];
  const statuses = [409, 503, 503];
  const restored: { id: string; name: string; text: string }[] = [];
  await page.setViewportSize({ width, height: 700 });
  await page.route('**/api/drafts', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: statuses.shift() ?? 503, json: { message: 'Could not confirm request' } });
  });
  await page.route(`**/api/drafts/${id}`, route => route.fulfill({ json: draft }));
  await page.route('**/api/post-templates', route => route.fulfill({ json: { templates } }));
  await page.route('**/api/post-templates/*', async route => {
    const itemId = new URL(route.request().url()).pathname.split('/').at(-1)!;
    if (route.request().method() === 'DELETE') {
      templates = templates.filter(item => item.id !== itemId);
      if (loseResponses) return route.abort('failed');
      return route.fulfill({ json: { deleted: true } });
    }
    const item = { id: itemId, ...route.request().postDataJSON() };
    restored.push(item);
    templates.push(item);
    if (loseResponses) return route.abort('failed');
    return route.fulfill({ json: { template: item } });
  });
  await page.goto(`/drafts/${id}`);
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toHaveText(original);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Post templates' });
  await expect(dialog).toBeVisible();
  return { original, dialog, writes, restored };
}

test('definite draft rejection releases the chooser and an uncertain retry retains the same ID', async ({ page }) => {
  const { original, dialog, writes } = await openTemplates(page, 390);
  await dialog.getByRole('button', { name: 'Event invitation', exact: true }).click();
  await dialog.getByRole('button', { name: 'Use in new draft' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Could not create the new draft' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Share a tip', exact: true })).toBeEnabled();

  // A new explicit press after the first definite conflict uses a fresh ID.
  await dialog.getByRole('button', { name: 'Use in new draft' }).click();
  await expect(dialog.getByRole('button', { name: 'Back to templates' })).toBeVisible();
  expect(writes[0]!.id).not.toEqual(writes[1]!.id);

  // An uncertain request can be left, then deliberately resumed after closing and reopening.
  await dialog.getByRole('button', { name: 'Back to templates' }).click();
  await expect(dialog.getByRole('button', { name: 'Share a tip', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toHaveText(original);
  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  await dialog.getByRole('button', { name: 'Event invitation', exact: true }).click();
  await dialog.getByRole('button', { name: 'Try opening new draft again' }).click();
  await expect(dialog.getByRole('button', { name: 'Back to templates' })).toBeVisible();
  expect(writes[2]).toEqual(writes[1]);
});

for (const width of [390, 1280]) {
  test(`undo removal is visible in a long template list and survives reopening at ${width}px`, async ({ page }) => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      id: randomUUID(), name: `Example ${String(index).padStart(2, '0')}`, text: `Sample words for ${index}`,
    }));
    const { dialog, restored } = await openTemplates(page, width, rows);
    await dialog.getByRole('button', { name: 'Remove Example 00', exact: true }).click();
    const undo = dialog.getByRole('button', { name: 'Undo remove', exact: true });
    await expect(undo).toBeEnabled();
    await expect(undo).toBeInViewport();
    await expect(undo).toBeFocused();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    await expect(undo).toBeEnabled();
    await expect(undo).toBeInViewport();
    await undo.click();
    await expect(dialog.getByRole('button', { name: 'Example 00', exact: true })).toBeVisible();
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ name: rows[0]!.name, text: rows[0]!.text });
    expect(restored[0]!.id).not.toEqual(rows[0]!.id);
  });
}

test('lost removal and restore responses are reconciled from the account list', async ({ page }) => {
  const row = { id: randomUUID(), name: 'Weekly update', text: 'This week we shipped' };
  const { dialog, restored } = await openTemplates(page, 390, [row], true);
  const remove = dialog.getByRole('button', { name: 'Remove Weekly update', exact: true });
  await remove.click();
  const undo = dialog.getByRole('button', { name: 'Undo remove', exact: true });
  await expect(undo).toBeFocused();
  await undo.click();
  await expect(remove).toBeEnabled();
  await expect(undo).toHaveCount(0);
  await expect(dialog.getByText('Template restored.', { exact: true })).toBeVisible();
  expect(restored).toHaveLength(1);
});
