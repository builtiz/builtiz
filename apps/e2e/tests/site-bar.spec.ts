import AxeBuilder from '@axe-core/playwright';
import type { Locator } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, test, watchErrors } from './traffic.ts';

/**
 * The site's top bar on a phone (Register 10 Dec, 2). Under 768 px the bar's places sit in a row under the bar, from
 * the same list and in the same order as the wide bar's, with the place the visitor is in marked; the row scrolls away
 * with the page while the bar stays. No place is named here but Networks: "AI assistants" leaves the bar when its
 * tests lapse (`shownAssistants` in apps/web/lib/site-assistants.ts), and this test must not fail on that day.
 */
const phone = { width: 390, height: 844 };

/** The addresses of a list of links, in order. */
const addresses = (links: Locator) => links.evaluateAll((all) => all.map((link) => link.getAttribute('href')));

test('on a phone, the bar\'s places sit in a row under the bar, in the wide bar\'s order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${E2E.siteUrl}/networks`);
  const banner = page.getByRole('banner');
  const row = page.getByRole('navigation', { name: 'Pages' });
  await expect(row).toBeHidden();
  // The bar's places: its links on this site, less the mark (home) and the launch button (a place on the home page).
  const wide = (await addresses(banner.getByRole('link'))).filter((href) => href?.startsWith('/') && href !== '/' && !href.startsWith('/#'));
  expect(wide[0]).toBe('/networks');
  // The place is marked at every width, though only the row shows it.
  await expect(banner.getByRole('link', { name: 'Networks', exact: true })).toHaveAttribute('aria-current', 'page');

  await page.setViewportSize(phone);
  await expect(row).toBeVisible();
  expect(await addresses(row.getByRole('link'))).toEqual(wide);
  // Each place is seen once: the bar's own copies are not drawn on a phone.
  await expect(banner.getByRole('link', { name: 'Networks', exact: true })).toBeHidden();
});

test('on a phone, the row marks the place the visitor is in, and a tap there keeps the bar on top', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(phone);
  await page.goto(`${E2E.siteUrl}/`);
  const row = page.getByRole('navigation', { name: 'Pages' });
  const networks = row.getByRole('link', { name: 'Networks', exact: true });
  // The home page is no place of the row's: nothing is marked.
  await expect(row.locator('[aria-current]')).toHaveCount(0);

  // Moved by the row's own link, so the bar stays and only the page under it changes.
  await networks.click();
  await expect(page).toHaveURL(/\/networks$/);
  await expect(networks).toHaveAttribute('aria-current', 'page');
  await expect(row.locator('[aria-current]')).toHaveCount(1);

  const axe = await new AxeBuilder({ page }).include('header').include('nav[aria-label="Pages"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`))).toEqual([]);

  // A network's page is inside Networks.
  await page.goto(`${E2E.siteUrl}/networks/bluesky`);
  await expect(networks).toHaveAttribute('aria-current', 'true');
  // The row scrolls away with the page; the bar stays.
  await page.mouse.wheel(0, 900);
  await expect(row).not.toBeInViewport();
  await expect(page.getByRole('banner')).toBeInViewport();
  // The server's page and the browser's agree on the mark (React reports a mismatch as an error).
  expect(errors).toEqual([]);
});

test('on a phone, the row\'s mark is in the page the server draws, before any code runs', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: phone });
  const page = await context.newPage();
  await page.goto(`${E2E.siteUrl}/networks/bluesky`);
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Networks', exact: true })).toHaveAttribute('aria-current', 'true');
  await context.close();
});

test('on a phone, Tab reaches the row right after the bar', async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto(`${E2E.siteUrl}/networks`);
  const lastInBar = page.getByRole('banner').getByRole('link').last();
  for (let presses = 0; presses < 8 && !(await lastInBar.evaluate((link) => link === document.activeElement)); presses++) {
    await page.keyboard.press('Tab');
  }
  await expect(lastInBar).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link').first()).toBeFocused();
});

test('the sticky menu reaches individual guides and tools and closes on navigation', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 320, height: 570 });
  await page.goto(`${E2E.siteUrl}/networks/bluesky`);
  await page.mouse.wheel(0, 900);
  await expect(page.getByRole('navigation', { name: 'Pages' })).not.toBeInViewport();
  const menu = page.getByRole('banner').locator('details');
  const trigger = menu.locator('summary');
  await trigger.click();
  await expect(menu.locator('[aria-current]')).toHaveCount(1);
  await expect(menu.getByRole('link', { name: 'Bluesky', exact: true })).toHaveAttribute('aria-current', 'page');
  // Include all public guides, skip unreleased ones and follow the same date rules as the footer.
  const listed = (await addresses(page.getByRole('navigation', { name: 'Footer' }).getByRole('link'))).filter((href) => href?.startsWith('/'));
  expect((await addresses(menu.getByRole('link'))).filter((href) => href?.startsWith('/'))).toEqual(['/', ...listed]);
  await menu.getByRole('link', { name: 'Social media bio generator' }).click();
  await expect(page).toHaveURL(/\/tools\/social-media-bio-generator$/);
  await expect(menu).not.toHaveAttribute('open', '');
  await trigger.click();
  await expect(menu.getByRole('link', { name: 'Social media bio generator' })).toHaveAttribute('aria-current', 'page');
  await menu.getByRole('link', { name: 'Pricing' }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(menu.getByRole('link', { name: 'Home' })).toBeHidden();
  expect(errors).toEqual([]);
});

test('the menu supports keyboard dismissal, outside clicks and focus leaving the menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${E2E.siteUrl}/pricing`);
  const menu = page.getByRole('banner').locator('details');
  const trigger = menu.locator('summary');
  const home = menu.getByRole('link', { name: 'Home' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(home).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(home).toBeHidden();
  await trigger.click();
  await expect(home).toBeVisible();
  await page.mouse.click(8, 180);
  await expect(home).toBeHidden();
  await trigger.click();
  await menu.getByRole('link').last().focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeFocused();
  await expect(home).toBeHidden();
});

test('the menu works without scripts on a narrow phone and has accessible links', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 600 } });
  const page = await context.newPage();
  await page.goto(`${E2E.siteUrl}/pricing`);
  const menu = page.getByRole('banner').locator('details');
  await menu.locator('summary').click();
  await expect(menu.getByRole('link', { name: 'Pricing' })).toHaveAttribute('aria-current', 'page');
  await menu.getByRole('link', { name: 'Bluesky', exact: true }).click();
  await expect(page).toHaveURL(/\/networks\/bluesky$/);
  await context.close();
});

test('the open menu fits larger text and passes automated accessibility checks', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  const browser = await context.newCDPSession(page);
  await browser.send('Page.enable');
  await browser.send('Page.setFontSizes', { fontSizes: { standard: 20, fixed: 13 } });
  await page.goto(`${E2E.siteUrl}/networks/bluesky`);
  await page.getByRole('banner').locator('summary').click();
  const panel = page.getByRole('banner').locator('details > div');
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= window.innerHeight)).toBe(true);
  const axe = await new AxeBuilder({ page }).include('[data-site-bar]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`))).toEqual([]);
});

test('opening Menu before the page scripts arrive keeps the directory open', async ({ page }) => {
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => { resume = resolve; });
  await page.route('**/_next/static/**/*.js*', async (route) => {
    await pending;
    await route.continue();
  });
  await page.goto(`${E2E.siteUrl}/`, { waitUntil: 'commit' });
  const menu = page.getByRole('banner').locator('details');
  try {
    await menu.locator('summary').click();
    await expect(menu.getByRole('link', { name: 'Home' })).toBeVisible();
  } finally {
    resume();
  }
  await expect(page.locator('form button[type=submit]')).toBeEnabled();
  await expect(menu.getByRole('link', { name: 'Home' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu.getByRole('link', { name: 'Home' })).toBeHidden();
});
