import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

/**
 * No page of builtiz.com pushes a phone sideways, at the browser's own font size and at a larger one (20 px, a common
 * setting for people who read better with bigger type). Breakpoints in rem (`max-[20rem]`) follow that setting, so the
 * font is set the way a person sets it, as the browser's default size, never by styling the page. Every page in the
 * sitemap is read, so a new page is checked the day it is listed; pricing is read with Yearly chosen, its wider switch.
 */
const fonts = [16, 20];

test('no page in the sitemap scrolls sideways at 320 px, at a 16 or 20 px browser font', async ({ page, context }) => {
  test.setTimeout(180_000);
  // Read through the browser: only Chromium maps builtiz.com to this copy (playwright.config.ts); a request from the
  // test itself would read the live site's sitemap.
  await page.goto(`${E2E.siteUrl}/`);
  const sitemap = await page.evaluate(() => fetch('/sitemap.xml').then((answer) => answer.text()));
  const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]!).pathname);
  expect(paths.length, 'the sitemap lists no pages').toBeGreaterThan(10);

  await page.setViewportSize({ width: 320, height: 800 });
  const browser = await context.newCDPSession(page);
  await browser.send('Page.enable');
  const wide: string[] = [];
  for (const font of fonts) {
    await browser.send('Page.setFontSizes', { fontSizes: { standard: font, fixed: 13 } });
    for (const path of paths) {
      await page.goto(`${E2E.siteUrl}${path}`);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), 'the browser font was not set').toBe(`${font}px`);
      if (path === '/pricing') await page.getByRole('radio', { name: /Yearly/ }).click();
      const past = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (past > 0) wide.push(`${path} at ${font} px: ${past} px too wide`);
    }
  }
  expect(wide).toEqual([]);
});
