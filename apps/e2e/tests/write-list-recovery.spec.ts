import { expect, test } from './traffic.ts';

test('similar drafts keep their identity through failed pagination and search', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const drafts = ['12', '17'].map((second, index) => ({
    id: `10000000-0000-4000-8000-00000000000${index}`, title: 'Studio workshop',
    excerpt: index ? 'Lanterns in the library' : 'Pottery in the courtyard',
    updatedAt: `2026-12-30T20:04:${second}Z`,
  }));
  let pageCalls = 0;
  let searches = 0;
  await page.route(url => url.pathname === '/api/drafts', route => {
    const params = new URL(route.request().url()).searchParams;
    const next = params.has('after');
    const search = params.get('q');
    if ((next && ++pageCalls === 1) || (search && ++searches === 1)) return route.fulfill({ status: 500, json: {} });
    return route.fulfill({ json: { drafts: [drafts[next || search ? 0 : 1]], total: 2, approvals: 0, next: next || search ? null : 'more' } });
  });
  await page.goto('/');
  const first = page.getByRole('link', { name: /Studio workshop Lanterns/ });
  const second = page.getByRole('link', { name: /Studio workshop Pottery/ });
  await expect(first).toContainText(/Edited .*:17 /);
  await page.getByRole('button', { name: 'Show more drafts' }).click();
  await expect(page.getByText("Builtiz couldn't load more drafts.")).toBeVisible();
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(second).toContainText(/Edited .*:12 /);
  await first.press('ArrowDown');
  await expect(second).toBeFocused();
  const menus = page.getByRole('button', { name: 'More for Studio workshop' });
  await expect(menus.first()).toHaveAccessibleDescription(/Edited .*:17 /);
  await expect(menus.last()).toHaveAccessibleDescription(/Edited .*:12 /);
  await page.getByRole('searchbox', { name: 'Search your drafts' }).fill('pottery');
  await expect(page.getByText("Builtiz couldn't load your drafts")).toBeVisible();
  await expect(first).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(second).toBeVisible();
  await expect(first).toHaveCount(0);
});
