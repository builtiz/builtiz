import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

test('the draft example keeps the chosen assistant and offers each guide once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto(E2E.siteUrl);
  const example = page.locator('#example');
  await example.getByRole('button', { name: 'ChatGPT', exact: true }).click();
  await example.getByRole('button', { name: 'Bluesky', exact: true }).click();
  await example.getByRole('link', { name: 'Bluesky guide' }).click();

  const related = page.getByRole('navigation', { name: 'Related guides' });
  await expect(related.getByRole('link', { name: 'Back to comparison' })).toBeVisible();
  await expect(related.getByRole('link', { name: 'ChatGPT guide' })).toHaveCount(0);
  await page.getByRole('link', { name: 'See a draft example in ChatGPT' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/chatgpt#first-draft-title`);
  await expect(related.getByRole('link', { name: 'Bluesky guide' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'One draft, two versions' }).getByRole('link', { name: 'Bluesky', exact: true })).toBeVisible();

  await related.getByRole('link', { name: 'Back to comparison' }).click();
  await expect(example.getByRole('button', { name: 'ChatGPT', pressed: true })).toBeVisible();
  await expect(example.getByRole('article', { name: 'Bluesky sample' })).toBeVisible();
  await expect(example.getByRole('article', { name: 'LinkedIn sample' })).toBeVisible();
});


test.describe('guide links on touch screens', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 840 } });

  test('the example links allow a 44 px tap on the icon and the return link', async ({ page }) => {
    await page.goto(`${E2E.siteUrl}/assistants/claude`);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const sample = page.getByRole('region', { name: 'One draft, two versions' });
    const bluesky = sample.getByRole('link', { name: 'Bluesky', exact: true });
    const discord = sample.getByRole('link', { name: 'Discord', exact: true });
    const height = (link: typeof bluesky) => link.evaluate((element) => element.getBoundingClientRect().height);
    expect(await height(bluesky)).toBeGreaterThanOrEqual(44);
    expect(await height(discord)).toBeGreaterThanOrEqual(44);
    await bluesky.locator('svg').tap();
    await expect(page).toHaveURL(`${E2E.siteUrl}/networks/bluesky`);
    const returnLink = page.getByRole('link', { name: 'See a draft example in Claude' });
    expect(await height(returnLink)).toBeGreaterThanOrEqual(44);
    await returnLink.tap();
    await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/claude#first-draft-title`);
  });
});
