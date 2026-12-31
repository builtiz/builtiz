import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

test('post checks are discoverable from Networks and listed in the shared menu', async ({ page }) => {
  await page.goto(E2E.siteUrl);
  const bar = page.locator('[data-site-bar]');
  // Three checkers, once in the desktop menu and once in the phone's (every free tool is listed since 29 Dec 2026).
  await expect(bar.locator('a[href^="/tools/social-"][href$="-checker"]')).toHaveCount(6);
  await page.goto(`${E2E.siteUrl}/networks`);
  await page.getByRole('link', { name: 'Compare character limits' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/tools/social-post-checker`);
  for (const name of ['Bluesky', 'LinkedIn']) {
    await expect(page.getByRole('button', { name: `Copy post for ${name}`, exact: true })).toHaveText('Copy post');
  }
});

test('a phone visitor can adapt a public example and keep the member instructions separate', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${E2E.siteUrl}/assistants`);
  await page.getByRole('link', { name: 'examples for different audiences' }).click();
  await page.getByRole('link', { name: /Invite people to a community meetup/ }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/use-cases#community`);
  const example = page.locator('section#community');
  await expect(example.getByRole('heading', { level: 2 })).toBeInViewport();
  await example.getByRole('link', { name: /Edit these posts/ }).click();
  const members = page.getByLabel('Discord version', { exact: true });
  const invitation = page.getByLabel('Mastodon version', { exact: true });
  await expect(page.locator('#community')).toBeVisible();
  await expect(members).toHaveValue(/screwdriver/);
  await expect(invitation).toHaveValue(/repair café/);
  const original = await invitation.inputValue();
  await members.fill('Volunteer setup starts at nine.');
  await expect(invitation).toHaveValue(original);
  await page.getByRole('button', { name: 'Restore original for Discord' }).click();
  await page.getByRole('button', { name: 'Undo restore for Discord' }).click();
  await expect(members).toHaveValue('Volunteer setup starts at nine.');
  await expect(page.getByLabel('Original post', { exact: true })).toHaveValue(original);
  await page.getByLabel('Network 1', { exact: true }).selectOption('bluesky');
  await expect(page.getByLabel('Bluesky version', { exact: true })).toHaveValue(original);
  await expect(page).toHaveURL(`${E2E.siteUrl}/tools/social-post-checker#community`);
});

test('correct an over-limit version without losing the longer post', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker`);
  const source = 'a'.repeat(301);
  await page.getByLabel('Original post', { exact: true }).fill(source);
  await expect(page.getByText('1 character over', { exact: true })).toBeVisible();
  await page.getByLabel('Bluesky version', { exact: true }).fill('Short version');
  await expect(page.getByLabel('LinkedIn version', { exact: true })).toHaveValue(source);
  await page.getByLabel('Network 1', { exact: true }).selectOption('x');
  await expect(page.getByText(/Posting to X with Builtiz requires/)).toBeVisible();
  await page.getByLabel('Network 1', { exact: true }).selectOption('bluesky');
  await expect(page.getByLabel('Bluesky version', { exact: true })).toHaveValue('Short version');
});

test('a visitor can review a schedule with both edited versions and return to the checker', async ({ page, traffic }) => {
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker`);
  const original = 'Builtiz-Checker-Trial original announcement';
  const telegram = 'Builtiz-Checker-Trial Telegram version';
  const linkedin = 'Builtiz-Checker-Trial LinkedIn version';
  await page.getByLabel('Original post', { exact: true }).fill(original);
  await page.getByLabel('Network 1', { exact: true }).selectOption('telegram');
  await page.getByLabel('Telegram version', { exact: true }).fill(telegram);
  await page.getByLabel('LinkedIn version', { exact: true }).fill(linkedin);

  await page.getByRole('link', { name: 'Preview a schedule with these posts' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/#write`);
  await expect(page.getByLabel('Type your own post', { exact: true })).toHaveValue(original);
  const schedule = page.locator('#demo-schedule');
  await expect(schedule.getByRole('heading', { name: 'Schedule preview', exact: true })).toBeVisible();
  await expect(schedule.getByRole('heading', { name: 'Telegram', exact: true })).toBeVisible();
  await expect(schedule.getByRole('heading', { name: 'LinkedIn', exact: true })).toBeVisible();
  await expect(schedule.getByText(telegram, { exact: true })).toBeVisible();
  await expect(schedule.getByText(linkedin, { exact: true })).toBeVisible();
  await schedule.getByRole('button', { name: 'Review schedule' }).click();
  await expect(schedule.getByText(telegram, { exact: true })).toBeVisible();
  await expect(schedule.getByText(linkedin, { exact: true })).toBeVisible();
  const persisted = await page.evaluate(() => JSON.stringify([location.href, history.state, localStorage, sessionStorage]));
  expect(persisted).not.toContain('Builtiz-Checker-Trial');
  expect(traffic.sent.every(({ url, body }) => !`${url}\n${body}`.includes('Builtiz-Checker-Trial'))).toBe(true);

  await page.goBack();
  await expect(page.getByLabel('Original post', { exact: true })).toHaveValue(original);
  await expect(page.getByLabel('Telegram version', { exact: true })).toHaveValue(telegram);
  await expect(page.getByLabel('LinkedIn version', { exact: true })).toHaveValue(linkedin);
});

test('a long checker draft stays available to edit when it cannot fit the schedule preview', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker`);
  const source = 'Original long announcement '.repeat(400);
  await page.getByLabel('Original post', { exact: true }).fill(source);
  await expect(page.getByText('Your text is longer than the schedule preview accepts. Shorten it here to continue.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preview a schedule with these posts' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Copy post for Bluesky' })).toBeEnabled();
  await expect(page.getByLabel('Original post', { exact: true })).toHaveValue(source);
  await page.getByLabel('Original post', { exact: true }).fill('Shorter announcement');
  await expect(page.getByRole('link', { name: 'Preview a schedule with these posts' })).toBeVisible();
});

test('changing the original leaves the edited version waiting for review across the transfer', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker`);
  const original = page.getByLabel('Original post', { exact: true });
  const version = page.getByLabel('Bluesky version', { exact: true });
  await original.fill('The workshop starts at 10 am.');
  await version.fill('Meet us for the 10 am workshop.');
  await original.fill('The workshop starts at noon.');
  await expect(page.getByText('Your original post changed. Check the details in your Bluesky version.')).toBeVisible();
  await page.getByRole('button', { name: 'Restore original for Bluesky' }).click();
  await expect(version).toHaveValue('The workshop starts at noon.');
  await page.getByRole('button', { name: 'Undo restore for Bluesky' }).click();
  await expect(page.getByText('Your original post changed. Check the details in your Bluesky version.')).toBeVisible();
  await page.getByRole('link', { name: 'Preview a schedule with these posts' }).click();
  const schedule = page.locator('#demo-schedule');
  await expect(schedule.getByText('Meet us for the 10 am workshop.', { exact: true })).toBeVisible();
  const review = schedule.getByRole('button', { name: 'Review schedule' });
  await expect(review).toBeDisabled();
  await schedule.getByRole('button', { name: 'Keep my version' }).click();
  await expect(review).toBeEnabled();
});

test('links to an example land on readable posts without scripts', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${E2E.siteUrl}/tools/social-post-checker#event`);
    const selected = page.locator('#event');
    await expect(selected).toBeInViewport();
    await expect(selected).toContainText('bicycle puncture', { useInnerText: true });
    await expect(selected).toContainText('bring your bike', { useInnerText: true });
    await expect(page.locator('#community')).toBeHidden();
  } finally {
    await context.close();
  }
});

test('Back from a guide restores only this entry without persisting private text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const url = `${E2E.siteUrl}/tools/social-post-checker#community`;
  await page.goto(url);
  const source = page.getByLabel('Original post', { exact: true });
  const members = page.getByLabel('Discord version', { exact: true });
  const publicPost = page.getByLabel('Mastodon version', { exact: true });
  await expect(members).toHaveValue(/screwdriver/);
  await source.fill('Test message for everyone');
  await members.fill('Volunteer-only arrival time');
  await publicPost.fill('Public invitation');
  await page.getByRole('link', { name: 'Look up your limit.' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  await page.goBack();
  await expect(source).toHaveValue('Test message for everyone');
  await expect(members).toHaveValue('Volunteer-only arrival time');
  await expect(publicPost).toHaveValue('Public invitation');
  const persisted = await page.evaluate(() => JSON.stringify([location.href, history.state, localStorage, sessionStorage]));
  expect(persisted).not.toMatch(/Volunteer-only|Test message for everyone|Public invitation/);
  await page.getByRole('link', { name: 'See examples for your audience' }).click();
  await page.locator('section#community').getByRole('link', { name: /Edit these posts/ }).click();
  await expect(page).toHaveURL(url);
  await expect(members).toHaveValue(/screwdriver/);
  await expect(publicPost).toHaveValue(/repair café/);
});

test('the checker still edits both versions when an older browser denies history tags', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'navigation', { value: undefined, configurable: true });
    Object.defineProperty(window.crypto, 'randomUUID', { value: () => 'test-key', configurable: true });
    const replace = window.history.replaceState.bind(window.history);
    window.history.replaceState = (state, title, url) => {
      if (state?.builtizCheckEntry) {
        document.documentElement.dataset.historyDenied = 'yes';
        throw new DOMException('Blocked', 'SecurityError');
      }
      replace(state, title, url);
    };
  });
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker`);
  await page.getByLabel('Original post', { exact: true }).fill('Original');
  await page.getByLabel('Bluesky version', { exact: true }).fill('Short');
  await expect(page.getByLabel('LinkedIn version', { exact: true })).toHaveValue('Original');
  await expect(page.getByLabel('Bluesky version', { exact: true })).toHaveValue('Short');
  await expect(page.locator('html')).toHaveAttribute('data-history-denied', 'yes');
});

test('a legacy browser keeps a single opaque tag while a visitor types', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'navigation', { value: undefined, configurable: true });
    Object.defineProperty(window.crypto, 'randomUUID', { value: () => 'opaque-entry', configurable: true });
  });
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker#community`);
  const members = page.getByLabel('Discord version', { exact: true });
  await expect(members).toHaveValue(/screwdriver/);
  await members.fill('');
  await members.pressSequentially('Only for volunteers');
  expect(await page.evaluate(() => history.state?.builtizCheckEntry)).toBe('opaque-entry');
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('Only for volunteers');
  await page.getByRole('link', { name: 'Look up your limit.' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/tools/mastodon-character-limit`);
  await page.goBack();
  await expect(members).toHaveValue('Only for volunteers');
});

test('the phone checker shows the selected example pair and jumps to its edited version', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker`);
  await page.getByLabel('Sample announcement').selectOption('community');
  await page.getByRole('button', { name: 'Try an example' }).click();
  const shortcuts = page.getByRole('group', { name: 'Open a version' });
  await expect(shortcuts.getByRole('button', { name: /Discord.*Fits length/ })).toBeVisible();
  await expect(shortcuts.getByRole('button', { name: /Mastodon.*Fits length/ })).toBeVisible();
  await page.getByLabel('Original post', { exact: true }).fill('New date for the library meetup.');
  const discord = shortcuts.getByRole('button', { name: /Discord.*Review changes/ });
  await discord.click();
  await expect(page.getByRole('region', { name: 'Check for Discord', exact: true })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Check for Discord', exact: true })).toBeInViewport();
  await expect(page.getByLabel('Discord version', { exact: true })).toHaveValue(/screwdriver/);
  await expect(page.getByRole('button', { name: 'Try an example' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
