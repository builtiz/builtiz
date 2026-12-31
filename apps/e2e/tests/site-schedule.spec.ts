import { E2E } from '../ports.mjs';
import { expect, test, watchErrors } from './traffic.ts';

for (const width of [375, 1280]) {
  test(`Home waits to load the number font until Write opens at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl);

    const font = await page.evaluate(() => {
      const examples = document.querySelector<HTMLElement>('#examples');
      if (!examples) throw new Error('Default examples are missing');
      const family = getComputedStyle(examples)
        .getPropertyValue('--font-plex-mono')
        .trim();
      const primaryFamily = family.split(',')[0]!.trim().replace(/^["']|["']$/g, '');
      const urls: string[] = [];
      for (const sheet of Array.from(document.styleSheets)) {
        for (const rule of Array.from(sheet.cssRules)) {
          if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
          const face = rule as CSSFontFaceRule;
          const faceFamily = face.style.getPropertyValue('font-family').replace(/["']/g, '');
          if (faceFamily !== primaryFamily) continue;
          const src = face.style.getPropertyValue('src');
          for (const match of src.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
            urls.push(new URL(match[1]!, sheet.href ?? document.baseURI).href);
          }
        }
      }
      return { family, primaryFamily, urls };
    });
    expect(font.family).toMatch(/IBM[ _]Plex[ _]Mono/);
    expect(font.urls.length).toBeGreaterThan(0);
    const loaded = () => page.evaluate(
      (urls) => performance.getEntriesByType('resource').some(({ name }) => urls.includes(name)),
      font.urls,
    );
    await expect(page.locator('#demo-count')).toHaveCount(0);
    await expect(page.locator('[data-numbers]:visible')).toHaveCount(0);
    expect(await loaded()).toBe(false);

    let fontRequestStarted = false;
    let releaseFont!: () => void;
    const fontGate = new Promise<void>((resolve) => {
      releaseFont = resolve;
    });
    await page.route(
      (url) => font.urls.includes(url.href),
      async (route) => {
        fontRequestStarted = true;
        await fontGate;
        await route.continue();
      },
    );

    const write = page.getByRole('button', { name: 'Write your own', exact: true });
    const words = page.getByLabel('Type your own post');
    try {
      await write.focus();
      await write.press('Enter');
      await expect(page.locator('#demo-count')).toBeVisible();
      await expect.poll(() => fontRequestStarted).toBe(true);
      await words.focus();
      await expect(words).toBeFocused();
      await words.press('ControlOrMeta+A');
      await words.pressSequentially('Typed while the number font loads');
      await expect(words).toHaveValue('Typed while the number font loads');
    } finally {
      releaseFont();
    }
    await page.unrouteAll({ behavior: 'wait' });

    await expect.poll(loaded).toBe(true);
    await expect.poll(() => page.evaluate(
      ({ primaryFamily }) => {
        const statuses: string[] = [];
        document.fonts.forEach((face) => {
          if (face.family.replace(/["']/g, '') === primaryFamily) statuses.push(face.status);
        });
        return statuses;
      },
      font,
    )).toContain('loaded');
    expect(await page.locator('#demo-count').evaluate(
      (count) => getComputedStyle(count).fontFamily,
    )).toContain(font.primaryFamily);
    await expect(words).toHaveValue('Typed while the number font loads');
    await expect(words).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

for (const width of [320, 375, 390, 1280]) {
  test(`Home previews two versions without sending or saving the post at ${width} px`, async ({ page, traffic }) => {
    const errors = watchErrors(page);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${E2E.siteUrl}/#write`);
    await page.getByRole('button', { name: 'Write your own', exact: true }).click();
    const shared = page.getByLabel('Type your own post');
    const first = 'PrivatePreview517';
    const own = 'DiscordPreview913';
    await shared.fill(first);
    const open = page.getByRole('button', { name: 'Try a schedule' });
    await open.press('Enter');
    const pane = page.locator('#demo-schedule');
    await expect(pane.getByText(first, { exact: true })).toHaveCount(2);
    await expect(pane.getByText('Uses your main post', { exact: true })).toHaveCount(2);
    const edit = pane.getByRole('button', { name: 'Edit Discord post' });
    await edit.press('Enter');
    const field = pane.getByRole('textbox', { name: 'Discord post' });
    await expect(field).toBeFocused();
    await field.fill('  ');
    const review = pane.getByRole('button', { name: 'Review schedule' });
    await expect(review).toBeDisabled();
    await field.press('Escape');
    await expect(pane.getByText('Edit to add a Discord post.')).toBeVisible();
    await expect(pane.getByText(first, { exact: true })).toHaveCount(1);
    await edit.press('Enter');
    await expect(field).toHaveValue('  ');
    await field.fill(own);
    // Enabling the button must not fade from disabled opacity into the new review label.
    await expect(review).toBeEnabled();
    expect(await review.evaluate((button) => getComputedStyle(button).transitionProperty)).not.toMatch(/\b(?:all|opacity)\b/);
    await pane.getByRole('button', { name: 'Use main post' }).click();
    await expect(field).toHaveValue(first);
    await pane.getByRole('button', { name: 'Undo reset' }).click();
    await expect(field).toHaveValue(own);
    await field.press('Escape');
    await expect(edit).toBeFocused();
    await expect(pane.getByText('Edited for this network', { exact: true })).toHaveCount(1);
    await page.getByRole('combobox', { name: 'Example post', exact: true }).selectOption({ label: 'A fix' });
    await expect(pane.getByText('Written for this sample', { exact: true })).toHaveCount(2);
    // Typing through a held draft's exact words must not move its Discord version to this new draft.
    await shared.fill(first);
    await shared.press('End');
    await shared.pressSequentially(' more');
    await expect(pane.getByText(`${first} more`, { exact: true })).toHaveCount(2);
    await page.getByRole('button', { name: 'Put my other words back' }).press('Enter');
    await expect(shared).toHaveValue(first);
    await expect(pane.getByText(own, { exact: true })).toBeVisible();
    await pane.getByRole('combobox').selectOption({ label: '12:30 PM' });
    await review.press('Enter');
    await expect(pane.getByRole('heading', { name: 'Your posts' })).toBeFocused();
    await expect(pane.getByText('Friday at 12:30 PM Pacific time.')).toBeVisible();
    await expect(pane.getByText('Preview only. Nothing was scheduled.')).toBeVisible();
    await expect(pane.getByText(first, { exact: true })).toHaveCount(1);
    await expect(pane.getByText(own, { exact: true })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await pane.getByRole('button', { name: 'Back to editing' }).click();
    await expect(pane.getByRole('heading', { name: 'Schedule preview' })).toBeFocused();
    await pane.getByRole('button', { name: 'Close preview' }).press('Enter');
    await expect(open).toBeFocused();
    await open.click();
    await expect(pane.getByRole('heading', { name: 'Schedule preview' })).toBeFocused();
    await expect(pane.getByRole('combobox')).toHaveValue('12:30 PM');
    await expect(pane.getByText(own, { exact: true })).toBeVisible();
    await review.press('Enter');
    await shared.fill(`${first} changed`);
    await expect(pane.getByRole('heading', { name: 'Schedule preview' })).toBeVisible();
    await expect(shared).toBeFocused();
    await page.reload();
    await expect(shared).not.toHaveValue(/PrivatePreview517/);
    await open.click();
    await expect(pane).not.toContainText(own);
    // The same words can exceed X's limit while fitting both preview destinations.
    const fits = page.getByText('All posts in your schedule preview fit.', { exact: true });
    await shared.fill('a'.repeat(290));
    await expect(fits).toBeVisible();
    await expect(review).toBeEnabled();
    await shared.fill('a'.repeat(2100));
    await expect(fits).toHaveCount(0);
    await expect(review).toBeDisabled();
    await shared.fill(first);
    await expect(fits).toHaveCount(0);
    await shared.fill('');
    for (const name of ['LinkedIn', 'Discord']) {
      await expect(pane.getByText(`Edit to add a ${name} post.`)).toBeVisible();
    }
    await expect(review).toBeDisabled();
    await shared.fill(first);
    await expect(pane.getByText(first, { exact: true })).toHaveCount(2);
    await expect(review).toBeEnabled();
    await expect(page.getByText('The preview cards use example accounts.')).toBeVisible();
    // Schedule and Post now both write to /api/drafts/:id/schedule and may send no draft text.
    const writes = traffic.sent.filter(({ method }) => !['GET', 'HEAD', 'OPTIONS'].includes(method));
    expect(writes.map(({ url }) => new URL(url).pathname).filter((path) => /^\/api\/(drafts|posts)(?:\/|$)/.test(path))).toEqual([]);
    expect(JSON.stringify(traffic.sent)).not.toMatch(/PrivatePreview517|DiscordPreview913/);
    expect(errors).toEqual([]);
  });
}

test('Home opens the editor with a photo walk and keeps a separate example for testing limits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${E2E.siteUrl}/#write`);
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();

  const shared = page.getByLabel('Type your own post');
  await expect(shared).toHaveValue(/Free photo walk this Saturday at the library steps/);
  await expect(page.getByText('Fits 7 of 7 previews', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Try a schedule' }).click();
  const pane = page.locator('#demo-schedule');
  await expect(pane.getByText('Written for this sample', { exact: true })).toHaveCount(2);
  await expect(pane.getByRole('paragraph').filter({ hasText: /Saturday crew/ })).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Review schedule' })).toBeEnabled();

  // Turn off the schedule variants to inspect the shared caption's limits.
  await pane.getByRole('button', { name: 'Close preview' }).click();
  await page.getByRole('combobox', { name: 'Example post', exact: true }).selectOption({ label: 'Test limits' });
  await expect(page.getByText('Too long for 2 of 7 networks.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bluesky · 3 characters over' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'X · 10 characters over' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Example post', exact: true }).selectOption({ label: 'Photo walk' });
  await expect(page.getByText('Fits 7 of 7 previews', { exact: true })).toBeVisible();
});

test('Home keeps full LinkedIn posts with emoji and explains the demo limit in both editors', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/#write`);
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();
  await page.getByRole('button', { name: 'Try a schedule' }).click();

  const shared = page.getByLabel('Type your own post');
  const pane = page.locator('#demo-schedule');
  const linkedIn = pane.getByRole('textbox', { name: 'LinkedIn post' });
  const valid = `${'😀'.repeat(2997)}END`;
  const overflow = `${valid}😀`;
  const capped = '😀'.repeat(3500);
  const capNotice = '3,500 characters, the most this demo takes';

  await shared.focus();
  await shared.press('ControlOrMeta+A');
  // Use the browser's input path so the textarea's native maxLength applies.
  await page.keyboard.insertText(valid);
  await expect(shared).toHaveValue(valid);
  await page.keyboard.insertText('😀');
  await expect(shared).toHaveValue(overflow);
  await expect(pane.locator('#note-linkedin')).toHaveText('1 character over');

  await shared.press('ControlOrMeta+A');
  await page.keyboard.insertText(`${capped}X`);
  await expect(shared).toHaveValue(capped);
  await expect(page.locator('#demo-count')).toHaveText(capNotice);
  await shared.fill('Short shared post');

  await pane.getByRole('button', { name: 'Edit LinkedIn post' }).click();
  await expect(linkedIn).toBeFocused();
  await linkedIn.press('ControlOrMeta+A');
  await page.keyboard.insertText(valid);
  await expect(linkedIn).toHaveValue(valid);
  await expect(linkedIn).toHaveAttribute('aria-invalid', 'false');
  await page.keyboard.insertText('😀');
  await expect(linkedIn).toHaveValue(overflow);
  await expect(pane.locator('#note-linkedin')).toHaveText('1 character over');

  await linkedIn.press('ControlOrMeta+A');
  await page.keyboard.insertText(`${capped}X`);
  await expect(linkedIn).toHaveValue(capped);
  await expect(pane.getByRole('status')).toHaveText(capNotice);
  await expect(shared).toHaveValue('Short shared post');
});

test('Test limits keeps the same words when copying, editing and reviewing', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 844 });
  await page.goto(`${E2E.siteUrl}/#write`);
  const copied = await page.evaluateHandle(() => {
    const messages: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: { async writeText(text: string) { messages.push(text); } },
    });
    return messages;
  });
  await page.getByRole('combobox', { name: 'Example post' }).selectOption({ label: 'Test limits' });
  const original = await page.getByLabel('Type your own post').inputValue();
  const schedule = page.locator('#demo-schedule');
  for (const network of ['LinkedIn', 'Discord']) {
    await page.getByRole('button', { name: 'Copy post for ' + network }).press('Enter');
    await expect(page.getByText(network + ' post copied.')).toBeVisible();
  }
  expect(await copied.jsonValue()).toEqual([original, original]);
  await page.getByRole('button', { name: 'Edit LinkedIn version' }).press('Enter');
  const editor = schedule.getByRole('textbox', { name: 'LinkedIn post' });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(original);
  await editor.fill('Shorter invitation');
  await editor.press('Escape');
  await schedule.getByRole('button', { name: 'Review schedule' }).press('Enter');
  await expect(schedule.getByText('Shorter invitation', { exact: true })).toBeVisible();
  await expect(schedule.getByText(original, { exact: true })).toBeVisible();
});

test('a main-post change requires reviewing the tailored version before schedule review', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/#write`);
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();
  const shared = page.getByLabel('Type your own post');
  await shared.fill('Our workshop starts at 10 am.');
  await page.getByRole('button', { name: 'Try a schedule' }).click();
  const schedule = page.locator('#demo-schedule');
  await schedule.getByRole('button', { name: 'Edit Discord post' }).click();
  const field = schedule.getByRole('textbox', { name: 'Discord post' });
  await field.fill('Crew, arrive at 9:30 for the 10 am workshop.');
  await field.press('Escape');
  const review = schedule.getByRole('button', { name: 'Review schedule' });
  await expect(review).toBeEnabled();
  await shared.fill('Our workshop now starts at noon.');
  await expect(schedule.getByText('Crew, arrive at 9:30 for the 10 am workshop.')).toBeVisible();
  await expect(review).toBeDisabled();
  const warning = schedule.getByText('Your main post changed. Check the details in your Discord version.');
  await expect(warning).toBeVisible();
  // The warning on the overview card takes the visitor directly to the affected version's decision.
  await page.locator('li[data-network="discord"]').getByRole('button', { name: 'Review Discord', exact: true }).click();
  await expect(warning).toBeFocused();
  await expect(warning).toBeInViewport();
  await schedule.getByRole('button', { name: 'Edit Discord post' }).click();
  await field.fill('Crew, arrive at 11:30 for the noon workshop.');
  await expect(review).toBeDisabled();
  await schedule.getByRole('button', { name: 'Keep my version' }).click();
  await expect(review).toBeEnabled();
  await review.click();
  await expect(schedule.getByRole('heading', { name: 'Your posts' })).toBeVisible();
  await expect(schedule.getByText('Crew, arrive at 11:30 for the noon workshop.')).toBeVisible();
  await expect(schedule.getByRole('heading', { name: 'Sample delivery results' })).toBeVisible();
  await expect(schedule.getByText('Posted', { exact: true })).toBeVisible();
  await expect(schedule.getByText('Check delivery', { exact: true })).toBeVisible();
  await expect(schedule.getByText('Simulation only. Nothing you wrote was sent.')).toBeVisible();
  await schedule.getByRole('button', { name: 'Check the sample Discord account', exact: true }).click();
  await expect(schedule.getByText('Found in the sample account')).toBeFocused();
  // The original unconfirmed status remains visible after the visitor checks the account.
  await expect(schedule.getByText('Check delivery', { exact: true })).toBeVisible();
  await expect(schedule.locator('blockquote')).toHaveText('Crew, arrive at 11:30 for the noon workshop.');
  await expect(schedule.getByText('The sample post is already there. No need to send it again.')).toBeVisible();
  await expect(schedule.getByRole('link', { name: 'Check my plan for LinkedIn and Discord' }))
    .toHaveAttribute('href', '/pricing?first=linkedin&second=discord#plan-fit');
  await schedule.getByRole('button', { name: 'Back to editing' }).click();
  await shared.fill('Our workshop now starts at 1 pm.');
  await expect(review).toBeDisabled();
  await schedule.getByRole('button', { name: 'Use main post' }).click();
  await expect(field).toHaveValue('Our workshop now starts at 1 pm.');
  await expect(review).toBeEnabled();
  await schedule.getByRole('button', { name: 'Undo reset' }).click();
  await expect(field).toHaveValue('Crew, arrive at 11:30 for the noon workshop.');
  await expect(review).toBeDisabled();
});
