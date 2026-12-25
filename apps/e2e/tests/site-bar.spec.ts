import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, test, watchErrors } from './traffic.ts';

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

function disclosure(page: Page, title: string) {
  return page.getByRole('banner').locator('details').filter({
    has: page.locator('summary').getByText(title, { exact: true }),
  });
}

test('desktop shows each category once and opens only one category at a time', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto(`${E2E.siteUrl}/networks/bluesky`);
  const banner = page.getByRole('banner');
  const networks = disclosure(page, 'Networks');
  const tools = disclosure(page, 'Free tools');

  await expect(disclosure(page, 'Menu')).toBeHidden();
  await expect(banner.getByRole('link', { name: 'Pricing', exact: true })).toBeVisible();
  await networks.locator('summary').click();
  await expect(networks.getByRole('link', { name: 'Bluesky', exact: true })).toHaveAttribute('aria-current', 'page');
  await tools.locator('summary').click();
  await expect(networks).not.toHaveAttribute('open', '');
  await expect(tools.getByRole('link', { name: 'Mastodon character limit' })).toBeVisible();
});

test('Compare two posts opens the live editor, including from assistant mode', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto(E2E.siteUrl + '/#example');
  await expect(page.getByRole('heading', { name: 'Ask your assistant' })).toBeVisible();
  await expect(page.locator('#hero')).toHaveCount(1);
  const menu = disclosure(page, 'Free tools');
  await menu.locator('summary').click();
  await menu.getByRole('link', { name: 'Compare two posts' }).click();
  const editor = page.getByRole('textbox', { name: 'Type your own post' });
  await expect(editor).toBeVisible();
  await editor.fill('A local draft for two audiences');
  await page.getByRole('combobox', { name: 'Second network' }).selectOption('x');
  await expect(page.getByRole('paragraph').filter({ hasText: /Posting to X requires a paid plan/ })).toBeVisible();
  await expect(page.getByRole('article', { name: 'X preview', exact: true })).toContainText('A local draft');
  await expect(page.getByRole('article', { name: 'LinkedIn preview' })).toContainText('Personal profile');
  expect(page.url()).not.toContain('draft');
});

test('desktop hover opens after a pause, crosses the panel gap, switches categories and dismisses', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto(`${E2E.siteUrl}/pricing`);
  await page.clock.install();
  const networks = disclosure(page, 'Networks');
  const tools = disclosure(page, 'Free tools');
  const trigger = networks.locator('summary');
  const bluesky = networks.getByRole('link', { name: 'Bluesky', exact: true });

  await trigger.hover();
  await page.clock.runFor(60);
  await expect(bluesky).toBeHidden();
  await page.mouse.move(8, 180);
  await page.clock.runFor(300);
  await expect(bluesky).toBeHidden();

  await trigger.hover();
  await page.clock.runFor(180);
  await expect(bluesky).toBeVisible();
  const [summary, panel] = await Promise.all([trigger.boundingBox(), networks.locator(':scope > div').boundingBox()]);
  expect(summary && panel).toBeTruthy();
  await page.mouse.move(summary!.x + summary!.width / 2, (summary!.y + summary!.height + panel!.y) / 2);
  await page.clock.runFor(80);
  await bluesky.hover();
  await page.clock.runFor(280);
  await expect(bluesky).toBeVisible();

  await tools.locator('summary').hover();
  await page.clock.runFor(180);
  await expect(networks).not.toHaveAttribute('open', '');
  const tool = tools.getByRole('link', { name: 'Mastodon character limit' });
  await expect(tool).toBeVisible();
  await page.mouse.move(8, 180);
  await page.clock.runFor(280);
  await expect(tool).toBeHidden();

  await trigger.hover();
  await page.clock.runFor(180);
  await expect(bluesky).toBeVisible();
  await page.keyboard.press('Escape');
  await page.clock.runFor(300);
  await expect(bluesky).toBeHidden();
});

test('clicking a category already open on hover keeps it open until the next click', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto(`${E2E.siteUrl}/pricing`);
  const menu = disclosure(page, 'Networks');
  const trigger = menu.locator('summary');
  await trigger.hover();
  await expect(menu).toHaveAttribute('open', '');
  await trigger.click();
  await expect(menu).toHaveAttribute('open', '');
  await trigger.click();
  await expect(menu).not.toHaveAttribute('open', '');
});

test('a touch pointer can toggle the desktop category without a hover step', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: desktop });
  try {
    const page = await context.newPage();
    await page.goto(`${E2E.siteUrl}/pricing`);
    const menu = disclosure(page, 'Networks');
    const trigger = menu.locator('summary');
    await trigger.tap();
    await expect(menu).toHaveAttribute('open', '');
    await trigger.tap();
    await expect(menu).not.toHaveAttribute('open', '');
  } finally {
    await context.close();
  }
});

test('one mobile menu stays in reach, lists the guides and closes after navigation', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(phone);
  await page.goto(`${E2E.siteUrl}/networks/bluesky`);
  await page.evaluate(() => window.scrollTo(0, 900));
  const banner = page.getByRole('banner');
  await expect(banner).toBeInViewport();
  await expect(disclosure(page, 'Networks')).toBeHidden();
  const menu = disclosure(page, 'Menu');
  const trigger = menu.locator('summary');
  await trigger.click();
  await expect(menu.getByRole('link', { name: 'Bluesky', exact: true })).toHaveAttribute('aria-current', 'page');

  const promoLinks = page.getByRole('navigation', { name: 'Footer' }).locator('a[href^="/networks"], a[href^="/assistants"], a[href^="/tools"], a[href="/pricing"]');
  await expect(promoLinks).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'All networks', exact: true })).toHaveAttribute('href', '/networks');
  await expect(menu.getByRole('link', { name: 'Pricing', exact: true })).toHaveAttribute('href', '/pricing');
  await expect(menu.getByRole('link', { name: 'Mastodon character limit', exact: true })).toHaveAttribute('href', '/tools/mastodon-character-limit');
  await menu.getByRole('link', { name: 'Social media bio generator' }).click();
  await expect(page).toHaveURL(/\/tools\/social-media-bio-generator$/);
  await expect(menu).not.toHaveAttribute('open', '');

  await trigger.click();
  const currentTool = menu.getByRole('link', { name: 'Social media bio generator' });
  await expect(currentTool).toHaveAttribute('aria-current', 'page');
  await currentTool.click();
  await expect(menu).not.toHaveAttribute('open', '');
  await expect(trigger).toBeFocused();
  expect(errors).toEqual([]);
});

test('keyboard and pointer can dismiss the dropdown and keep focus usable', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.goto(`${E2E.siteUrl}/pricing`);
  const menu = disclosure(page, 'Networks');
  const trigger = menu.locator('summary');
  const first = menu.getByRole('link').first();

  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(first).toBeHidden();

  await trigger.click();
  await expect(first).toBeVisible();
  await page.mouse.click(8, 180);
  await expect(first).toBeHidden();

  await trigger.click();
  await menu.getByRole('link').last().focus();
  await page.keyboard.press('Tab');
  await expect(first).toBeHidden();
});

test('the native mobile disclosure and its links work with scripts disabled', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 600 } });
  try {
    const page = await context.newPage();
    await page.goto(`${E2E.siteUrl}/pricing`);
    const menu = disclosure(page, 'Menu');
    await menu.locator('summary').click();
    await expect(menu.getByRole('link', { name: 'Pricing' })).toHaveAttribute('aria-current', 'page');
    await menu.getByRole('link', { name: 'Bluesky', exact: true }).click();
    await expect(page).toHaveURL(/\/networks\/bluesky$/);
  } finally {
    await context.close();
  }
});

test('the open phone menu fits larger text and passes automated accessibility checks', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  const browser = await context.newCDPSession(page);
  await browser.send('Page.enable');
  await browser.send('Page.setFontSizes', { fontSizes: { standard: 20, fixed: 13 } });
  await page.goto(`${E2E.siteUrl}/networks/bluesky`);
  const menu = disclosure(page, 'Menu');
  await menu.locator('summary').click();
  const panel = menu.locator(':scope > div');
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((el) =>
    el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= window.innerHeight,
  )).toBe(true);
  const axe = await new AxeBuilder({ page }).include('[data-site-bar]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`),
  )).toEqual([]);
});

test('opening the mobile disclosure while scripts are loading keeps it open', async ({ page }) => {
  await page.setViewportSize(phone);
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => { resume = resolve; });
  await page.route('**/_next/static/**/*.js*', async (route) => {
    await pending;
    await route.continue();
  });
  await page.goto(`${E2E.siteUrl}/pricing`, { waitUntil: 'commit' });
  const menu = disclosure(page, 'Menu');
  const trigger = menu.locator('summary');
  const home = menu.getByRole('link', { name: 'Home', exact: true });
  try {
    await trigger.click();
    await expect(home).toBeVisible();
  } finally {
    resume();
  }
  await page.waitForLoadState('load');
  await expect(home).toBeVisible();
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(home).toBeHidden({ timeout: 250 });
  }).toPass({ timeout: 5_000 });
  await expect(trigger).toBeFocused();
});
