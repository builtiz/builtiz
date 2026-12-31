import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [375, 1280]) {
  test(`changes selected sample posts and copies one reviewed version at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(`${E2E.siteUrl}/#write`);
    const copied = await page.evaluateHandle(() => {
      const messages: string[] = [];
      Object.defineProperty(navigator, 'clipboard', {
        value: { async writeText(text: string) { messages.push(text); } },
      });
      return messages;
    });
    const editor = page.getByRole('textbox', { name: 'Type your own post' });
    const draft = await editor.inputValue();
    const linkedinPreview = page.locator('li[data-network="linkedin"]:visible');
    const discordPreview = page.locator('li[data-network="discord"]:visible');
    await expect(linkedinPreview).toContainText('10 am');
    await expect(discordPreview).toContainText('9:30 am');
    await expect(linkedinPreview).not.toContainText('spare badges');
    await expect(discordPreview).toContainText('spare badges');

    await linkedinPreview.getByRole('button', { name: 'Copy post for LinkedIn' }).click();
    await expect(linkedinPreview.getByText('LinkedIn post copied.')).toBeVisible();
    expect(await copied.jsonValue()).toEqual([expect.stringContaining('10 am')]);
    await copied.evaluate((messages) => { messages.length = 0; });
    await discordPreview.getByRole('button', { name: 'Edit Discord version' }).click();
    const schedule = page.locator('#demo-schedule');
    const discord = schedule.getByRole('textbox', { name: 'Discord post' });
    await expect(discord).toBeFocused();
    await discord.press('Escape');
    const exercise = schedule.locator('details').filter({ hasText: 'Try a change to the photo walk' });
    await exercise.getByText('Try a change to the photo walk', { exact: true }).click();
    const linkedinOptIn = exercise.getByRole('checkbox', { name: 'Update LinkedIn post' });
    const discordOptIn = exercise.getByRole('checkbox', { name: 'Update Discord post' });
    const apply = exercise.getByRole('button', { name: 'Update selected posts' });
    const undo = exercise.getByRole('button', { name: 'Undo venue change' });
    await expect(apply).toBeDisabled();
    await expect(linkedinOptIn).toHaveAccessibleDescription(/east gate/);
    await expect(discordOptIn).toHaveAccessibleDescription(/east gate.*spare badges/);
    await discordOptIn.check();
    await apply.click();
    await expect(linkedinPreview).toContainText('library steps');
    await expect(discordPreview).toContainText('east gate');
    await expect(editor).toHaveValue(draft);
    await undo.click();
    await expect(discordPreview).toContainText('library steps');

    await linkedinOptIn.check();
    await discordOptIn.check();
    await apply.click();
    await expect(linkedinPreview).toContainText('east gate');
    await expect(discordPreview).toContainText('east gate');
    await schedule.getByRole('button', { name: 'Close preview' }).press('Enter');
    await expect(schedule).toHaveCount(0);
    await page.getByRole('button', { name: 'Try a schedule' }).press('Enter');
    await exercise.locator('summary').press('Enter');
    await expect(undo).toBeVisible();
    await schedule.getByRole('button', { name: 'Edit Discord post' }).click();
    const currentDiscord = await discord.inputValue();
    await discord.fill(`${currentDiscord} Bring a torch.`);
    await discord.press('Escape');
    await undo.click();
    await expect(linkedinPreview).toContainText('library steps');
    await expect(linkedinPreview).not.toContainText('spare badges');
    await expect(discordPreview).toContainText('east gate');
    await expect(discordPreview).toContainText('Bring a torch.');
    await expect(editor).toHaveValue(draft);

    await schedule.getByRole('button', { name: 'Review schedule' }).click();
    await expect(schedule.getByText('Preview only. Nothing was scheduled.')).toBeVisible();
    await schedule.getByRole('button', { name: 'Copy post for LinkedIn' }).click();
    await expect(schedule.getByText('LinkedIn post copied.')).toBeVisible();
    const clipboard = await copied.jsonValue();
    expect(clipboard).toEqual([expect.stringContaining('library steps')]);
    expect(clipboard[0]).not.toMatch(/spare badges|torch/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('the venue exercise is absent when a visitor writes their own post', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/#write`);
  await page.getByRole('textbox', { name: 'Type your own post' }).fill('I wrote a different post about the library steps.');
  await page.getByRole('button', { name: 'Try a schedule' }).click();
  const schedule = page.locator('#demo-schedule');
  await expect(schedule).toContainText('I wrote a different post about the library steps.');
  await expect(schedule.getByText('Try a change to the photo walk')).toHaveCount(0);
});

test.describe('The home example without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('shows the post and guide links without inactive controls', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(E2E.siteUrl);
    const example = page.locator('#examples');
    await expect(example.getByText('Sample posts', { exact: true })).toBeVisible();
    await expect(example.getByRole('article').filter({ hasText: 'LinkedIn' })).toContainText('10 am');
    await expect(example.getByRole('article').filter({ hasText: 'Discord' })).toContainText('9:30 am');
    await expect(page.locator('section[aria-labelledby="hero"] a[href="/networks/linkedin"]')).toBeVisible();
    await expect(example.getByRole('link', { name: 'More post examples' })).toHaveAttribute('href', '/use-cases');
    await expect(example.locator('button:visible, textarea:visible, select:visible')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
