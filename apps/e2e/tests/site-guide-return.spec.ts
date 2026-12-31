import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

test('Home keeps its ChatGPT and LinkedIn/Discord choices through a Bluesky guide', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 });
  await page.goto(`${E2E.siteUrl}/#write`);
  const example = page.locator('#example');
  await example.getByRole('button', { name: 'Use an AI assistant' }).press('Enter');
  await example.getByRole('button', { name: 'ChatGPT', exact: true }).click();
  await example.getByRole('link', { name: 'See ChatGPT setup' }).click();

  await page.getByText('Try a second example with two audiences', { exact: true }).click();
  const sample = page.getByRole('region', { name: 'Your first draft request' });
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
    await page.getByText('Try a second example with two audiences', { exact: true }).click();
    const link = page.getByRole('region', { name: 'Your first draft request' })
      .getByRole('link', { name, exact: true });
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${E2E.siteUrl}/networks/${slug}?assistant=chatgpt`);
    const returnLink = page.getByRole('link', { name: 'See a draft example in ChatGPT' });
    await returnLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/chatgpt#first-draft-title`);
    await expect(page.getByRole('region', { name: 'Your first draft request' })).toBeInViewport();
  }

  await page.getByRole('region', { name: 'Your first draft request' })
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
    await page.getByText('Try a second example with two audiences', { exact: true }).click();
    const sample = page.getByRole('region', { name: 'Your first draft request' });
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

test('the assistant guide opens its actual photo walk pair and Free tools returns to the editor', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 });
  await page.goto(`${E2E.siteUrl}/assistants/chatgpt`);
  await page.getByText('Try a second example with two audiences', { exact: true }).click();
  const link = page.getByRole('region', { name: 'Your first draft request' })
    .getByRole('link', { name: 'Compare this photo walk example' });
  await link.focus();
  await page.keyboard.press('Enter');
  const example = page.locator('#example');
  await expect(example.getByRole('button', { name: 'ChatGPT', pressed: true })).toBeVisible();
  await expect(example.getByRole('article', { name: 'Bluesky sample' })).toContainText('library steps');
  await expect(example.getByRole('article', { name: 'Discord sample' })).toContainText('spare badges');
  await expect(example.getByRole('article', { name: 'LinkedIn sample' })).toHaveCount(0);

  const menu = page.getByRole('banner').locator('details').filter({ hasText: 'Menu' });
  await menu.locator('summary').click();
  await menu.getByRole('button', { name: 'Free tools', exact: true }).click();
  await menu.getByRole('link', { name: 'Compare two posts' }).click();
  const field = example.getByRole('textbox', { name: 'Type your own post' });
  await expect(field).toBeVisible();
  await expect(example.getByRole('combobox', { name: 'First network' })).toHaveValue('bluesky');
  await expect(example.getByRole('combobox', { name: 'Second network' })).toHaveValue('discord');
  await expect(example.getByText('Sample audience: Photo walk crew')).toBeVisible();
  await field.fill('My own photo walk announcement.');
  await expect(example.getByText('Sample audience: Photo walk crew')).toHaveCount(0);
  await example.getByRole('button', { name: 'Use an AI assistant' }).click();
  await menu.locator('summary').click();
  await menu.getByRole('button', { name: 'Free tools', exact: true }).click();
  await menu.getByRole('link', { name: 'Compare two posts' }).click();
  await expect(field).toHaveValue('My own photo walk announcement.');
});

test('sibling links switch guides in one tap and preserve the selected example', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 });
  await page.goto(`${E2E.siteUrl}/#write`);
  const example = page.locator('#example');
  await example.getByRole('button', { name: 'Use an AI assistant' }).press('Enter');
  await example.getByRole('button', { name: 'ChatGPT', exact: true }).click();
  await example.getByRole('link', { name: 'See ChatGPT setup' }).click();

  const siblings = page.getByRole('navigation', { name: 'AI assistant guides' });
  const claude = siblings.getByRole('link', { name: 'Claude', exact: true });
  expect(await claude.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await claude.click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/claude`);
  await expect(siblings.locator('[aria-current="page"]')).toHaveText('Claude');
  await page.getByRole('navigation', { name: 'Related guides' }).getByRole('link', { name: 'Back to comparison' }).click();
  await expect(example.getByRole('button', { name: 'ChatGPT', pressed: true })).toBeVisible();

  await page.getByRole('link', { name: 'See ChatGPT setup' }).click();
  await page.getByText('Try a second example with two audiences', { exact: true }).click();
  await page.getByRole('region', { name: 'Your first draft request' }).getByRole('link', { name: 'Bluesky', exact: true }).click();
  const networkSiblings = page.getByRole('navigation', { name: 'Network guides' });
  const discord = networkSiblings.getByRole('link', { name: 'Discord', exact: true });
  await expect(discord).toHaveAttribute('href', '/networks/discord?assistant=chatgpt');
  await discord.click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/networks/discord?assistant=chatgpt`);
  await expect(networkSiblings.locator('[aria-current="page"]')).toHaveText('Discord');
  await page.getByRole('link', { name: 'See a draft example in ChatGPT' }).click();
  await expect(page).toHaveURL(`${E2E.siteUrl}/assistants/chatgpt#first-draft-title`);
});
