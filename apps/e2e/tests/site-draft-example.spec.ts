import { E2E } from '../ports.mjs';
import { expect, isOwn, test, watchErrors } from './traffic.ts';

test('keyboard users can change both draft previews, recover from a blocked copy and copy the current message', async ({ page, traffic }) => {
  // Only Chromium maps the public host to this local build. General setup stays available even when named guides expire.
  const sitemap = await page.goto(`${E2E.siteUrl}/sitemap.xml`);
  expect(sitemap?.ok()).toBe(true);
  const paths = [...(await sitemap!.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]!).pathname);
  expect(paths).toContain('/networks');
  expect(paths).toContain('/assistants');
  test.skip(!paths.includes('/networks/bluesky') || !paths.includes('/networks/discord'), 'The example requires both networks');

  const errors = watchErrors(page);
  await page.goto(`${E2E.siteUrl}/assistants`);
  // Keep the clipboard entirely in this document. Never read or write the computer's clipboard.
  const attempts = await page.evaluateHandle(() => {
    const messages: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text: string) {
          messages.push(text);
          if (messages.length === 1) throw new DOMException('Permission denied', 'NotAllowedError');
        },
      },
    });
    return messages;
  });

  await page.getByText('Try a second example with two audiences', { exact: true }).press('Enter');
  const demo = page.locator('#draft-topics');
  const topic = (name: string) => demo.getByRole('radio', { name, exact: true });
  const update = demo.locator('span + p');
  const reveal = demo.locator('summary');
  const prompt = demo.locator('details p');
  const versions = demo.locator('h3 + p');
  const copy = demo.getByRole('button');
  await expect(topic('A release')).toBeEnabled();
  await expect(topic('A release')).toBeChecked();
  await expect(versions).toHaveCount(2);
  await expect(prompt).toBeHidden();
  await expect(update).toBeVisible();
  await topic('A release').focus();
  const messages: string[] = [];
  for (const name of ['A fix', 'Launch day', 'A milestone']) {
    const previous = await update.innerText();
    const cards = await versions.allInnerTexts();
    await page.keyboard.press('ArrowRight');
    await expect(topic(name)).toBeFocused();
    await expect(topic(name)).toBeChecked();
    await expect(demo.getByRole('status').filter({ hasText: name })).toHaveCount(1);
    await expect(update).not.toHaveText(previous);
    await expect(prompt).toBeHidden();
    await expect(versions).toHaveCount(2);
    for (const [index, words] of cards.entries()) await expect(versions.nth(index)).not.toHaveText(words);
    await page.keyboard.press('Tab');
    await expect(reveal).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(prompt).toBeVisible();
    const text = await prompt.innerText();
    expect(text).toContain(await update.innerText());
    expect(text).toMatch(/(?:do not|don['’]t) (?:schedule or )?post/i);
    expect(text).toContain('Save both in one Builtiz draft');

    await page.keyboard.press('Tab');
    await expect(copy).toBeFocused();
    await expect(copy).toHaveAccessibleName(/^Copy\b/);
    if (name === 'A fix') {
      await page.keyboard.press('Enter');
      await expect(copy).toHaveAccessibleName(/^Not copied\b/);
      await expect(demo.getByRole('status').filter({ hasText: 'Copy the highlighted text.' })).toBeVisible();
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(text);
      await expect(copy).toBeFocused();
      await expect(prompt).toHaveText(text);
      messages.push(text);
    }
    await page.keyboard.press('Space');
    await expect(copy).toHaveAccessibleName(/^Copied\b/);
    messages.push(text);
    expect(await attempts.jsonValue()).toEqual(messages);
    await page.keyboard.press('Shift+Tab');
    await expect(reveal).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(topic(name)).toBeFocused();
  }
  expect(traffic.sent.filter((request) => isOwn(request) && request.method === 'POST').map((request) => request.url)).toEqual([]);
  expect(errors).toEqual([]);
});
