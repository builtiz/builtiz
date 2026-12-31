import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [320, 1280]) {
  test(`clipboard fallback exposes and selects the full post at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(`${E2E.siteUrl}/#write`);
    const attempts = await page.evaluateHandle(() => {
      const texts: string[] = [];
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(text: string) {
            texts.push(text);
            throw new Error('clipboard denied');
          },
        },
        configurable: true,
      });
      return texts;
    });
    await page.getByRole('button', { name: 'Write your own', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Type your own post' });
    const text = `${'a'.repeat(3250)}\nFull post ends here. 📷`;
    await editor.fill(text);
    const preview = page.locator('li[data-network="linkedin"]:visible');
    await expect(preview).not.toContainText('Full post ends here.');
    const copy = preview.getByRole('button', { name: 'Copy post for LinkedIn' });
    await copy.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Copy LinkedIn post' });
    const full = dialog.getByRole('textbox', { name: 'Full LinkedIn post' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Builtiz couldn’t copy this post. Copy the selected text.')).toBeVisible();
    await expect(full).toHaveValue(text);
    await expect(full).toBeFocused();
    await expect(full).toHaveJSProperty('readOnly', true);
    expect(await full.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe(text);
    expect(await attempts.jsonValue()).toEqual([text]);
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await full.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(copy).toBeFocused();

    // A new copy attempt uses the current version, including text typed since the earlier failure.
    const revised = 'Revised post after closing the copy dialog.';
    await editor.fill(revised);
    await copy.press('Enter');
    await expect(full).toHaveValue(revised);
    await expect(full).toBeFocused();
    expect(await attempts.jsonValue()).toEqual([text, revised]);
    await full.press('Tab');
    const close = dialog.getByRole('button', { name: 'Close copy' });
    await expect(close).toBeFocused();
    await close.press('Enter');
    await expect(copy).toBeFocused();
  });
}

test('review copy also works without a clipboard API', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/#write`);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: undefined,
    configurable: true,
  }));
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();
  const text = `${'A note for everyone. '.repeat(20)}Full reviewed post.`;
  await page.getByRole('textbox', { name: 'Type your own post' }).fill(text);
  await page.getByRole('button', { name: 'Try a schedule' }).click();
  const schedule = page.locator('#demo-schedule');
  await schedule.getByRole('button', { name: 'Review schedule' }).click();

  const copy = schedule.getByRole('button', { name: 'Copy post for LinkedIn' });
  await copy.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Copy LinkedIn post' });
  const full = dialog.getByRole('textbox', { name: 'Full LinkedIn post' });
  await expect(full).toHaveValue(text);
  await expect(full).toBeFocused();
  expect(await full.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe(text);
  await full.press('Escape');
  await expect(copy).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await expect(schedule.getByText('Preview only. Nothing was scheduled.')).toBeVisible();
});

async function mockPendingCopies(page: Page) {
  const calls = await page.evaluateHandle(() => {
    const pending: { text: string; reject: () => void }[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText(text: string) {
          return new Promise<void>((_, reject) => {
            pending.push({ text, reject: () => reject(new Error('clipboard denied')) });
          });
        },
      },
      configurable: true,
    });
    return pending;
  });
  return {
    texts: () => calls.evaluate((pending) => pending.map((call) => call.text)),
    reject: (index: number) => calls.evaluate(async (pending, at) => {
      pending[at]!.reject();
      // Allow the awaiting handler and its render to finish before checking for a stale dialog.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, index),
  };
}

test('a delayed clipboard rejection for an edited post does not open a stale dialog', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/#write`);
  const attempts = await mockPendingCopies(page);
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Type your own post' });
  await editor.fill('First version.');
  const preview = page.locator('li[data-network="linkedin"]:visible');
  const copy = preview.getByRole('button', { name: 'Copy post for LinkedIn' });
  await copy.press('Enter');
  await expect.poll(attempts.texts).toEqual(['First version.']);
  await editor.fill('Changed version.');
  await attempts.reject(0);
  await expect(editor).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Copy LinkedIn post' })).toHaveCount(0);

  // Returning to the earlier text must not resurrect its result.
  await editor.fill('First version.');
  await expect(editor).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Copy LinkedIn post' })).toHaveCount(0);
});

for (const width of [320, 1280]) {
  for (const surface of ['preview', 'review'] as const) {
    test(`switching modes cancels pending ${surface} clipboard results at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 840 });
      await page.goto(`${E2E.siteUrl}/#write`);
      const attempts = await mockPendingCopies(page);

      const example = page.locator('#example');
      const manual = example.getByRole('button', { name: 'Write your own', exact: true });
      const assistant = example.getByRole('button', { name: 'Use an AI assistant', exact: true });
      await manual.press('Enter');
      const editor = page.locator('#demo-post');
      const text = 'My update for everyone. Keep these words when I switch modes.';
      await editor.fill(text);
      const schedule = page.locator('#demo-schedule');
      if (surface === 'review') {
        await page.getByRole('button', { name: 'Try a schedule' }).press('Enter');
        await schedule.getByRole('button', { name: 'Review schedule' }).press('Enter');
      }
      const copy = (surface === 'review' ? schedule : page.locator('li[data-network="linkedin"]:visible'))
        .getByRole('button', { name: 'Copy post for LinkedIn' });
      // Match even when the entire manual editor is hidden.
      const fallback = page.locator('dialog').filter({ hasText: 'Copy LinkedIn post' });

      async function startCopy(index: number) {
        await copy.press('Enter');
        await expect.poll(attempts.texts).toEqual(Array(index + 1).fill(text));
        await expect(copy).toBeFocused();
      }

      async function showAssistant() {
        await assistant.press('Enter');
        await expect(assistant).toHaveAttribute('aria-pressed', 'true');
        await expect(assistant).toBeFocused();
        await expect(editor).toBeHidden();
        await expect(editor).toHaveValue(text);
      }

      async function showManual() {
        await manual.press('Enter');
        await expect(manual).toHaveAttribute('aria-pressed', 'true');
        await expect(manual).toBeFocused();
        await expect(editor).toBeVisible();
        await expect(editor).toHaveValue(text);
        await expect(copy).toBeVisible();
      }

      // A clipboard failure can arrive after manual mode is hidden.
      await startCopy(0);
      await showAssistant();
      await attempts.reject(0);
      await expect(fallback).toHaveCount(0);
      await expect(assistant).toBeFocused();
      await showManual();
      await expect(fallback).toHaveCount(0);

      // An older request must stay cancelled even after manual mode becomes visible again.
      await startCopy(1);
      await showAssistant();
      await showManual();
      await attempts.reject(1);
      await expect(fallback).toHaveCount(0);
      await expect(manual).toBeFocused();
      await expect(editor).toHaveValue(text);

      // A fresh attempt still provides the selected, complete text when copying is unavailable.
      await startCopy(2);
      await attempts.reject(2);
      const full = fallback.getByRole('textbox', { name: 'Full LinkedIn post' });
      await expect(full).toHaveValue(text);
      await expect(full).toBeFocused();
      expect(await full.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe(text);
      await full.press('Escape');
      await expect(fallback).toHaveCount(0);
      await expect(copy).toBeFocused();
      if (surface === 'review') await expect(schedule.getByText('Preview only. Nothing was scheduled.')).toBeVisible();
    });
  }
}
