import { expect, test } from './traffic.ts';
import { E2E } from '../ports.mjs';

test('an interrupted import keeps every version and the same draft through an older server', async ({ page, traffic }) => {
  const words = '--- Builtiz · draft ---\nWorkshop\n\n--- Builtiz · bluesky ---\nJoin us soon!\n\n--- Builtiz · linkedin ---\nRegistration is open';
  const ids: string[] = [];
  const headers = { 'x-builtiz-client': 'web', origin: E2E.appUrl };
  const drafts = E2E.appUrl + '/api/drafts';
  let revision = 0;
  await page.route('**/api/drafts/with-targets', async route => {
    ids.push(route.request().postDataJSON().id);
    if (ids.length === 1) {
      // A new instance commits the draft but the response never reaches the editor.
      const saved = await route.fetch();
      expect(saved.status()).toBe(201);
      revision = (await saved.json()).revision;
      return route.abort();
    }
    // An older instance does not know this endpoint. Never send it a plain-text write.
    if (ids.length === 2) return route.fulfill({ status: 404, json: {} });
    return route.continue();
  });
  await page.goto('/drafts/new?from=demo');
  const paste = page.getByLabel('Copied versions');
  await paste.fill(words);
  const again = page.getByRole('button', { name: 'Try again', exact: true });
  try {
    await page.getByRole('button', { name: 'Save as a new draft' }).click();
    await expect(again).toBeEnabled();
    const url = drafts + '/' + ids[0];
    const changed = await page.request.patch(url, { headers, data: { text: 'Updated on another device', revision } });
    expect(changed.status()).toBe(200);
    const refused = page.waitForResponse(r => r.url() === drafts + '/with-targets' && r.status() === 404);
    await again.click();
    await refused;
    await expect(again).toBeEnabled();
    await expect(paste).toHaveValue(words);
    const existing = page.waitForResponse(r => r.url() === drafts + '/with-targets' && r.status() === 200);
    await again.click();
    const current = await (await existing).json();
    expect(ids).toEqual([current.id, current.id, current.id]);
    expect(current).toMatchObject({
      text: 'Updated on another device', versions: { bluesky: 'Join us soon!', linkedin: 'Registration is open' },
      socialAccountIds: [], posts: [],
    });
    await expect(page).toHaveURL(E2E.appUrl + '/drafts/' + current.id);
    expect(traffic.sent.filter(r => r.method === 'POST' && r.url === drafts)).toEqual([]);
  } finally {
    for (const id of new Set(ids)) await page.request.delete(drafts + '/' + id, { headers });
  }
});
