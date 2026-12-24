import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

test('the ChatGPT example can be copied and opened in the same two networks', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 });
  await page.goto(`${E2E.siteUrl}/assistants/chatgpt`);
  const copied = await page.evaluateHandle(() => {
    const messages: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: { async writeText(text: string) { messages.push(text); } },
    });
    return messages;
  });
  const sample = page.getByRole('region', { name: 'One draft, two versions' });
  const copy = sample.getByRole('button', { name: 'Copy the example prompt' });
  await expect(copy).toBeEnabled();
  await copy.focus();
  await page.keyboard.press('Enter');
  await expect(sample.getByRole('status')).toHaveText('Copied.');
  expect(await copied.jsonValue()).toEqual([
    expect.stringMatching(/Bluesky invite and a Discord reminder.*10 am.*Only on Discord.*9:30 am.*spare badges.*Keep both versions in one draft/),
  ]);

  const [invitation, reminder] = await sample.locator('h3 + p').allTextContents();
  expect(invitation).toContain('10 am');
  expect(invitation).not.toContain('spare badges');
  expect(reminder).toContain('9:30 am');
  expect(reminder).toContain('spare badges');
  await sample.getByRole('link', { name: 'Try this example' }).click();
  await expect(page.getByRole('combobox', { name: 'First network' })).toHaveValue('bluesky');
  await expect(page.getByRole('combobox', { name: 'Second network' })).toHaveValue('discord');
  await expect(page.locator('li[data-network="bluesky"]:visible')).toContainText(invitation!);
  await expect(page.locator('li[data-network="discord"]:visible')).toContainText(reminder!);
  await expect(page.getByRole('textbox', { name: 'Type your own post' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('assistant')).toBe('chatgpt');
  expect(new URL(page.url()).searchParams.get('pair')).toBe('bluesky,discord');

  await page.getByRole('button', { name: 'Use an AI assistant' }).click();
  await expect(page.getByRole('button', { name: 'ChatGPT', exact: true, pressed: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Bluesky sample' })).toContainText(invitation!);
  await expect(page.getByRole('article', { name: 'Discord sample' })).toContainText(reminder!);
});
