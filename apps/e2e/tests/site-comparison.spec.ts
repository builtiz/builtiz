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
    const field = page.getByLabel('Type your own post');
    await field.fill('Bring your phone for the photo walk.');
    await pick('Use an AI assistant');
    await pick('Write your own');
    await expect(field).toHaveValue('Bring your phone for the photo walk.');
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
