import { E2E } from '../ports.mjs';
import { expect, isSentry, test, type Sent } from './traffic.ts';

/** Words that must never reach Sentry. Written into the address, the post being written and the errors' messages. */
const CANARY = 'CanaryE2eKxq7';

/** Every place a request carries words: its address, its headers and its body. */
const allOf = (sent: Sent) => [sent.url, ...Object.entries(sent.headers).flat(), sent.body].join('\n');

/**
 * The browser's error reports (apps/web/lib/error-reports.ts): built with a Sentry address, a screen reports an
 * error nobody caught, and the report holds none of the person's words. The tests answer Sentry's requests in the
 * browser (tests/traffic.ts), so nothing leaves the machine.
 */
test('an error report from the app holds no canary', async ({ page, traffic }) => {
  await page.goto(`/drafts/new?note=${CANARY}`);
  const editor = page.locator('[contenteditable="true"]').first();
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.type(`Launch notes ${CANARY} for the browser tests`);
  // Nothing has failed yet, so Sentry has not even loaded.
  await page.waitForLoadState('networkidle');
  expect(traffic.sent.filter(isSentry)).toEqual([]);

  // An error and a rejection nobody catches, each carrying the canary in its message.
  await page.evaluate((canary) => {
    setTimeout(() => {
      throw new TypeError(`could not read ${canary}`);
    });
    setTimeout(() => void Promise.reject(new RangeError(`${canary} out of range`)), 50);
  }, CANARY);

  await expect.poll(() => traffic.sent.filter((sent) => isSentry(sent) && sent.url.includes('/envelope/')).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  // Give the second report time to leave too.
  await page.waitForTimeout(2_000);

  const reports = traffic.sent.filter(isSentry);
  for (const report of reports) {
    expect(report.url.startsWith(`http://${E2E.sentryHost}/api/1/envelope/`)).toBe(true);
    expect(allOf(report)).not.toContain(CANARY);
  }
  // The report says what broke: the error's type, never its words.
  expect(reports.map((report) => report.body).join('\n')).toContain('TypeError');
});

test('the public pages never load Sentry, even after an error', async ({ page, traffic }) => {
  await page.goto(`${E2E.siteUrl}/`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('an error on the public pages');
    });
  });
  await page.waitForTimeout(3_000);
  expect(traffic.sent.filter(isSentry)).toEqual([]);
});
