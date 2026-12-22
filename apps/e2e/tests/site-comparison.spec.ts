import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [320, 1280]) {
  test(`the comparison keeps both choices across assistant and network guides at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(E2E.siteUrl);
    const example = page.locator('#example');
    const pick = (name: string) => example.getByRole('button', { name, exact: true }).click();
    await pick('ChatGPT');
    await pick('Bluesky');
    await pick('Telegram');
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
    const previews = example.getByRole('group', { name: 'Selected network previews' });
    await expect(previews.getByRole('button', { name: 'Telegram', pressed: true })).toBeVisible();
    await expect(previews.getByRole('button', { name: 'Bluesky' })).toBeVisible();
    await previews.getByRole('button', { name: 'Bluesky' }).click();
    await expect(example.locator('[data-network="bluesky"]:visible')).toBeVisible();
    const field = page.getByLabel('Type your own post');
    await field.fill('Bring your phone for the photo walk.');
    await expect(previews.getByRole('button', { name: 'Bluesky', pressed: true })).toBeVisible();
    await expect(example.locator('[data-network="bluesky"]:visible')).toContainText('Bring your phone for the photo walk.');
    await example.getByRole('button', { name: 'Try a schedule' }).click();
    const schedule = example.locator('#demo-schedule');
    await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Telegram', 'Bluesky']);
    await schedule.getByRole('button', { name: 'Edit Telegram post' }).click();
    await schedule.getByRole('textbox', { name: 'Telegram post' }).fill('Crew setup starts at 8:45.');
    await schedule.getByRole('textbox', { name: 'Telegram post' }).press('Escape');
    await schedule.getByRole('button', { name: 'Close preview' }).click();
    await expect(example.locator('[data-network="telegram"]:visible')).toContainText('Crew setup starts at 8:45.');
    await pick('Use an AI assistant');
    await pick('Write your own');
    await expect(field).toHaveValue('Bring your phone for the photo walk.');
    await example.getByRole('button', { name: 'Try a schedule' }).click();
    await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Telegram', 'Bluesky']);
    await expect(schedule.getByText('Crew setup starts at 8:45.', { exact: true })).toHaveCount(1);
    await expect(schedule.getByText('Bring your phone for the photo walk.', { exact: true })).toHaveCount(1);
    await schedule.getByRole('button', { name: 'Close preview' }).click();
    await previews.getByRole('button', { name: 'Telegram' }).click();
    await expect(previews.getByRole('button', { name: 'Telegram', pressed: true })).toBeVisible();

    // Reordering the same pair is not a destination change, so the selected second card stays visible.
    await pick('Use an AI assistant');
    await pick('Bluesky');
    await pick('Write your own');
    await expect(previews.getByRole('button', { name: 'Telegram', pressed: true })).toBeVisible();
    await expect(example.locator('[data-network="telegram"]:visible')).toContainText('Crew setup starts at 8:45.');

    // A real membership change clears the choice permanently, even after the original pair returns.
    await pick('Use an AI assistant');
    await pick('Discord');
    await pick('Write your own');
    await expect(previews.getByRole('button', { name: 'Discord', pressed: true })).toBeVisible();
    await expect(example.locator('[data-network="discord"]:visible')).toBeVisible();
    await pick('Use an AI assistant');
    await pick('Telegram');
    await pick('Bluesky');
    await pick('Write your own');
    await expect(previews.getByRole('button', { name: 'Bluesky', pressed: true })).toBeVisible();
    await expect(previews.getByRole('button', { name: 'Telegram', pressed: false })).toBeVisible();
    await expect(example.locator('[data-network="bluesky"]:visible')).toContainText('Bring your phone for the photo walk.');
    await expect(schedule).toBeHidden();
    await example.getByRole('button', { name: 'Try a schedule' }).click();
    await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Bluesky', 'Telegram']);
    await expect(schedule.getByText('Crew setup starts at 8:45.', { exact: true })).toHaveCount(1);
  });
}

test('the comparison follows visual order when tabbing on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto(E2E.siteUrl);
  const example = page.locator('#example');
  const assistants = example.getByRole('group', { name: 'Choose your assistant' });
  const networks = example.getByRole('group', { name: 'Compare networks' });
  const firstAssistant = assistants.getByRole('button', { name: 'Claude', exact: true });
  const firstNetwork = networks.getByRole('button', { name: 'LinkedIn', exact: true });

  await example.getByRole('button', { name: 'Write your own' }).focus();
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
  const previews = page.getByRole('group', { name: 'Selected network previews' });
  await expect(previews.getByRole('button', { name: 'Mastodon', pressed: true })).toBeVisible();
  await expect(page.locator('[data-network="mastodon"]:visible')).toBeVisible();
  await page.getByRole('button', { name: 'Try a schedule' }).click();
  const schedule = page.locator('#demo-schedule');
  await expect(schedule.getByRole('heading', { level: 3 })).toHaveText(['Mastodon', 'LinkedIn']);
  await schedule.getByRole('button', { name: 'Edit Mastodon post' }).click();
  const edit = schedule.getByRole('textbox', { name: 'Mastodon post' });
  await edit.fill('Mastodon walk update');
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
  const previews = page.getByRole('group', { name: 'Selected network previews' });
  await expect(previews.getByRole('button', { name: 'Threads', pressed: true })).toBeVisible();
  const field = page.getByLabel('Type your own post');
  await field.fill(Array.from({ length: 6 }, (_, n) => `https://example.org/${n}`).join(' '));
  const threads = page.locator('[data-network="threads"]:visible');
  await expect(threads).toContainText('Preview only');
  await expect(threads).toContainText('1 link over');
  await expect(threads).toContainText('Remove 1 link from the Threads version.');
  await expect(page.getByText(/^Over a limit on 1 of \d+ networks\.$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try a schedule' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review schedule' })).toHaveCount(0);
  await expect(page.getByText('Scheduling is unavailable for this pair.', { exact: false })).toBeVisible();
});
