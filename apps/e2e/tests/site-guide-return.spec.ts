import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

test('Home keeps its ChatGPT and LinkedIn/Discord choices through a Bluesky guide', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 });
  await page.goto(E2E.siteUrl);
  const example = page.locator('#example');
  await example.getByRole('button', { name: 'Use an AI assistant', exact: true }).click();
  await example.getByRole('button', { name: 'ChatGPT', exact: true }).click();
  await example.getByRole('link', { name: 'See ChatGPT setup' }).click();

  const sample = page.getByRole('region', { name: 'One draft, two versions' });
  await sample.getByRole('link', { name: 'Bluesky', exact: true }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/networks/bluesky?assistant=chatgpt`);
  await page.getByRole('link', { name: 'See a draft example in ChatGPT' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/chatgpt#first-draft-title`);

  await page.getByRole('navigation', { name: 'Related guides' })
    .getByRole('link', { name: 'Back to comparison' }).click();
  await expect(example.getByRole('button', { name: 'ChatGPT', pressed: true })).toBeVisible();
  await expect(example.getByRole('article', { name: 'LinkedIn sample' })).toBeVisible();
  await expect(example.getByRole('article', { name: 'Discord sample' })).toBeVisible();
});

test('a direct assistant visit returns from either sample with the keyboard and does not leak to another visit', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 });

  for (const [name, slug] of [['Bluesky', 'bluesky'], ['Discord', 'discord']] as const) {
    await page.goto(`${E2E.siteUrl}/assistants/chatgpt`);
    const link = page.getByRole('region', { name: 'One draft, two versions' })
      .getByRole('link', { name, exact: true });
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${E2E.siteUrl}/networks/${slug}?assistant=chatgpt`);
    const returnLink = page.getByRole('link', { name: 'See a draft example in ChatGPT' });
    await returnLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/chatgpt#first-draft-title`);
  }

  await page.getByRole('region', { name: 'One draft, two versions' })
    .getByRole('link', { name: 'Bluesky', exact: true }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/networks/bluesky?assistant=chatgpt`);
  await expect(page.getByRole('link', { name: 'See a draft example in ChatGPT' })).toBeVisible();

  await page.getByRole('navigation', { name: 'Related guides' })
    .getByRole('link', { name: 'All networks' }).click();
  await page.getByRole('region', { name: 'Included on Free' })
    .locator('a[href="/networks/bluesky"]').click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/networks/bluesky`);
  await expect(page.getByRole('link', { name: 'See a draft example in Claude' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'See a draft example in ChatGPT' })).toHaveCount(0);

  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(`${E2E.siteUrl}/networks/bluesky?assistant=chatgpt`);
  await expect(page.getByRole('link', { name: 'See a draft example in ChatGPT' })).toBeVisible();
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
    await expect(page).toHaveURL(`${E2E.siteUrl}/networks/bluesky?assistant=claude`);
    const returnLink = page.getByRole('link', { name: 'See a draft example in Claude' });
    expect(await height(returnLink)).toBeGreaterThanOrEqual(44);
    await returnLink.tap();
    await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/claude#first-draft-title`);
  });
});
