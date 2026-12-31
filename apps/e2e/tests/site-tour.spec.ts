import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

const stages = [
  ['First sign-in', 'editor-first'],
  ['Empty dashboard', 'workspace-empty'],
  ['Connect accounts', 'connect-linkedin'],
  ['Write a post', 'editor-draft'],
  ['Review drafts', 'approvals-chatgpt-phone'],
  ['See the calendar', 'calendar-week'],
  ['Check delivery', 'editor-delivery'],
  ['Dashboard with posts', 'workspace-active'],
] as const;

test('the product tour can be explored with a keyboard through every stage', async ({ page }) => {
  await page.goto(`${E2E.siteUrl}/tour`);
  const tour = page.getByRole('tablist', { name: 'Explore the Builtiz workspace' });

  const first = tour.getByRole('tab', { name: stages[0][0] });
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await first.focus();
  for (const [index, [name]] of stages.entries()) {
    const tab = tour.getByRole('tab', { name });
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    const panel = page.getByRole('tabpanel', { name });
    await expect(panel).toBeVisible();
    if (index + 1 < stages.length) await tab.press('ArrowRight');
  }
  const last = tour.getByRole('tab', { name: stages[stages.length - 1]![0] });
  await last.press('ArrowRight');
  await expect(first).toBeFocused();
  await first.press('ArrowLeft');
  await expect(last).toBeFocused();
  await last.press('Home');
  await expect(first).toBeFocused();
  await first.press('End');
  await expect(last).toBeFocused();

  await tour.getByRole('tab', { name: 'Connect accounts' }).click();
  await expect(page.getByRole('link', { name: 'Explore the network guides' })).toHaveAttribute('href', '/networks');
});

for (const [width, height, suffix] of [
  [1280, 850, ''],
  [768, 1024, '-tablet'],
  [390, 844, '-phone'],
] as const) {
  test(`the product tour shows the matching screenshot of the app at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${E2E.siteUrl}/tour`);
    const tour = page.getByRole('tablist', { name: 'Explore the Builtiz workspace' });
    for (const [name, stem] of stages) {
      if (!stem) continue;
      await tour.getByRole('tab', { name }).click();
      const panel = page.getByRole('tabpanel', { name });
      const device = stem.startsWith('connect-') || stem.startsWith('approvals-') ? '' : suffix;
      const image = panel.getByRole('link', { name: /Enlarge the/ }).getByRole('img');
      await expect(image).toBeVisible();
      await expect(image).toHaveAttribute('src', new RegExp(`/${stem}${device}\\.`));
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  });
}

test('a phone visitor can check an uncertain sample delivery and continue exploring the product', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${E2E.siteUrl}/tour`);
  await page.getByRole('tab', { name: 'Review drafts' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const calendar = page.getByRole('tabpanel', { name: 'See the calendar' });
  await expect(calendar).toBeFocused();
  await expect(calendar.getByRole('link', { name: /Enlarge the calendar screenshot/ }).getByRole('img')).toHaveAttribute('src', /calendar-week-phone\./);
  await calendar.getByRole('link', { name: /Enlarge the calendar screenshot/ }).click();
  const enlarged = page.getByRole('dialog', { name: 'Screenshot' });
  await expect(enlarged).toBeVisible();
  await enlarged.getByRole('button', { name: 'Close screenshot' }).click();
  await expect(calendar.getByRole('link', { name: /Enlarge the calendar screenshot/ })).toBeFocused();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const delivery = page.getByRole('tabpanel', { name: 'Check delivery' });
  await expect(delivery).toBeFocused();
  await delivery.getByText('Check the sample Discord channel', { exact: true }).click();
  await expect(delivery.getByText(/The reminder is in #crew/)).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Dashboard with posts' })).toBeFocused();
  await expect(page.getByRole('link', { name: 'Try writing', exact: true })).toHaveAttribute('href', '/#write');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('the recovery example explains both possible results without sending a post', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${E2E.siteUrl}/tour`);
  const recovery = page.getByRole('region', { name: 'What if delivery is uncertain?' });
  await recovery.getByText('Yes, I can see the post', { exact: true }).click();
  await expect(recovery.getByText(/Choose “It's on Discord”/)).toBeVisible();
  await expect(recovery.getByText(/Choose “It's not there”/)).toBeHidden();
  await recovery.getByText("I can't find the post", { exact: true }).click();
  await expect(recovery.getByText(/The post may still appear/)).toBeVisible();
  await expect(recovery.getByText(/Choose “It's on Discord”/)).toBeHidden();
  await expect(recovery.getByRole('link', { name: 'Get help with a post' })).toHaveAttribute('href', '/support#before-writing');
});
