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

test('the public pages never load Sentry, even when a page stops working', async ({ page, traffic }) => {
  // Every script the site serves, to read for Sentry's own code.
  const scripts: Array<Promise<string>> = [];
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') scripts.push(response.text().catch(() => ''));
  });
  await page.goto(`${E2E.siteUrl}/`);
  await page.waitForLoadState('networkidle');

  // A render error inside the page, so the site's error screen (app/error.tsx) draws and calls reportError: one of
  // the page's own components is given a state update that throws, as a bug in it would.
  const broke = await page.evaluate(() => {
    const fiberOf = (node: Element) => {
      const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'));
      return key ? (node as unknown as Record<string, unknown>)[key] : undefined;
    };
    type Hook = { queue?: { dispatch?: (action: unknown) => void } | null; next: Hook | null };
    type Fiber = { type: unknown; memoizedState: Hook | null; return: Fiber | null };
    for (const node of document.querySelectorAll('main *')) {
      for (let fiber = fiberOf(node) as Fiber | undefined | null; fiber; fiber = fiber.return) {
        if (typeof fiber.type !== 'function') continue;
        for (let hook = fiber.memoizedState; hook && typeof hook === 'object'; hook = hook.next) {
          const dispatch = hook.queue?.dispatch;
          if (typeof dispatch !== 'function') continue;
          dispatch(() => {
            throw new Error('a render error on the public pages');
          });
          return true;
        }
      }
    }
    return false;
  });
  expect(broke).toBe(true);
  // The error screen drew, so reportError was called.
  await expect.poll(() => page.getByText('Sorry, this screen stopped working').isVisible(), { timeout: 10_000 }).toBe(true);
  // Any chunk reportError could load has been asked for by now.
  await page.waitForLoadState('networkidle');

  expect(traffic.sent.filter(isSentry)).toEqual([]);
  const bodies = await Promise.all(scripts);
  expect(bodies.length).toBeGreaterThan(0);
  // Sentry's SDK keeps its state under `__SENTRY__` and names itself `sentry.javascript.*`: no script holds either.
  for (const body of bodies) expect(body).not.toMatch(/__SENTRY__|sentry\.javascript/);
});
