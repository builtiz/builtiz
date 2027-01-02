import { expect, test } from './traffic.ts';
import type { Locator } from '@playwright/test';

async function unobstructed(control: Locator) {
  await expect.poll(() => control.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = (rect.left + rect.right) / 2;
    return rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth &&
      [rect.top + 2, rect.bottom - 2].every(y => element.contains(document.elementFromPoint(x, y)));
  })).toBe(true);
}

for (const [width, height, hasTouch] of [[320, 568, true], [360, 740, true], [375, 812, false], [390, 844, true], [620, 395, false]] as const) {
  test.describe(`writing at ${width} × ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch });

    test('the schedule bar leaves the editor tools reachable by keyboard', async ({ page, traffic }) => {
      await page.goto('/drafts/new');
      const editor = page.locator('[contenteditable=true][role=textbox]').first();
      await expect(editor).toBeVisible();
      const reuse = page.getByRole('button', { name: 'Reuse media' });
      const templates = page.getByRole('button', { name: 'Templates', exact: true });
      const setups = page.getByRole('button', { name: 'Posting setups' });
      await expect(setups).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (height >= 740) {
        await unobstructed(templates);
        await unobstructed(setups);
      }
      await editor.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowRight');
      for (const [trigger, title] of [[reuse, 'Reuse media'], [templates, 'Post templates'], [setups, 'Posting setups']] as const) {
        await expect(trigger).toBeFocused();
        await unobstructed(trigger);
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog', { name: title, exact: true });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
        await unobstructed(trigger);
        if (trigger !== setups) await page.keyboard.press('Tab');
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(traffic.sent.filter(item => item.method === 'POST' && /^\/api\/(drafts|posts)(\/|$)/.test(new URL(item.url).pathname))).toHaveLength(0);
    });
  });
}

test('a phone keeps a long edit through a failed save, reopening tools and returning to Write', async ({ page, traffic }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/drafts/new');
  const editor = page.locator('[contenteditable=true][role=textbox]').first();
  await expect(editor).toBeEditable();
  await editor.fill('Friday sketch club.');
  await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}$/);
  const draft = new URL(page.url()).pathname;
  const url = '/api' + draft;
  try {
    let block = true;
    await page.route(url, route => block && route.request().method() === 'PATCH'
      ? route.fulfill({ status: 503, json: {} }) : route.continue());
    const text = 'Bring a pencil and your sketchbook. '.repeat(72) + 'Meet by the fountain.';
    await editor.fill(text);
    await expect(page.getByText(/couldn.t save this draft/)).toBeVisible();
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const templates = page.getByRole('button', { name: 'Templates', exact: true });
    await expect(templates).toBeFocused();
    await unobstructed(templates);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Post templates' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(templates).toBeFocused();
    await expect(editor).toHaveText(text);
    block = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByText('Saved. Builtiz has your newest text.')).toBeVisible();
    await page.goto('/calendar');
    await page.goBack();
    await expect(page).toHaveURL(draft);
    await expect(editor).toHaveText(text);
    await expect(page.getByText('Connect one to post', { exact: true })).toBeVisible();
    await expect(editor.locator('.decoration-dotted')).toHaveCount(0);
    expect(traffic.sent.some(item => item.method === 'POST' && new URL(item.url).pathname.startsWith('/api/posts'))).toBe(false);
  } finally {
    await page.request.delete(url, { headers: { 'x-builtiz-client': 'web', origin: new URL(page.url()).origin } });
  }
});
