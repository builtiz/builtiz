import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [320, 1280]) {
  test(`the comparison keeps both choices across assistant and network guides at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(E2E.siteUrl);
    const example = page.locator('#example');
    const pick = (name: string) => example.getByRole('button', { name, exact: true }).click();
    const first = example.getByRole('combobox', { name: 'First network' });
    const second = example.getByRole('combobox', { name: 'Second network' });
    const previews = example.locator('li[data-network]:visible');
    const field = example.getByRole('textbox', { name: 'Type your own post' });
    await expect(field).toBeVisible();
    await expect(first).toHaveValue('linkedin');
    await expect(second).toHaveValue('discord');
    await expect(previews).toHaveCount(2);
    await first.selectOption('telegram');
    await second.selectOption('bluesky');

    await pick('Use an AI assistant');
    await pick('ChatGPT');
    await example.getByRole('link', { name: 'See ChatGPT setup' }).click();
    const related = page.getByRole('navigation', { name: 'Related guides' });
    await related.getByText('Telegram guide').click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/networks/telegram`);
    await related.getByText('ChatGPT guide').click();
    await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/chatgpt`);
    await related.getByText('Back to comparison').click();
    await expect(example.getByRole('article', { name: 'Telegram sample' })).toBeVisible();
    await expect(example.getByRole('article', { name: 'Bluesky sample' })).toBeVisible();
    await expect(example.getByRole('button', { name: 'ChatGPT', pressed: true })).toBeVisible();

    await pick('Write your own');
    await expect(first).toHaveValue('telegram');
    await expect(second).toHaveValue('bluesky');
    await expect(previews).toHaveCount(2);
    await expect(previews.nth(0)).toHaveAttribute('data-network', 'telegram');
    await expect(previews.nth(1)).toHaveAttribute('data-network', 'bluesky');
    await example.getByRole('button', { name: /^See all \d+ networks/ }).click();
    await example.locator('#demo-all').getByRole('button', { name: /^Mastodon/ }).click();
    await expect(example.locator('li[data-network="mastodon"]:visible')).toBeVisible();
    await field.fill('Bring your phone for the photo walk.');
    await expect(example.locator('li[data-network="bluesky"]:visible')).toContainText('Bring your phone for the photo walk.');
    await expect(example.locator('li[data-network="telegram"]:visible')).toContainText('Bring your phone for the photo walk.');
    await example.getByRole('button', { name: 'Try a schedule' }).click();
    const schedule = example.locator('#demo-schedule');
    await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Telegram', 'Bluesky']);
    await schedule.getByRole('button', { name: 'Edit Telegram post' }).click();
    await schedule.getByRole('textbox', { name: 'Telegram post' }).fill('Crew setup starts at 8:45.');
    await schedule.getByRole('textbox', { name: 'Telegram post' }).press('Escape');
    await schedule.getByRole('button', { name: 'Close preview' }).click();
    await expect(example.locator('li[data-network="telegram"]:visible')).toContainText('Crew setup starts at 8:45.');
    await pick('Use an AI assistant');
    await pick('Write your own');
    await expect(field).toHaveValue('Bring your phone for the photo walk.');
    await example.getByRole('button', { name: 'Try a schedule' }).click();
    await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Telegram', 'Bluesky']);
    await expect(schedule.getByText('Crew setup starts at 8:45.', { exact: true })).toHaveCount(1);
    await expect(schedule.getByText('Bring your phone for the photo walk.', { exact: true })).toHaveCount(1);

    // Reordering the same pair keeps the preview open and preserves each edit.
    await pick('Use an AI assistant');
    await pick('Bluesky');
    await pick('Write your own');
    await expect(first).toHaveValue('bluesky');
    await expect(second).toHaveValue('telegram');
    await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Bluesky', 'Telegram']);
    await expect(example.locator('li[data-network="telegram"]:visible')).toContainText('Crew setup starts at 8:45.');

    // Changing destinations closes the old schedule, even when the original pair returns.
    await first.selectOption('discord');
    await expect(example.locator('li[data-network="discord"]:visible')).toBeVisible();
    await expect(schedule).toBeHidden();
    await first.selectOption('bluesky');
    await expect(example.locator('li[data-network="bluesky"]:visible')).toContainText('Bring your phone for the photo walk.');
    await expect(schedule).toBeHidden();
    await example.getByRole('button', { name: 'Try a schedule' }).click();
    await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Bluesky', 'Telegram']);
    await expect(schedule.getByText('Crew setup starts at 8:45.', { exact: true })).toHaveCount(1);
  });
}

test('Home presents the tailored posts sooner and keeps example choices and edits on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(E2E.siteUrl);
  await page.evaluate(() => document.fonts.ready);

  const example = page.locator('#example');
  const linkedIn = example.getByRole('article', { name: 'LinkedIn preview' });
  const discord = example.getByRole('article', { name: 'Discord preview' });
  const invitation = linkedIn.getByText(/Join our free photo walk this Saturday at 10 am/);
  const reminder = discord.getByText(/Saturday crew.*Meet at the library steps at 9:30 am/);
  const schedule = example.getByRole('button', { name: 'Try a schedule' });

  await expect(invitation).toBeVisible();
  await expect(invitation).toBeInViewport({ ratio: 1 });
  // The compact visual count must not replace the screen reader summary.
  expect(await example.ariaSnapshot()).toContain('Fits all 7 previews.');
  await expect(reminder).toBeVisible();
  await expect(schedule).toBeVisible();

  // Keep both tailored cards ahead of scheduling, visually and in document order.
  const [firstCard, secondCard, scheduleBox] = await Promise.all([
    linkedIn.boundingBox(), discord.boundingBox(), schedule.boundingBox(),
  ]);
  expect(firstCard && secondCard && scheduleBox).toBeTruthy();
  expect(firstCard!.y + firstCard!.height).toBeLessThanOrEqual(secondCard!.y);
  expect(secondCard!.y + secondCard!.height).toBeLessThanOrEqual(scheduleBox!.y);
  expect(await schedule.evaluate((button) => ['linkedin', 'discord'].every((network) => {
    const card = document.querySelector(`li[data-network="${network}"]`);
    return card && Boolean(card.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING);
  }))).toBe(true);

  const picker = example.getByRole('combobox', { name: 'Example post', exact: true });
  const editor = example.getByRole('textbox', { name: 'Type your own post' });
  await expect(picker).toBeVisible();
  await expect(picker.locator('option:checked')).toHaveText('Photo walk');
  await expect(picker.locator('option:not([disabled])')).toHaveText([
    'Photo walk', 'Test limits', 'A fix', 'Launch day', 'A milestone', 'Workshop change', 'Map release',
  ]);
  const initial = await editor.inputValue();
  await expect(example.getByText(/Simulation only/)).toBeVisible();
  await picker.selectOption({ label: 'Workshop change' });
  await expect(example.getByRole('article', { name: 'Telegram preview' })).toContainText('ten minutes early');
  await expect(discord).toContainText('twenty minutes early');
  await picker.selectOption({ label: 'Map release' });
  await expect(example.getByRole('article', { name: 'Bluesky preview' })).toContainText('last bus home');
  await expect(linkedIn).toContainText('local riders');
  await picker.selectOption({ label: 'A fix' });
  await expect(editor).toHaveValue(/^Fixed:/);
  await picker.selectOption({ label: 'Photo walk' });
  await expect(editor).toHaveValue(initial);
  await expect(invitation).toBeVisible();
  await expect(reminder).toBeVisible();

  const own = 'My own update to both audiences.';
  await editor.fill(own);
  await expect(picker).toHaveValue('');
  await picker.selectOption({ label: 'Test limits' });
  await expect(example.getByText('Too long for 2 of 7 networks.', { exact: true })).toBeVisible();
  await example.getByRole('button', { name: 'Put my words back' }).click();
  await expect(editor).toHaveValue(own);
  await expect(picker).toHaveValue('');
  await expect(linkedIn).toContainText(own);
  await expect(discord).toContainText(own);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the comparison follows visual order when tabbing on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto(E2E.siteUrl);
  const example = page.locator('#example');
  const assistantMode = example.getByRole('button', { name: 'Use an AI assistant' });
  const writeMode = example.getByRole('button', { name: 'Write your own' });
  await writeMode.focus();
  await page.keyboard.press('Tab');
  await expect(assistantMode).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(example.getByRole('textbox', { name: 'Type your own post' })).toBeFocused();

  const picker = example.getByRole('combobox', { name: 'Example post', exact: true });
  const first = example.getByRole('combobox', { name: 'First network' });
  const second = example.getByRole('combobox', { name: 'Second network' });
  await page.keyboard.press('Tab');
  await expect(picker).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(second).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(example.getByRole('link', { name: 'LinkedIn guide' })).toBeFocused();

  await assistantMode.focus();
  await page.keyboard.press('Enter');
  const assistants = example.getByRole('group', { name: 'Choose your assistant' });
  const networks = example.getByRole('group', { name: 'Compare networks' });
  const firstAssistant = assistants.getByRole('button', { name: 'Claude', exact: true });
  const firstNetwork = networks.getByRole('button', { name: 'LinkedIn', exact: true });

  await expect(assistantMode).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(firstAssistant).toBeFocused();
  for (const name of ['ChatGPT', 'Claude Code', 'Codex']) {
    await page.keyboard.press('Tab');
    await expect(assistants.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(firstNetwork).toBeFocused();

  const assistantBox = await firstAssistant.boundingBox();
  const networkBox = await firstNetwork.boundingBox();
  expect(assistantBox).not.toBeNull();
  expect(networkBox).not.toBeNull();
  expect(assistantBox!.y).toBeLessThan(networkBox!.y);
});


test('the Mastodon tool keeps the selected pair and edits through mode changes', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 });
  await page.goto(E2E.siteUrl + '/#write-mastodon');
  await expect(page.getByRole('combobox', { name: 'First network' })).toHaveValue('mastodon');
  await expect(page.getByRole('combobox', { name: 'Second network' })).toHaveValue('linkedin');
  await expect(page.locator('li[data-network="mastodon"]:visible')).toBeVisible();
  await page.getByRole('button', { name: 'Try a schedule' }).click();
  const schedule = page.locator('#demo-schedule');
  await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Mastodon', 'LinkedIn']);
  await schedule.getByRole('button', { name: 'Edit Mastodon post' }).click();
  const edit = schedule.getByRole('textbox', { name: 'Mastodon post' });
  await edit.fill('Mastodon walk update');
  await page.getByRole('link', { name: 'Check networks and limits' }).press('Enter');
  await expect(page).toHaveURL(/#account-types$/);
  await expect(page.getByRole('combobox', { name: 'First network' })).toHaveValue('mastodon');
  await expect(edit).toHaveValue('Mastodon walk update');
  await page.getByRole('button', { name: 'Write your own' }).click();
  await expect(edit).toHaveValue('Mastodon walk update');
  await page.getByRole('button', { name: 'Use an AI assistant' }).click();
  await expect(page.getByRole('article', { name: 'Mastodon sample' })).toBeVisible();
  await page.getByRole('button', { name: 'Write your own' }).click();
  await expect(edit).toHaveValue('Mastodon walk update');
  await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Mastodon', 'LinkedIn']);
});

test('Threads shows its preview and limits without offering a schedule', async ({ page }) => {
  await page.goto(E2E.siteUrl + '/#write-threads');
  await expect(page.getByRole('combobox', { name: 'First network' })).toHaveValue('threads');
  const field = page.getByLabel('Type your own post');
  await field.fill(Array.from({ length: 6 }, (_, n) => `https://example.org/${n}`).join(' '));
  await page.getByRole('link', { name: 'Check networks and limits' }).press('Enter');
  await expect(page).toHaveURL(/#account-types$/);
  await expect(page.getByRole('combobox', { name: 'First network' })).toHaveValue('threads');
  const threads = page.locator('[data-network="threads"]:visible');
  await expect(threads.getByText('Preview only', { exact: true })).toBeVisible();
  await expect(threads).toContainText('1 link over');
  await expect(threads).toContainText('Remove 1 link from the Threads version.');
  await expect(page.getByText(/^Over a limit on 1 of \d+ networks\.$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try a schedule' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review schedule' })).toHaveCount(0);
  await expect(page.getByText('Scheduling is unavailable for this pair.', { exact: false })).toBeVisible();

  await page.getByRole('combobox', { name: 'Example post' }).selectOption({ label: 'Workshop change' });
  await expect(page.getByRole('button', { name: 'Try a schedule' })).toBeVisible();
  await page.getByRole('button', { name: 'Put my words back' }).press('Enter');
  await expect(page.getByRole('combobox', { name: 'First network' })).toHaveValue('threads');
  await expect(page.getByRole('button', { name: 'Try a schedule' })).toHaveCount(0);
});

test('extra cards disclose preview and paid access without changing the selected pair', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto(E2E.siteUrl + '/#write');
  const example = page.locator('#example');
  const all = example.getByRole('button', { name: /^See all \d+ networks/ });
  const inspect = async (name: RegExp) => {
    if (await all.getAttribute('aria-expanded') === 'false') await all.click();
    await example.locator('#demo-all').getByRole('button', { name }).click();
  };
  await inspect(/^Threads/);
  await expect(example.locator('li[data-network="threads"]').getByText('Preview only', { exact: true })).toBeVisible();
  await inspect(/^X\b/);
  await expect(example.getByText(/Posting to X requires a paid plan/).filter({ visible: true })).toBeVisible();
  await expect(example.getByRole('combobox', { name: 'First network' })).toHaveValue('linkedin');
  await expect(example.getByRole('combobox', { name: 'Second network' })).toHaveValue('discord');
  await example.getByRole('combobox', { name: 'Second network' }).selectOption('bluesky');
  await inspect(/^Discord/);
  await expect(example.getByText(/Connecting Discord requires Manage Server/).filter({ visible: true })).toBeVisible();
});
