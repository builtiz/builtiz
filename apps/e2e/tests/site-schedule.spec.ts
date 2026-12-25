import { E2E } from '../ports.mjs';
import { expect, test, watchErrors } from './traffic.ts';

for (const width of [375, 1280]) {
  test(`Home waits to load the number font until Write opens at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl);

    const font = await page.evaluate(() => {
      const count = document.querySelector<HTMLElement>('#demo-count');
      if (!count) throw new Error('Number count is missing');
      const family = getComputedStyle(count)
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
    await page.goto(E2E.siteUrl);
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
    await page.getByLabel('Start from a sample').selectOption('fix');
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
  await page.goto(E2E.siteUrl);
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();

  const shared = page.getByLabel('Type your own post');
  await expect(shared).toHaveValue(/free photo walk this Saturday morning/);
  await expect(page.getByText('Fits on all 7 networks.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Try a schedule' }).click();
  const pane = page.locator('#demo-schedule');
  await expect(pane.getByText('Written for this sample', { exact: true })).toHaveCount(2);
  await expect(pane.getByText(/Saturday crew/)).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Review schedule' })).toBeEnabled();

  // Turn off the schedule variants to inspect the shared caption's limits.
  await pane.getByRole('button', { name: 'Close preview' }).click();
  const samples = page.getByLabel('Start from a sample');
  await samples.selectOption('release');
  await expect(page.getByText('Too long for 2 of 7 networks.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bluesky · 3 characters over' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'X · 10 characters over' })).toBeVisible();
  await samples.selectOption('event');
  await expect(page.getByText('Fits on all 7 networks.', { exact: true })).toBeVisible();
});

test('Home keeps full LinkedIn posts with emoji and explains the demo limit in both editors', async ({ page }) => {
  await page.goto(E2E.siteUrl);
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


for (const width of [375, 1280]) {
  test(`Home keeps a private draft while trying paired audience samples at ${width} px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(E2E.siteUrl);
    await page.getByRole('button', { name: 'Write your own', exact: true }).click();

    const field = page.getByLabel('Type your own post');
    const own = `PrivateAudienceDraft${width}`;
    await field.fill(own);

    const cases = [
      {
        id: 'photo-walk',
        name: 'Photo walk morning',
        first: 'LinkedIn',
        second: 'Discord',
        detail: 'Photo walk morning sample audiences and times',
        labels: [
          'LinkedIn · Public photo-walk guests · Friday at 9:00 AM in that account’s time zone',
          'Discord · Private photo-walk crew · Friday at 8:45 AM in that account’s time zone',
        ],
        card: 'Private photo-walk crew: Meet in the library lobby at 9:15 AM.',
      },
      {
        id: 'workshop-time-change',
        name: 'Workshop time change',
        first: 'Telegram',
        second: 'Discord',
        detail: 'Workshop time change sample audiences and times',
        labels: [
          'Telegram · Workshop attendees · Friday at 12:00 PM in that account’s time zone',
          'Discord · Workshop mentors · Friday at 11:45 AM in that account’s time zone',
        ],
        card: 'Mentors: The workshop now starts at 2:30 PM.',
      },
      {
        id: 'transit-map-release',
        name: 'Transit map release',
        first: 'Bluesky',
        second: 'LinkedIn',
        detail: 'Transit map release sample audiences and times',
        labels: [
          'Bluesky · Daily riders · Friday at 10:00 AM in that account’s time zone',
          'LinkedIn · Transit planners · Friday at 10:00 AM in that account’s time zone',
        ],
        card: 'We released a new neighborhood transit map',
      },
    ] as const;

    for (const sample of cases) {
      const samples = page.getByLabel('Start from a sample');
      if (width === 375 && sample.id === 'transit-map-release') {
        await samples.focus();
        await expect(samples).toBeFocused();
        await samples.press('t');
        await samples.press('r');
      } else {
        await samples.selectOption(sample.id);
      }
      await expect(samples).toHaveValue(sample.id);
      const details = page.getByRole('list', { name: sample.detail });
      for (const label of sample.labels) await expect(details.getByText(label, { exact: true })).toBeVisible();

      const previews = page.getByRole('group', { name: 'Selected network previews' });
      await expect(previews.getByRole('button', { name: sample.first, pressed: true })).toBeVisible();
      await previews.getByRole('button', { name: sample.second }).press('Enter');
      await expect(page.locator(`[data-network="${sample.second.toLowerCase()}"]:visible`)).toContainText(sample.card);
      await expect(page.getByRole('button', { name: 'Try a schedule' })).toHaveCount(0);
      await expect(page.getByText('The account-local sample times are shown above. Nothing was scheduled.')).toBeVisible();

      if (sample.name === 'Workshop time change') {
        await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
      }
      if (sample.name === 'Transit map release' && width === 1280) {
        // Browser zoom halves the CSS viewport: 1280 physical px at 200% reflows like a 640 px viewport.
        await page.setViewportSize({ width: 640, height: 450 });
      }
      const widths = await page.locator('html').evaluate((html) => ({ client: html.clientWidth, scroll: html.scrollWidth }));
      expect(widths.scroll).toBeLessThanOrEqual(widths.client + 1);
      await page.evaluate(() => {
        document.documentElement.removeAttribute('dir');
      });
      if (sample.name === 'Transit map release' && width === 1280) {
        await page.setViewportSize({ width, height: 900 });
      }

      const restore = page.getByRole('button', { name: /Put my (other )?words back/ });
      await restore.press('Enter');
      await expect(field).toHaveValue(own);
      await expect(page.getByRole('list', { name: sample.detail })).toHaveCount(0);
    }

    const writes = traffic.sent.filter(({ method }) => !['GET', 'HEAD', 'OPTIONS'].includes(method));
    expect(JSON.stringify(writes)).not.toContain(own);
  });
}


test('paired sample edits keep the other audience and return with their pair', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto(E2E.siteUrl);
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();

  const field = page.getByLabel('Type your own post');
  await field.fill('My untouched launch draft');
  const samples = page.getByLabel('Start from a sample');
  await samples.selectOption('workshop-time-change');
  await field.fill('Attendees: the workshop still starts at 2:30 PM.');
  await expect(samples).toHaveValue('workshop-time-change');
  await expect(page.getByRole('list', { name: 'Workshop time change sample audiences and times' })).toBeVisible();
  const previews = page.getByRole('group', { name: 'Selected network previews' });
  await previews.getByRole('button', { name: 'Discord' }).press('Enter');
  await expect(page.locator('[data-network="discord"]:visible')).toContainText('Mentors: The workshop now starts at 2:30 PM.');

  await samples.selectOption('transit-map-release');
  await page.getByRole('button', { name: 'Put my words back', exact: true }).press('Enter');
  await expect(field).toHaveValue('Attendees: the workshop still starts at 2:30 PM.');
  await expect(samples).toHaveValue('workshop-time-change');
  await expect(page.getByRole('list', { name: 'Workshop time change sample audiences and times' })).toBeVisible();
  await expect(previews.getByRole('button', { name: 'Telegram' })).toBeVisible();
  await previews.getByRole('button', { name: 'Discord' }).press('Enter');
  await expect(page.locator('[data-network="discord"]:visible')).toContainText('Mentors: The workshop now starts at 2:30 PM.');

  // A comparison change waits behind the explicit sample return instead of splitting its text from its audience pair.
  await page.getByRole('button', { name: 'Use an AI assistant', exact: true }).click();
  await page.getByRole('group', { name: 'Compare networks' }).getByRole('button', { name: 'Bluesky', exact: true }).click();
  await page.getByRole('button', { name: 'Write your own', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Workshop time change sample audiences and times' })).toBeVisible();
  await expect(previews.getByRole('button', { name: 'Telegram' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try a schedule' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Put my other words back' }).press('Enter');
  await expect(field).toHaveValue('My untouched launch draft');
  await expect(page.getByRole('list', { name: 'Workshop time change sample audiences and times' })).toHaveCount(0);
  await expect(previews.getByRole('button', { name: 'Bluesky' })).toBeVisible();
});
