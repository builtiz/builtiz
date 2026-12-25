import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [375, 1280]) {
  test(`X guide explains unconfirmed images and preserves the actual permission disclosure at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${E2E.siteUrl}/networks/x`);
    const guide = page.getByRole('article');
    const warning = guide.getByText('Use text and links for now. Builtiz hasn’t confirmed image posts on X yet.', { exact: true });
    await expect(warning).toBeVisible();
    const questions = [
      ['What can I post on X?', 'Use text and links for now.'],
      ['What isn’t supported?', 'Builtiz hasn’t confirmed image posts on X yet.'],
      ['What can Builtiz access?', 'The upload permission is for images you add to a post.'],
      ['How many posts can I schedule on X?', 'Builtiz hasn’t confirmed image posts on X yet.'],
    ] as const;
    for (const [question, expected] of questions) {
      const answer = guide.locator('details').filter({ has: page.getByText(question, { exact: true }) });
      await answer.getByText(question, { exact: true }).press('Enter');
      await expect(answer.getByText(expected, { exact: false })).toBeVisible();
    }
    await expect(guide.getByText(/A post holds up to .*images/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
