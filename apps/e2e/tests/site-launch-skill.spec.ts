import AxeBuilder from '@axe-core/playwright';
import { E2E } from '../ports.mjs';
import { expect, isPostHog, test } from './traffic.ts';

const PAGE = `${E2E.siteUrl}/tools/claude-launch-post-skill`;

test('a visitor reaches the launch post skill from Free tools, downloads it, and one use is counted', async ({ page, traffic }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${E2E.siteUrl}/pricing`);
  const menu = page.getByRole('banner').locator('details').filter({ has: page.locator('summary', { hasText: 'Free tools' }) });
  await menu.locator('summary').click();
  // Every free tool is in the menu.
  for (const name of ['Character counter', 'Image checker', 'Link length checker', 'Social media bio generator', 'Mastodon character limit']) {
    await expect(menu.getByRole('link', { name })).toBeVisible();
  }
  await menu.getByRole('link', { name: 'Launch post skill for Claude' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Launch post skill for Claude' })).toBeVisible();

  // The button at the top, then the link in step 1.
  for (const place of [0, 1]) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download the skill' }).nth(place).click()]);
    expect(file.suggestedFilename()).toBe('builtiz-launch-posts.zip');
  }
  const used = () => traffic.sent.filter((sent) => isPostHog(sent) && sent.body.includes('site_tool_used'));
  await expect.poll(() => used().length).toBe(1);
  expect(used()[0]!.body).toContain('/tools/claude-launch-post-skill');
});

test('typing in a tool counts it once and sends none of the words', async ({ page, traffic }) => {
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker`);
  const box = page.getByLabel('Original post');
  await box.pressSequentially('PRIVATE_MARKER one');
  const used = () => traffic.sent.filter((sent) => isPostHog(sent) && sent.body.includes('site_tool_used'));
  await expect.poll(() => used().length).toBe(1);
  await box.pressSequentially(' two');
  await page.waitForTimeout(1500);
  expect(used()).toHaveLength(1);
  expect(JSON.stringify(traffic.sent)).not.toContain('PRIVATE_MARKER');
});

test('opening a shared example does not count as using the tool', async ({ page, traffic }) => {
  await page.goto(`${E2E.siteUrl}/tools/social-post-checker#launch`);
  await expect(page.getByLabel('Original post')).not.toHaveValue('');
  await expect.poll(() => traffic.sent.some((sent) => isPostHog(sent) && sent.body.includes('$pageview'))).toBe(true);
  await page.waitForTimeout(1000);
  expect(traffic.sent.filter((sent) => sent.body.includes('site_tool_used'))).toEqual([]);
});

test('the instructions can be copied, and read when copying fails', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (value: string) => {
        if (document.documentElement.dataset.deny) return Promise.reject(new Error('denied'));
        document.documentElement.dataset.copied = value;
        return Promise.resolve();
      } },
    });
  });
  await page.goto(PAGE);
  const copy = page.getByRole('button', { name: 'Copy the instructions' });
  await copy.click();
  await expect(page.getByText('Copied', { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-copied', /^# Write launch posts for one release/);
  await page.evaluate(() => { document.documentElement.dataset.deny = '1'; });
  await copy.click();
  await expect(page.getByText('Select the instructions below and copy them.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Skill instructions' })).toBeVisible();
});

for (const width of [320, 1280]) {
  test(`the launch post skill page has no accessibility violations at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(PAGE);
    await page.getByText('Read the instructions').click();
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes.map((node) => node.html)])).toEqual([]);
  });
}
