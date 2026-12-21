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

test('a touch visitor can enlarge and close a screenshot on a narrow phone', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 320, height: 600 } });
  try {
    const page = await context.newPage();
    await page.goto(guide);
    const opener = page.getByRole('link', { name: screenshot });
    await opener.tap();
    const dialog = page.getByRole('dialog', { name: 'Screenshot' });
    await expect(dialog).toBeInViewport();
    const picture = dialog.getByRole('img');
    await expect(picture).toBeInViewport();
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Close screenshot' }).tap();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(guide);
  } finally {
    await context.close();
  }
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
