import type { Locator } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

const guide = `${E2E.siteUrl}/networks/bluesky`;
const screenshot = /Enlarge the Bluesky setup screenshot/;

test('a guide screenshot opens in place, closes with Escape and restores focus', async ({ page }) => {
  await page.goto(guide);
  const opener = page.getByRole('link', { name: screenshot });
  const dialog = page.getByRole('dialog', { name: 'Screenshot' });
  await opener.focus();
  await opener.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('img')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close screenshot' })).toBeFocused();
  await expect(page).toHaveURL(guide);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  await opener.click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

/** Which picture is drawn and how large, against its size in the app (half its pixels: the pictures are taken at twice the size). */
const drawn = (picture: Locator) => picture.evaluate(async (element) => {
  const image = element as HTMLImageElement;
  // A picture that has not loaded says it is 0 px wide, and every check on its size would pass.
  image.loading = 'eager';
  await image.decode();
  return { src: image.currentSrc, width: image.getBoundingClientRect().width, appWidth: image.naturalWidth / 2 };
});

for (const width of [320, 390]) {
  test(`at ${width} px a screenshot opens large enough to read, moves under a finger and keeps Close in view`, async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, viewport: { width, height: 600 } });
    try {
      const page = await context.newPage();
      await page.goto(guide);
      const opener = page.getByRole('link', { name: screenshot });
      const small = await drawn(opener.getByRole('img'));
      await opener.tap();
      const dialog = page.getByRole('dialog', { name: 'Screenshot' });
      await expect(dialog).toBeInViewport({ ratio: 1 });
      const picture = dialog.getByRole('img');
      await expect(picture).toBeInViewport();
      const large = await drawn(picture);
      expect(large.width).toBeGreaterThanOrEqual(large.appWidth - 1);
      expect(large.width).toBeGreaterThanOrEqual(small.width * 1.4 - 1);

      // The picture moves inside the dialog. The dialog itself stays put, with Close on the screen.
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)).toBe(true);
      const viewer = dialog.getByRole('region', { name: 'Enlarged screenshot' });
      const corner = await viewer.evaluate((element) => {
        element.scrollTo(element.scrollWidth, element.scrollHeight);
        return { left: element.scrollLeft, top: element.scrollTop };
      });
      expect(corner.left).toBeGreaterThan(0);
      expect(corner.top).toBeGreaterThan(0);
      const close = dialog.getByRole('button', { name: 'Close screenshot' });
      await expect(close).toBeInViewport({ ratio: 1 });
      await close.tap();
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(guide);

      // Opened again, it starts from the top left corner.
      await opener.tap();
      expect(await viewer.evaluate((element) => [element.scrollLeft, element.scrollTop])).toEqual([0, 0]);
    } finally {
      await context.close();
    }
  });
}

test('the keyboard reaches an enlarged screenshot and moves around it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto(guide);
  await page.getByRole('link', { name: screenshot }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Screenshot' });
  await expect(dialog.getByRole('button', { name: 'Close screenshot' })).toBeFocused();
  await page.keyboard.press('Tab');
  const viewer = dialog.getByRole('region', { name: 'Enlarged screenshot' });
  await expect(viewer).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => viewer.evaluate((element) => element.scrollLeft > 0 && element.scrollTop > 0)).toBe(true);
});

for (const [width, height, file, name] of [
  [1280, 800, 'calendar-week.', 'the whole window'],
  [768, 1024, 'calendar-week-tablet.', 'the seven days'],
  [390, 844, 'calendar-week-phone.', 'four days'],
] as const) {
  test(`the home page's Calendar opens at its size in the app at ${width} px (${name})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(E2E.siteUrl);
    const opener = page.getByRole('link', { name: 'Enlarge the Calendar screenshot' });
    const small = await drawn(opener.getByRole('img'));
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'Screenshot' });
    const large = await drawn(dialog.getByRole('img'));
    for (const picture of [small, large]) expect(picture.src).toContain(`/${file}`);
    expect(large.width).toBeGreaterThanOrEqual(large.appWidth - 1);
    expect(large.width).toBeGreaterThanOrEqual(small.width * 1.4 - 1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
}

test('a picture opened on a phone held sideways keeps a sensible size when the phone is turned', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(E2E.siteUrl);
  await page.getByRole('link', { name: 'Enlarge the Calendar screenshot' }).click();
  const dialog = page.getByRole('dialog', { name: 'Screenshot' });
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const turned = await drawn(dialog.getByRole('img'));
  expect(turned.src).toContain('/calendar-week-phone.');
  expect(turned.width).toBeGreaterThanOrEqual(turned.appWidth - 1);
  expect(turned.width).toBeLessThanOrEqual(turned.appWidth * 1.4 + 1);
  await expect(dialog.getByRole('button', { name: 'Close screenshot' })).toBeInViewport({ ratio: 1 });
});

test('modifier click preserves the original image link', async ({ page, context }) => {
  await page.goto(guide);
  const opener = page.getByRole('link', { name: screenshot });
  const href = await opener.getAttribute('href');
  expect(href).toBeTruthy();
  const [imagePage] = await Promise.all([context.waitForEvent('page'), opener.click({ modifiers: ['ControlOrMeta'] })]);
  await expect(imagePage).toHaveURL(new URL(href!, guide).href);
  await expect(page.getByRole('dialog', { name: 'Screenshot' })).toBeHidden();
  await imagePage.close();
});

test('the setup image remains a useful link with JavaScript disabled', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(guide);
    const opener = page.getByRole('link', { name: screenshot });
    const href = await opener.getAttribute('href');
    expect(href).toBeTruthy();
    await opener.click();
    await expect(page).toHaveURL(new URL(href!, guide).href);
  } finally {
    await context.close();
  }
});
