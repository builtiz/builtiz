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

for (const [width, height] of [[390, 844], [820, 1080], [1366, 850]] as const) {
  test(`save recovery stays in view at the last line and saves the newer edit at ${width}px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/drafts/new');
    const editor = page.locator('[contenteditable=true][role=textbox]').first();
    await expect(editor).toBeEditable();
    await editor.fill('Friday sketch club.');
    await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}$/);
    const draft = new URL(page.url()).pathname;
    const url = '/api' + draft;
    let resume!: () => void;
    const hold = new Promise<void>(resolve => { resume = resolve; });
    try {
      const original = await (await page.request.get(url)).json();
      let blocked = true;
      const writes: string[] = [];
      await page.route(url, async route => {
        const request = route.request();
        if (request.method() !== 'PATCH') return route.continue();
        if (blocked) return route.fulfill({ status: 503, json: {} });
        writes.push(request.postDataJSON().text);
        if (writes.length === 1) await hold;
        return route.continue();
      });
      const text = 'Bring a pencil and your sketchbook. '.repeat(184) + 'Meet by the fountain.';
      await editor.fill(text);
      await expect(page.getByText(/couldn.t save this draft/)).toBeVisible();
      await page.keyboard.press('ControlOrMeta+End');
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      // Check before clicking. A locator click would scroll a hidden action into view.
      await expect(page.getByLabel('Title', { exact: true })).not.toBeInViewport();
      await expect(editor).toBeFocused();
      await expect(retry).toBeInViewport({ ratio: 1, timeout: 1500 });
      await unobstructed(retry);
      blocked = false;
      await retry.click();
      await expect.poll(() => writes.length).toBe(1);
      await expect(editor).toBeFocused();
      await page.keyboard.insertText(' Free entry.');
      await expect(editor).toHaveText(text + ' Free entry.');
      resume();
      const saved = page.getByText('Saved. Builtiz has your newest text.');
      await expect(saved).toBeInViewport();
      await expect(editor).toBeFocused();
      expect(writes).toEqual([text, text + ' Free entry.']);
      expect(await (await page.request.get(url)).json()).toMatchObject({
        id: original.id, revision: original.revision + 2, text: text + ' Free entry.', posts: [],
      });
      expect(new URL(page.url()).pathname).toBe(draft);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(traffic.sent.some(item => item.method === 'POST' && new URL(item.url).pathname.startsWith('/api/posts'))).toBe(false);
    } finally {
      resume();
      await page.request.delete(url, { headers: { 'x-builtiz-client': 'web', origin: new URL(page.url()).origin } });
    }
  });
}

for (const problem of ['offline', 'lost reply', 'conflict'] as const) {
  test(`a long phone draft recovers from ${problem} without an extra revision`, async ({ page, context, traffic }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/drafts/new');
    const editor = page.locator('[contenteditable=true][role=textbox]').first();
    await expect(editor).toBeEditable();
    await editor.fill('Friday sketch club.');
    await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}$/);
    const url = '/api' + new URL(page.url()).pathname;
    const headers = { 'x-builtiz-client': 'web', origin: new URL(page.url()).origin };
    try {
      const original = await (await page.request.get(url)).json();
      const text = 'Bring a pencil and your sketchbook. '.repeat(90) + 'Meet by the fountain.';
      if (problem === 'offline') {
        await context.setOffline(true);
      } else if (problem === 'conflict') {
        const changed = await page.request.patch(url, { headers, data: { text: 'Meet by the station.', revision: original.revision } });
        expect(changed.status()).toBe(200);
      } else {
        let lost = false;
        await page.route(url, async route => {
          if (lost || route.request().method() !== 'PATCH') return route.continue();
          lost = true;
          const saved = await route.fetch();
          expect(saved.status()).toBe(200);
          await route.abort();
        });
      }
      await editor.fill(text);
      await page.keyboard.press('ControlOrMeta+End');
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      if (problem === 'offline') {
        await expect(page.getByText(/Offline. Keep this tab open/)).toBeInViewport();
        await expect(retry).toHaveCount(0);
        await expect(editor).toBeFocused();
        await context.setOffline(false);
      } else if (problem === 'conflict') {
        const choice = page.getByRole('button', { name: 'Use the other text' });
        await expect(choice).toBeVisible();
        await expect(editor).toHaveText(text);
        await expect(retry).toHaveCount(0);
        const review = page.getByRole('button', { name: 'Compare edits' });
        await expect(review).toBeInViewport({ ratio: 1 });
        await review.click();
        await expect(review).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Save my text' })).toBeInViewport();
        await expect(choice).toBeInViewport();
        const alternate = page.getByText('Meet by the station.', { exact: true });
        await expect(alternate).toBeInViewport();
        // A visible element can still have a one-character-wide column beside the action buttons.
        expect(await alternate.evaluate(node => node.clientWidth)).toBeGreaterThanOrEqual(180);
        expect(await alternate.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(await alternate.evaluate(node => node.clientWidth));
        await expect(editor).toHaveText(text);
        await choice.click();
        await expect(editor).toHaveText('Meet by the station.');
      } else {
        await expect(retry).toBeInViewport();
        await retry.focus();
        await page.keyboard.press('Enter');
        await expect(editor).toBeFocused();
      }
      if (problem !== 'conflict') {
        await expect(page.getByText('Saved. Builtiz has your newest text.')).toBeInViewport();
        await expect(editor).toHaveText(text);
        await expect(page.getByRole('button', { name: 'Save my text' })).toHaveCount(0);
      }
      expect(await (await page.request.get(url)).json()).toMatchObject({
        id: original.id, revision: original.revision + 1, text: problem === 'conflict' ? 'Meet by the station.' : text, posts: [],
      });
      expect(traffic.sent.some(item => item.method === 'POST' && new URL(item.url).pathname.startsWith('/api/posts'))).toBe(false);
    } finally {
      await context.setOffline(false);
      await page.request.delete(url, { headers });
    }
  });
}

test.describe('short screen save decisions', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true });

  for (const issue of ['missing draft', 'too long'] as const) {
    test(`a ${issue} warning leads back to the decision without saving`, async ({ page, traffic }) => {
      await page.goto('/drafts/new');
      const editor = page.locator('[contenteditable=true][role=textbox]').first();
      await expect(editor).toBeEditable();
      await editor.fill('Friday sketch club.');
      await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}$/);
      const url = '/api' + new URL(page.url()).pathname;
      const headers = { 'x-builtiz-client': 'web', origin: new URL(page.url()).origin };
      try {
        const original = await (await page.request.get(url)).json();
        const missing = issue === 'missing draft';
        if (missing) expect((await page.request.delete(url, { headers })).ok()).toBe(true);
        const text = 'Bring your sketchbook. '.repeat(missing ? 120 : 460) + 'Last line.';
        await editor.fill(text);
        await page.keyboard.press('ControlOrMeta+End');
        const review = page.getByRole('button', { name: missing ? 'View options' : 'See limit', exact: true });
        await expect(review).toBeInViewport({ ratio: 1 });
        await unobstructed(review);
        await expect(page.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
        await review.tap();
        await expect(review).toHaveCount(0);
        const detail = missing ? page.getByRole('button', { name: 'Save as a new draft' }) : page.getByText(/Builtiz saves at most/);
        await expect(detail).toBeInViewport();
        await expect(editor).toHaveText(text);
        const stored = await page.request.get(url);
        if (missing) expect(stored.status()).toBe(404);
        else expect(await stored.json()).toMatchObject({ text: original.text, revision: original.revision });
        expect(traffic.sent.filter(item => item.method === 'POST' && new URL(item.url).pathname.startsWith('/api/drafts'))).toHaveLength(1);
      } finally {
        if (issue !== 'missing draft') await page.request.delete(url, { headers });
      }
    });
  }
});
