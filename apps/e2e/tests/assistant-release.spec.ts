import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

const evidence = process.env.LABEL_CAPTURE_DIR;

for (const width of [320, 375, 1280]) {
  test('recent guides are recognizable in the directory and Settings at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date('2027-01-03T12:00:00Z'));
    await page.goto(E2E.siteUrl + '/assistants');
    const scene = page.locator('[data-assistant-mascot]');
    const directory = page.locator('#assistants');
    const gemini = scene.getByRole('link', { name: 'Gemini', exact: true });
    await expect(gemini.getByText('New', { exact: true })).toBeVisible();
    await expect(directory.locator('a[href="/assistants/claude"]').getByText('New')).toHaveCount(0);
    await expect(directory.locator('a[href="/assistants/gemini"]').getByText('New')).toBeVisible();
    await expect(directory.locator('a[href="/assistants/mistral-vibe"]').getByText('New')).toBeVisible();
    await expect(directory.locator('a[href="/assistants/opencode"]').getByText('New')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (evidence) {
      await scene.screenshot({ animations: 'disabled', path: `${evidence}/featured-${width}.png` });
      await directory.screenshot({ animations: 'disabled', path: `${evidence}/directory-${width}.png` });
    }
    await page.goto('/settings#ai-assistants');
    const picker = page.getByRole('group', { name: 'Which assistant do you use?' });
    await expect(picker.getByRole('button', { name: /Another assistant/ }).getByText('New')).toHaveCount(0);
    await expect(picker.getByRole('button', { name: /Mistral Vibe/ }).getByText('New')).toBeVisible();
    await expect(picker.getByRole('button', { name: /OpenCode/ }).getByText('New')).toBeVisible();
    const choice = picker.getByRole('button', { name: /Gemini/ });
    await expect(choice.getByText('New')).toBeVisible();
    await choice.focus();
    await page.keyboard.press('Space');
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    expect(await picker.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    if (evidence) await picker.screenshot({ animations: 'disabled', path: `${evidence}/settings-${width}.png` });
  });
}

test('a release expires in an open tab without removing or renaming the guide', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-01-14T23:58:00Z') });
  await page.goto(E2E.siteUrl + '/#try-assistants');
  const link = page.locator('[data-assistant-mascot]').getByRole('link', { name: 'Gemini', exact: true });
  await expect(link.getByText('New')).toBeVisible();
  await page.clock.fastForward('03:00');
  await expect(link.getByText('New')).toHaveCount(0);
  await expect(link).toHaveAttribute('href', '/assistants/gemini');
  await page.reload();
  await expect(link).toBeVisible();
  await expect(link.getByText('New')).toHaveCount(0);
});
