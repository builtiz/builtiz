import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

const launchers = [
  { slug: 'gemini', name: 'Gemini', href: 'https://gemini.google.com/apps' },
  { slug: 'mistral-vibe', name: 'Mistral Vibe', href: 'https://chat.mistral.ai/connections' },
  { slug: 'opencode', name: 'OpenCode', href: '' },
] as const;

for (const width of [375, 1280]) {
  test('web launches and terminal instructions match Settings at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const { slug, name, href } of launchers) {
      await page.goto(E2E.siteUrl + '/assistants/' + slug);
      const setup = page.locator('#setup');
      await expect(setup.getByRole('heading', { name: 'Connect ' + name + ' to Builtiz' })).toBeVisible();
      const launch = page.getByRole('link', { name: 'Open ' + name + ' ' });
      const checkSetup = async () => {
        if (href) {
          await expect(launch).toHaveAttribute('href', href);
          await expect(launch).toHaveAttribute('target', '_blank');
          await expect(launch).toHaveAttribute('rel', /noreferrer/);
          await launch.focus();
          await expect(launch).toBeFocused();
        } else {
          const inventory = page.locator('p code').filter({ hasText: /^opencode mcp list$/ });
          await expect(inventory.first()).toBeVisible();
          await expect(page.getByText(/skip this command/).first()).toBeVisible();
          await expect(page.getByText(/If the address differs, stop/).first()).toBeVisible();
          await expect(page.getByText(/opencode mcp add builtiz --url/).first()).toBeVisible();
          await expect(page.getByText('opencode mcp auth builtiz', { exact: true }).first()).toBeVisible();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      };
      await checkSetup();
      const dir = process.env.LABEL_CAPTURE_DIR;
      if (dir) {
        // Center the whole section so the sticky navigation stays outside the screenshot.
        const height = await setup.evaluate(node => node.scrollHeight);
        await page.setViewportSize({ width, height: height + 220 });
        await setup.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await setup.screenshot({ path: `${dir}/${slug}-setup-${width}.png`, animations: 'disabled' });
        await page.setViewportSize({ width, height: 844 });
      }
      await page.goto('/settings#ai-assistants');
      const picker = page.getByRole('group', { name: 'Which assistant do you use?' });
      if (slug === 'gemini') {
        const buttons = picker.getByRole('button');
        await expect(buttons.last()).toHaveAccessibleName('Another assistant');
        const names = (await buttons.allTextContents()).slice(0, -1).map(label => label.replace(/New$/, '').trim());
        expect(names).toContain('Gemini');
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
      }
      const choice = picker.getByRole('button', { name });
      await choice.focus();
      await page.keyboard.press('Space');
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
      await checkSetup();
      if (dir) await page.getByRole('region', { name: 'AI assistants' }).screenshot({ path: `${dir}/${slug}-settings-${width}.png`, animations: 'disabled' });
      await picker.getByRole('button', { name: /Another assistant/ }).click();
      await expect(launch).toHaveCount(0);
    }
  });
}
