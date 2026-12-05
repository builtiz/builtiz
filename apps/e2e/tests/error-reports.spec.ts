import { E2E } from '../ports.mjs';
import { PERSON } from './person.ts';
import { expect, isSentry, test, type Sent } from './traffic.ts';

/** Words that must never reach Sentry. Written into the address, the post being written and the errors' messages. */
const CANARY = 'CanaryE2eKxq7';

/** Every place a request carries words: its address, its headers and its body. */
const allOf = (sent: Sent) => [sent.url, ...Object.entries(sent.headers).flat(), sent.body].join('\n');

const envelopes = (sent: Sent[]) => sent.filter((one) => isSentry(one) && one.url.includes('/envelope/'));

/**
 * The browser's error reports (apps/web/lib/error-reports.ts): built with a Sentry address, a screen reports an
 * error nobody caught, and the report holds none of the person's words, their email or their cookie. The tests answer
 * Sentry's requests in the browser (tests/traffic.ts), so nothing leaves the machine.
 */
test('an error report from the app holds no canary', async ({ page, traffic, context }) => {
  await page.goto('/drafts/new');
  const editor = page.locator('[contenteditable="true"]').first();
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.type(`Launch notes ${CANARY} for the browser tests`);
  // The first save moves the address to the draft's own; wait for it, then put the canary in the address.
  await page.waitForURL(/\/drafts\/[0-9a-f-]{36}$/);
  await page.evaluate((canary) => history.replaceState(history.state, '', `${location.pathname}?note=${canary}`), CANARY);
  expect(page.url()).toContain(CANARY);
  // Nothing has failed yet, so Sentry has not even loaded.
  expect(traffic.sent.filter(isSentry)).toEqual([]);

  // Three errors nobody catches, each carrying the canary in its message: one from a script in the page itself (its
  // frame's file is the page's address, with the canary), one thrown later, and a rejection.
  await page.addScriptTag({ content: `setTimeout(function () { throw new SyntaxError('bad ${CANARY} in the page'); });` });
  await page.evaluate((canary) => {
    setTimeout(() => {
      throw new TypeError(`could not read ${canary}`);
    }, 100);
    setTimeout(() => void Promise.reject(new RangeError(`${canary} out of range`)), 200);
  }, CANARY);

  const sentTypes = () => {
    const bodies = envelopes(traffic.sent).map((report) => report.body).join('\n');
    return ['SyntaxError', 'TypeError', 'RangeError'].filter((type) => bodies.includes(type));
  };
  await expect.poll(sentTypes, { timeout: 20_000 }).toEqual(['SyntaxError', 'TypeError', 'RangeError']);

  const cookies = (await context.cookies()).map((cookie) => cookie.value).filter((value) => value.length >= 8);
  // Each report says what broke, by the error's type (polled above), and none holds the person's words.
  const reports = traffic.sent.filter(isSentry);
  for (const report of reports) {
    expect(report.url.startsWith(`http://${E2E.sentryHost}/api/1/envelope/`)).toBe(true);
    const words = allOf(report);
    expect(words).not.toContain(CANARY);
    expect(words).not.toContain(PERSON.email);
    for (const cookie of cookies) expect(words).not.toContain(cookie);
  }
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
