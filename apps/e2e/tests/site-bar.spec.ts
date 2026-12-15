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
